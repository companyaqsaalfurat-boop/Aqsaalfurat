import test from 'node:test';
import assert from 'node:assert/strict';
import { createLocalD1 } from './local-d1.mjs';
import { createApprovalGate } from '../src/approval-gate.mjs';
import { GateError, canonicalJSON, hashIntent } from '../src/validation.mjs';

function setup(t) {
  const db = createLocalD1();
  t.after(() => db.close());
  let now = 1_798_000_000;
  const human = (userId = 'harith', role = 'owner', withStepUp = true) =>
    ({ kind: 'human', userId, role, verified: true,
      stepUpVerified: withStepUp, stepUpAt: now - (withStepUp ? 10 : 10_000) });
  const service = { kind: 'service', verified: true, serviceId: 'aqsa_internal_dispatcher' };
  const agent = { kind: 'agent', verified: true, agentId: 'mock_agent_one',
    capability: 'mock_noop_only' };
  let seq = 1;
  const ids = () => `00000000-0000-4000-a000-${String(seq++).padStart(12, '0')}`;
  const gate = createApprovalGate({
    db, clock: () => now, ids,
    verifySession: async ctx => ctx?.kind === 'human' ? ctx : null,
    verifyService: async ctx => ctx?.kind === 'service' ? ctx : null,
    verifyMockAgent: async ctx => ctx?.kind === 'agent' ? ctx : null,
  });
  const request = async (changes = {}) => gate.requestApproval({
    context: human(), action: 'mock_noop', targetRef: 'test:noop',
    payload: {}, requestKey: 'req_key_00001', ...changes,
  });
  const approved = async () => {
    const r = await request();
    await gate.approve({ context: human('hussein', 'director'), approvalId: r.approvalId });
    return r.approvalId;
  };
  const enqueue = (approvalId, dispatchKey = 'dispatch_key_00001', changes = {}) =>
    gate.enqueueNoop({ context: service, approvalId, dispatchKey, ...changes });
  return { db, gate, human, service, agent, request, approved, enqueue,
    advance: seconds => { now += seconds; }, now: () => now };
}

async function errorCode(promise, code) {
  await assert.rejects(promise, e => e instanceof GateError && e.code === code);
}
test('missing verifier prevents constructing insecure gate', () => {
  assert.throws(() => createApprovalGate({ db: { prepare() {} } }),
    e => e.code === 'configuration_missing_auth');
});

