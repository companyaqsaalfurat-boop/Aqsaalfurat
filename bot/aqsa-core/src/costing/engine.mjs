import {ensure,id,isoDate,provenance,evidence,uniq} from '../shared.mjs';
import {decimal,format,multiply,divide,roundPlaces,percent,SCALE,HUNDRED} from './decimal.mjs';
import {validateTender,validatePrice} from '../knowledge/records.mjs';
const UNITS={
  kg:{dimension:'mass',factor:'1'},tonne:{dimension:'mass',factor:'1000'},g:{dimension:'mass',factor:'0.001'},
  m:{dimension:'length',factor:'1'},cm:{dimension:'length',factor:'0.01'},
  m2:{dimension:'area',factor:'1'},cm2:{dimension:'area',factor:'0.0001'},
  m3:{dimension:'volume',factor:'1'},l:{dimension:'volume',factor:'0.001'},
  pcs:{dimension:'count',factor:'1'},hour:{dimension:'time',factor:'1'},day:{dimension:'time',factor:'24'}
};
const CURRENCY_PLACES={IQD:0,USD:2,EUR:2,TRY:2,GBP:2};
const CUR=Object.keys(CURRENCY_PLACES);
function money(v,currency) {
  ensure(CUR.includes(currency),'unsupported_currency');
  return format(roundPlaces(v,CURRENCY_PLACES[currency]),CURRENCY_PLACES[currency]);
}
export function convertUnits(quantity,from,to) {
  ensure(UNITS[from] && UNITS[to] && UNITS[from].dimension===UNITS[to].dimension,'incompatible_units');
  return divide(multiply(decimal(quantity,'quantity'),decimal(UNITS[from].factor)),decimal(UNITS[to].factor));
}
export function comparePrices(records,asOf) {
  isoDate(asOf);
  ensure(Array.isArray(records),'invalid_price_list');
  return records.map(p=>{
    validatePrice(p);
    return {id:p.id,unit_price:p.unit_price,currency:p.currency,unit:p.unit,
      price_type:p.price_type,location:p.location,observation_date:p.observation_date,
      stale:p.observation_date<asOf, validation_status:p.provenance.validation_status,
      source:p.provenance.source};
  });
}
function convertCurrency(v,from,to,rate,asOf,audit) {
  if(from===to) return v;
  ensure(rate && typeof rate==='object','missing_exchange_rate');
  ensure(rate.from===from && rate.to===to, 'invalid_exchange_pair');
  ensure(rate.as_of && rate.as_of<=asOf,'exchange_rate_in_future');
  isoDate(rate.as_of,'rate_date');
  provenance(rate.provenance,{allowSynthetic:true});
  ensure(['verified','synthetic'].includes(rate.provenance.validation_status),'unverified_exchange_rate');
  const r=decimal(rate.rate,'rate');
  ensure(r>0n,'invalid_exchange_rate');
  audit.push({step:'fx',from,to,rate:rate.rate,as_of:rate.as_of,source:rate.provenance.source});
  return multiply(v,r);
}
function amountOrMissing(component,name,currency,missing,audit,asOf,rates) {
  if(!component) {missing.push(`missing_${name}`);return null;}
  ensure(component.currency && component.amount!==undefined,`invalid_${name}`);
  provenance(component.provenance);
  const v=decimal(component.amount,name);
  ensure(v>=0n,`negative_${name}`);
  const result=convertCurrency(v,component.currency,currency,
    rates.find(r=>r.from===component.currency&&r.to===currency),asOf,audit);
  audit.push({step:name,amount:component.amount,currency:component.currency,source:component.provenance.source});
  return result;
}
export function estimateCost({tender,prices,inputs,asOf,currency='IQD'}) {
  validateTender(tender);isoDate(asOf);ensure(CUR.includes(currency),'unsupported_currency');
  ensure(inputs && typeof inputs==='object','missing_cost_inputs');
  ensure(Array.isArray(tender.boq) && tender.boq.length<=5000,'missing_boq');
  ensure(Array.isArray(prices),'invalid_prices');
  const rates=Array.isArray(inputs.exchange_rates)?inputs.exchange_rates:[];
  const selected=inputs.selected_price_ids??{};
  const audit=[];const flags=[];const missing=[];const lines=[];
  const sourceEvidence=[evidence(tender,'tender_boq')];
  if(tender.provenance.validation_status==='synthetic')
    flags.push({code:'synthetic_test_tender_not_quotable'});
  let materialTotal=0n;
  for(const item of tender.boq) {
    id(item.id,'boq_id');id(item.item_id,'material_item_id');
    ensure(UNITS[item.unit],'unsupported_unit');
    const q=decimal(item.quantity,'quantity');
    ensure(q>0n,'invalid_quantity');
    const candidates=prices.filter(p=>p.item_id===item.item_id && p.spec===item.spec &&
      (p.provenance.validation_status==='verified' || p.provenance.validation_status==='synthetic'));
    candidates.forEach(validatePrice);
    const chosenId=selected[item.id];
    if(candidates.length>1 && !chosenId) flags.push({code:'conflicting_or_multiple_price_sources',item_id:item.id});
    if(!chosenId) {
      missing.push(`selected_price:${item.id}`);
      lines.push({id:item.id,status:'price_selection_required',candidate_prices:comparePrices(candidates,asOf)});
      continue;
    }
    const p=candidates.find(x=>x.id===chosenId);
    if(!p) {
      missing.push(`invalid_or_unverified_price:${item.id}`);
      lines.push({id:item.id,status:'missing_verified_price'});
      continue;
    }
    try {
      const price=decimal(p.unit_price,'unit_price');
      ensure(price>=0n,'negative_price');
      const qInPriceUnit=convertUnits(item.quantity,item.unit,p.unit);
      let lineValue=multiply(qInPriceUnit,price);
      lineValue=convertCurrency(lineValue,p.currency,currency,
        rates.find(r=>r.from===p.currency&&r.to===currency),asOf,audit);
      const rounded=roundPlaces(lineValue,CURRENCY_PLACES[currency]);
      materialTotal+=rounded;
      sourceEvidence.push(evidence(p,`price_for:${item.id}`));
      if(p.provenance.validation_status==='synthetic') flags.push({code:'synthetic_price_not_market_verified',price_id:p.id});
      audit.push({step:'material_line',boq_id:item.id,quantity:item.quantity,unit:item.unit,
        converted_quantity:format(qInPriceUnit),price_id:p.id,price:p.unit_price,
        price_unit:p.unit,price_currency:p.currency,rounded_total:money(rounded,currency)});
      if(p.observation_date<asOf)flags.push({code:'historical_price_revalidation_needed',price_id:p.id});
      lines.push({id:item.id,status:'priced',price_id:p.id,line_total:money(rounded,currency),
        source:p.provenance.source,price_type:p.price_type,observation_date:p.observation_date,
        validation_status:p.provenance.validation_status});
    } catch(e) {
      if(['missing_exchange_rate','unverified_exchange_rate','invalid_exchange_pair','exchange_rate_in_future'].includes(e.code)){
        missing.push(`${e.code}:${item.id}`);lines.push({id:item.id,status:'fx_required'});continue;
      }
      throw e;
    }
  }
  const labor=amountOrMissing(inputs.labor,'labor',currency,missing,audit,asOf,rates);
  const transport=amountOrMissing(inputs.transport,'transport',currency,missing,audit,asOf,rates);
  for(const k of ['overhead_percent','contingency_percent','profit_margin_percent'])
    if(inputs[k]===undefined||inputs[k]===null)missing.push(`missing_${k}`);
  const complete=missing.length===0;
  const result={tender_id:tender.id,as_of:asOf,currency,completeness:complete?'calculated_pending_review':'incomplete',
    lines,missing_inputs:uniq(missing),risk_flags:flags,audit_trail:audit,
    materials_subtotal:complete?money(materialTotal,currency):null,
    estimated_bid_total:null,breakdown:null,requires_management_review:true,
    evidence:sourceEvidence,can_submit:false,
    source_quality:flags.some(f=>f.code.startsWith('synthetic_'))?'synthetic_fixture_only':'mixed_review_required'};
  if(!complete)return result;
  const overheadPct=percent(inputs.overhead_percent,'overhead_percent');
  const contingencyPct=percent(inputs.contingency_percent,'contingency_percent');
  const marginPct=percent(inputs.profit_margin_percent,'profit_margin_percent');
  ensure(marginPct<HUNDRED,'invalid_profit_margin');
  const direct=materialTotal+labor+transport;
  const overhead=roundPlaces(multiply(direct,divide(overheadPct,HUNDRED)),CURRENCY_PLACES[currency]);
  const contingency=roundPlaces(multiply(direct+overhead,divide(contingencyPct,HUNDRED)),CURRENCY_PLACES[currency]);
  const cost=direct+overhead+contingency;
  const bid=roundPlaces(divide(cost,SCALE-divide(marginPct,decimal('100'))),CURRENCY_PLACES[currency]);
  const profit=bid-cost;
  Object.assign(result,{
    materials_subtotal:money(materialTotal,currency),
    estimated_bid_total:money(bid,currency),
    breakdown:{material:money(materialTotal,currency),labor:money(labor,currency),
      transport:money(transport,currency),direct:money(direct,currency),
      overhead:money(overhead,currency),contingency:money(contingency,currency),
      cost:money(cost,currency),profit:money(profit,currency)},
  });
  audit.push({step:'pricing_policy',overhead_percent:inputs.overhead_percent,
    contingency_percent:inputs.contingency_percent,profit_margin_percent:inputs.profit_margin_percent,
    margin_basis:'profit / bid',bid_total:money(bid,currency)});
  return result;
}
