import {EVENT_KIND,CLASSIFICATIONS,invariant,requireIdentity,textFor,severityFor,validId,discreetText} from './model.mjs';
import {validateVerifiedRecord} from './rules.mjs';
const sha256=async s=>{
 const bytes=new TextEncoder().encode(s);
 return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');
};
const validRecipients=(record,classification)=>{
 const seen=new Set(),recipients=[];
 for(const r of record.recipients){
  invariant(r&&validId(r.userId)&&r.companyId===record.companyId&&['owner','director'].includes(r.role),'INVALID_VERIFIED_RECIPIENT');
  invariant(!(classification==='owner'&&r.role!=='owner'),'OWNER_CONTENT_TO_MANAGER');
  if(seen.has(r.userId))continue;
  seen.add(r.userId);recipients.push({userId:r.userId,role:r.role});
 }
 invariant(recipients.length>0,'NO_AUTHORIZED_RECIPIENTS');
 return recipients;
};
/**
 * resolveVerifiedRecord is a TRUSTED backend-only adapter, NOT request payload data.
 * It MUST look up authoritative record and recipient ACLs. Do not expose publish via public routes.
 */
export function createSuhailNotificationEngine({store,resolveVerifiedRecord,now=()=>Date.now(),importance={}}){
 invariant(store&&typeof resolveVerifiedRecord==='function','TRUSTED_RESOLVER_REQUIRED');
 async function publishSuhailEvent({type,subjectId}){
  invariant(Boolean(EVENT_KIND[type])&&validId(subjectId),'INVALID_EVENT_REQUEST');
  const record=await resolveVerifiedRecord(type,subjectId);
  const when=now(),verified=validateVerifiedRecord(type,subjectId,record,when,importance);
  // A canonical tender duplicate may be displayed in search, but must not create parallel alerts.
  if(type.includes('tender')&&record.duplicateOf&&record.duplicateOf!==record.id)
   return {inserted:false,suppressed:'DUPLICATE_TENDER'};
  const classification=record.classification??'company';
  invariant(CLASSIFICATIONS.includes(classification),'INVALID_CLASSIFICATION');
  const recipients=validRecipients(record,classification);
  const dedupKey=[record.companyId,type,record.id,record.revision,verified.key].join('|');
  const id='suhn_'+(await sha256(dedupKey)).slice(0,48);
  const event={
   id,dedupKey,type,subjectId:record.id,companyId:record.companyId,createdAt:when,
   severity:severityFor(type),classification,
   source:{system:record.source.system,reference:record.source.reference,verifiedAt:record.source.verifiedAt},
   text:type==='job_failed'&&record.failureCount>=3?'تكرر فشل مهمة عمل ويحتاج تدخل.':textFor(type)
  };
  const res=await store.insert(event,recipients);
  return {inserted:res.inserted,event_id:id,type,recipients:recipients.length};
 }
 async function listUserNotifications(identity,filters={}){
  requireIdentity(identity);
  const {type=null,unread=false,after=0,limit=30}=filters;
  invariant((type===null||Boolean(EVENT_KIND[type]))&&typeof unread==='boolean'&&
   Number.isSafeInteger(after)&&after>=0&&Number.isSafeInteger(limit)&&limit>=1&&limit<=50,'INVALID_FILTER');
  return store.list(identity,{type,unread,after,limit});
 }
 async function markNotificationRead(identity,eventId){
  requireIdentity(identity);invariant(validId(eventId),'INVALID_EVENT_ID');
  return {read:await store.markRead(identity,eventId,now())};
 }
 async function getUnreadCount(identity){
  requireIdentity(identity);return {unread:await store.unread(identity)};
 }
 async function getNotificationForDelivery(identity,eventId){
  requireIdentity(identity);
  const inbox=await store.getInbox(identity,eventId);
  if(!inbox)return null;
  const event=await store.getEvent(eventId);
  if(!event||event.companyId!==identity.companyId)return null;
  return {event,publicText:event.classification==='company'?event.text:discreetText};
 }
 async function setPreferences(identity,patch){
  requireIdentity(identity);
  invariant(patch&&typeof patch==='object'&&!Array.isArray(patch),'INVALID_PREFERENCES');
  const allowed=new Set(['telegram','push','audio','mute','quietStart','quietEnd']);
  invariant(Object.keys(patch).length>0&&Object.keys(patch).every(k=>allowed.has(k)),'INVALID_PREFERENCES');
  for(const [key,value] of Object.entries(patch)){
   if(key.startsWith('quiet'))invariant(value===null||typeof value==='string'&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value),'INVALID_QUIET_HOURS');
   else invariant(typeof value==='boolean','INVALID_PREFERENCES');
  }
  return store.setPreferences(identity,patch);
 }
 async function getPreferences(identity){requireIdentity(identity);return store.getPreferences(identity);}
 return {publishSuhailEvent,listUserNotifications,markNotificationRead,getUnreadCount,
  getNotificationForDelivery,setPreferences,getPreferences,store,now};
}
export const publishSuhailEvent=(engine,args)=>engine.publishSuhailEvent(args);
export const listUserNotifications=(engine,identity,filters)=>engine.listUserNotifications(identity,filters);
export const markNotificationRead=(engine,identity,eventId)=>engine.markNotificationRead(identity,eventId);
export const getUnreadCount=(engine,identity)=>engine.getUnreadCount(identity);
