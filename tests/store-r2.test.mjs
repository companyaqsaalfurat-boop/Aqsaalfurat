// STORE-R2: R2-backed file store behind SUHAIL_FILES_R2_ENABLED + SUHAIL_FILES_BUCKET.
// Uses an in-memory fake R2 (NOT Cloudflare R2); no network, no real bucket.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash, randomBytes} from 'node:crypto';
import {readFileSync} from 'node:fs';
import worker from '../bot/single/worker.js';
import {createR2FilesStore, createSha256, filesR2Enabled, FILES_LIMITS} from '../bot/cloudflare/aqsa-integration/files-store.mjs';
import {createSuhailV2Routes} from '../bot/cloudflare/aqsa-integration/suhail-v2.mjs';
import {createDocumentLane} from '../bot/cloudflare/suhail-brain/document-lane.mjs';
import {createMemoryResultCache} from '../bot/cloudflare/suhail-brain/result-cache.mjs';
import {MemoryStore} from '../bot/cloudflare/aqsa-executor/memory-store.mjs';
import {sqliteD1} from './helpers/d1.mjs';

const hex = b => createHash('sha256').update(b).digest('hex');
const nodeHasher = () => { const h = createHash('sha256'); return {update(b) { h.update(b); }, async digest() { return h.digest('hex'); }}; };
const MiB = 1024 * 1024;

/** In-memory R2: keeps the chunks it is given (no concatenation), serves bodies as 1 MiB stream slices. */
class FakeR2 {
  constructor() { this.objects = new Map(); this.ops = {put: 0, get: 0, head: 0, delete: 0}; }
  async put(key, value, opts = {}) {
    this.ops.put++;
    let chunks;
    if (typeof value === 'string') chunks = [new TextEncoder().encode(value)];
    else if (value instanceof Uint8Array) chunks = [value];
    else { chunks = []; const r = value.getReader(); for (;;) { const {done, value: c} = await r.read(); if (done) break; chunks.push(c); } }
    const size = chunks.reduce((n, c) => n + c.byteLength, 0);
    if (opts.sha256) { const h = createHash('sha256'); for (const c of chunks) h.update(c); if (h.digest('hex') !== opts.sha256) throw Error('R2 BadDigest'); }
    this.objects.set(key, {chunks, size, customMetadata: opts.customMetadata || {}});
    return {key, size};
  }
  async head(key) { this.ops.head++; const o = this.objects.get(key); return o ? {key, size: o.size, customMetadata: o.customMetadata} : null; }
  async get(key) {
    this.ops.get++;
    const o = this.objects.get(key);
    if (!o) return null;
    const slices = [];
    for (const c of o.chunks) for (let i = 0; i < c.byteLength; i += MiB) slices.push(c.subarray(i, Math.min(i + MiB, c.byteLength)));
    let i = 0;
    const body = new ReadableStream({pull(ctl) { if (i < slices.length) ctl.enqueue(slices[i++]); else ctl.close(); }});
    return {key, size: o.size, customMetadata: o.customMetadata, body,
      async text() { return new TextDecoder().decode(Buffer.concat(o.chunks.map(c => Buffer.from(c)))); }};
  }
  async delete() { this.ops.delete++; throw Error('delete must never be called'); }
}

class KV {
  constructor() { this.store = new Map([['queue', '[]']]); }
  async get(key, options = {}) {
    const value = this.store.get(key) ?? null;
    if (value === null) return null;
    if (options.type === 'json') return JSON.parse(value);
    if (options.type === 'arrayBuffer') return value instanceof ArrayBuffer ? value : new Uint8Array(value).slice().buffer;
    return value;
  }
  async put(key, value) { this.store.set(key, value); }
}

const owner = 'owner-test-store-r2', manager = 'manager-test-store-r2';
const ctx = {waitUntil(p) { void Promise.resolve(p).catch(() => {}); }};
const send = (path, {method = 'GET', pin = owner, body, headers = {}} = {}, env) =>
  worker.fetch(new Request('https://test.invalid' + path, {method, headers: {'X-Office-Pin': pin, ...headers}, body}), env, ctx);
