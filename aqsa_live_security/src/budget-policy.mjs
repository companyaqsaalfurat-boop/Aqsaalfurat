// Provider-agnostic cost *planning* only. Never approves/starts a paid service.
// Actual spend limits require provider-side caps and a durable, atomic usage ledger.
import { GateError } from './validation.mjs';
const valid = (n, name) => {
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) {
    throw new GateError(`invalid_${name}`);
  }
  return n;
};
const whole = (n, name) => {
  valid(n, name);
  if (!Number.isSafeInteger(n)) throw new GateError(`invalid_${name}`);
  return n;
};
const roundUp = n => Math.ceil((n - 1e-12) * 10000) / 10000;

export function estimatePilot({ commandCount, averageUserSpeechSeconds,
  averageReplySpeechSeconds, modelCallShare,
  averageInputTokens, averageOutputTokens, complexAnalysisCalls = 0,
  complexInputTokens = 0, complexOutputTokens = 0,
  pricing } = {}) {
  whole(commandCount,'commands');
  valid(averageUserSpeechSeconds,'speech');
  valid(averageReplySpeechSeconds,'reply');
  valid(modelCallShare,'model_share');
  if (modelCallShare > 1) throw new GateError('invalid_model_share');
  for (const [v,name] of [[averageInputTokens,'input_tokens'],
    [averageOutputTokens,'output_tokens'],[complexInputTokens,'complex_input'],
    [complexOutputTokens,'complex_output']]) whole(v,name);
  whole(complexAnalysisCalls,'complex_calls');
  if (!pricing || Object.keys(pricing).length === 0) {
    return {status:'pricing_unverified',commandCount,estimatedUSD:null};
  }
  for (const field of ['sttUSDPerMinute','ttsUSDPerMinute',
    'inputUSDPerMillionTokens','outputUSDPerMillionTokens',
    'complexInputUSDPerMillionTokens','complexOutputUSDPerMillionTokens']) {
    if (!(field in pricing)) return {status:'pricing_unverified',commandCount,estimatedUSD:null,
      missing:field};
    valid(pricing[field],field);
  }
  const modelCalls = Math.ceil(commandCount * modelCallShare);
  const inputMinutes = commandCount * averageUserSpeechSeconds / 60;
  const outputMinutes = commandCount * averageReplySpeechSeconds / 60;
  const items = {
    stt: roundUp(inputMinutes * pricing.sttUSDPerMinute),
    tts: roundUp(outputMinutes * pricing.ttsUSDPerMinute),
    routineLLMInput: roundUp(modelCalls * averageInputTokens *
      pricing.inputUSDPerMillionTokens / 1e6),
    routineLLMOutput: roundUp(modelCalls * averageOutputTokens *
      pricing.outputUSDPerMillionTokens / 1e6),
    complexLLMInput: roundUp(complexAnalysisCalls * complexInputTokens *
      pricing.complexInputUSDPerMillionTokens / 1e6),
    complexLLMOutput: roundUp(complexAnalysisCalls * complexOutputTokens *
      pricing.complexOutputUSDPerMillionTokens / 1e6),
  };
  return {
    status:'assumption_only_not_provider_invoice', commandCount,modelCalls,
    inputMinutes:roundUp(inputMinutes),outputMinutes:roundUp(outputMinutes),
    breakdownUSD:items, estimatedUSD:roundUp(Object.values(items).reduce((a,b)=>a+b,0)),
  };
}

export function pilotScenarios(options) {
  return [500,2000,5000].map(commandCount=>estimatePilot({...options,commandCount}));
}

