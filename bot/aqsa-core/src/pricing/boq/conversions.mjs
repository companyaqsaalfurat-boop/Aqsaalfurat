/**
 * Explicit quantity/unit transformations only. No price generation.
 */
import {ensure, plain, id, isoInstant} from '../../shared.mjs';
import {decimal, format, multiply, divide} from '../../costing/decimal.mjs';
import {normalizeUnit, normalizeQuantity} from './index.mjs';

const positive=(v,field)=>{
  const number=decimal(normalizeQuantity(v),field);
  ensure(number>0n, `invalid_${field}`);
  return number;
};
/** T03: geometric reference conversion, m2 * cm / 100 -> m3. */
export function areaDepthToVolume({area,area_unit,depth,depth_unit}) {
  ensure(normalizeUnit(area_unit).normalized==='m2','area_must_be_m2');
  const dUnit=normalizeUnit(depth_unit).normalized;
  ensure(dUnit==='cm'||dUnit==='m','depth_must_be_cm_or_m');
  const a=positive(area,'area'), d=positive(depth,'depth');
  const metres=dUnit==='cm'?divide(d,decimal('100')):d;
  return {volume_m3:format(multiply(a,metres)).replace(/0+$/u,'').replace(/\.$/u,''),
    unit:'m3',purpose:'quantity_reference_only',price_iqd:null};
}
/** T04: a box is not a piece absent verifiable, dated contents evidence. */
export function convertPackageQuantity({quantity,from_unit,to_unit,pieces_per_box=null,evidence=null}) {
  const from=normalizeUnit(from_unit).normalized;
  const to=normalizeUnit(to_unit).normalized;
  ensure(from&&to,'unknown_package_unit');
  ensure(['box','piece'].includes(from) && ['box','piece'].includes(to),'unsupported_package_unit');
  if(from===to) return {quantity:normalizeQuantity(quantity),unit:to,evidence:null};
  ensure(plain(evidence) && typeof evidence.source_id==='string' &&
    typeof evidence.observed_at==='string','package_factor_evidence_required');
  id(evidence.source_id,'package_source_id');
  isoInstant(evidence.observed_at,'package_observed_at');
  const factor=positive(pieces_per_box,'pieces_per_box');
  ensure(factor%1_000_000_000n===0n,'noninteger_pieces_per_box');
  const value=positive(quantity,'quantity');
  if(from==='piece') ensure(value%factor===0n,'non_whole_package_quantity');
  return {quantity:format(from==='box'?multiply(value,factor):divide(value,factor))
    .replace(/0+$/u,'').replace(/\.$/u,''),
    unit:to,conversion_factor:format(factor,0),
    evidence:{source_id:evidence.source_id,observed_at:evidence.observed_at}};
}