const part = (env, id, n, bytes) => send(`/office/part?id=${id}&n=${n}`, {method: 'POST', body: bytes, headers: {'Content-Type': 'application/octet-stream'}}, env);
async function commit(env, body) {
  const original = globalThis.fetch;
  globalThis.fetch = async url => {
    if (!String(url).startsWith('https://api.telegram.org/')) throw Error('unexpected external fetch ' + url);
    return new Response('{"ok":true}');
  };
  try {
    return await send('/office/commit', {method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({cmd: 'inboxfile', name: 'tender.pdf', ...body})}, env);
  } finally { globalThis.fetch = original; }
}
const r2env = (extra = {}) => ({OFFICE_PIN: owner, MANAGER_PIN: manager, OFFICE_KV: new KV(), LEGACY_KV_QUEUE_ENABLED: 'true',
  SUHAIL_FILES_R2_ENABLED: '1', SUHAIL_FILES_BUCKET: new FakeR2(), AQSA_COMPANY_ID: 'c1', ...extra});

test('STORE-R2: pure-JS incremental SHA-256 matches node:crypto at block edges and split updates', async () => {
  for (const n of [0, 1, 55, 56, 63, 64, 65, 119, 128, 1000, 70000]) {
    const data = randomBytes(n);
    const h = createSha256();
    for (let i = 0; i < n;) { const step = 1 + ((i * 7) % 97); h.update(data.subarray(i, i + step)); i += step; }
    assert.equal(await h.digest(), hex(data), 'size ' + n);
  }
});

test('STORE-R2: flag off (or no bucket) = old KV behaviour, bucket never touched', async () => {
  assert.equal(filesR2Enabled({}), false);
  assert.equal(filesR2Enabled({SUHAIL_FILES_R2_ENABLED: '1'}), false);
  assert.equal(filesR2Enabled({SUHAIL_FILES_BUCKET: new FakeR2()}), false);
  assert.equal(filesR2Enabled({SUHAIL_FILES_R2_ENABLED: 'true', SUHAIL_FILES_BUCKET: new FakeR2()}), false);
  assert.equal(filesR2Enabled({SUHAIL_FILES_R2_ENABLED: '1', SUHAIL_FILES_BUCKET: new FakeR2()}), true);
  for (const variant of [{SUHAIL_FILES_R2_ENABLED: '0'}, {SUHAIL_FILES_BUCKET: undefined}]) {
    const env = r2env(variant), bucket = new FakeR2();
    if (variant.SUHAIL_FILES_R2_ENABLED === '0') env.SUHAIL_FILES_BUCKET = bucket;
    const id = 'fflagoff12345';
    const a = new Uint8Array([1, 2, 3]);
    const p = await part(env, id, 0, a);
    assert.equal(p.status, 200);
    assert.deepEqual(await p.json(), {ok: true});
    const c = await commit(env, {id, parts: 1, size: 3});
    assert.equal(c.status, 200);
    const out = await c.json();
    assert.equal(out.store, undefined); assert.equal(out.file_id, undefined);
    assert.deepEqual(JSON.parse(env.OFFICE_KV.store.get('m:' + id)), {parts: 1, size: 3, hashes: [hex(a)]});
    const f = await send(`/office/file?id=${id}`, {}, env);
    assert.deepEqual(new Uint8Array(await f.arrayBuffer()), a);
    const st = await send(`/office/parts?id=${id}`, {}, env);
    assert.notEqual(st.headers.get('content-type'), 'application/json; charset=utf-8');
    assert.deepEqual(bucket.ops, {put: 0, get: 0, head: 0, delete: 0});
  }
});

