// Plan P / Agent 04: isolated, evidence-first P6 calculator.
// This module is NOT mounted in the production router. No exchange-rate, cost
// category, price, overhead or margin assumptions are baked into this file.
import {ensure, id, isoDate, isoInstant, plain, str} from '../../shared.mjs';
import {decimal, format, multiply, divide, roundPlaces, HUNDRED} from '../../costing/decimal.mjs';

const CONFIDENCE = new Set(['verified','corroborated_estimate','low_confidence','missing','requires_review']);
const STATUSES = new Set(['draft','insufficient_evidence','priced_pending_review','approved_for_internal_use']);
const MAX_LINES=5000, MAX_EXTRA=100;
const asString=(v,field)=>str(v,field,240);
const val=(v,field)=>decimal(v,field);
const money=v=>format(roundPlaces(v,0),0);
const unique=a=>new Set(a).size===a.length;
const add=(xs)=>xs.reduce((a,v)=>a+v,0n);
const fixId=(x,field)=>id(x,field);
function checkIdArray(xs,field){
  ensure(Array.isArray(xs)&&xs.length>0&&xs.length<=50&&xs.every(x=>typeof x==='string'),'invalid_'+field);
  xs.forEach(x=>fixId(x,field)); ensure(unique(xs),'duplicate_'+field);
}
function checkMoneyRange(low,point,high,field){
  const amounts=[low,point,high];
  if(amounts.some(v=>v===undefined||v===null||v==='')) return null;
  const parsed=amounts.map((v,i)=>val(v,field+'_'+i));
  ensure(parsed.every(v=>v>=0n)&&parsed[0]<=parsed[1]&&parsed[1]<=parsed[2], 'invalid_'+field+'_range');
  return parsed;
}
function checkEvidence(evidence){
  ensure(Array.isArray(evidence)&&evidence.length<=10000,'invalid_evidence_registry');
  const map=new Map();
  for(const e of evidence){
    ensure(plain(e),'invalid_evidence');
    fixId(e.id,'evidence_id');
    ensure(!map.has(e.id),'duplicate_evidence_id');
    asString(e.source_id,'source_id');
    isoDate(e.observed_at,'observed_at');
    ensure(['verified','corroborated_estimate','low_confidence','requires_review','synthetic'].includes(e.status),'invalid_evidence_status');
    map.set(e.id,e);
  }
  return map;
}
function assessEvidence(ids,evidence,asOf){
  let synthetic=false, weakened=false;
  for(const i of ids) {
    const e=evidence.get(i);ensure(e,'unresolved_evidence_id');
    ensure(e.observed_at<=asOf,'future_evidence_not_allowed');
    if(e.status==='synthetic') synthetic=true;
    if(!['verified','corroborated_estimate','synthetic'].includes(e.status)) weakened=true;
  }
  return {synthetic,weakened};
}
function describeLine(raw,evidence,asOf,risks){
  ensure(plain(raw),'invalid_pricing_line');
  const boq_id=fixId(raw.boq_id,'boq_id');
  const original_description=asString(raw.original_description,'original_description');
  const unit=asString(raw.unit,'unit');
  const quantity=val(raw.quantity,'quantity');
  ensure(quantity>0n,'invalid_quantity');
  ensure(['electrical','construction'].includes(raw.class),'invalid_item_class');
  const d=raw.price_decision??null;
  const sourcePage=raw.evidence_page;
  const metadataComplete=Number.isInteger(sourcePage)&&sourcePage>0 &&
    typeof raw.governorate==='string'&&!!raw.governorate.trim() &&
    typeof raw.scope_type==='string'&&!!raw.scope_type.trim() &&
    typeof raw.spec==='string'&&!!raw.spec.trim();
  if(!metadataComplete)risks.push({code:'boq_traceability_fields_missing',boq_id,severity:'blocking'});
  const row={boq_id,original_description,normalized_description:raw.normalized_description??null,
    spec:raw.spec??null,brand:raw.brand??null,model:raw.model??null,size:raw.size??null,
    unit,quantity:raw.quantity,
    evidence_page:sourcePage??null,governorate:raw.governorate??null,scope_type:raw.scope_type??null,
    class:raw.class,selected_evidence_ids:[],confidence_level:'missing',
    unit_price_low_iqd:null,unit_price_point_iqd:null,unit_price_high_iqd:null,
    quantity_in_price_unit:null,line_low_iqd:null,line_point_iqd:null,line_high_iqd:null,
    status:'missing'};
  if(!d){
    risks.push({code:'missing_price_decision',boq_id,severity:'blocking'});
    return {row,amounts:null,synthetic:false,blocked:true};
  }
  ensure(plain(d),'invalid_price_decision');
  ensure(CONFIDENCE.has(d.confidence_level),'invalid_confidence_level');
  row.confidence_level=d.confidence_level;
  const selected=d.selected_evidence_ids??[];
  if(selected.length){checkIdArray(selected,'selected_evidence_ids');row.selected_evidence_ids=[...selected];}
  const range=checkMoneyRange(d.low_iqd,d.point_iqd,d.high_iqd,'unit_price_iqd');
  const hasSource=selected.length>0;
  const sources=hasSource?assessEvidence(selected,evidence,asOf):{synthetic:false,weakened:false};
  const priceUnit=d.price_unit??unit;
  asString(priceUnit,'price_unit');
  let q=quantity;
  if(priceUnit!==unit){
    const n=d.normalization;
    if(!plain(n)||n.from_unit!==unit||n.to_unit!==priceUnit||!n.factor||!n.evidence_id){
      risks.push({code:'unit_conversion_not_evidenced',boq_id,severity:'blocking'});
      return {row,amounts:null,synthetic:sources.synthetic,blocked:true};
    }
    fixId(n.evidence_id,'normalization_evidence_id');
    const conversionSource=assessEvidence([n.evidence_id],evidence,asOf);
    const factor=val(n.factor,'conversion_factor');
    ensure(factor>0n,'invalid_conversion_factor');
    q=multiply(quantity,factor);
    if(conversionSource.synthetic) sources.synthetic=true;
    if(conversionSource.weakened) sources.weakened=true;
    row.normalization={from_unit:unit,to_unit:priceUnit,factor:n.factor,evidence_id:n.evidence_id};
  }
  row.price_unit=priceUnit;
  row.quantity_in_price_unit=format(q);
  // Require documentary evidence + accepted confidence for all three scenarios.
  const eligible=!!range && hasSource && !sources.synthetic && !sources.weakened &&
    ['verified','corroborated_estimate'].includes(d.confidence_level);
  // Synthetic test data can be calculated for arithmetic testing, NEVER approved.
  const syntheticOnly=!!range && hasSource && sources.synthetic &&
    ['verified','corroborated_estimate'].includes(d.confidence_level) && !sources.weakened;
  if(!eligible&&!syntheticOnly){
    risks.push({code:!range?'incomplete_unit_price_range':!hasSource?'price_evidence_missing':'price_needs_review',boq_id,severity:'blocking'});
    return {row,amounts:null,synthetic:sources.synthetic,blocked:true};
  }
  const totals=range.map(v=>roundPlaces(multiply(q,v),0));
  row.unit_price_low_iqd=d.low_iqd;row.unit_price_point_iqd=d.point_iqd;row.unit_price_high_iqd=d.high_iqd;
  row.line_low_iqd=money(totals[0]);row.line_point_iqd=money(totals[1]);row.line_high_iqd=money(totals[2]);
  row.status=sources.synthetic?'synthetic_preview':'priced_pending_review';
  if(sources.synthetic) risks.push({code:'synthetic_price_not_market_verified',boq_id,severity:'blocking'});
  return {row,amounts:totals,synthetic:sources.synthetic,blocked:false};
}
function readCost(item,policyCategories,evidence,asOf,risks){
  ensure(plain(item),'invalid_extra_cost');
  fixId(item.id,'cost_id');
  ensure(policyCategories.has(item.category),'unauthorized_cost_category');
  const selected=item.evidence_ids??[];
  if(selected.length) checkIdArray(selected,'cost_evidence_ids');
  const sources=selected.length?assessEvidence(selected,evidence,asOf):{synthetic:false,weakened:false};
  const range=checkMoneyRange(item.low_iqd,item.point_iqd,item.high_iqd,'extra_cost_iqd');
  const eligible=!!range&&selected.length>0&&!sources.weakened;
  const row={id:item.id,category:item.category,evidence_ids:[...selected],
    low_iqd:range?money(range[0]):null,point_iqd:range?money(range[1]):null,
    high_iqd:range?money(range[2]):null,status:eligible?(sources.synthetic?'synthetic_preview':'priced_pending_review'):'missing'};
  if(!eligible)risks.push({code:'missing_extra_cost_evidence_or_range',category:item.category,severity:'blocking'});
  if(sources.synthetic)risks.push({code:'synthetic_cost_not_market_verified',category:item.category,severity:'blocking'});
  return {row,amounts:eligible?range.map(v=>roundPlaces(v,0)):null,synthetic:sources.synthetic,blocked:!eligible};
}
function validatePolicy(policy){
  ensure(plain(policy),'cost_policy_required');
  fixId(policy.version,'cost_policy_version');asString(policy.source_id,'cost_policy_source');
  ensure(Array.isArray(policy.categories)&&policy.categories.length>0&&policy.categories.length<=MAX_EXTRA,'cost_categories_not_configured');
  const out=new Map();
  for(const c of policy.categories){
    ensure(plain(c),'invalid_cost_category');
    fixId(c.id,'category_id');ensure(typeof c.required==='boolean','category_required_flag_missing');
    ensure(!out.has(c.id),'duplicate_cost_category');
    out.set(c.id,c);
  }
  return out;
}
function readMargin(margin_assumption){
  if(!margin_assumption)return null;
  ensure(plain(margin_assumption),'invalid_margin');
  ensure(['margin_on_sale','markup_on_cost'].includes(margin_assumption.mode),'invalid_margin_basis');
  const r=val(margin_assumption.rate_percent,'margin_rate_percent');
  ensure(r>=0n && r<=HUNDRED && !(r===HUNDRED&&margin_assumption.mode==='margin_on_sale'),'invalid_margin_rate');
  fixId(margin_assumption.authority_id,'margin_authority_id');
  return {mode:margin_assumption.mode,rate_percent:margin_assumption.rate_percent,rate:r,authority_id:margin_assumption.authority_id};
}
function priceScenario(cost,margin){
  // Both bases have different denominators; never confuse a 20% margin with
  // a 20% markup. Retain exact fixed-point math and round IQD only at the end.
  const sale=margin.mode==='margin_on_sale'
    ?divide(multiply(cost,HUNDRED),HUNDRED-margin.rate)
    :cost+divide(multiply(cost,margin.rate),HUNDRED);
  const roundedSale=roundPlaces(sale,0);
  return {cost_iqd:money(cost),bid_iqd:money(roundedSale),
    profit_iqd:money(roundedSale-cost),margin_basis:margin.mode,rate_percent:margin.rate_percent,
    actual_margin_on_sale_percent:roundedSale>0n?format(divide(roundedSale-cost,roundedSale)*100n,4):null,
    actual_markup_on_cost_percent:cost>0n?format(divide(roundedSale-cost,cost)*100n,4):null};
}
/**
 * Financial Result / Plan P P6.
 * All monetary inputs IQD as decimal strings. No forced reconciliation to tender target.
 * No final total if one impactful BOQ line or a required cost category is missing.
 */
