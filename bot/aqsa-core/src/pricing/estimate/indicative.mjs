/**
 * Plan P: non-authoritative, internal price discovery + indicative landed cost.
 * No network access. Inputs come from P3 approved connectors and explicitly
 * supplied FX / landing records. NEVER feeds a bid target back into unit cost.
 * This is NOT a price decision and is not eligible for automatic approval.
 */
import {ensure, isoDate, plain, id} from '../../shared.mjs';
import {decimal, add, multiply, divide, roundPlaces, format, HUNDRED} from '../../costing/decimal.mjs';
import {matchTechnical} from './match.mjs';
import {assertNotLegacyMarketEvidence} from '../legacy/guard.mjs';

const money=x=>format(roundPlaces(x,0),0);
const num=(x,field,zero=false)=>{
  const v=decimal(x,field);
  ensure(zero?v>=0n:v>0n,'invalid_'+field);
  return v;
};
const ageDays=(from,to)=>
  Math.floor((Date.parse(to+'T00:00:00Z')-Date.parse(from+'T00:00:00Z'))/86400000);
const dateOk=(v,asOf,maxDays)=>{
  try {isoDate(v);const n=ageDays(v,asOf);return n>=0&&n<=maxDays;}catch{return false;}
};
const uniq=arr=>[...new Set(arr)];
const median=values=>{
  const a=[...values].sort((x,y)=>x<y?-1:x>y?1:0);
  return a.length%2?a[(a.length-1)/2]:divide(add(a[a.length/2-1],a[a.length/2]),decimal('2'));
};
const requiredRoles=['freight','insurance','customs','inland_transport'];

function rateFor(currency,fxRates,asOf) {
  if(currency==='IQD')return {rate:decimal('1'),ids:[],reasons:[]};
  const valid=fxRates.filter(r=>r?.from===currency && r.to==='IQD' &&
    typeof r.source_id==='string'&&r.source_id.trim() &&
    dateOk(r.as_of,asOf,30) && dateOk(r.observed_at,asOf,30) &&
    ['verified','unverified','estimated'].includes(r.status) &&
    (()=>{try{return num(r.rate,'fx_rate')>0n;}catch{return false;}})());
  if(!valid.length)return {rate:null,ids:[],reasons:['fx_rate_missing_or_stale']};
  const latest=valid.reduce((v,r)=>r.as_of>v?r.as_of:v,valid[0].as_of);
  const selected=valid.filter(r=>r.as_of===latest);
  if(new Set(selected.map(r=>r.rate)).size>1)
    return {rate:null,ids:[],reasons:['fx_rate_conflict']};
  return {rate:num(selected[0].rate,'fx_rate'),ids:uniq(selected.map(r=>r.source_id)),
    reasons:selected.some(r=>r.status!=='verified')?['fx_rate_unverified']:[]};
}
function toIqd(value,currency,fxRates,asOf){
  const fx=rateFor(currency,fxRates,asOf);
  return {value:fx.rate===null?null:multiply(num(value,'price_amount',true),fx.rate),
    source_ids:fx.ids,reason_codes:fx.reasons};
}
/**
 * EXW cost per BOQ pricing unit; component amounts MUST also be per unit.
 * Both estimates and sourced costs are allowed here, but never promoted to a
 * reviewed or verified market price. A missing component remains UNKNOWN.
 */