test('STORE-R2: chunked upload with resume, commit verifies digests, download is verified, owner only', async () => {
  const env = r2env(), bucket = env.SUHAIL_FILES_BUCKET, id = 'fresume123456';
  const a = randomBytes(1000), b = randomBytes(700), whole = Buffer.concat([a, b]);
  assert.equal((await part(env, id, 0, a)).status, 200);
  // connection drops; the site asks what arrived and re-sends only the missing part
  let st = await (await send(`/office/parts?id=${id}`, {}, env)).json();
  assert.deepEqual(st, {ok: true, id, committed: false, parts: [{n: 0, size: 1000}]});
  assert.equal((await part(env, id, 1, randomBytes(700))).status, 200); // garbage first try
  const resent = await part(env, id, 1, b); // resume overwrites before commit
  assert.equal((await resent.json()).sha256, hex(b));
  const managerPart = await send(`/office/parts?id=${id}`, {pin: manager}, env);
  assert.equal(managerPart.status, 403);
  const c = await commit(env, {id, parts: 2, size: whole.length, tender_id: 'T-1'});
  assert.equal(c.status, 200);
  const out = await c.json();
  assert.equal(out.store, 'r2'); assert.equal(out.file_id, id); assert.equal(out.sha256, hex(whole)); assert.equal(out.deduped, false);
  assert.equal(env.OFFICE_KV.store.has(id + '.0'), false); assert.equal(env.OFFICE_KV.store.has('m:' + id), false);
  const ptr = JSON.parse(await (await bucket.get('ids/' + id)).text());
  assert.equal(ptr.company_id, 'c1'); assert.equal(ptr.tender_id, 'T-1'); assert.equal(ptr.size, whole.length);
  st = await (await send(`/office/parts?id=${id}`, {}, env)).json();
  assert.equal(st.committed, true);
  const late = await part(env, id, 1, b);
  assert.equal(late.status, 409); assert.equal((await late.json()).error, 'UPLOAD_ALREADY_COMMITTED');
  assert.equal((await send(`/office/file?id=${id}`, {pin: manager}, env)).status, 403);
  const dl = await send(`/office/file?id=${id}`, {}, env);
  assert.equal(dl.status, 200); assert.equal(dl.headers.get('content-length'), String(whole.length));
  assert.equal(hex(Buffer.from(await dl.arrayBuffer())), hex(whole));
  // same-size tamper inside the bucket: the download must fail, never deliver altered bytes silently
  bucket.objects.get('files/' + hex(whole)).chunks = [randomBytes(whole.length)];
  const bad = await send(`/office/file?id=${id}`, {}, env);
  await assert.rejects(bad.arrayBuffer(), /integrity|terminated|abort|error/i);
  assert.equal(bucket.ops.delete, 0);
});

test('STORE-R2: missing or corrupted parts fail commit closed; nothing queued', async () => {
  const env = r2env(), bucket = env.SUHAIL_FILES_BUCKET, id = 'fcorrupt12345';
  await part(env, id, 0, randomBytes(50));
  let c = await commit(env, {id, parts: 2, size: 100});
  assert.equal(c.status, 409); assert.match((await c.json()).error, /missing part 1/);
  await part(env, id, 1, randomBytes(50));
  bucket.objects.get(`staging/${id}/1`).chunks = [randomBytes(50)]; // bit rot after upload
  c = await commit(env, {id, parts: 2, size: 100});
  assert.equal(c.status, 409); assert.equal((await c.json()).error, 'PART_INTEGRITY_MISMATCH');
  assert.equal(bucket.objects.has('ids/' + id), false);
  assert.equal(JSON.parse(env.OFFICE_KV.store.get('queue')).length, 0);
  c = await commit(env, {id, parts: 2, size: 99});
  assert.equal(c.status, 409);
});

test('STORE-R2: dedup by digest writes the blob once; both uploads stay readable', async () => {
  const env = r2env(), bucket = env.SUHAIL_FILES_BUCKET, data = randomBytes(4096);
  for (const id of ['fdedupfirst1', 'fdedupsecnd2']) {
    await part(env, id, 0, data);
    const out = await (await commit(env, {id, parts: 1, size: data.length})).json();
    assert.equal(out.deduped, id === 'fdedupsecnd2');
  }
  assert.equal([...bucket.objects.keys()].filter(k => k.startsWith('files/')).length, 1);
  for (const id of ['fdedupfirst1', 'fdedupsecnd2'])
    assert.equal(hex(Buffer.from(await (await send(`/office/file?id=${id}`, {}, env)).arrayBuffer())), hex(data));
});

