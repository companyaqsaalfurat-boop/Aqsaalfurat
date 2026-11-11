/**
 * الأجهزة وسجل التدقيق:
 *   GET  /api/aqsa/v1/session/devices            أجهزتي (op.devices.self) — ?all=1 كل الحسابات (admin.devices، للمالك)
 *   POST /api/aqsa/v1/session/devices/revoke     {device_id}: جهازي، أو أي جهاز للمالك
 *   POST /api/aqsa/v1/session/devices/revoke-all {scope:'mine'|'everyone', keep_current:boolean}
 *   GET  /api/aqsa/v1/admin/audit?limit=&before= سجل من سوّى شنو ومتى (admin.audit، للمالك)
 * Every answer is a view: no token hashes, PIN fingerprints, prompts or document text ever leave the store here.
 */
import {json} from './session.mjs';
import {ApiError,safeError} from '../aqsa-executor/validation.mjs';
import {can,requireCapability,requireFreshStepUp} from './policy.mjs';

const DEVICE_ID=/^dev_[a-f0-9]{24}$/;
const USERS={harith:'حارث',hussein:'المدير'};

async function readJson(req,max=512){
 if(req.headers.get('content-type')?.split(';')[0]?.trim()!=='application/json')throw new ApiError('JSON_REQUIRED',415);
 const raw=await req.text();
 if(raw.length>max)throw new ApiError('PAYLOAD_TOO_LARGE',413);
 try{const v=JSON.parse(raw);if(!v||typeof v!=='object'||Array.isArray(v))throw 0;return v;}catch{throw new ApiError('BAD_JSON',400);}
}
const view=(d,who,now)=>({device_id:d.deviceId,user:d.userId,user_name:USERS[d.userId]??d.userId,role:d.role,label:d.label,
 created_at:d.createdAt,last_used_at:d.lastUsedAt,expires_at:d.expiresAt,revoked_at:d.revokedAt??null,revoked_reason:d.revokedReason??null,
 active:!d.revokedAt&&d.expiresAt>now,current:d.deviceId===who.deviceId});

export function createDevicesApi({verifySession,store,policyEnv={},enabled=false,now=()=>Math.floor(Date.now()/1000)}){
 // Device routes need migration 008 and the flag; the audit route reads aqex_audit, which exists since migration 001.
 const ready=enabled===true&&['listTrustedDevices','revokeTrustedDevice','readTrustedDevice'].every(k=>typeof store?.[k]==='function');
 async function revokeMany(list,who,{keepCurrent}){
  let n=0;
  for(const d of list)if(!d.revokedAt&&!(keepCurrent&&d.deviceId===who.deviceId)&&
    await store.revokeTrustedDevice(d.deviceId,{reason:'revoked_by_'+who.userId,actor:who.userId,now:now()}))n++;
  return n;
 }
 return Object.freeze({async fetch(req){
  const url=new URL(req.url),path=url.pathname;
  const known={'/api/aqsa/v1/session/devices':'GET','/api/aqsa/v1/session/devices/revoke':'POST',
   '/api/aqsa/v1/session/devices/revoke-all':'POST','/api/aqsa/v1/admin/audit':'GET'}[path];
  if(!known)return null;
  try{
   if(req.method!==known)return json({error:'METHOD_NOT_ALLOWED'},405);
   const who=await verifySession(req,{mutation:known==='POST'});
   if(path==='/api/aqsa/v1/admin/audit'){
    requireCapability(who,'admin.audit',policyEnv);
    if(typeof store.readAudit!=='function')return json({error:'AUDIT_UNAVAILABLE'},503);
    const limit=Math.min(200,Math.max(1,Number(url.searchParams.get('limit'))||100));
    const b=url.searchParams.get('before'),before=b===null?null:Number(b);
    if(before!==null&&!(Number.isSafeInteger(before)&&before>0))throw new ApiError('INVALID_CURSOR',400);
    const rows=await store.readAudit({limit,before});
    return json({events:rows.map(e=>({id:e.eventId,type:e.eventType,entity:e.entityId,actor:e.actorId,actor_name:USERS[e.actorId]??e.actorId,at:e.at,code:e.code})),
     next_before:rows.length===limit?rows.at(-1).eventId:null});
   }
   if(!ready)return json({error:'TRUSTED_DEVICES_DISABLED'},404);
   requireCapability(who,'op.devices.self',policyEnv);
   const t=now();
   if(path==='/api/aqsa/v1/session/devices'){
    const all=url.searchParams.get('all')==='1';
    if(all)requireCapability(who,'admin.devices',policyEnv);
    const list=await store.listTrustedDevices({userId:all?null:who.userId});
    return json({devices:list.map(d=>view(d,who,t)),scope:all?'everyone':'mine'});
   }
   const body=await readJson(req);
   if(path==='/api/aqsa/v1/session/devices/revoke'){
    if(!DEVICE_ID.test(body.device_id??''))throw new ApiError('INVALID_DEVICE',400);
    const d=await store.readTrustedDevice(body.device_id);
    // Someone else's device: owner only. An unknown id answers like a foreign one (no probing).
    if(!d||(d.userId!==who.userId&&!can(who,'admin.devices',policyEnv)))throw new ApiError('NOT_FOUND',404);
    // Ending someone else's device is an admin action: fresh PIN when step-up is on. Your own device never needs it.
    if(d.userId!==who.userId)requireFreshStepUp(who,policyEnv);
    const revoked=await store.revokeTrustedDevice(d.deviceId,{reason:'revoked_by_'+who.userId,actor:who.userId,now:t});
    return json({revoked,current:d.deviceId===who.deviceId});
   }
   // revoke-all
   if(!['mine','everyone'].includes(body.scope))throw new ApiError('INVALID_SCOPE',400);
   if(body.scope==='everyone'){requireCapability(who,'admin.devices',policyEnv);requireFreshStepUp(who,policyEnv);}
   const list=await store.listTrustedDevices({userId:body.scope==='mine'?who.userId:null});
   const keepCurrent=body.keep_current===true;
   const revoked=await revokeMany(list,who,{keepCurrent});
   const sessions=typeof store.revokeLiveSessionsFor==='function'?await store.revokeLiveSessionsFor({userId:body.scope==='mine'?who.userId:null,
    exceptSid:keepCurrent?who.sidHash:null,actor:who.userId,now:now()}):0;
   return json({revoked,sessions_ended:sessions,kept_current:keepCurrent});
  }catch(e){const {code,status}=safeError(e);return json({error:code},status);}
 }});
}
