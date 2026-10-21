/** D1 adapter; migration is REVIEW_ONLY and must be reconciled before adoption. */
import {invariant,publicNotification} from './model.mjs';
const run=async(db,sql,...args)=>db.prepare(sql).bind(...args).run();
const one=async(db,sql,...args)=>db.prepare(sql).bind(...args).first();
const all=async(db,sql,...args)=>(await db.prepare(sql).bind(...args).all()).results;
const prefsDefault={telegram:false,push:false,audio:false,mute:false,quietStart:null,quietEnd:null};
const eventRow=r=>r?({id:r.event_id,dedupKey:r.dedup_key,type:r.type,subjectId:r.subject_id,
 companyId:r.company_id,createdAt:r.created_at,classification:r.classification,severity:r.severity,
 source:JSON.parse(r.source_json),text:r.text}):null;
const subRow=r=>r?({id:r.subscription_id,userId:r.user_id,companyId:r.company_id,role:r.role,
 endpoint:r.endpoint,p256dh:r.p256dh,auth:r.auth}):null;
export class D1NotificationStore {
 constructor(db){invariant(Boolean(db?.prepare&&db?.batch),'D1_BINDING_REQUIRED');this.db=db;}
 async insert(e,recipients){
  const old=eventRow(await one(this.db,'SELECT * FROM suhn_events WHERE event_id=?',e.id));
  if(old){invariant(old.dedupKey===e.dedupKey,'EVENT_COLLISION');return {inserted:false,event:old};}
  const batch=[
   this.db.prepare(`INSERT OR IGNORE INTO suhn_events
   (event_id,dedup_key,type,subject_id,company_id,created_at,classification,severity,source_json,text)
   VALUES(?,?,?,?,?,?,?,?,?,?)`).bind(e.id,e.dedupKey,e.type,e.subjectId,e.companyId,e.createdAt,e.classification,e.severity,JSON.stringify(e.source),e.text),
   ...recipients.map(r=>this.db.prepare(`INSERT OR IGNORE INTO suhn_inbox
    (inbox_id,event_id,user_id,company_id,role,classification,created_at)
    SELECT ?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM suhn_events WHERE event_id=? AND dedup_key=?)`)
    .bind(`${e.id}:${r.userId}`,e.id,r.userId,e.companyId,r.role,e.classification,e.createdAt,e.id,e.dedupKey))
  ];
  const batchResults=await this.db.batch(batch);
  const inserted=batchResults[0]?.meta?.changes===1;
  const current=eventRow(await one(this.db,'SELECT * FROM suhn_events WHERE event_id=?',e.id));
  invariant(current?.dedupKey===e.dedupKey,'EVENT_COLLISION');
  return {inserted,event:current};
 }
 async getEvent(id){return eventRow(await one(this.db,'SELECT * FROM suhn_events WHERE event_id=?',id));}
 async getInbox(identity,eventId){
  const r=await one(this.db,`SELECT * FROM suhn_inbox WHERE event_id=? AND user_id=? AND company_id=? AND role=?
  AND (classification!='owner' OR role='owner')`,eventId,identity.userId,identity.companyId,identity.role);
  return r?{id:r.inbox_id,eventId:r.event_id,userId:r.user_id,companyId:r.company_id,
   role:r.role,classification:r.classification,readAt:r.read_at}:null;
 }
 async list(identity,{type=null,unread=false,after=0,limit=30}={}){
  const rows=await all(this.db,`SELECT e.*,i.read_at,
   COALESCE((SELECT json_group_object(channel,status) FROM suhn_deliveries d
    WHERE d.event_id=e.event_id AND d.user_id=i.user_id),'{}') AS deliveries
   FROM suhn_inbox i JOIN suhn_events e ON e.event_id=i.event_id
   WHERE i.user_id=? AND i.company_id=? AND i.role=? AND
   (i.classification!='owner' OR i.role='owner')
   AND i.created_at>? AND (? IS NULL OR e.type=?) AND (?=0 OR i.read_at IS NULL)
   ORDER BY i.created_at DESC,e.event_id DESC LIMIT ?`,
   identity.userId,identity.companyId,identity.role,after,type,type,unread?1:0,limit);
  return rows.map(r=>publicNotification({...eventRow(r),readAt:r.read_at,delivery:JSON.parse(r.deliveries||'{}')}));
 }
 async unread(identity){
  const r=await one(this.db,`SELECT count(*) AS n FROM suhn_inbox
   WHERE user_id=? AND company_id=? AND role=? AND (classification!='owner' OR role='owner') AND read_at IS NULL`,
   identity.userId,identity.companyId,identity.role);return r.n;
 }
 async markRead(identity,id,nowMs){
  const r=await run(this.db,`UPDATE suhn_inbox SET read_at=COALESCE(read_at,?)
   WHERE event_id=? AND user_id=? AND company_id=? AND role=? AND (classification!='owner' OR role='owner')`,
   nowMs,id,identity.userId,identity.companyId,identity.role);
  return r.meta?.changes>0;
 }
 async claimDelivery({key,eventId,userId,channel,target,nowMs}){
  await run(this.db,`INSERT OR IGNORE INTO suhn_deliveries
   (delivery_id,event_id,user_id,channel,target,status,attempts,next_attempt_at,lease_until)
   VALUES(?,?,?,?,?,'pending',0,0,0)`,key,eventId,userId,channel,target);
  const r=await one(this.db,`UPDATE suhn_deliveries
   SET status='sending',attempts=attempts+1,lease_until=?,next_attempt_at=0
   WHERE delivery_id=? AND attempts<5 AND next_attempt_at<=?
   AND status IN ('pending','retryable')
   RETURNING *`,nowMs+60000,key,nowMs);
  return r?{key:r.delivery_id,attempts:r.attempts,status:r.status}:null;
 }
 async finishDelivery(key,status,nowMs,nextAttemptAt=0,receipt=null){
  const r=await run(this.db,`UPDATE suhn_deliveries
   SET status=?,finished_at=?,next_attempt_at=?,lease_until=0,receipt=?
   WHERE delivery_id=? AND status='sending'`,status,nowMs,nextAttemptAt,receipt?String(receipt).slice(0,128):null,key);
  invariant(r.meta?.changes===1,'DELIVERY_NOT_CLAIMED');
 }
 async reconcileExpiredLeases(nowMs){
  const r=await run(this.db,`UPDATE suhn_deliveries SET status='uncertain',finished_at=?,lease_until=0
   WHERE status='sending' AND lease_until<=?`,nowMs,nowMs);
  return r.meta?.changes??0;
 }
 async upsertSubscription(identity,s){
  // Endpoint and encryption keys are confidential and never returned by public feed.
  await run(this.db,`INSERT INTO suhn_push_subscriptions
   (subscription_id,user_id,company_id,role,endpoint,p256dh,auth) VALUES(?,?,?,?,?,?,?)
   ON CONFLICT(subscription_id) DO UPDATE SET endpoint=excluded.endpoint,p256dh=excluded.p256dh,auth=excluded.auth
   WHERE user_id=excluded.user_id AND company_id=excluded.company_id`,
   s.id,identity.userId,identity.companyId,identity.role,s.endpoint,s.p256dh,s.auth);
  return {id:s.id};
 }
 async getSubscription(identity,id){return subRow(await one(this.db,`SELECT * FROM suhn_push_subscriptions
  WHERE subscription_id=? AND user_id=? AND company_id=?`,id,identity.userId,identity.companyId));}
 async listSubscriptions(identity){
  return (await all(this.db,`SELECT * FROM suhn_push_subscriptions WHERE user_id=? AND company_id=?`,
   identity.userId,identity.companyId)).map(subRow);
 }
 async revokeSubscription(identity,id){
  const r=await run(this.db,`DELETE FROM suhn_push_subscriptions WHERE subscription_id=? AND user_id=? AND company_id=?`,
   id,identity.userId,identity.companyId);return r.meta?.changes>0;
 }
 async setPreferences(identity,patch){
  const next={...await this.getPreferences(identity),...patch};
  await run(this.db,`INSERT INTO suhn_preferences(company_id,user_id,data_json) VALUES(?,?,?)
    ON CONFLICT(company_id,user_id) DO UPDATE SET data_json=excluded.data_json`,
   identity.companyId,identity.userId,JSON.stringify(next));return next;
 }
 async getPreferences(identity){
  const r=await one(this.db,`SELECT data_json FROM suhn_preferences WHERE company_id=? AND user_id=?`,
   identity.companyId,identity.userId);
  return r?{...prefsDefault,...JSON.parse(r.data_json)}:{...prefsDefault};
 }
}
