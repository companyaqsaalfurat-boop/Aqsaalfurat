import {BusinessError, ensure} from '../shared.mjs';

// 9 fractional places, fixed-point BigInt. No floating point in arithmetic.
const S=1_000_000_000n;
const MAX_DIGITS=18;
export function decimal(v, field='decimal') {
  if (typeof v === 'number') {
    ensure(Number.isSafeInteger(v), `unsafe_number_${field}`);
    v=String(v);
  }
  ensure(typeof v === 'string' && new RegExp(`^-?\\d{1,${MAX_DIGITS}}(?:\\.\\d{1,9})?$`).test(v),
    `invalid_${field}`);
  const neg=v[0]==='-'; const parts=(neg?v.slice(1):v).split('.');
  const r=BigInt(parts[0])*S + BigInt((parts[1]??'').padEnd(9,'0'));
  return neg?-r:r;
}
export function format(v, places=9) {
  ensure(Number.isInteger(places) && places>=0 && places<=9, 'invalid_scale');
  const neg=v<0n; if(neg) v=-v;
  const whole=(v/S).toString();
  const fract=(v%S).toString().padStart(9,'0').slice(0,places);
  return `${neg?'-':''}${whole}${places?'.'+fract:''}`;
}
export function roundDiv(a,b) {
  ensure(typeof a==='bigint' && typeof b==='bigint' && b>0n, 'invalid_divisor');
  return a>=0n?(a+b/2n)/b:-((-a+b/2n)/b);
}
export const add=(a,b)=>a+b;
export const multiply=(a,b)=>roundDiv(a*b,S);
export function divide(a,b) {
  ensure(b!==0n, 'divide_by_zero');
  const sign=b<0n?-1n:1n;
  return roundDiv(a*S*sign,b*sign);
}
export function roundPlaces(v, places) {
  ensure(Number.isInteger(places)&&places>=0&&places<=9,'invalid_rounding');
  const unit=10n**BigInt(9-places);
  return roundDiv(v,unit)*unit;
}
export function percent(p, field='percent') {
  const x=decimal(p,field);
  ensure(x>=0n && x<=100n*S,`invalid_${field}`);
  return x;
}
export const HUNDRED=100n*S;
export const SCALE=S;