test('STORE-R2: 150 MB file commits and downloads as a stream without assembling it in memory', async () => {
  const bucket = new FakeR2();
  const store = createR2FilesStore({bucket, hasherFactory: nodeHasher});
  const id = 'fbig150mb0001', PART = 16 * MiB, SIZE = 150 * MiB;
  const whole = createHash('sha256');
  for (let n = 0, off = 0; off < SIZE; n++, off += PART) {
    const len = Math.min(PART, SIZE - off), bytes = new Uint8Array(len);
    for (let i = 0; i < len; i += 4096) bytes[i] = (n * 31 + i) & 255;
    whole.update(bytes);
    await store.putPart(id, n, bytes);
  }
  const expected = whole.digest('hex');
  global.gc?.();
  const base = process.memoryUsage().arrayBuffers;
  let peak = base;
  const timer = setInterval(() => { peak = Math.max(peak, process.memoryUsage().arrayBuffers); }, 1);
  try {
    const out = await store.commit({id, parts: 10, size: SIZE, name: 'big.pdf'});
    assert.equal(out.sha256, expected);
    const opened = await store.openVerified(id);
    const h = createHash('sha256'); let got = 0;
    for await (const c of opened.stream) { h.update(c); got += c.byteLength; peak = Math.max(peak, process.memoryUsage().arrayBuffers); }
    assert.equal(got, SIZE); assert.equal(h.digest('hex'), expected);
  } finally { clearInterval(timer); }
  // Staged parts already cost 150 MB; commit + read must not add a second full copy.
  assert.ok(peak - base < 48 * MiB, 'extra memory ' + Math.round((peak - base) / MiB) + ' MiB');
  await assert.rejects(store.commit({id, parts: 10, size: SIZE - 1}), /UPLOAD_ALREADY_COMMITTED/);
  assert.equal(FILES_LIMITS.bigMax, SIZE);
});

test('STORE-R2: migration 012 registers rows, forbids delete and identity edits; absent table is tolerated', async () => {
  const {db, adapter} = sqliteD1();
  db.exec(readFileSync(new URL('../bot/cloudflare/aqsa-executor/aqsa_executor_012_files_REVIEW_ONLY.sql', import.meta.url), 'utf8'));
  const store = createR2FilesStore({bucket: new FakeR2(), db: adapter, now: () => 1_800_000_000});
  const data = randomBytes(300);
  await store.putPart('fregistry0001', 0, data);
  await store.commit({id: 'fregistry0001', parts: 1, size: 300, name: 'a/b.pdf', companyId: 'c1', tenderId: 'T-9'});
  const row = db.prepare('SELECT * FROM suhail_files WHERE id=?').get('fregistry0001');
  assert.equal(row.sha256, hex(data)); assert.equal(row.name, 'a_b.pdf'); assert.equal(row.retention, 'keep'); assert.equal(row.company_id, 'c1');
  assert.throws(() => db.exec("DELETE FROM suhail_files"), /SUHAIL_FILES_DELETE_REQUIRES_HARITH/);
  assert.throws(() => db.exec("UPDATE suhail_files SET sha256='" + '0'.repeat(64) + "'"), /SUHAIL_FILES_IMMUTABLE/);
  db.exec("UPDATE suhail_files SET retention='review', retention_set_by='harith'");
  // Flag on before the migration: commit still succeeds (pointer in R2 is the source of truth).
  const bare = sqliteD1();
  const s2 = createR2FilesStore({bucket: new FakeR2(), db: bare.adapter});
  await s2.putPart('fnotable00001', 0, data);
  const warn = console.warn; console.warn = () => {};
  try { assert.equal((await s2.commit({id: 'fnotable00001', parts: 1, size: 300, name: 'x.pdf'})).sha256, hex(data)); }
  finally { console.warn = warn; }
});

// ---------------------------------------------------------------- document lane via file_id
const NOW = Date.UTC(2026, 10, 11, 12, 0, 0) / 1000, MONTH = '2026-11';
const laneEnv = {SUHAIL_DOCUMENT_LANE_ENABLED: '1', ANTHROPIC_API_KEY: 'synthetic-anthropic-key-for-tests-only-0123456789',
  SUHAIL_DOCUMENT_LANE_CONFIG: JSON.stringify({models: {study: 'claude-sonnet-5-5', light: 'claude-haiku-5-5'}, maxInputTokens: 150000, maxOutputTokens: 6000})};
const study = {recipe_id: null, tender: {number: '1/2026', entity: 'جهة', title: 'مشروع', closing: '2026-11-25', closing_time: null, estimated_cost: null,
  validity_days: null, performance_pct: null, similar_years: null, similar_pct: null, items: []}, contradictions: [], eligibility_notes: [],
  study_text: 'دراسة أولية للمناقصة: الأهلية، الفلوس، الدفع، الغرامات، المدة، الضمانات. الحكم: لا ندخل.', missing_information: []};
