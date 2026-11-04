import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import worker from '../bot/single/worker.js';

class KV {
  constructor() { this.store = new Map([['queue', '[]']]); }
  async get(key, options = {}) {
    const value = this.store.get(key) ?? null;
    if (value === null) return null;
    if (options.type === 'json') return JSON.parse(value);
    if (options.type === 'arrayBuffer') return value instanceof ArrayBuffer ? value :
      new Uint8Array(value).slice().buffer;
    return value;
  }
  async put(key, value) { this.store.set(key, value); }
}

const owner = 'owner-test-r1', manager = 'manager-test-r1';
const id = 'fintegrity123456';
const ctx = { waitUntil(promise) { void Promise.resolve(promise).catch(() => {}); } };
function req(path, {method = 'GET', pin = owner, body, headers = {}} = {}) {
  return new Request('https://test.invalid' + path, {
    method, headers: {'X-Office-Pin': pin, ...headers}, body
  });
}
const send = (path, options, env) => worker.fetch(req(path, options), env, ctx);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

test('R1: only owner can download; chunk content is pinned to SHA-256 at commit', async () => {
  const kv = new KV();
  const env = {OFFICE_PIN: owner, MANAGER_PIN: manager, OFFICE_KV: kv,
    LEGACY_KV_QUEUE_ENABLED: 'true'};
  const a = new Uint8Array([10, 20]), b = new Uint8Array([30, 40, 50]);
  const part = (n, bytes) => send(`/office/part?id=${id}&n=${n}`, {
    method:'POST', body: bytes, headers: {'Content-Type':'application/octet-stream'}
  }, env);
  assert.equal((await part(0, a)).status, 200);
  assert.equal((await part(1, b)).status, 200);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async url => {
    if (!String(url).startsWith('https://api.telegram.org/')) throw Error('unexpected external fetch');
    return new Response('{"ok":true}');
  };
  let committed;
  try {
    committed = await send('/office/commit', {
      method:'POST', headers:{'Content-Type':'application/json'},
      body:JSON.stringify({id,parts:2,size:5,name:'inbox.pdf',cmd:'inboxfile'})
    },env);
  } finally {globalThis.fetch = originalFetch;}
  assert.equal(committed.status, 200);
  const manifest = JSON.parse(kv.store.get('m:' + id));
  assert.deepEqual(manifest, {parts:2,size:5,hashes:[hash(a),hash(b)]});
  // Committed parts must be immutable; a same-sized replacement is prohibited.
  const overwrite = await part(1,new Uint8Array([60,70,80]));
  assert.equal(overwrite.status,409);
  assert.equal((await overwrite.json()).error,'UPLOAD_ALREADY_COMMITTED');
  assert.deepEqual(new Uint8Array(kv.store.get(id+'.1')),b);
  const denied = await send(`/office/file?id=${id}`, {pin:manager},env);
  assert.equal(denied.status,403);
  const ok = await send(`/office/file?id=${id}`, {},env);
  assert.equal(ok.status,200);
  assert.equal(ok.headers.get('cache-control'),'no-store, private');
  assert.deepEqual(new Uint8Array(await ok.arrayBuffer()),new Uint8Array([10,20,30,40,50]));

  // Simulate a same-size alteration in KV after commit: download must not succeed.
  kv.store.set(id+'.1',new Uint8Array([60,70,80]));
  const altered = await send(`/office/file?id=${id}`, {},env);
  await assert.rejects(altered.arrayBuffer(), /integrity mismatch|terminated|aborted|error/i);
});

test('R1: old manifests are supported while malformed manifests fail closed',async()=>{
  const kv = new KV(), env={OFFICE_PIN:owner,OFFICE_KV:kv};
  kv.store.set('m:'+id,JSON.stringify({parts:1,size:2}));
  kv.store.set(id+'.0',new Uint8Array([1,2]));
  const ok=await send(`/office/file?id=${id}`,{},env);
  assert.equal(ok.status,200);
  assert.deepEqual(new Uint8Array(await ok.arrayBuffer()),new Uint8Array([1,2]));
  kv.store.set('m:'+id,JSON.stringify({parts:1,size:2,hashes:['bad-hash']}));
  const corrupt=await send(`/office/file?id=${id}`,{},env);
  assert.equal(corrupt.status,409);
  assert.equal((await corrupt.json()).error,'INVALID_FILE_MANIFEST');
});
