// P4: either a sourced, installed unit rate OR independently priced non-overlapping components.
import {amountValue, documentedAt} from './landed.mjs';
import {add} from '../../costing/decimal.mjs';

const ROLES=['materials','labor','equipment','transport'];
export function constructionCost(observation,asOf) {
  if(observation.price_kind==='execution_unit_rate' || observation.price_kind==='installed_unit_rate') {
    if(Array.isArray(observation.components) && observation.components.length)
      return {value:null,reason_codes:['integrated_rate_component_double_count_risk']};
    if(observation.currency!=='IQD')
      return {value:null,reason_codes:['foreign_construction_execution_rate_not_local']};
    return {value:amountValue(observation.amount),reason_codes:[]};
  }
  if(observation.price_kind!=='component_breakdown')
    return {value:null,reason_codes:['construction_requires_installed_rate_or_components']};
  const components=observation.components;
  if(!Array.isArray(components)||components.length!==ROLES.length ||
    ROLES.some(x=>components.filter(c=>c?.role===x).length!==1))
    return {value:null,reason_codes:['construction_components_missing_or_duplicate']};
  const included=new Set(); let total=0n;
  for(const component of components) {
    if(!documentedAt(component,asOf,'construction')||component.currency!=='IQD'||
      !Array.isArray(component.inclusions)||!component.inclusions.length)
      return {value:null,reason_codes:['construction_component_evidence_missing']};
    // Require explicit mutually exclusive scope per category; free-form inclusion
    // descriptions can hide transportation inside equipment or materials.
    if(component.inclusions.length!==1 || component.inclusions[0]!==component.role)
      return {value:null,reason_codes:['construction_component_overlap_or_ambiguous_scope']};
    for(const token of component.inclusions) {
      if(included.has(token))return {value:null,reason_codes:['construction_component_overlap']};
      included.add(token);
    }
    // A contractor may document an inapplicable component as zero, but not silently omit it.
    if(component.amount==='0' && !(typeof component.zero_reason==='string'&&component.zero_reason.trim()))
      return {value:null,reason_codes:['undocumented_zero_construction_component']};
    total=add(total,amountValue(component.amount,'construction_component_amount',true));
  }
  return total>0n?{value:total,reason_codes:[]}:
    {value:null,reason_codes:['nonpositive_construction_cost']};
}