test('canonical JSON sorts keys and hashes same logical intent', async () => {
  assert.equal(canonicalJSON({ z: 3, a: { d: 'x', b: 2 } }),
    '{"a":{"b":2,"d":"x"},"z":3}');
  assert.equal(await hashIntent('finalize_document','doc:draft1', { b: 2, a: 1 }),
    await hashIntent('finalize_document','doc:draft1', { a: 1, b: 2 }));
});
test('hash binds action, target, exact payload', async () => {
  const h = await hashIntent('finalize_document','doc:draft1',{version:1});
  assert.notEqual(h, await hashIntent('print_document','doc:draft1',{version:1}));
  assert.notEqual(h, await hashIntent('finalize_document','doc:draft2',{version:1}));
  assert.notEqual(h, await hashIntent('finalize_document','doc:draft1',{version:2}));
});
test('invalid or prototype-polluting payload is refused', async () => {
  await assert.rejects(hashIntent('print_document', 'doc:x', { x: NaN }));
  await assert.rejects(hashIntent('print_document', 'doc:x', { x: undefined }));
  await assert.rejects(hashIntent('print_document', 'doc:x', { x: new Date() }));
  await assert.rejects(hashIntent('print_document', 'doc:x', JSON.parse('{"__proto__":1}')));
  await assert.rejects(hashIntent('print_document', 'doc:x', { x: 'A'.repeat(20000) }));
});
test('only empty noop with exact test target is executable', async () => {
  await errorCode(hashIntent('mock_noop','doc:123',{}),'invalid_noop_payload');
  await errorCode(hashIntent('mock_noop','test:noop',{cmd:'print'}),'invalid_noop_payload');
  await errorCode(hashIntent('shell','test:noop',{}),'unsupported_action');
});
test('unverified session cannot request, even with role owner', async t => {
  const x = setup(t);
  await errorCode(x.request({context:{...x.human(),verified:false}}),'authentication_required');
});
test('viewer cannot request approval', async t => {
  const x = setup(t);
  await errorCode(x.request({context:x.human('guest','viewer')}),'permission_denied');
});
test('approval request persists pending and only hashed payload', async t => {
  const x = setup(t);
  const r = await x.request({action:'finalize_document',targetRef:'doc:alpha',
    payload:{content_sha256:'fake-fingerprint-for-test',confidential:'SECRET_NOT_TO_STORE'}});
  assert.equal(r.status,'pending');
  const record = await x.gate.readApproval({context:x.human(),approvalId:r.approvalId});
  assert.equal(record.action,'finalize_document');
  const dump = x.db.raw.prepare('SELECT * FROM aqsa_sec_approvals').get();
  assert.equal(Object.values(dump).includes('SECRET_NOT_TO_STORE'),false);
  assert.equal(dump.payload_sha256.length,64);
  assert.equal(x.db.raw.prepare('SELECT count(*) n FROM aqsa_sec_audit').get().n,1);
});
test('request retries share id and do not expand expiration or audit', async t => {
  const x = setup(t);
  const a = await x.request();
  x.advance(20);
  const b = await x.request();
  assert.equal(b.approvalId,a.approvalId);
  assert.equal(b.replayed,true);
  assert.equal(b.expiresAt,a.expiresAt);
  assert.equal(x.db.raw.prepare('SELECT count(*) n FROM aqsa_sec_audit').get().n,1);
});
test('idempotency key reused for different payload refuses', async t => {
  const x = setup(t);
  await x.request({action:'print_document',targetRef:'doc:alpha',payload:{version:1}});
  await errorCode(x.request({action:'print_document',targetRef:'doc:alpha',
    payload:{version:2}}),'idempotency_conflict');
});
test('idempotency key reused by a different user refuses', async t => {
  const x = setup(t);
  await x.request();
  await errorCode(x.request({context:x.human('hussein','director')}),'idempotency_conflict');
});
test('approval requires recent independently verified step-up', async t => {
  const x = setup(t);
  const a = await x.request();
  await errorCode(x.gate.approve({context:x.human('hussein','director',false),
    approvalId:a.approvalId}), 'step_up_required');
  await errorCode(x.gate.approve({context:{...x.human('hussein','director'),stepUpAt:x.now()+1},
    approvalId:a.approvalId}),'step_up_required');
});
test('same human retry approval does not duplicate event', async t => {
  const x = setup(t);
  const a = await x.request();
  const h = x.human('hussein','director');
  assert.equal((await x.gate.approve({context:h,approvalId:a.approvalId})).replayed,false);
  assert.equal((await x.gate.approve({context:h,approvalId:a.approvalId})).replayed,true);
  assert.equal(x.db.raw.prepare("SELECT count(*) n FROM aqsa_sec_audit WHERE event='approved'").get().n,1);
});
test('second different approver cannot override approval', async t => {
  const x = setup(t);
  const a = await x.request();
  await x.gate.approve({context:x.human('harith','owner'),approvalId:a.approvalId});
  await errorCode(x.gate.approve({context:x.human('hussein','director'),
    approvalId:a.approvalId}),'approval_unavailable');
});
test('expiry blocks late approval and noop dispatch', async t => {
  const x = setup(t);
  const a = await x.request({ttlSeconds:60});
  x.advance(60);
  await errorCode(x.gate.approve({context:x.human(),approvalId:a.approvalId}),
    'approval_expired');
  const b = await x.request({requestKey:'req_key_00002',ttlSeconds:60});
  await x.gate.approve({context:x.human(),approvalId:b.approvalId});
  x.advance(60);
  await errorCode(x.enqueue(b.approvalId), 'no_valid_approval_or_already_queued');
});
test('reject blocks subsequent approval and dispatch', async t => {
  const x = setup(t);
  const a = await x.request();
  await x.gate.reject({context:x.human('hussein','director'),approvalId:a.approvalId});
  await errorCode(x.gate.approve({context:x.human(),approvalId:a.approvalId}),
    'approval_unavailable');
  await errorCode(x.enqueue(a.approvalId),'no_valid_approval_or_already_queued');
});
test('revoke approved before queue prevents action', async t => {
  const x = setup(t);
  const a = await x.approved();
  await x.gate.revoke({context:x.human(),approvalId:a});
  await errorCode(x.enqueue(a),'no_valid_approval_or_already_queued');
});
test('only verified internal dispatcher may enqueue', async t => {
  const x = setup(t);
  const a = await x.approved();
  await errorCode(x.enqueue(a,'dispatch_key_00001',{context:x.human()}),
    'service_auth_required');
});
test('an official action approval cannot enqueue a noop', async t => {
  const x = setup(t);
  const a = await x.request({action:'print_document',targetRef:'doc:a',
    payload:{version:1}});
  await x.gate.approve({context:x.human(),approvalId:a.approvalId});
  await errorCode(x.enqueue(a.approvalId),'no_valid_approval_or_already_queued');
});
test('approved exact-match noop gives queued job and one audit', async t => {
  const x = setup(t);
  const a = await x.approved();
  const job = await x.enqueue(a);
  assert.equal(job.status,'queued');
  assert.equal(x.db.raw.prepare("SELECT count(*) n FROM aqsa_sec_audit WHERE event='queued'").get().n,1);
});
test('dispatch replay returns same job with no extra row', async t => {
  const x = setup(t);
  const a = await x.approved();
  const first = await x.enqueue(a);
  const second = await x.enqueue(a);
  assert.equal(first.job_id,second.job_id);
  assert.equal(second.replayed,true);
  assert.equal(x.db.raw.prepare('SELECT count(*) n FROM aqsa_sec_noop_outbox').get().n,1);
});
test('approval may create at most one job even with a fresh key', async t => {
  const x = setup(t);
  const a = await x.approved();
  await x.enqueue(a);
  await errorCode(x.enqueue(a,'dispatch_key_00002'), 'no_valid_approval_or_already_queued');
});
test('dispatch key mismatch is denied', async t => {
  const x = setup(t);
  const a = await x.approved();
  await x.enqueue(a);
  const b = await x.request({requestKey:'req_key_00003'});
  await x.gate.approve({context:x.human(),approvalId:b.approvalId});
  await errorCode(x.enqueue(b.approvalId), 'idempotency_conflict');
});
test('once queued revocation is refused instead of claiming cancellation', async t => {
  const x = setup(t);
  const a = await x.approved();
  await x.enqueue(a);
  await errorCode(x.gate.revoke({context:x.human(),approvalId:a}),
    'cannot_revoke_queued');
});
test('fake agent cannot lease or complete', async t => {
  const x = setup(t);
  const a = await x.approved();
  await x.enqueue(a);
  await errorCode(x.gate.leaseNoop({context:{...x.agent,verified:false}}),
    'agent_auth_required');
  await errorCode(x.gate.leaseNoop({context:{...x.agent,capability:'print'}}),
    'permission_denied');
});
test('lease, completion and duplicate acknowledgement state', async t => {
  const x = setup(t);
  const a = await x.approved();
  const j = await x.enqueue(a);
  const lease = await x.gate.leaseNoop({context:x.agent});
  assert.equal(lease.job_id,j.job_id);
  assert.equal(lease.attempt,1);
  assert.equal(await x.gate.leaseNoop({context:x.agent}), null);
  const completed = await x.gate.completeNoop({context:x.agent,jobId:j.job_id,
    leaseToken:lease.lease_token,success:true});
  assert.equal(completed.status,'done');
  await errorCode(x.gate.completeNoop({context:x.agent,jobId:j.job_id,
    leaseToken:lease.lease_token,success:true}),'stale_or_invalid_lease');
  const row = await x.gate.readJob({context:x.human(),jobId:j.job_id});
  assert.equal(row.result_code,'noop_ok');
});
test('lease token, wrong agent and expired lease are rejected', async t => {
  const x = setup(t);
  const a = await x.approved();
  const j = await x.enqueue(a);
  const lease = await x.gate.leaseNoop({context:x.agent,leaseSeconds:5});
  await errorCode(x.gate.completeNoop({context:{...x.agent,agentId:'other'},
    jobId:j.job_id,leaseToken:lease.lease_token,success:true}),'stale_or_invalid_lease');
  await errorCode(x.gate.completeNoop({context:x.agent,
    jobId:j.job_id,leaseToken:'00000000-0000-4000-a000-999999999999',success:true}),
    'stale_or_invalid_lease');
  x.advance(6);
  await errorCode(x.gate.completeNoop({context:x.agent,
    jobId:j.job_id,leaseToken:lease.lease_token,success:true}), 'stale_or_invalid_lease');
});
test('expired lease safely retries noop, old token never completes', async t => {
  const x = setup(t);
  const a = await x.approved();
  const j = await x.enqueue(a);
  const first = await x.gate.leaseNoop({context:x.agent,leaseSeconds:5});
  x.advance(6);
  const second = await x.gate.leaseNoop({context:x.agent,leaseSeconds:5});
  assert.equal(second.attempt,2);
  assert.notEqual(first.lease_token,second.lease_token);
  await errorCode(x.gate.completeNoop({context:x.agent,jobId:j.job_id,
    leaseToken:first.lease_token,success:true}), 'stale_or_invalid_lease');
  await x.gate.completeNoop({context:x.agent,jobId:j.job_id,
    leaseToken:second.lease_token,success:true});
});
test('retry ceiling turns expired job into verified failure', async t => {
  const x = setup(t);
  const a = await x.approved();
  const j = await x.enqueue(a);
  for(let i=0;i<3;i++) {
    const lease = await x.gate.leaseNoop({context:x.agent,leaseSeconds:5});
    assert.equal(lease.attempt,i+1);
    x.advance(6);
  }
  assert.equal(await x.gate.leaseNoop({context:x.agent}),null);
  assert.deepEqual(await x.gate.failExhausted({context:x.service}),{changed:1});
  const row = await x.gate.readJob({context:x.human(),jobId:j.job_id});
  assert.equal(row.status,'failed');
  assert.equal(row.result_code,'retry_exhausted');
});
test('read permission restricts director who did not request or approve', async t => {
  const x = setup(t);
  const a = await x.request();
  await x.gate.approve({context:x.human('harith','owner'),approvalId:a.approvalId});
  const j = await x.enqueue(a.approvalId);
  await errorCode(x.gate.readJob({context:x.human('hussein','director'),
    jobId:j.job_id}),'permission_denied');
});
test('no printing, file operations, or real dispatch exports are exposed', async t => {
  const x = setup(t);
  for (const forbidden of ['print','finalize','send','exec','shell','commitLetterNumber']) {
    assert.equal(Object.hasOwn(x.gate,forbidden),false);
  }
});