export function priceFeasibility({
  tender_id,version,as_of,lines,evidence=[],extra_costs=[],policy,margin_assumption=null,
  synthetic=false
}){
  fixId(tender_id,'tender_id');fixId(version,'pricing_version');isoDate(as_of);
  ensure(Array.isArray(lines)&&lines.length>0&&lines.length<=MAX_LINES,'invalid_boq_lines');
  ensure(Array.isArray(extra_costs)&&extra_costs.length<=MAX_EXTRA,'invalid_extra_cost_list');
  ensure(typeof synthetic==='boolean','invalid_synthetic_flag');
  const registry=checkEvidence(evidence),categories=validatePolicy(policy),risks=[],audit=[];
  const results=lines.map(x=>describeLine(x,registry,as_of,risks));
  const ids=results.map(x=>x.row.boq_id);ensure(unique(ids),'duplicate_boq_id');
  const costs=extra_costs.map(x=>readCost(x,categories,registry,as_of,risks));
  ensure(unique(extra_costs.map(x=>x.id)),'duplicate_extra_cost_id');
  // Each required category must be supplied. Per-category split is not permitted
  // unless it is explicitly modeled as a single documented aggregate.
  ensure(unique(extra_costs.map(x=>x.category)),'duplicate_extra_cost_category');
  for(const [cat,c] of categories){
    if(c.required&&!extra_costs.some(x=>x.category===cat))
      risks.push({code:'missing_required_cost_category',category:cat,severity:'blocking'});
  }
  // Reject double-counted cost groups or costs already included in BOQ execution-unit prices.
  for(const x of extra_costs){
    if(x.included_in_boq===true||x.overlaps_boq===true)
      risks.push({code:'cost_overlap_with_boq',category:x.category,severity:'blocking'});
  }
  const margin=readMargin(margin_assumption);
  if(!margin)risks.push({code:'margin_not_authorized',severity:'blocking'});
  if(synthetic)risks.push({code:'synthetic_dataset_not_approvable',severity:'blocking'});
  const all=[...results,...costs];
  const blocked=results.some(x=>x.blocked)||costs.some(x=>x.blocked)||
    risks.some(x=>x.severity==='blocking'&&!x.code.startsWith('synthetic_'));
  const known=add(all.filter(x=>x.amounts).map(x=>x.amounts[1]));
  const coverage={priced_lines:results.filter(x=>x.amounts).length,total_lines:lines.length,
    priced_cost_categories:costs.filter(x=>x.amounts).length,required_cost_categories:[...categories.values()].filter(c=>c.required).length};
  const unknown_items=[...results.filter(x=>!x.amounts).map(x=>x.row.boq_id),
    ...risks.filter(x=>x.code==='missing_required_cost_category').map(x=>x.category)];
  const complete=!blocked;
  const syntheticData=synthetic||all.some(x=>x.synthetic);
  const scenarios=['optimistic','likely','conservative'].map((name,i)=>({
    scenario:name,status:complete?(syntheticData?'synthetic_preview':'calculated_pending_review'):'insufficient_evidence',
    ...(complete?priceScenario(add(all.map(x=>x.amounts[i])),margin):{
      cost_iqd:null,bid_iqd:null,profit_iqd:null,actual_margin_on_sale_percent:null,actual_markup_on_cost_percent:null})
  }));
  for(const x of results)
    audit.push({step:'boq_line',boq_id:x.row.boq_id,price_evidence_ids:x.row.selected_evidence_ids,
      quantity:x.row.quantity,quantity_in_price_unit:x.row.quantity_in_price_unit,computed_iqd:x.row.line_point_iqd});
  for(const x of costs)
    audit.push({step:'additional_cost',category:x.row.category,evidence_ids:x.row.evidence_ids,computed_iqd:x.row.point_iqd});
  audit.push({step:'policy',version:policy.version,source_id:policy.source_id,margin_authority_id:margin?.authority_id??null});
  const pricingBlocked=blocked||syntheticData;
  return {tender_id,version,as_of,currency:'IQD',
    lines:results.map(x=>x.row),additional_costs:costs.map(x=>x.row),coverage,
    known_cost_iqd:money(known),unknown_items,
    total_low_iqd:complete?money(add(all.map(x=>x.amounts[0]))):null,
    total_point_iqd:complete?money(add(all.map(x=>x.amounts[1]))):null,
    total_high_iqd:complete?money(add(all.map(x=>x.amounts[2]))):null,
    margin_assumption:margin?{mode:margin.mode,rate_percent:margin.rate_percent,authority_id:margin.authority_id}:null,
    bid_scenarios:scenarios,risks,audit,
    synthetic:syntheticData,release_status:pricingBlocked?'insufficient_evidence':'priced_pending_review',
    can_submit:false,official_document_allowed:false,review_history:[]};
}
export function isPriceEngineEnabled(env={}){
  return env?.SUHAIL_PRICE_ENGINE_ENABLED==='1';
}
// Must be called by a SERVER integration after authenticating the session and
// authorizing the company/tender scope. The browser role is not an authority.
export function reviewForInternalUse(result,{actor_id,role,server_authorized,action,reason,at,expected_version}){
  ensure(plain(result)&&STATUSES.has(result.release_status),'invalid_financial_result');
  fixId(actor_id,'actor_id');
  ensure(role==='owner'&&server_authorized===true,'owner_authorization_required');
  ensure(expected_version===result.version,'stale_pricing_version');
  isoInstant(at,'reviewed_at');str(reason,'review_reason',800);
  ensure(['approve_internal','return_to_draft'].includes(action),'invalid_review_action');
  if(action==='approve_internal'){
    ensure(result.release_status==='priced_pending_review'&&!result.synthetic &&
      !result.risks.some(x=>x.severity==='blocking')&&
      result.bid_scenarios.length===3&&result.bid_scenarios.every(x=>x.bid_iqd!==null),
      'approval_blocked_incomplete_evidence');
  }
  return {...result,
    release_status:action==='approve_internal'?'approved_for_internal_use':'draft',
    can_submit:false,official_document_allowed:false,
    review_history:[...(result.review_history??[]),{actor_id,action,reason,at,version:result.version}]};
}
export function requirePFeature(env){
  ensure(isPriceEngineEnabled(env),'price_engine_disabled');
}
