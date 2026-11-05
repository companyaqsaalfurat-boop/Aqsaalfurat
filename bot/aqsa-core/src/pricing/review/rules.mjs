// P5: deterministic (no model) checks; they never silently rewrite observed prices.
import {isoDate, ensure} from '../../shared.mjs';
import {amountValue} from '../estimate/landed.mjs';
import {matchTechnical,isForeignObservation} from '../estimate/match.mjs';
import {roundPlaces,format} from '../../costing/decimal.mjs';

export const median = values => {
  ensure(Array.isArray(values)&&values.length>0,'empty_price_median');
  const sorted=[...values].sort((a,b)=>a<b?-1:a>b?1:0);
  const m=Math.floor(sorted.length/2);
  return sorted.length%2 ? sorted[m] : (sorted[m-1]+sorted[m])/2n;
};
export function reviewPriceDistribution(candidates) {
  if(!candidates.length)return {median_value:null,outlier_evidence_ids:[],duplicate_evidence_ids:[]};
  // Caller passes only technically matched and usable candidate records.
  const unique=[];const seen=new Set();const seenIds=new Set();const duplicates=[];
  for(const c of candidates) {
    const key=`${c.source_id}\0${c.version}`;
    if(seen.has(key)||seenIds.has(c.id)){duplicates.push(c.id);continue;}
    seen.add(key);seenIds.add(c.id);unique.push(c);
  }
  if(!unique.length)return {median_value:null,outlier_evidence_ids:[],duplicate_evidence_ids:duplicates};
  const mid=median(unique.map(x=>x.value));
  const outliers=unique.filter(x=>x.value>=mid*2n || x.value*2n<=mid).map(x=>x.id);
  return {median_value:mid,outlier_evidence_ids:outliers,duplicate_evidence_ids:duplicates,unique};
}
export function validateObservationMetadata(observation,asOf) {
  isoDate(asOf,'as_of');
  const reason_codes=[];
  if(typeof observation?.id!=='string'||!observation.id.trim() ||
    typeof observation.source_id!=='string'||!observation.source_id.trim())
    reason_codes.push('source_identity_missing');
  if(!Number.isSafeInteger(observation?.version)||observation.version<1)
    reason_codes.push('source_version_missing');
  if(typeof observation?.is_estimate!=='boolean') reason_codes.push('estimate_marker_missing');
  if(observation?.is_estimate === true) reason_codes.push('model_or_unverified_estimate');
  if(!['verified','unverified','needs_review'].includes(observation?.status))
    reason_codes.push('not_authoritative_price_evidence');
  if(Array.isArray(observation?.condition_flags) &&
    observation.condition_flags.some(flag=>['recalled','used','damaged','obsolete',
      'for_reference_only','withdrawn'].includes(flag)))
    reason_codes.push('price_condition_not_comparable');
  const date=observation?.observed_at;
  try {
    isoDate(date,'observation_date');
    if(date>asOf)reason_codes.push('future_observation');
    else if((Date.parse(asOf+'T00:00:00Z')-Date.parse(date+'T00:00:00Z'))/86400000>180)
      reason_codes.push('stale_observation');
  } catch {reason_codes.push('observation_date_missing_or_invalid');}
  if(observation?.status==='verified') {
    try {isoDate(observation.reviewed_at,'review_date');if(observation.reviewed_at>asOf)
      reason_codes.push('future_review');}
    catch {reason_codes.push('verified_source_review_missing');}
    if(typeof observation.reviewed_at==='string' && date &&
      observation.reviewed_at<date)reason_codes.push('review_before_observation');
  }
  return {reason_codes,
    source_usable:!reason_codes.some(r=>['source_identity_missing','source_version_missing',
      'estimate_marker_missing','model_or_unverified_estimate','not_authoritative_price_evidence',
      'future_observation','observation_date_missing_or_invalid','future_review',
      'verified_source_review_missing','review_before_observation',
      'price_condition_not_comparable'].includes(r)),
    stale:reason_codes.includes('stale_observation')};
}

/**
 * Independently verifies source identity, exact technical match, duplicates, arithmetic
 * and outlier flags for local electrical IQD observations. Foreign/construction decisions
 * require a second trusted calculation at the integration boundary (never auto-approved).
 */
export function auditPricingDecision(decision,observationIndex,asOf,item) {
  isoDate(asOf,'as_of');
  const codes=[];
  const selected=decision?.selected_evidence_ids;
  if(!item || !['electrical','construction'].includes(item.class))
    codes.push('pricing_item_required_for_independent_audit');
  if(!Array.isArray(selected))return {valid:false,reason_codes:['selected_evidence_missing',...codes]};
  if(new Set(selected).size!==selected.length)codes.push('repeated_evidence_id');
  const unique=new Set();const local=[];
  for(const sourceId of selected) {
    const o=observationIndex[sourceId];
    if(!o){codes.push('evidence_not_found');continue;}
    if(sourceId!==o.id)codes.push('evidence_identity_mismatch');
    const key=`${o.source_id}\0${o.version}`;
    if(unique.has(key))codes.push('duplicate_source_version');
    unique.add(key);
    if(item && !matchTechnical(item,o).matched)codes.push('technical_mismatch');
    const check=validateObservationMetadata(o,asOf);
    codes.push(...check.reason_codes);
    if(o.currency==='IQD' && item?.class==='electrical' && !isForeignObservation(o)) {
      try{local.push({id:o.id,source_id:o.source_id,version:o.version,
        value:amountValue(o.amount)});}catch{codes.push('invalid_evidence_price');}
    } else codes.push('independent_landed_or_construction_recheck_required');
  }
  if(decision?.confidence_level==='verified')
    codes.push('automatic_verification_forbidden');
  if(decision?.review_status==='approved_for_internal_use')
    codes.push('approval_requires_authorized_integrator');
  if(selected.length && local.length===selected.length && !codes.some(x=>
    ['technical_mismatch','duplicate_source_version','invalid_evidence_price'].includes(x))) {
    const stats=reviewPriceDistribution(local);
    const observed=stats.unique;
    const min=observed.map(x=>x.value).reduce((a,b)=>a<b?a:b);
    const max=observed.map(x=>x.value).reduce((a,b)=>a>b?a:b);
    const calculated=[min,stats.median_value,max].map(x=>format(roundPlaces(x,0),0));
    const advertised=['low_iqd','point_iqd','high_iqd'].map(x=>decision[x]);
    if(calculated.some((v,i)=>v!==advertised[i]))codes.push('price_does_not_match_evidence');
    if(stats.outlier_evidence_ids.length && decision.review_status!=='requires_review')
      codes.push('outlier_review_required');
  } else if(selected.length===0 && decision?.point_iqd!==null)
    codes.push('price_without_evidence');
  return {valid:codes.length===0,reason_codes:[...new Set(codes)]};
}
