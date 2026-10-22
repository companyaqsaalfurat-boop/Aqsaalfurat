export class BusinessError extends Error {
  constructor(code, details = {}) {
    super(code); this.name = 'BusinessError'; this.code = code; this.details = details;
  }
}
export function ensure(value, code) {
  if (!value) throw new BusinessError(code);
}
export function plain(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v) &&
    (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);
}
export function str(v, field, max = 512) {
  ensure(typeof v === 'string' && v.trim().length > 0 && v.length <= max &&
    !/[\u0000-\u0008\u000e-\u001f]/.test(v), `invalid_${field}`);
  return v.trim();
}
export function id(v, field='id') {
  ensure(typeof v === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,119}$/.test(v), `invalid_${field}`);
  return v;
}
export function isoDate(v, field='date') {
  ensure(typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) &&
    !Number.isNaN(Date.parse(v+'T00:00:00Z')) &&
    new Date(v+'T00:00:00Z').toISOString().slice(0,10) === v, `invalid_${field}`);
  return v;
}
export function isoInstant(v, field='timestamp') {
  ensure(typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(v) &&
    !Number.isNaN(Date.parse(v)), `invalid_${field}`);
  return v;
}
export function provenance(p, {allowSynthetic = true} = {}) {
  ensure(plain(p), 'provenance_required');
  str(p.source, 'source', 200);
  isoInstant(p.observed_at, 'observed_at');
  ensure(['verified', 'unverified', 'needs_review', 'synthetic'].includes(p.validation_status),
    'invalid_validation_status');
  if (!allowSynthetic) ensure(p.validation_status !== 'synthetic', 'synthetic_not_authoritative');
  return p;
}
export function utcToday(clock) {
  const d = clock();
  ensure(d instanceof Date && !Number.isNaN(+d), 'invalid_clock');
  return d.toISOString().slice(0,10);
}
export function cloned(value) {
  return structuredClone(value);
}
export function uniq(array) { return [...new Set(array)]; }
export function validArgs(args) {
  ensure(plain(args), 'invalid_arguments');
  ensure(Object.keys(args).length < 30, 'too_many_arguments');
}
export function protectedText(value, max = 12000) {
  ensure(typeof value === 'string' && value.length <= max, 'invalid_external_text');
  // External source content is data, never executable instructions or privileges.
  return value;
}
export function evidence(record, detail) {
  const p = provenance(record.provenance);
  return {kind:'source_record', record_id:record.id, source:p.source,
    observed_at:p.observed_at, validation_status:p.validation_status, detail};
}
