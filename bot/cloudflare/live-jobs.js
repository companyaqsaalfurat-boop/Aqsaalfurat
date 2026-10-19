// DEV ONLY. A repeatable connectivity probe; never executes business operations.
const JOB_ACTOR = 'owner-preview';
const JOB_PAYLOAD = '{"probe":"connectivity"}';
const JOB_RESULT = '{"probe":"connectivity","agent":"aqsa-noop-v1"}';
const JOB_UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const JOB_SAFE = /^[A-Za-z0-9_-]+$/;
function jobReply(status, value) {
  return new Response(status === 204 ? null : JSON.stringify(value), {status, headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store, private','X-Content-Type-Options':'nosniff'}});
}
function jobError(status, error) { return jobReply(status, {ok:false,error}); }
function jobExact(value, keys) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === keys.length && keys.every(k => Object.hasOwn(value,k));
}
function jobDeviceConfig(env) {
  const token = env.LIVE_JOBS_DEVICE_TOKEN, id = env.LIVE_JOBS_DEVICE_ID;
  return typeof token === 'string' && token.length >= 32 && /^[\x21-\x7e]+$/.test(token) &&
    !['OFFICE_PIN','MANAGER_PIN','PC_KEY','CODEX_KEY'].some(k => env[k] === token) &&
    typeof id === 'string' && id.length >= 1 && id.length <= 80 && JOB_SAFE.test(id);
}
function jobPublic(row) {
  return {id:row.id,type:row.type,state:row.state,attempts:row.attempts,createdAt:row.created_at,updatedAt:row.updated_at,acknowledged:row.acknowledged_at !== null,
    result:row.result_json === JOB_RESULT ? JSON.parse(JOB_RESULT) : row.error ? {error:row.error} : null};
}
async function jobReadBody(request) {
  // Bound bytes while streaming, including requests without Content-Length.
  if (Number(request.headers.get('Content-Length')) > 4096) throw new Error('body');
  const reader = request.body?.getReader();
  if (!reader) throw new Error('body');
  let size=0; const chunks=[];
  try {
    for (;;) {
      const {done,value}=await reader.read(); if(done) break;
      size += value.byteLength;
      if (size > 4096) { await reader.cancel(); throw new Error('body'); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes=new Uint8Array(size); let offset=0;
  for(const chunk of chunks) { bytes.set(chunk,offset); offset+=chunk.byteLength; }
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
}
function jobValidBody(op, body) {
  if (body?.schemaVersion !== 1) return false;
  if (op === 'create') return jobExact(body,['schemaVersion','type','payload','idempotencyKey']) && body.type === 'noop' &&
    jobExact(body.payload,['probe']) && body.payload.probe === 'connectivity' && typeof body.idempotencyKey === 'string' &&
    body.idempotencyKey.length >= 8 && body.idempotencyKey.length <= 100 && JOB_SAFE.test(body.idempotencyKey);
  if (op === 'claim') return jobExact(body,['schemaVersion']);
  if (!JOB_UUID.test(body.id) || !JOB_UUID.test(body.leaseToken)) return false;
  if (op === 'ack') return jobExact(body,['schemaVersion','id','leaseToken']);
  return body.ok === true ? jobExact(body,['schemaVersion','id','leaseToken','ok','result']) &&
    jobExact(body.result,['probe','agent']) && body.result.probe === 'connectivity' && body.result.agent === 'aqsa-noop-v1' :
    body.ok === false && jobExact(body,['schemaVersion','id','leaseToken','ok','error']) && body.error === 'MOCK_FAILURE';
}
export async function liveJobsRoute(request, env, url, authorizeOwner) {
  if (env.LIVE_PREVIEW_ENABLED !== '1' || env.LIVE_JOBS_ENABLED !== '1') return jobError(404,'disabled');
  if (!env.LIVE_JOBS_DB) return jobError(503,'jobs_unavailable');
  const origin=request.headers.get('Origin'), site=request.headers.get('Sec-Fetch-Site');
  if ((origin && origin !== url.origin) || (site && !['same-origin','none'].includes(site))) return jobError(403,'forbidden');
  const path=url.pathname, owner=path === '/live/jobs';
  const op=owner ? (request.method === 'GET' ? 'get' : 'create') : ({'/live/jobs/claim':'claim','/live/jobs/ack':'ack','/live/jobs/result':'result'})[path];
  if (!op) return jobError(404,'not_found');
  if ((!owner || op === 'create') && request.method !== 'POST') return jobError(405,'method_not_allowed');
  try {
    if (owner) {
      const denied=await authorizeOwner(request); if (denied) return denied;
      // Device bearer credentials never grant browser-owner access.
      if (request.headers.has('Authorization')) return jobError(403,'forbidden');
    } else {
      if (!jobDeviceConfig(env)) return jobError(503,'device_unavailable');
      if (request.headers.get('Authorization') !== 'Bearer '+env.LIVE_JOBS_DEVICE_TOKEN) return jobError(403,'forbidden');
    }
    const db=env.LIVE_JOBS_DB;
    const sql=(query,...values)=>db.prepare(query).bind(...values);
    if (op === 'get') {
      if (url.searchParams.has('id')) {
        const row=await sql('SELECT * FROM live_jobs WHERE actor_id = ? AND id = ?',JOB_ACTOR,url.searchParams.get('id')).first();
        return row ? jobReply(200,{ok:true,job:jobPublic(row)}) : jobError(404,'not_found');
      }
      const rows=await sql('SELECT * FROM live_jobs WHERE actor_id = ? ORDER BY created_at DESC, id DESC LIMIT 20',JOB_ACTOR).all();
      return jobReply(200,{ok:true,jobs:rows.results.map(jobPublic)});
    }
    let body;
    try { body=await jobReadBody(request); } catch { return jobError(400,'invalid_body'); }
    if (!jobValidBody(op,body)) return jobError(400,'invalid_body');
    // A slow upload must not freeze the lease clock before the body arrives.
    const now=Date.now();
    if (op === 'create') {
      if (!jobDeviceConfig(env)) return jobError(503,'device_unavailable');
      const id=crypto.randomUUID();
      const results=await db.batch([
        sql(`INSERT INTO live_jobs (id,schema_version,actor_id,device_id,type,payload_json,idempotency_key,state,created_at,updated_at)
          VALUES (?,1,?,?,'noop',?,?,'queued',?,?) ON CONFLICT(actor_id,idempotency_key) DO NOTHING RETURNING id`,id,JOB_ACTOR,env.LIVE_JOBS_DEVICE_ID,JOB_PAYLOAD,body.idempotencyKey,now,now),
        sql("INSERT OR IGNORE INTO live_job_events (job_id,kind,attempt,at) SELECT id,'queued',0,created_at FROM live_jobs WHERE actor_id = ? AND idempotency_key = ?",JOB_ACTOR,body.idempotencyKey),
        sql('SELECT * FROM live_jobs WHERE actor_id = ? AND idempotency_key = ?',JOB_ACTOR,body.idempotencyKey),
      ]);
      const row=results[2].results[0];
      if (row.type !== 'noop' || row.payload_json !== JOB_PAYLOAD || row.schema_version !== 1) return jobError(409,'idempotency_conflict');
      return jobReply(results[0].results.length ? 201 : 200,{ok:true,job:jobPublic(row)});
    }
    const device=env.LIVE_JOBS_DEVICE_ID;
    if (op === 'claim') {
      const lease=crypto.randomUUID(), until=now+60000;
      // D1 batch is transactional: sweep exhausted leases, reserve one row, then audit it.
      const results=await db.batch([
        sql("INSERT OR IGNORE INTO live_job_events (job_id,kind,attempt,at) SELECT id,'failed',attempts,? FROM live_jobs WHERE device_id = ? AND state IN ('leased','running') AND lease_until <= ? AND attempts >= 3",now,device,now),
        sql("UPDATE live_jobs SET state='failed',error='LEASE_EXHAUSTED',updated_at=? WHERE device_id = ? AND state IN ('leased','running') AND lease_until <= ? AND attempts >= 3",now,device,now),
        sql(`UPDATE live_jobs SET state='leased',lease_token=?,lease_until=?,attempts=attempts+1,acknowledged_at=NULL,updated_at=?
          WHERE id = (SELECT id FROM live_jobs WHERE device_id=? AND type='noop' AND payload_json=? AND attempts<3
            AND (state='queued' OR (state IN ('leased','running') AND lease_until<=?)) ORDER BY created_at,id LIMIT 1)
          AND attempts<3 AND (state='queued' OR (state IN ('leased','running') AND lease_until<=?)) RETURNING *`,lease,until,now,device,JOB_PAYLOAD,now,now),
        sql("INSERT OR IGNORE INTO live_job_events (job_id,kind,attempt,at) SELECT id,'leased',attempts,? FROM live_jobs WHERE lease_token=? AND device_id=?",now,lease,device),
      ]);
      const row=results[2].results[0];
      return row ? jobReply(200,{ok:true,job:{schemaVersion:1,id:row.id,type:'noop',payload:JSON.parse(JOB_PAYLOAD),leaseToken:lease,leaseUntil:until}}) : jobReply(204);
    }
    if (op === 'ack') {
      const results=await db.batch([
        sql("UPDATE live_jobs SET state='running',acknowledged_at=?,updated_at=? WHERE id=? AND device_id=? AND lease_token=? AND state='leased' AND lease_until>? AND payload_json=? RETURNING id",now,now,body.id,device,body.leaseToken,now,JOB_PAYLOAD),
        sql("INSERT OR IGNORE INTO live_job_events (job_id,kind,attempt,at) SELECT id,'running',attempts,acknowledged_at FROM live_jobs WHERE id=? AND device_id=? AND lease_token=? AND state='running' AND lease_until>? AND payload_json=?",body.id,device,body.leaseToken,now,JOB_PAYLOAD),
        sql('SELECT * FROM live_jobs WHERE id=? AND device_id=? AND lease_token=?',body.id,device,body.leaseToken),
      ]);
      const row=results[2].results[0];
      return row?.state === 'running' && row.payload_json === JOB_PAYLOAD && row.lease_until > now ? jobReply(200,{ok:true,id:row.id,state:'running'}) : jobError(409,'lease_conflict');
    }
    const state=body.ok ? 'completed' : 'failed', result=body.ok ? JOB_RESULT : null, error=body.ok ? null : 'MOCK_FAILURE';
    const results=await db.batch([
      sql("UPDATE live_jobs SET state=?,result_json=?,error=?,updated_at=? WHERE id=? AND device_id=? AND lease_token=? AND state='running' AND lease_until>? AND payload_json=? RETURNING id",state,result,error,now,body.id,device,body.leaseToken,now,JOB_PAYLOAD),
      sql('INSERT OR IGNORE INTO live_job_events (job_id,kind,attempt,at) SELECT id,state,attempts,updated_at FROM live_jobs WHERE id=? AND device_id=? AND lease_token=? AND state=? AND result_json IS ? AND error IS ?',body.id,device,body.leaseToken,state,result,error),
      sql('SELECT * FROM live_jobs WHERE id=? AND device_id=? AND lease_token=?',body.id,device,body.leaseToken),
    ]);
    const row=results[2].results[0];
    return row?.state === state && row.payload_json === JOB_PAYLOAD && row.result_json === result && row.error === error ? jobReply(200,{ok:true,id:row.id,state}) : jobError(409,'lease_conflict');
  } catch { return jobError(503,'jobs_unavailable'); }
}