const pdf = Buffer.from('%PDF-1.4\n1 0 obj <</Type /Page>> endobj\n%%EOF');
const post = body => new Request('https://x.test/api/aqsa/v1/suhail/documents/study', {method: 'POST',
  headers: {'content-type': 'application/json'}, body: JSON.stringify({tender_id: 't-1', name: 't.pdf', task: 'new_study', consent: 'I_APPROVE_PAID_AI_REQUEST', ...body})});

function laneRoutes(filesStore) {
  const store = new MemoryStore(); store.provisionBudget(MONTH, 5_000_000);
  let calls = 0;
  const fetchImpl = async () => { calls++; return new Response(JSON.stringify({stop_reason: 'end_turn',
    content: [{type: 'text', text: JSON.stringify({study, recipe_proposal: null})}], usage: {input_tokens: 2000, output_tokens: 400}}), {status: 200}); };
  const resultCache = createMemoryResultCache({now: () => NOW});
  const lane = createDocumentLane({env: laneEnv, store, fetchImpl, now: () => NOW, resultCache});
  const verifySession = async () => ({userId: 'u1', role: 'owner', companyId: 'c1'});
  return {api: createSuhailV2Routes({verifySession, store, now: () => NOW, documentLane: lane, resultCache, filesStore}), calls: () => calls};
}

test('STORE-R2: documents/study takes file_id behind the flag and keeps the exact-result cache (company + source digest)', async () => {
  const bucket = new FakeR2(), files = createR2FilesStore({bucket});
  await files.putPart('fstudypdf0001', 0, new Uint8Array(pdf));
  await files.commit({id: 'fstudypdf0001', parts: 1, size: pdf.length, name: 't.pdf', companyId: 'c1'});
  const {api, calls} = laneRoutes(files);
  const first = await api.fetch(post({request_id: 'r0000001', file_id: 'fstudypdf0001'}));
  assert.equal(first.status, 200);
  assert.equal((await first.json()).requires_human_approval, true);
  assert.equal(calls(), 1);
  // same bytes sent the old way: same source digest → cache hit, no second paid call
  const again = await api.fetch(post({request_id: 'r0000002', pdf_base64: pdf.toString('base64')}));
  assert.equal(again.status, 200); assert.equal(calls(), 1);
  // both inputs at once, malformed id, unknown id, other company, too big, tampered blob
  assert.equal((await api.fetch(post({request_id: 'r0000003', file_id: 'fstudypdf0001', pdf_base64: pdf.toString('base64')}))).status, 400);
  assert.equal((await api.fetch(post({request_id: 'r0000004', file_id: 'BAD'}))).status, 400);
  assert.equal((await api.fetch(post({request_id: 'r0000005', file_id: 'fnotthere0001'}))).status, 404);
  await files.putPart('fothercomp001', 0, new Uint8Array(pdf));
  await files.commit({id: 'fothercomp001', parts: 1, size: pdf.length, name: 't.pdf', companyId: 'c2'});
  assert.equal((await api.fetch(post({request_id: 'r0000006', file_id: 'fothercomp001'}))).status, 404);
  await bucket.put('ids/fhugefile0001', JSON.stringify({v: 1, sha256: 'a'.repeat(64), size: 25 * MiB, company_id: 'c1'}));
  const huge = await api.fetch(post({request_id: 'r0000007', file_id: 'fhugefile0001'}));
  assert.equal(huge.status, 413);
  bucket.objects.get('files/' + hex(pdf)).chunks = [Buffer.from(pdf.toString().replace('Page', 'Pagx'))];
  const tampered = await api.fetch(post({request_id: 'r0000008', file_id: 'fstudypdf0001'}));
  assert.equal(tampered.status, 409); assert.equal((await tampered.json()).error, 'FILE_INTEGRITY_MISMATCH');
  assert.equal(calls(), 1);
});

test('STORE-R2: with the flag off documents/study rejects file_id exactly like any unknown field', async () => {
  const {api, calls} = laneRoutes(null);
  const res = await api.fetch(post({request_id: 'r0000009', file_id: 'fstudypdf0001'}));
  assert.equal(res.status, 400); assert.equal((await res.json()).error, 'INVALID_SCHEMA');
  assert.equal(calls(), 0);
});