export function indicativeLandedIqd(obs,{landing,fxRates=[],asOf}={}){
  isoDate(asOf,'as_of');
  const reasons=[],sourceIds=[];
  if(obs?.quote_basis!=='EXW')return {value:null,reason_codes:['quote_basis_not_exw']};
  if(!plain(landing)||landing.component_basis!=='per_pricing_unit' ||
    !Array.isArray(landing.components))
    return {value:null,reason_codes:['landed_cost_components_missing']};
  if(landing.components.length!==requiredRoles.length ||
    requiredRoles.some(role=>landing.components.filter(c=>c?.role===role).length!==1))
    return {value:null,reason_codes:['landed_cost_components_missing_or_duplicate']};
  const base=toIqd(obs.amount,obs.currency,fxRates,asOf);
  if(base.value===null)return {value:null,reason_codes:base.reason_codes};
  let total=base.value;
  sourceIds.push(obs.source_id,...base.source_ids);
  reasons.push(...base.reason_codes);
  for(const c of landing.components){
    if(typeof c.source_id!=='string'||!c.source_id.trim() ||
      !dateOk(c.observed_at,asOf,365) ||
      !['IQD',obs.currency].includes(c.currency) ||
      !['verified','estimated','unverified'].includes(c.status))
      return {value:null,reason_codes:['landing_component_source_or_date_missing']};
    let zeroAmount;
    try {zeroAmount=num(c.amount,'landing_component_amount',true)===0n;}
    catch{return {value:null,reason_codes:['invalid_landing_component_amount']};}
    if(zeroAmount && !(typeof c.zero_reason==='string'&&c.zero_reason.trim()))
      return {value:null,reason_codes:['undocumented_zero_landing']};
    let cost;
    try {cost=toIqd(c.amount,c.currency,fxRates,asOf);}
    catch{return {value:null,reason_codes:['invalid_landing_component_amount']};}
    if(cost.value===null)return {value:null,reason_codes:cost.reason_codes};
    total=add(total,cost.value);
    sourceIds.push(c.source_id,...cost.source_ids);
    if(c.status!=='verified')reasons.push('landed_component_unverified');
  }
  return {value:total,reason_codes:uniq(reasons),source_ids:uniq(sourceIds)};
}
function normalizedForMatch(obs){
  return {class:obs.source_class,spec:obs.source_spec,brand:obs.source_brand,
    model:obs.source_model,size:obs.source_size,price_unit:obs.price_unit,
    scope_type:obs.source_scope_type,geography:obs.geography,currency:obs.currency};
}
function empty(item,reasons=[],rejected=[]){
  return {kind:'suhail_indicative_unit_price',boq_id:item.boq_id,
    price_unit:item.unit,low_iqd:null,point_iqd:null,high_iqd:null,
    confidence_level:'missing',review_status:'insufficient_evidence',
    range_basis:'observed_quote_spread_only',
    evidence:[],rejected_observations:rejected,reason_codes:uniq(reasons),
    missing_costs:uniq(rejected.flatMap(x=>x.reason_codes.filter(c=>
      c.includes('landing')||c.includes('landed')||c.includes('fx_rate')))),
    can_approve:false,can_submit:false};
}
/**
 * Conversion boundary P3 -> indicative P4. The raw search status ALWAYS remains
 * "draft". An API URL is provenance, not proof of a verified sale or quote.
 * Prices without matching specs/units/landed assumptions are never averaged.
 */
