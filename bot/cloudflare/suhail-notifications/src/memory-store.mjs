import {invariant,publicNotification,allowed} from './model.mjs';
const copy=x=>structuredClone(x);
export class MemoryNotificationStore {
 constructor(){this.events=new Map();this.inbox=new Map();this.deliveries=new Map();this.subscriptions=new Map();this.preferences=new Map();}
 async insert(event,recipients){
  const old=this.events.get(event.id);
  if(old){
   invariant(old.dedupKey===event.dedupKey,'EVENT_COLLISION');
   return {inserted:false,event:copy(old)};
  }
  this.events.set(event.id,copy(event));
  for(const r of recipients){
   const id=`${event.id}:${r.userId}`;
   this.inbox.set(id,{id,eventId:event.id,userId:r.userId,companyId:event.companyId,role:r.role,classification:event.classification,readAt:null,createdAt:event.createdAt});
  }
  return {inserted:true,event:copy(event)};
 }
 async getInbox(identity,eventId){
  const x=this.inbox.get(`${eventId}:${identity.userId}`);
  return x&&allowed(identity,x)?copy(x):null;
 }
 async getEvent(eventId){return copy(this.events.get(eventId)??null);}
 async list(identity,{type=null,unread=false,after=0,limit=30}={}){
  const rows=[...this.inbox.values()].filter(x=>allowed(identity,x)&&x.createdAt>after&&(!unread||x.readAt===null)).map(x=>({...x,event:this.events.get(x.eventId)}))
   .filter(x=>!type||x.event.type===type)
   .sort((a,b)=>b.createdAt-a.createdAt||b.id.localeCompare(a.id)).slice(0,limit);
  return rows.map(x=>publicNotification({...x.event,readAt:x.readAt,delivery:this.deliverySummary(x.eventId,x.userId)}));
 }
 async markRead(identity,eventId,nowMs){
  const id=`${eventId}:${identity.userId}`,x=this.inbox.get(id);
  if(!x||!allowed(identity,x))return false;
  if(x.readAt===null)x.readAt=nowMs;
  return true;
 }
 async unread(identity){
  return [...this.inbox.values()].filter(x=>allowed(identity,x)&&x.readAt===null).length;
 }
 deliverySummary(eventId,userId){
  const out={};
  for(const d of this.deliveries.values())if(d.eventId===eventId&&d.userId===userId)out[d.channel]=d.status;
  return out;
 }
 async claimDelivery({key,eventId,userId,channel,target,nowMs}){
  let d=this.deliveries.get(key);
  if(d&&(['sent','uncertain','failed','revoked'].includes(d.status)||d.status==='sending'||d.nextAttemptAt>nowMs||d.attempts>=5))return null;
  if(!d)d={key,eventId,userId,channel,target,attempts:0,nextAttemptAt:0,status:'pending'};
  d.attempts++;d.status='sending';d.leaseUntil=nowMs+60000;d.nextAttemptAt=0;
  this.deliveries.set(key,d);return copy(d);
 }
 async finishDelivery(key,status,nowMs,nextAttemptAt=0,receipt=null){
  const d=this.deliveries.get(key);
  invariant(d&&d.status==='sending','DELIVERY_NOT_CLAIMED');
  d.status=status;d.nextAttemptAt=nextAttemptAt;d.finishedAt=nowMs;d.leaseUntil=0;
  d.receipt=receipt?String(receipt).slice(0,128):null;
 }
 async reconcileExpiredLeases(nowMs){
  let changed=0;
  for(const d of this.deliveries.values())if(d.status==='sending'&&d.leaseUntil<=nowMs){
   d.status='uncertain';d.finishedAt=nowMs;d.leaseUntil=0;changed++;
  }
  return changed;
 }
 async upsertSubscription(identity,sub){
  const id=sub.id;
  this.subscriptions.set(id,{...copy(sub),userId:identity.userId,companyId:identity.companyId,role:identity.role});
  return {id};
 }
 async revokeSubscription(identity,id){
  const s=this.subscriptions.get(id);
  if(!s||s.userId!==identity.userId||s.companyId!==identity.companyId)return false;
  this.subscriptions.delete(id);return true;
 }
 async getSubscription(identity,id){
  const s=this.subscriptions.get(id);
  return s&&s.userId===identity.userId&&s.companyId===identity.companyId?copy(s):null;
 }
 async listSubscriptions(identity){
  return [...this.subscriptions.values()].filter(s=>s.userId===identity.userId&&s.companyId===identity.companyId).map(copy);
 }
 async setPreferences(identity,patch){
  const key=`${identity.companyId}:${identity.userId}`;
  const old=this.preferences.get(key)||{telegram:false,push:false,audio:false,mute:false,quietStart:null,quietEnd:null};
  const next={...old,...patch};this.preferences.set(key,next);return copy(next);
 }
 async getPreferences(identity){
  return copy(this.preferences.get(`${identity.companyId}:${identity.userId}`)||
   {telegram:false,push:false,audio:false,mute:false,quietStart:null,quietEnd:null});
 }
}