test('queued noop expires before claim and is marked failed by service sweep', async t => {
  const x = setup(t);
  const a = await x.request({ttlSeconds:60});
  await x.gate.approve({context:x.human(),approvalId:a.approvalId});
  const j = await x.enqueue(a.approvalId);
  x.advance(61);
  assert.equal(await x.gate.leaseNoop({context:x.agent}),null);
  assert.deepEqual(await x.gate.failExpiredApprovals({context:x.service}),{changed:1});
  const status = await x.gate.readJob({context:x.human(),jobId:j.job_id});
  assert.equal(status.status,'failed');
  assert.equal(status.result_code,'approval_expired');
});

test('simultaneous dispatch attempts share a single durable row', async t => {
  const x = setup(t);
  const a = await x.approved();
  const attempts = await Promise.all(Array.from({length:16},() => x.enqueue(a)));
  assert.equal(new Set(attempts.map(x=>x.job_id)).size,1);
  assert.equal(x.db.raw.prepare('SELECT count(*) n FROM aqsa_sec_noop_outbox').get().n,1);
});
test('different dispatch keys racing for one approval cannot enqueue twice', async t => {
  const x = setup(t);
  const a = await x.approved();
  const results = await Promise.allSettled(Array.from({length:12},(_,i)=>
    x.enqueue(a,`dispatch_key_${String(i).padStart(8,'0')}`)));
  assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
  assert.equal(x.db.raw.prepare('SELECT count(*) n FROM aqsa_sec_noop_outbox').get().n,1);
});
test('audited state transitions do not store raw payload or conversation text', async t => {
  const x = setup(t);
  const a = await x.request({action:'send_communication',targetRef:'doc:abc',
    payload:{secret:'NEVER_LOG_THIS_PRIVATE_TRANSCRIPT'}});
  await x.gate.approve({context:x.human(),approvalId:a.approvalId});
  const audit=x.db.raw.prepare('SELECT * FROM aqsa_sec_audit').all();
  assert.equal(audit.length,2);
  assert.ok(!JSON.stringify(audit).includes('NEVER_LOG_THIS_PRIVATE_TRANSCRIPT'));
});

test('expired approval with expired lease is failed, not stranded as leased',async t=>{
  const x=setup(t);
  const a=await x.request({ttlSeconds:60});
  await x.gate.approve({context:x.human(),approvalId:a.approvalId});
  const job=await x.enqueue(a.approvalId);
  const lease=await x.gate.leaseNoop({context:x.agent,leaseSeconds:5});
  assert.equal(lease.job_id,job.job_id);
  x.advance(61);
  const result=await x.gate.failExpiredApprovals({context:x.service});
  assert.equal(result.changed,1);
  assert.equal((await x.gate.readJob({context:x.human(),jobId:job.job_id})).status,'failed');
});
