// Suhail R19 pilot: isolated, fail-closed job storage. No legacy queue or printer access.
import {sha256} from '../aqsa-executor/crypto.mjs';
const row=x=>x?{
 id:x.job_id,requestId:x.request_id,userId:x.user_id,companyId:x.company_id,
 recipient:x.recipient,subject:x.subject,body:x.body,state:x.state,
 artifactSha:x.artifact_sha,artifactSize:x.artifact_size,objectKey:x.object_key,
 leaseHash:x.lease_hash,leaseDevice:x.lease_device,leaseUntil:x.lease_until,
 createdAt:x.created_at,updatedAt:x.updated_at,approvedAt:x.approved_at,error:x.error
}:null;
export class R19D1Store {
 constructor(db){this.db=db;}
 async nonce(device,nonce,at){
  // Bounded replay ledger; signatures older than 120 seconds are rejected by the route.
  if(at%97===0)await this.db.prepare('DELETE FROM suhail_r19_nonces WHERE created_at<?').bind(at-600).run();
  const r=await this.db.prepare('INSERT INTO suhail_r19_nonces (device_id,nonce,created_at) VALUES (?,?,?) ON CONFLICT DO NOTHING').bind(device,nonce,at).run();
  return r.meta?.changes===1;
 }
 async create({id,requestId,userId,companyId,recipient,subject,body,at}){
  await this.db.prepare(`INSERT INTO suhail_r19_jobs
   (job_id,request_id,user_id,company_id,recipient,subject,body,state,created_at,updated_at)
   VALUES (?,?,?,?,?,?,?,'queued',?,?) ON CONFLICT(user_id,request_id) DO NOTHING`)
   .bind(id,requestId,userId,companyId,recipient,subject,body,at,at).run();
  return this.byRequest(userId,requestId);
 }
 async byRequest(userId,requestId){return row(await this.db.prepare('SELECT * FROM suhail_r19_jobs WHERE user_id=? AND request_id=?').bind(userId,requestId).first());}
 async get(id){return row(await this.db.prepare('SELECT * FROM suhail_r19_jobs WHERE job_id=?').bind(id).first());}
 async markExpired(at){
  await this.db.prepare(`UPDATE suhail_r19_jobs SET state=CASE WHEN state='review_leased' THEN 'review_uncertain' ELSE 'printer_uncertain' END,
   error='LEASE_EXPIRED_RECONCILE',updated_at=? WHERE state IN ('review_leased','printer_leased') AND lease_until<?`).bind(at,at).run();
 }
 async claim(role,device,token,at,companyId){
  if(typeof companyId!=='string'||!companyId)return null;
  const old=role==='review'?'queued':'print_authorized',next=role==='review'?'review_leased':'printer_leased';
  const hash=await sha256(token);
  return row(await this.db.prepare(`UPDATE suhail_r19_jobs SET state=?,lease_device=?,lease_hash=?,lease_until=?,updated_at=?
    WHERE job_id=(SELECT job_id FROM suhail_r19_jobs WHERE state=? AND company_id=? ORDER BY created_at,job_id LIMIT 1)
    AND state=? AND company_id=? RETURNING *`).bind(next,device,hash,at+300,at,old,companyId,old,companyId).first());
 }
 async reviewed(id,device,hash,artifactSha,size,key,at){
  return row(await this.db.prepare(`UPDATE suhail_r19_jobs SET state='review_ready',artifact_sha=?,artifact_size=?,object_key=?,
   lease_hash=NULL,lease_device=NULL,lease_until=NULL,updated_at=?
   WHERE job_id=? AND state='review_leased' AND lease_device=? AND lease_hash=? AND lease_until>=? RETURNING *`)
   .bind(artifactSha,size,key,at,id,device,hash,at).first());
 }
 async approve(id,userId,hash,at){
  return row(await this.db.prepare(`UPDATE suhail_r19_jobs SET state='print_authorized',approved_at=?,updated_at=?
    WHERE job_id=? AND user_id=? AND state='review_ready' AND artifact_sha=? AND object_key IS NOT NULL RETURNING *`)
    .bind(at,at,id,userId,hash).first());
 }
 async staged(id,device,hash,artifactSha,at){
  return row(await this.db.prepare(`UPDATE suhail_r19_jobs SET state='printer_staged',lease_hash=NULL,lease_device=NULL,
   lease_until=NULL,updated_at=? WHERE job_id=? AND state='printer_leased' AND lease_device=? AND lease_hash=?
   AND lease_until>=? AND artifact_sha=? RETURNING *`).bind(at,id,device,hash,at,artifactSha).first());
 }
 async fail(id,device,hash,role,reason,at){
  const old=role==='review'?'review_leased':'printer_leased',next=role==='review'?'review_failed':'staging_failed';
  return row(await this.db.prepare(`UPDATE suhail_r19_jobs SET state=?,error=?,lease_hash=NULL,lease_device=NULL,
   lease_until=NULL,updated_at=? WHERE job_id=? AND state=? AND lease_device=? AND lease_hash=?
   AND lease_until>=? RETURNING *`).bind(next,reason,at,id,old,device,hash,at).first());
 }
}
