// P4: deliberately conservative, source-to-BOQ technical matching.
// No unit inference, product substitutions, or guessing a missing specification.
import {ensure} from '../../shared.mjs';
import {normalizeArabic} from '../../knowledge/iraqi.mjs';

export const normalized = value => normalizeArabic(typeof value === 'string' ? value : '');
const same = (a,b) => normalized(a) !== '' && normalized(a) === normalized(b);
const has = v => typeof v === 'string' && v.trim().length > 0;
export const FOREIGN_COUNTRIES = new Set(['china','turkey','germany','united states','india','iran','uae','الصين','تركيا','المانيا','الهند','ايران','الامارات']);
export function isForeignObservation(obs) {
  const g=normalized(obs.geography);
  return obs.currency !== 'IQD' || FOREIGN_COUNTRIES.has(g);
}

export function matchTechnical(item, obs) {
  ensure(item && typeof item === 'object' && !Array.isArray(item), 'invalid_pricing_item');
  ensure(obs && typeof obs === 'object' && !Array.isArray(obs), 'invalid_price_observation');
  const reasons=[];
  if(!['electrical','construction'].includes(item.class)) reasons.push('invalid_item_class');
  if(!same(item.class,obs.class)) reasons.push('class_mismatch');
  if(!same(item.spec,obs.spec)) reasons.push('specification_mismatch_or_missing');
  for(const field of ['brand','model','size']) {
    // An explicitly identified make, model or size may never match an unspecified counterpart.
    if(has(item[field]) || has(obs[field]))
      if(!same(item[field],obs[field])) reasons.push(`${field}_mismatch_or_missing`);
  }
  if(!same(item.unit,obs.price_unit)) reasons.push('unit_mismatch_or_unproven_conversion');
  if(!same(item.scope_type,obs.scope_type)) reasons.push('scope_mismatch_or_missing');
  if(!isForeignObservation(obs)) {
    if(!has(item.governorate)) reasons.push('project_governorate_missing');
    if(!has(obs.geography)) reasons.push('geography_missing');
    else if(has(item.governorate) && !same(item.governorate,obs.geography) &&
      !['iraq','العراق'].includes(normalized(obs.geography))) reasons.push('geography_mismatch');
  }
  return {matched:reasons.length===0,reason_codes:reasons,
    geographic_uncertainty:!isForeignObservation(obs) && has(item.governorate) &&
      ['iraq','العراق'].includes(normalized(obs.geography))};
}
