// Pure Worker-compatible validation and deterministic intent hashing.
// No third-party dependencies or browser-embedded secrets.
export class GateError extends Error {
  constructor(code) {
    super(code);
    this.name = 'GateError';
    this.code = code;
  }
}

export const ACTIONS = Object.freeze([
  'mock_noop', 'finalize_document', 'print_document',
  'approve_tender_entry', 'send_communication', 'update_company_record'
]);

export function requireText(value, name, max = 120, pattern = /^[a-zA-Z0-9_:.@-]+$/) {
  if (typeof value !== 'string' || value.length < 1 || value.length > max || !pattern.test(value)) {
    throw new GateError(`invalid_${name}`);
  }
  return value;
}

function clean(value, depth = 0) {
  if (depth > 8) throw new GateError('payload_too_deep');
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || !Number.isSafeInteger(value)) throw new GateError('invalid_payload_number');
    return value;
  }
  if (Array.isArray(value)) {
    if (value.length > 256) throw new GateError('payload_too_large');
    return value.map((v) => clean(v, depth + 1));
  }
  if (typeof value === 'object' && value !== null) {
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) throw new GateError('invalid_payload_object');
    const result = Object.create(null);
    const keys = Object.keys(value).sort();
    if (keys.length > 64) throw new GateError('payload_too_large');
    for (const key of keys) {
      if (key === '__proto__' || key === 'prototype' || key === 'constructor' || key.length > 80) {
        throw new GateError('invalid_payload_key');
      }
      result[key] = clean(value[key], depth + 1);
    }
    return result;
  }
  throw new GateError('invalid_payload_type');
}

export function canonicalJSON(payload) {
  if (payload === null || Array.isArray(payload) || typeof payload !== 'object') {
    throw new GateError('invalid_payload');
  }
  const normalized = clean(payload);
  const serialized = JSON.stringify(normalized);
  if (new TextEncoder().encode(serialized).length > 16 * 1024) throw new GateError('payload_too_large');
  return serialized;
}

export function validateIntent(action, targetRef, payload) {
  if (!ACTIONS.includes(action)) throw new GateError('unsupported_action');
  requireText(targetRef, 'target', 130, /^(test|doc|tender|company):[a-zA-Z0-9_.:-]{1,120}$/);
  if (action === 'mock_noop' && (targetRef !== 'test:noop' || canonicalJSON(payload) !== '{}')) {
    throw new GateError('invalid_noop_payload');
  }
  const serialized = canonicalJSON(payload);
  return serialized;
}

export async function hashIntent(action, targetRef, payload) {
  const serialized = validateIntent(action, targetRef, payload);
  // Length-prefixed serialization avoids collisions from user-supplied delimiters.
  const full = JSON.stringify([1, action, targetRef, JSON.parse(serialized)]);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(full));
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}

export function requireKey(key, name) {
  return requireText(key, name, 100, /^[a-zA-Z0-9_-]{8,100}$/);
}

export function validateTTL(ttlSeconds) {
  if (!Number.isSafeInteger(ttlSeconds) || ttlSeconds < 60 || ttlSeconds > 900) {
    throw new GateError('invalid_ttl');
  }
  return ttlSeconds;
}