export function estimateIndicativeItem({item,searchResult,fxRates=[],landedCosts={},asOf}={}){
  ensure(plain(item),'invalid_pricing_item');
  id(item.boq_id,'boq_id');
  ensure(['electrical','construction'].includes(item.class) && item.unit &&
    typeof item.spec==='string'&&item.spec.trim(),'incomplete_pricing_item');
  isoDate(asOf,'as_of');
  ensure(plain(searchResult)&&searchResult.kind==='suhail_price_search_result' &&
    searchResult.boq_id===item.boq_id && Array.isArray(searchResult.observations),
    'invalid_search_result');
  ensure(Array.isArray(fxRates)&&plain(landedCosts),'invalid_cost_inputs');
  const candidates=[],rejected=[],reasons=[];
  for(const obs of searchResult.observations){
    const idValue=obs?.id??null,fail=[];
    try {assertNotLegacyMarketEvidence(obs);}catch {fail.push('legacy_price_not_market_evidence');}
    if(obs?.status!=='draft')fail.push('search_candidate_not_draft');
    if(obs?.source_synthetic===true)fail.push('synthetic_price_not_market');
    if(obs?.availability==='unavailable')fail.push('price_unavailable');
    if(!dateOk(obs?.observed_at?.slice(0,10),asOf,365))fail.push('observed_price_expired_or_future');
    if(obs?.source_region==='international' && !obs?.source_url)
      fail.push('foreign_source_url_missing');
    const matched=matchTechnical(item,normalizedForMatch(obs??{}));
    fail.push(...matched.reason_codes);
    if(obs?.condition_flags?.some(f=>['stale_cache','conflicting_source_version',
      'price_unavailable'].includes(f)))fail.push('unreliable_search_record');
    if(!['supplier_quote','catalog_price','documented_invoice','owner_reference',
      'market_reference'].includes(obs?.offer_type))fail.push('price_kind_unidentified');
    if(fail.length){rejected.push({id:idValue,reason_codes:uniq(fail)});continue;}
    let evaluated;
    try {
      if(obs.source_region==='international'){
        evaluated=indicativeLandedIqd(obs,{landing:landedCosts[obs.id],fxRates,asOf});
      }else if(obs.currency==='IQD'){
        evaluated={value:num(obs.amount,'unit_price'),source_ids:[obs.source_id],reason_codes:[]};
      }else {
        evaluated={value:null,reason_codes:['local_fx_conversion_requires_review']};
      }
    } catch {
      evaluated={value:null,reason_codes:['invalid_documented_price_data']};
    }
    if(evaluated.value===null){
      rejected.push({id:idValue,reason_codes:evaluated.reason_codes});continue;
    }
    candidates.push({id:obs.id,source_id:obs.source_id,version:obs.version,
      amount:evaluated.value,source_url:obs.source_url??null,
      observed_at:obs.observed_at,availability:obs.availability,
      offer_type:obs.offer_type,source_region:obs.source_region,
      currency:obs.currency,price_unit:obs.price_unit,
      source_ids:uniq([obs.source_id,...(evaluated.source_ids??[])]),
      warnings:uniq([...evaluated.reason_codes,
        ...(obs.is_estimate?['reference_not_verified']:[]),
        ...(obs.condition_flags??[])]),
    });
  }
  if(!candidates.length)return empty(item,uniq(['no_matched_priced_evidence',
    ...rejected.flatMap(x=>x.reason_codes)]),rejected);
  // Avoid giving a single supplier/version multiple votes in the median.
  const seen=new Set(),unique=[];
  for(const c of candidates) {
    const key=`${c.source_id}\0${c.version}`;
    if(seen.has(key)){rejected.push({id:c.id,reason_codes:['duplicate_source_version']});continue;}
    seen.add(key);unique.push(c);
  }
  const vals=unique.map(c=>c.amount);
  const midpoint=median(vals);
  const outliers=unique.filter(c=>c.amount>=midpoint*2n ||
    c.amount*2n<=midpoint).map(c=>c.id);
  const reason_codes=uniq(['requires_source_review','indicative_only',
    ...(unique.length<2?['single_source']:[]),
    ...(outliers.length?['outlier_review']:[]),
    ...unique.flatMap(x=>x.warnings)]);
  return {kind:'suhail_indicative_unit_price',boq_id:item.boq_id,
    price_unit:item.unit,low_iqd:money(vals.reduce((a,b)=>a<b?a:b)),
    point_iqd:money(midpoint),high_iqd:money(vals.reduce((a,b)=>a>b?a:b)),
    confidence_level:'low_confidence',review_status:'requires_review',
    range_basis:unique.length===1?'single_quote_no_uncertainty_band':'observed_quote_spread_only',
    evidence:unique.map(({amount,...c})=>({...c,landed_unit_iqd:money(amount)})),
    outlier_evidence_ids:outliers,rejected_observations:rejected,reason_codes,
    missing_costs:uniq(rejected.flatMap(x=>x.reason_codes.filter(c=>
      c.includes('landing')||c.includes('landed')||c.includes('fx_rate')))),
    can_approve:false,can_submit:false};
}

