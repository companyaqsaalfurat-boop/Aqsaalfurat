// P4: explicit, traceable foreign landed cost. Missing import inputs mean unknown, not FX-only pricing.
import {ensure, isoDate} from '../../shared.mjs';
import {decimal, multiply, add} from '../../costing/decimal.mjs';

export const amountValue = (v,field='amount',allowZero=false) => {
  const n=decimal(v,field);
  ensure(allowZero ? n>=0n : n>0n, `invalid_${field}`);
  return n;
};
const days=(a,b)=>Math.floor((Date.parse(b+'T00:00:00Z')-Date.parse(a+'T00:00:00Z'))/86400000);
export function documentedAt(entry,asOf,prefix) {
  if(!entry || typeof entry!=='object' || Array.isArray(entry)) return false;
  if(typeof entry.source_id!=='string'||!entry.source_id.trim()) return false;
  try {isoDate(entry.observed_at,`${prefix}_observed_at`);return days(entry.observed_at,asOf)>=0;} catch{return false;}
}
const requiredRoles=['freight','insurance','customs','inland_transport'];

function fxFor(from,rates,asOf) {
  const valid=rates.filter(r=>r?.from===from&&r.to==='IQD'&&r.status==='verified'&&
    typeof r.source_id==='string'&&r.source_id.trim()&&
    (()=>{try {isoDate(r.as_of,'fx_as_of');return days(r.as_of,asOf)>=0&&days(r.as_of,asOf)<=30;}catch{return false;}})() &&
    documentedAt(r,asOf,'fx') && (()=>{try{return amountValue(r.rate,'fx_rate')>0n;}catch{return false;}})());
  if(!valid.length)return {rate:null,reason:'missing_documented_current_fx'};
  const latest=valid.reduce((current,x)=>x.as_of>current?x.as_of:current,valid[0].as_of);
  const sameDate=valid.filter(x=>x.as_of===latest);
  if(new Set(sameDate.map(x=>String(x.rate))).size>1)
    return {rate:null,reason:'conflicting_verified_fx_quotes'};
  return {rate:sameDate[0],reason:null};
}
function convert(amount,currency,fxRates,asOf) {
  if(currency==='IQD') return {value:amount,reason:null};
  const selected=fxFor(currency,fxRates,asOf);
  if(selected.reason)return {value:null,reason:selected.reason};
  return {value:multiply(amount,amountValue(selected.rate.rate,'fx_rate')),
    reason:null,fx_id:selected.rate.source_id};
}
export function foreignLandedIqd(observation,{landedCosts={},fxRates=[],asOf}) {
  isoDate(asOf,'as_of');
  // EXW means freight/insurance/customs/last-mile are not embedded in the quote.
  // Other trade bases need a different, explicitly deduplicated costing model.
  if(observation?.quote_basis!=='EXW')
    return {value:null,reason_codes:['foreign_quote_basis_not_documented_or_incompatible']};
  const quoteId=observation?.id??null;
  const landing=landedCosts[quoteId];
  if(!landing || !Array.isArray(landing.components))
    return {value:null,reason_codes:['landed_cost_components_missing']};
  if(landing.component_basis!=='per_pricing_unit')
    return {value:null,reason_codes:['landed_cost_unit_basis_missing']};
  const roles=landing.components.map(c=>c?.role);
  if(roles.length!==new Set(roles).size || !requiredRoles.every(x=>roles.includes(x)) ||
    roles.some(x=>!requiredRoles.includes(x)))
    return {value:null,reason_codes:['landed_cost_components_incomplete_or_duplicate']};
  const calibration=landing.local_calibration;
  if(!documentedAt(calibration,asOf,'calibration')||calibration.specification_match!=='exact'||
    calibration.status!=='verified'||typeof calibration.adjustment_iqd!=='string'||
    (()=>{try {isoDate(calibration.reviewed_at,'calibration_reviewed_at');
      return calibration.reviewed_at>=calibration.observed_at &&
        calibration.reviewed_at<=asOf;} catch{return false;}})()===false)
    return {value:null,reason_codes:['local_calibration_missing_or_unverified']};
  const reasons=[]; const fx_ids=[];
  const base=convert(amountValue(observation.amount),observation.currency,fxRates,asOf);
  if(base.reason) reasons.push(base.reason); else if(base.fx_id)fx_ids.push(base.fx_id);
  let result=base.value;
  for(const component of landing.components) {
    if(!documentedAt(component,asOf,'landing')) {
      reasons.push('landing_component_source_or_date_missing');continue;
    }
    if(!['IQD',observation.currency].includes(component.currency)) {
      reasons.push('landing_component_currency_unsupported');continue;
    }
    // Explicit zero is permitted ONLY when accompanied by documented reason.
    if(component.amount==='0' && !(typeof component.zero_reason==='string'&&component.zero_reason.trim())) {
      reasons.push('undocumented_zero_landed_component');continue;
    }
    const cost=convert(amountValue(component.amount,'component_amount',true),component.currency,fxRates,asOf);
    if(cost.reason) reasons.push(cost.reason);
    else if(cost.fx_id) fx_ids.push(cost.fx_id);
    if(result!==null && cost.value!==null)result=add(result,cost.value);
  }
  if(reasons.length)return {value:null,reason_codes:[...new Set(reasons)]};
  const adjustment=decimal(calibration.adjustment_iqd,'local_adjustment');
  result=add(result,adjustment);
  if(result<=0n)return {value:null,reason_codes:['nonpositive_calibrated_landed_cost']};
  return {value:result,reason_codes:[],fx_source_ids:[...new Set(fx_ids)],
    landing_component_source_ids:landing.components.map(x=>x.source_id),
    calibration_source_id:calibration.source_id};
}
