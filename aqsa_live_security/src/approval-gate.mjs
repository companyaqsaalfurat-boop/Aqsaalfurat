// AQSA LIVE approval boundary + harmless noop outbox.
// This is a library, NOT an HTTP endpoint, production migration, or existing-auth replacement.
// Caller MUST provide verified server-side session/service/device resolvers.
import { GateError, hashIntent, requireKey, requireText, validateIntent, validateTTL } from './validation.mjs';

const RIGHTS = new Set(['owner', 'director']);
const UUID_PATTERN = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;

function assertId(value, kind) {
  return requireText(value, kind, 36, UUID_PATTERN);
}
function epochNow(clock) {
  const n = clock();
  if (!Number.isSafeInteger(n) || n < 0) throw new GateError('invalid_clock');
  return n;
}
function assertVerified(identity, type) {
  if (!identity || identity.verified !== true) throw new GateError(`${type}_required`);
  return identity;
}

export function createApprovalGate({
  db, verifySession, verifyService, verifyMockAgent,
  clock = () => Math.floor(Date.now() / 1000),
  ids = () => crypto.randomUUID(),
} = {}) {
  if (!db?.prepare || typeof verifySession !== 'function') {
    throw new GateError('configuration_missing_auth');
  }
  const get = async (query, ...args) => db.prepare(query).bind(...args).first();
  const run = async (query, ...args) => db.prepare(query).bind(...args).run();

  async function human(context, stepUp = false) {
    const now = epochNow(clock);
    // The resolver MUST verify a real session server-side. Never read `userId` from JSON.
    const identity = assertVerified(await verifySession(context), 'authentication');
    requireText(identity.userId, 'user_id', 128);
    if (!RIGHTS.has(identity.role)) throw new GateError('permission_denied');
    if (stepUp && !(identity.stepUpVerified === true &&
      Number.isSafeInteger(identity.stepUpAt) &&
      identity.stepUpAt <= now &&
      now - identity.stepUpAt <= 300)) {
      throw new GateError('step_up_required');
    }
    return identity;
  }
  async function service(context) {
    if (typeof verifyService !== 'function') throw new GateError('service_not_configured');
    const identity = assertVerified(await verifyService(context), 'service_auth');
    if (identity.serviceId !== 'aqsa_internal_dispatcher') throw new GateError('permission_denied');
    return identity;
  }
  async function mockAgent(context) {
    if (typeof verifyMockAgent !== 'function') throw new GateError('agent_not_configured');
    const identity = assertVerified(await verifyMockAgent(context), 'agent_auth');
    requireText(identity.agentId, 'agent_id', 128);
    if (identity.capability !== 'mock_noop_only') throw new GateError('permission_denied');
    return identity;
  }

  async function requestApproval({ context, action, targetRef, payload,
    requestKey, ttlSeconds = 300 }) {
    const caller = await human(context);
    requireKey(requestKey, 'request_key');
    validateTTL(ttlSeconds);
    const hash = await hashIntent(action, targetRef, payload);
    const now = epochNow(clock);
    const approvalId = ids();
    // INSERT OR IGNORE plus subsequent exact-match validation is retry-safe.
    await run(`INSERT OR IGNORE INTO aqsa_sec_approvals
      (approval_id,request_key,action,target_ref,payload_sha256,requested_by,created_at,expires_at)
      VALUES (?,?,?,?,?,?,?,?)`,
      approvalId, requestKey, action, targetRef, hash, caller.userId, now, now + ttlSeconds);
    const record = await get(`SELECT * FROM aqsa_sec_approvals WHERE request_key=?`, requestKey);
    if (!record || record.action !== action || record.target_ref !== targetRef ||
      record.payload_sha256 !== hash || record.requested_by !== caller.userId) {
      throw new GateError('idempotency_conflict');
    }
    return { approvalId: record.approval_id, status: record.status, expiresAt: record.expires_at,
      replayed: record.approval_id !== approvalId };
  }

  async function readApproval({ context, approvalId }) {
    const caller = await human(context);
    assertId(approvalId, 'approval_id');
    const record = await get(`SELECT approval_id, action, target_ref, requested_by,
      expires_at,status,approved_by,approved_at,created_at
      FROM aqsa_sec_approvals WHERE approval_id=?`, approvalId);
    if (!record) throw new GateError('not_found');
    if (record.requested_by !== caller.userId &&
      record.approved_by !== caller.userId && caller.role !== 'owner') {
      throw new GateError('permission_denied');
    }
    // Never return the raw business payload or any speech transcript.
    return record;
  }

  async function approve({ context, approvalId }) {
    const caller = await human(context, true);
    assertId(approvalId, 'approval_id');
    const now = epochNow(clock);
    const updated = await get(`UPDATE aqsa_sec_approvals
      SET status='approved', approved_by=?, approved_at=?
      WHERE approval_id=? AND status='pending' AND expires_at>?
      RETURNING approval_id,status,approved_by,expires_at`,
      caller.userId, now, approvalId, now);
    if (updated) return { ...updated, replayed: false };
    const existing = await get(`SELECT status,approved_by,expires_at
      FROM aqsa_sec_approvals WHERE approval_id=?`, approvalId);
    if (existing?.status === 'approved' && existing.approved_by === caller.userId &&
      existing.expires_at > now) {
      return { approval_id: approvalId, status: 'approved', approved_by: caller.userId,
        expires_at: existing.expires_at, replayed: true };
    }
    throw new GateError(existing?.expires_at <= now ? 'approval_expired' : 'approval_unavailable');
  }

  async function reject({ context, approvalId }) {
    const caller = await human(context, true);
    assertId(approvalId, 'approval_id');
    const now = epochNow(clock);
    const updated = await get(`UPDATE aqsa_sec_approvals
      SET status='rejected', rejected_by=?, rejected_at=?
      WHERE approval_id=? AND status='pending' AND expires_at>?
      RETURNING approval_id,status`, caller.userId, now, approvalId, now);
    if (!updated) throw new GateError('approval_unavailable');
    return updated;
  }

  async function revoke({ context, approvalId }) {
    const caller = await human(context, true);
    assertId(approvalId, 'approval_id');
    const now = epochNow(clock);
    // Once placed in the outbox, do not falsely claim cancellation.
    const updated = await get(`UPDATE aqsa_sec_approvals
      SET status='revoked', revoked_by=?, revoked_at=?
      WHERE approval_id=? AND status IN ('pending','approved')
        AND NOT EXISTS (
          SELECT 1 FROM aqsa_sec_noop_outbox WHERE approval_id=?
        )
      RETURNING approval_id,status`, caller.userId, now, approvalId, approvalId);
    if (!updated) throw new GateError('cannot_revoke_queued');
    return updated;
  }

  async function enqueueNoop({ context, approvalId, dispatchKey, payload = {} }) {
    // Internal backend-to-backend identity is separate from the human approver.
    await service(context);
    assertId(approvalId, 'approval_id');
    requireKey(dispatchKey, 'dispatch_key');
    validateIntent('mock_noop', 'test:noop', payload);
    const hash = await hashIntent('mock_noop', 'test:noop', payload);
    const now = epochNow(clock);
    const jobId = ids();
    // Atomic INSERT..SELECT: approved + unexpired + payload match + unique approval.
    const created = await get(`INSERT OR IGNORE INTO aqsa_sec_noop_outbox
      (job_id,approval_id,dispatch_key,requested_by,target_ref,payload_sha256,
       created_at,updated_at)
      SELECT ?, a.approval_id,?,a.requested_by,a.target_ref,a.payload_sha256,?,?
      FROM aqsa_sec_approvals a
      WHERE a.approval_id=? AND a.action='mock_noop' AND a.target_ref='test:noop'
        AND a.status='approved' AND a.expires_at>? AND a.payload_sha256=?
      RETURNING job_id,approval_id,status,attempt`,
      jobId, dispatchKey, now, now, approvalId, now, hash);
    if (created) return { ...created, replayed: false };
    const record = await get(`SELECT job_id,approval_id,dispatch_key,
      payload_sha256,status,attempt FROM aqsa_sec_noop_outbox
      WHERE dispatch_key=?`, dispatchKey);
    if (record && record.approval_id === approvalId && record.payload_sha256 === hash) {
      return { job_id: record.job_id, approval_id: approvalId,
        status: record.status, attempt: record.attempt, replayed: true };
    }
    throw new GateError(record ? 'idempotency_conflict' : 'no_valid_approval_or_already_queued');
  }

  async function leaseNoop({ context, leaseSeconds = 30 }) {
    const agent = await mockAgent(context);
    if (!Number.isSafeInteger(leaseSeconds) || leaseSeconds < 5 || leaseSeconds > 60) {
      throw new GateError('invalid_lease');
    }
    const now = epochNow(clock);
    const token = ids();
    // One UPDATE claims one eligible job. CAS + lease, safe for concurrent D1 callers.
    const job = await get(`UPDATE aqsa_sec_noop_outbox
      SET status='leased',attempt=attempt+1,agent_ref=?,
          lease_token=?,lease_until=?,updated_at=?
      WHERE job_id=(
        SELECT j.job_id FROM aqsa_sec_noop_outbox j
        JOIN aqsa_sec_approvals a ON a.approval_id=j.approval_id
        WHERE (j.status='queued' OR (j.status='leased' AND j.lease_until<=?))
          AND j.attempt<j.max_attempts AND a.status='approved' AND a.expires_at>?
        ORDER BY j.created_at,j.job_id LIMIT 1
      ) AND (status='queued' OR (status='leased' AND lease_until<=?))
      RETURNING job_id,approval_id,status,attempt,lease_token,lease_until`,
      agent.agentId, token, now + leaseSeconds, now, now, now, now);
    return job ?? null;
  }

  async function completeNoop({ context, jobId, leaseToken, success }) {
    const agent = await mockAgent(context);
    assertId(jobId, 'job_id');
    assertId(leaseToken, 'lease_token');
    if (typeof success !== 'boolean') throw new GateError('invalid_result');
    const now = epochNow(clock);
    const state = success ? 'done' : 'failed';
    const code = success ? 'noop_ok' : 'noop_failed';
    const updated = await get(`UPDATE aqsa_sec_noop_outbox
      SET status=?,result_code=?,updated_at=?,completed_at=?,
          lease_token=NULL,lease_until=NULL
      WHERE job_id=? AND status='leased' AND agent_ref=?
        AND lease_token=? AND lease_until>?
      RETURNING job_id,status,result_code,attempt`,
      state, code, now, now, jobId, agent.agentId, leaseToken, now);
    if (!updated) throw new GateError('stale_or_invalid_lease');
    return updated;
  }

  async function failExpiredApprovals({ context }) {
    await service(context);
    const now = epochNow(clock);
    // A queued noop MUST NOT start after its approval expires. Do not interrupt an
    // active lease here: a future real side-effect protocol needs an explicit policy.
    const result = await run(`UPDATE aqsa_sec_noop_outbox
      SET status='failed',result_code='approval_expired',
          updated_at=?,completed_at=?,lease_token=NULL,lease_until=NULL
      WHERE (status='queued' OR (status='leased' AND lease_until<=?))
        AND EXISTS (
          SELECT 1 FROM aqsa_sec_approvals a
          WHERE a.approval_id=aqsa_sec_noop_outbox.approval_id
            AND a.expires_at<=?
        )`, now, now, now, now);
    return { changed: Number(result?.meta?.changes ?? 0) };
  }

  async function failExhausted({ context }) {
    await service(context);
    const now = epochNow(clock);
    // Each expired lease already consumed its final retry slot.
    const result = await run(`UPDATE aqsa_sec_noop_outbox
      SET status='failed',result_code='retry_exhausted',
          updated_at=?,completed_at=?,lease_token=NULL,lease_until=NULL
      WHERE status='leased' AND lease_until<=? AND attempt>=max_attempts`,
      now, now, now);
    return { changed: Number(result?.meta?.changes ?? 0) };
  }

  async function readJob({ context, jobId }) {
    const caller = await human(context);
    assertId(jobId, 'job_id');
    const record = await get(`SELECT j.job_id,j.status,j.attempt,j.created_at,
      j.updated_at,j.completed_at,j.result_code,j.requested_by,a.approved_by
      FROM aqsa_sec_noop_outbox j
      INNER JOIN aqsa_sec_approvals a ON a.approval_id=j.approval_id
      WHERE j.job_id=?`, jobId);
    if (!record) throw new GateError('not_found');
    if (caller.role !== 'owner' && caller.userId !== record.requested_by &&
        caller.userId !== record.approved_by) {
      throw new GateError('permission_denied');
    }
    return record;
  }

  return Object.freeze({ requestApproval, readApproval, approve, reject, revoke,
    enqueueNoop, leaseNoop, completeNoop, failExpiredApprovals, failExhausted, readJob });
}