/**
 * A conservative price/cost scenario PREVIEW for internal comparison only.
 * Missing BOQ, policy, landed, overhead, or margin is never treated as zero.
 * All amounts are supplied as decimal strings, not derived from tender totals.
 */
export function summarizeIndicativeTender({
  items,estimatesByBoq,requiredCostCategories,extraCosts=[],marginAssumption=null,
  asOf
}={}){
  isoDate(asOf,'as_of');
  ensure(Array.isArray(items)&&items.length>0&&items.length<=5000 &&
    plain(estimatesByBoq)&&Array.isArray(extraCosts)&&
    Array.isArray(requiredCostCategories),'invalid_tender_preview');
  const missing=[],reasons=[],rows=[],lowCosts=[],pointCosts=[],highCosts=[];
  const priceById=new Set();
  for(const item of items) {
    id(item.boq_id,'boq_id');
    ensure(!['__proto__','constructor','prototype'].includes(item.boq_id),
      'unsafe_boq_id');
    ensure(!priceById.has(item.boq_id),'duplicate_boq_id');priceById.add(item.boq_id);
    const est=Object.hasOwn(estimatesByBoq,item.boq_id)?
      estimatesByBoq[item.boq_id]:null;
    const ready=est?.kind==='suhail_indicative_unit_price' &&
      est.boq_id===item.boq_id && est.point_iqd!==null &&
      est.price_unit===item.unit;
    if(!ready){missing.push(item.boq_id);rows.push({boq_id:item.boq_id,
      status:'missing',cost_iqd:null});continue;}
    const q=num(item.quantity,'boq_quantity');
    const values=[est.low_iqd,est.point_iqd,est.high_iqd].map(x=>num(x,'unit_iqd'));
    ensure(values[0]<=values[1]&&values[1]<=values[2],'invalid_price_range');
    const costs=values.map(v=>multiply(v,q));
    lowCosts.push(costs[0]);pointCosts.push(costs[1]);highCosts.push(costs[2]);
    rows.push({boq_id:item.boq_id,status:'indicative_only',quantity:item.quantity,
      unit:item.unit,unit_point_iqd:est.point_iqd,line_point_iqd:money(costs[1]),
      confidence_level:est.confidence_level});
  }
  const policy=new Set();
  for(const cat of requiredCostCategories){
    id(cat,'required_cost_category');ensure(!policy.has(cat),'duplicate_cost_category');
    policy.add(cat);
  }
  if(!policy.size)reasons.push('required_cost_policy_missing');
  const knownCategories=new Set();
  for(const cost of extraCosts) {
    id(cost.category,'cost_category');
    ensure(!knownCategories.has(cost.category),'duplicate_extra_cost_category');
    knownCategories.add(cost.category);
    if(!policy.has(cost.category))reasons.push('extra_cost_not_in_policy');
    if(cost.overlaps_boq===true||cost.included_in_boq===true)
      reasons.push('cost_overlap_with_boq');
    if(!cost.source_id||!dateOk(cost.observed_at,asOf,365))
      reasons.push('extra_cost_source_missing_or_stale');
    if([cost.low_iqd,cost.point_iqd,cost.high_iqd].some(x=>x==null)){
      reasons.push('extra_cost_amount_missing');continue;
    }
    let x;
    try{x=[cost.low_iqd,cost.point_iqd,cost.high_iqd].map(v=>num(v,'extra_cost',true));}
    catch {reasons.push('invalid_extra_cost_amount');continue;}
    if(x[0]>x[1]||x[1]>x[2]){reasons.push('invalid_extra_cost_range');continue;}
    if(x[1]===0n && !(typeof cost.zero_reason==='string'&&cost.zero_reason.trim())) {
      reasons.push('undocumented_zero_extra_cost');continue;
    }
    lowCosts.push(x[0]);pointCosts.push(x[1]);highCosts.push(x[2]);
  }
  for(const cat of policy)if(!knownCategories.has(cat))missing.push(`cost:${cat}`);
  if(missing.length)reasons.push('incomplete_tender_costs');
  let margin=null;
  if(marginAssumption){
    ensure(plain(marginAssumption)&&['margin_on_sale','markup_on_cost'].includes(marginAssumption.mode) &&
      !!marginAssumption.authority_id,'invalid_margin_assumption');
    const rate=num(marginAssumption.rate_percent,'margin_rate',true);
    ensure(rate<=HUNDRED && !(rate===HUNDRED&&marginAssumption.mode==='margin_on_sale'),
      'invalid_margin_percent');
    margin={mode:marginAssumption.mode,rate,source_id:marginAssumption.authority_id,
      rate_percent:marginAssumption.rate_percent};
  }else reasons.push('margin_assumption_missing');
  const complete=!missing.length&&!reasons.some(x=>[
    'required_cost_policy_missing','extra_cost_not_in_policy','cost_overlap_with_boq',
    'extra_cost_source_missing_or_stale','extra_cost_amount_missing',
    'invalid_extra_cost_amount','invalid_extra_cost_range',
    'undocumented_zero_extra_cost'].includes(x));
  const totals=complete?[lowCosts,pointCosts,highCosts].map(xs=>
    xs.reduce((a,b)=>add(a,b),0n)):null;
  const scenarios=['optimistic','likely','conservative'].map((label,i)=>{
    if(!totals)return {scenario:label,cost_iqd:null,bid_iqd:null,profit_iqd:null};
    const cost=totals[i];
    if(!margin)return {scenario:label,cost_iqd:money(cost),bid_iqd:null,profit_iqd:null};
    const sale=margin.mode==='margin_on_sale'?
      divide(multiply(cost,HUNDRED),HUNDRED-margin.rate):
      add(cost,divide(multiply(cost,margin.rate),HUNDRED));
    const bid=roundPlaces(sale,0);
    return {scenario:label,cost_iqd:money(cost),bid_iqd:money(bid),
      profit_iqd:money(bid-cost)};
  });
  return {kind:'suhail_indicative_tender_preview',status:complete?
    'indicative_requires_human_review':'incomplete_unknown_costs',
    currency:'IQD',can_approve:false,can_submit:false,official_document_allowed:false,
    coverage:{priced_lines:rows.filter(r=>r.status==='indicative_only').length,
      total_lines:items.length,missing},
    rows,reason_codes:uniq(reasons),scenarios,
    known_subtotal_iqd:money(pointCosts.reduce((a,b)=>add(a,b),0n)),
    observed_spread_is_not_uncertainty_band:true};
}

