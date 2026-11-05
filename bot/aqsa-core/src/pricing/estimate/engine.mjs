// P4: evidence-only Iraqi IQD estimate, no target-bid back-solving.
// Monetary values are DECIMAL STRINGS; null always means unknown, never zero.
import {ensure, isoDate, BusinessError} from '../../shared.mjs';
import {roundPlaces,format} from '../../costing/decimal.mjs';
import {matchTechnical,isForeignObservation} from './match.mjs';
import {foreignLandedIqd,amountValue} from './landed.mjs';
import {constructionCost} from './construction.mjs';
import {reviewPriceDistribution,validateObservationMetadata} from '../review/rules.mjs';

const iqd = value => format(roundPlaces(value,0),0);
const result = (item,reason_codes=[],rejected=[]) => ({
  boq_id:item.boq_id,selected_evidence_ids:[],low_iqd:null,point_iqd:null,high_iqd:null,
  confidence_level:'missing',review_status:'insufficient_evidence',method:'source_matching',
  reason_codes:[...new Set(reason_codes)],reviewer_id:null,review_date:null,
  uncertainty_notes:[],calculator_version:'P4.1.0',rejected_observations:rejected,
  outlier_evidence_ids:[],
});
export function priceEstimate({item,observations=[],fxRates=[],landedCosts={},asOf}) {
  ensure(item && typeof item==='object' && typeof item.boq_id==='string' && item.boq_id.trim(),
    'invalid_boq_item');
  ensure(Array.isArray(observations),'invalid_price_observations');
  ensure(Array.isArray(fxRates),'invalid_fx_rates');
  isoDate(asOf,'as_of');
  const usable=[];const rejected=[];const pending=new Set();
  for(const obs of observations) {
    const match=matchTechnical(item,obs);
    if(!match.matched) {
      rejected.push({id:obs.id??null,reason_codes:match.reason_codes});continue;
    }
    const check=validateObservationMetadata(obs,asOf);
    if(!check.source_usable) {
      rejected.push({id:obs.id??null,reason_codes:check.reason_codes});continue;
    }
    // Commodity indicators and legacy price references are not unit-price offers.
    if(item.class==='electrical' && !['supplier_quote','documented_invoice',
      'documented_local_sale','catalog_price'].includes(obs.price_kind)) {
      rejected.push({id:obs.id??null,reason_codes:['incompatible_price_kind']});
      continue;
    }
    let evaluated;
    try {
      if(item.class==='construction') evaluated=constructionCost(obs,asOf);
      else if(isForeignObservation(obs))evaluated=foreignLandedIqd(obs,{landedCosts,fxRates,asOf});
      else if(obs.currency==='IQD')evaluated={value:amountValue(obs.amount),reason_codes:[]};
      else evaluated={value:null,reason_codes:['unsupported_currency']};
    } catch(error) {
      if(!(error instanceof BusinessError))throw error;
      // A malformed individual quote must not poison the remaining valid quotations.
      rejected.push({id:obs.id??null,reason_codes:['invalid_documented_price_data']});
      pending.add('invalid_documented_price_data');
      continue;
    }
    if(evaluated.value===null){
      rejected.push({id:obs.id??null,reason_codes:evaluated.reason_codes});
      for(const c of evaluated.reason_codes)pending.add(c);
      continue;
    }
    if(check.stale)pending.add('stale_observation');
    if(match.geographic_uncertainty)pending.add('geographic_uncertainty');
    if(obs.status!=='verified')pending.add('unverified_source');
    if(isForeignObservation(obs))pending.add('foreign_price_requires_local_review');
    usable.push({...obs,value:evaluated.value,landed_details:evaluated});
  }
  const audit=reviewPriceDistribution(usable);
  const res=result(item,[],rejected);
  if(audit.duplicate_evidence_ids.length) pending.add('duplicate_source_version');
  if(!audit.unique?.length) {
    res.reason_codes=[...new Set(['insufficient_matching_documented_evidence',...pending,
      ...rejected.flatMap(r=>r.reason_codes)])];
    return res;
  }
  const values=audit.unique.map(x=>x.value);
  const low=values.reduce((x,y)=>x<y?x:y);
  const high=values.reduce((x,y)=>x>y?x:y);
  res.selected_evidence_ids=audit.unique.map(x=>x.id);
  res.low_iqd=iqd(low);
  res.point_iqd=iqd(audit.median_value);
  res.high_iqd=iqd(high);
  res.outlier_evidence_ids=audit.outlier_evidence_ids;
  if(audit.outlier_evidence_ids.length) pending.add('outlier_review');
  if(audit.unique.length<2)pending.add('single_source');
  const independent=new Set(audit.unique.map(x=>x.source_id));
  if(independent.size<2)pending.add('independent_corroboration_missing');
  const verified=audit.unique.every(x=>x.status==='verified' && x.reviewed_at);
  res.confidence_level=verified&&independent.size>=2 && pending.size===0 ?
    'corroborated_estimate':'low_confidence';
  res.review_status=pending.has('outlier_review')||pending.has('stale_observation')||
    pending.has('foreign_price_requires_local_review')||pending.has('duplicate_source_version') ?
    'requires_review':'priced_pending_review';
  res.method=item.class==='construction'?'construction_executed_rate_or_components':
    audit.unique.some(isForeignObservation)?'documented_landed_cost':'matched_local_evidence';
  res.reason_codes=[...pending];
  res.uncertainty_notes=Array.from(new Set(rejected.flatMap(r=>r.reason_codes)));
  // Not even multiple reviewed source quotes can automatically mark a PRICE DECISION "verified".
  return res;
}