export function budgetDecision({ budgetUSD, safetyBufferUSD, confirmedSpendUSD,
  pendingUnbilledUSD, predictedCallUSD, pricingVerified } = {}) {
  if (!pricingVerified) return {allow:false,reason:'pricing_unverified'};
  for (const [n,k] of [[budgetUSD,'budget'],[safetyBufferUSD,'buffer'],
    [confirmedSpendUSD,'spent'],[pendingUnbilledUSD,'pending'],
    [predictedCallUSD,'predicted']]) valid(n,k);
  if (safetyBufferUSD >= budgetUSD) return {allow:false,reason:'insufficient_buffer'};
  const projected = confirmedSpendUSD + pendingUnbilledUSD + predictedCallUSD;
  return projected <= budgetUSD - safetyBufferUSD
    ? {allow:true,reason:'within_estimated_limit'}
    : {allow:false,reason:'application_cutoff'};
}


// Development-only atomic application usage ledger. A reservation blocks new
// discretionary calls before an adapter invokes a metered provider.
// Never treats reported usage as a verified provider invoice.
export function createUsageLedger({db,verifyService,clock=()=>
  Math.floor(Date.now()/1000),ids=()=>crypto.randomUUID()}={}) {
  if (typeof db?.prepare!=='function' || typeof verifyService!=='function') {
    throw new GateError('usage_ledger_configuration_missing');
  }
  const get=(sql,...params)=>db.prepare(sql).bind(...params).first();
  const run=(sql,...params)=>db.prepare(sql).bind(...params).run();
  async function authorized(context) {
    const who=await verifyService(context);
    if (who?.verified!==true || who.serviceId!=='aqsa_internal_dispatcher') {
      throw new GateError('service_auth_required');
    }
  }
  const checkKey=value=>{
    if (typeof value!=='string' || !/^[a-zA-Z0-9_-]{8,100}$/.test(value)) {
      throw new GateError('invalid_request_key');
    }
  };
  const amount=(n,name)=>{
    if (!Number.isSafeInteger(n) || n<0 || n>40_000_000) {
      throw new GateError(`invalid_${name}`);
    }
  };
  const periodNow=()=>{
    const epoch=clock();
    if (!Number.isSafeInteger(epoch) || epoch<0) throw new GateError('invalid_clock');
    return new Date(epoch*1000).toISOString().slice(0,7);
  };
  async function reserve({context,requestKey,forecastMicroUSD}) {
    await authorized(context);
    checkKey(requestKey);
    amount(forecastMicroUSD,'forecast');
    if (!forecastMicroUSD) throw new GateError('invalid_forecast');
    const period=periodNow(), id=ids();
    const existing=await get(`SELECT reservation_id,period,forecast_micro_usd,
      state FROM aqsa_sec_usage_reservations WHERE request_key=?`,requestKey);
    if (existing) {
      if (existing.period!==period || existing.forecast_micro_usd!==forecastMicroUSD) {
        throw new GateError('usage_idempotency_conflict');
      }
      return {reservationId:existing.reservation_id,state:existing.state,
        replayed:true,allow:false,reason:'existing_reservation_do_not_reinvoke'};
    }
    // Atomic conditional INSERT: concurrent calls cannot both spend the same
    // capacity on one SQLite writer. Unique request_key prevents double charge.
    const row=await get(`INSERT OR IGNORE INTO aqsa_sec_usage_reservations
      (reservation_id,request_key,period,forecast_micro_usd,state,created_at)
      SELECT ?,?,?,?,'reserved',?
      FROM aqsa_sec_usage_periods p
      WHERE p.period=?
        AND p.cap_micro_usd BETWEEN 1 AND 40000000
        AND p.buffer_micro_usd >= 0 AND p.buffer_micro_usd < p.cap_micro_usd
        AND COALESCE((
          SELECT SUM(CASE WHEN r.state='reported' THEN r.reported_micro_usd
                          ELSE r.forecast_micro_usd END)
          FROM aqsa_sec_usage_reservations r
          WHERE r.period=p.period AND r.state!='aborted'
        ),0) + ? <= p.cap_micro_usd - p.buffer_micro_usd
      RETURNING reservation_id,state`, id,requestKey,period,forecastMicroUSD,
      clock(),period,forecastMicroUSD);
    if (row) return {reservationId:row.reservation_id,state:'reserved',replayed:false,allow:true};
    const replay=await get(`SELECT reservation_id,period,forecast_micro_usd,state
      FROM aqsa_sec_usage_reservations WHERE request_key=?`,requestKey);
    if (replay) {
      if (replay.period!==period || replay.forecast_micro_usd!==forecastMicroUSD) {
        throw new GateError('usage_idempotency_conflict');
      }
      return {reservationId:replay.reservation_id,state:replay.state,
        replayed:true,allow:false,reason:'existing_reservation_do_not_reinvoke'};
    }
    return {allow:false,state:'blocked',reason:'missing_period_or_budget_cap'};
  }
  async function start({context,reservationId}) {
    await authorized(context);
    const updated=await get(`UPDATE aqsa_sec_usage_reservations SET state='started'
      WHERE reservation_id=? AND state='reserved'
      RETURNING reservation_id,state`,reservationId);
    if (updated) return {...updated,replayed:false,invokeProvider:true};
    const row=await get(`SELECT reservation_id,state FROM aqsa_sec_usage_reservations
      WHERE reservation_id=?`,reservationId);
    if (row && ['started','reported'].includes(row.state)) return {...row,replayed:true,invokeProvider:false};
    throw new GateError('reservation_unavailable');
  }
  async function report({context,reservationId,reportedMicroUSD}) {
    await authorized(context);
    // Actual metering may exceed the monthly cap; record the overage rather
    // than refusing it and accidentally freeing future budget.
    if (!Number.isSafeInteger(reportedMicroUSD) ||
        reportedMicroUSD<0 || reportedMicroUSD>1_000_000_000_000) {
      throw new GateError('invalid_reported');
    }
    const row=await get(`UPDATE aqsa_sec_usage_reservations
      SET state='reported',reported_micro_usd=?
      WHERE reservation_id=? AND state='started'
      RETURNING reservation_id,state,reported_micro_usd`,
      reportedMicroUSD,reservationId);
    if (row) return {...row,replayed:false};
    const current=await get(`SELECT reservation_id,state,reported_micro_usd
      FROM aqsa_sec_usage_reservations WHERE reservation_id=?`,reservationId);
    if (current?.state==='reported' && current.reported_micro_usd===reportedMicroUSD) {
      return {...current,replayed:true};
    }
    throw new GateError('reservation_report_conflict');
  }
  async function abortBeforeStart({context,reservationId}) {
    await authorized(context);
    // A started call must never be released due to timeout; bill may arrive late.
    const row=await get(`UPDATE aqsa_sec_usage_reservations SET state='aborted'
      WHERE reservation_id=? AND state='reserved'
      RETURNING reservation_id,state`,reservationId);
    if (row) return {...row,replayed:false};
    const old=await get(`SELECT state FROM aqsa_sec_usage_reservations
      WHERE reservation_id=?`,reservationId);
    if (old?.state==='aborted') return {reservation_id:reservationId,state:'aborted',replayed:true};
    throw new GateError('cannot_abort_started_or_missing');
  }
  async function summary({context}) {
    await authorized(context);
    const period=periodNow();
    const row=await get(`SELECT cap_micro_usd,buffer_micro_usd,
      COALESCE((SELECT SUM(CASE WHEN state='reported' THEN reported_micro_usd
        ELSE forecast_micro_usd END)
        FROM aqsa_sec_usage_reservations
        WHERE period=? AND state!='aborted'),0) AS accounted_micro_usd
      FROM aqsa_sec_usage_periods WHERE period=?`,period,period);
    if (!row) return {period,configured:false,allowPaidCalls:false};
    return {period,configured:true,capMicroUSD:row.cap_micro_usd,
      bufferMicroUSD:row.buffer_micro_usd,accountedMicroUSD:row.accounted_micro_usd,
      availableMicroUSD:Math.max(0,row.cap_micro_usd-row.buffer_micro_usd-row.accounted_micro_usd),
      applicationEstimateOnly:true};
  }
  return Object.freeze({reserve,start,report,abortBeforeStart,summary});
}