/**
 * End-to-end P3 -> indicative P4 -> internal P6-style preview.
 * Bounded sequential lookup avoids surprising API bursts; each P3 connector
 * still applies its own permission, timeout and rate limits.
 * Absolutely no automatic approval or production side effects.
 */
export async function buildIndicativeTenderDraft({
  items,searchPrices,fxRates=[],landedCosts={},asOf,
  requiredCostCategories=[],extraCosts=[],marginAssumption=null,
}={}) {
  ensure(Array.isArray(items) && items.length>0 && items.length<=1000 &&
    typeof searchPrices==='function','invalid_indicative_draft_input');
  isoDate(asOf,'as_of');
  const priced=Object.create(null),candidates=[];
  for(const item of items){
    const result=await searchPrices(item);
    priced[item.boq_id]=estimateIndicativeItem({
      item,searchResult:result,fxRates,landedCosts,asOf,
    });
    candidates.push({boq_id:item.boq_id,source_calls:result.sources,
      matched_evidence:priced[item.boq_id].evidence.length,
      rejected_evidence:priced[item.boq_id].rejected_observations.length});
  }
  const summary=summarizeIndicativeTender({
    items,estimatesByBoq:priced,asOf,requiredCostCategories,extraCosts,
    marginAssumption,
  });
  return {kind:'suhail_indicative_tender_draft',status:summary.status,
    source_summary:candidates,item_estimates:{...priced},summary,
    approval_status:'never_automatically_approved',can_submit:false};
}
