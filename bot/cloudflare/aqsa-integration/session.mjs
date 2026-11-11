import {hmacSign,hmacVerify,sha256} from '../aqsa-executor/crypto.mjs';
import {ApiError} from '../aqsa-executor/validation.mjs';
import {createTrustedDevices,parseDeviceCookie} from './trusted-devices.mjs';
import {capabilitiesFor} from './policy.mjs';
export const json=(v,status=200,headers={})=>new Response(JSON.stringify(v),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff',...headers}});
export const IDLE_SECONDS=900;          // screen locks after 15 minutes without a server call
export const ABSOLUTE_SECONDS=8*3600;   // a session never outlives a working day
export const STEP_UP_SECONDS=300;       // «أكد برمزك»: a fresh PIN proof is valid 5 minutes for sensitive actions
const LOGIN_WINDOW=900,IP_LIMIT=10; // No shared global lockout: anonymous clients must not lock out both accounts.
const b64=s=>btoa(String.fromCharCode(...new TextEncoder().encode(s)));
const unb64=s=>new TextDecoder().decode(Uint8Array.from(atob(s),c=>c.charCodeAt(0)));
/**
 * Signed cookie + server-side session row. The cookie alone is never enough: the row must exist, not be
 * revoked, be inside idle/absolute limits, and the PIN that created it must still be the configured PIN.
 * store: createLiveSession/readLiveSession/touchLiveSession/revokeLiveSession/setLiveSessionCompany/loginFailures.
 * resolvePin(pin) → {userId,role,companyId,secretFp}|null ; currentFp(role) → fingerprint of today's PIN for that role.
 */
export function createSessionAuth({secret,origin,resolvePin,currentFp=async()=>null,store=null,companies=null,now=()=>Math.floor(Date.now()/1000),secure=true,
  trustedDevices=null,policyEnv={},stepUp=false}){
 if(typeof secret!=='string'||secret.length<32)throw new Error('SESSION_SECRET_REQUIRED');
 // «تذكر هذا الجهاز»: null (off) unless AQSA_TRUSTED_DEVICES_ENABLED=1 gave a config and the store supports devices.
 const trusted=trustedDevices&&store?createTrustedDevices({store,config:trustedDevices,currentFp,secure}):null;
 const withCookies=(res,...cookies)=>{for(const c of cookies.filter(Boolean))res.headers.append('set-cookie',c);return res;};
 const sessionView=(role,companyId)=>({role,company_id:companyId,capabilities:capabilitiesFor(role,policyEnv),trusted_devices:!!trusted});
 const sameOrigin=req=>{if(req.headers.get('origin')!==origin)throw new ApiError('ORIGIN_REQUIRED',403);
  const site=req.headers.get('sec-fetch-site');if(site&&!['same-origin','none'].includes(site))throw new ApiError('ORIGIN_REQUIRED',403);};
 const cookieFor=async(sid,csrf,exp)=>{const payload=b64(JSON.stringify({sid,csrf,exp,aud:origin}));
  return `aqsa_session=${payload}.${await hmacSign(secret,payload)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${Math.max(0,exp-now())}${secure?'; Secure':''}`;};
 const clearCookie=`aqsa_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secure?'; Secure':''}`;
 async function readBody(req,max=2048){
  if(Number(req.headers.get('content-length'))>max)throw new ApiError('PAYLOAD_TOO_LARGE',413);
  if(!req.body)throw new ApiError('BAD_JSON');
  const reader=req.body.getReader(),chunks=[];let size=0;
  while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>max){await reader.cancel();throw new ApiError('PAYLOAD_TOO_LARGE',413);}chunks.push(value);}
  const bytes=new Uint8Array(size);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.byteLength;}
  try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}catch{throw new ApiError('BAD_JSON');}
 }
 async function verify(req,{mutation=false}={}){
  const token=(req.headers.get('cookie')||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('aqsa_session='))?.slice(13);
  let claims,row;
  try{
   if(!token||token.length>3000)throw Error();
   const [payload,sig,...rest]=token.split('.');if(rest.length||!await hmacVerify(secret,payload,sig))throw Error();
   claims=JSON.parse(unb64(payload));const t=now();
   if(claims.exp<=t||claims.exp>t+IDLE_SECONDS||claims.aud!==origin||typeof claims.sid!=='string')throw Error();
   if(store){
    row=await store.readLiveSession(await sha256(claims.sid));
    if(!row||row.revokedAt||t-row.createdAt>=ABSOLUTE_SECONDS||t-row.lastSeen>IDLE_SECONDS||!['owner','director'].includes(row.role))throw Error();
    const fp=await currentFp(row.role);if(!fp||fp!==row.secretFp)throw Error();
   }else throw Error();
  }catch{throw new ApiError('UNAUTHENTICATED',401);}
  if(mutation){sameOrigin(req);if(req.headers.get('x-aqsa-csrf')!==claims.csrf)throw new ApiError('CSRF_VERIFICATION_REQUIRED',403);}
  // stepUpVerified is true only for a PIN re-entered on THIS session within STEP_UP_SECONDS (never from login or a device resume).
  const t2=now(),stepUpAt=Number.isSafeInteger(row.stepUpAt)?row.stepUpAt:null;
  const stepUpVerified=stepUp===true&&stepUpAt!==null&&stepUpAt<=t2+5&&t2-stepUpAt<=STEP_UP_SECONDS;
  return {verified:true,userId:row.userId,role:row.role,companyId:row.companyId,csrfVerified:mutation,stepUpVerified,stepUpAt:stepUpVerified?stepUpAt:null,
   csrfToken:claims.csrf,sid:claims.sid,sidHash:row.sid,absoluteEnd:row.createdAt+ABSOLUTE_SECONDS,deviceId:row.deviceId??null};
 }
 const ipBucket=async req=>'ip:'+(await sha256('aqsa-login:'+(req.headers.get('cf-connecting-ip')||'unknown'))).slice(0,32);
 async function login(req){
  try{
   sameOrigin(req);
   if(!store)return json({error:'LIVE_NOT_CONFIGURED'},503);
   const data=await readBody(req);
   const t=now(),bucket=await ipBucket(req);
   if(await store.loginFailures(bucket,t,LOGIN_WINDOW,{increment:false})>=IP_LIMIT)
    return json({error:'LOGIN_LOCKED'},429);
   const identity=typeof data?.pin==='string'&&data.pin.length<=256?await resolvePin(data.pin,req):null;
   if(!identity){
    await store.loginFailures(bucket,t,LOGIN_WINDOW,{increment:true});
    return json({error:'UNAUTHENTICATED'},401);
   }
   const sid=crypto.randomUUID()+crypto.randomUUID(),csrf=crypto.randomUUID();
   // A device problem (e.g. flag on before migration 008) must never block a correct PIN: log in without remembering.
   let device=null;
   if(trusted&&data.remember_device===true){
    try{device=await trusted.enroll({identity,req,now:t});}catch(e){console.warn('TRUSTED_DEVICE_ENROLL_FAILED',e?.message);}
   }
   await store.createLiveSession({sid:await sha256(sid),userId:identity.userId,role:identity.role,companyId:identity.companyId,secretFp:identity.secretFp,createdAt:t,
    ...(device?{deviceId:device.deviceId}:{})});
   return withCookies(json({csrf_token:csrf,expires_in:IDLE_SECONDS,...sessionView(identity.role,identity.companyId),
    device_remembered:!!device,...(device?{device_expires_at:device.expiresAt}:{})}),await cookieFor(sid,csrf,t+IDLE_SECONDS),device?.cookie);
  }catch(e){if(e instanceof ApiError)return json({error:e.code},e.status);throw e;}
 }
 /** GET /session: proves the session is alive and slides the idle window (same sid, same CSRF token). */
 async function refresh(req){
  let who;
  try{who=await verify(req);}
  catch(e){
   // Every page asks GET /session first. A remembered device is resumed right here, so no page needs its own resume code.
   // SameSite=Strict already keeps the device cookie off cross-site requests; Sec-Fetch-Site is checked as well.
   const site=req.headers.get('sec-fetch-site');
   if(e?.code==='UNAUTHENTICATED'&&trusted&&parseDeviceCookie(req)&&(site===null||['same-origin','none'].includes(site))){
    let r;
    try{r=await resumeCore(req);}catch(err){console.warn('TRUSTED_DEVICE_RESUME_FAILED',err?.message);throw e;}
    if(r.status===200)return r;
    // The page contract stays «401 = log in»; the reason travels in the body and a dead device cookie is cleared.
    return withCookies(json({error:'UNAUTHENTICATED',device:(await r.json().catch(()=>({}))).error??null},401),...r.headers.getSetCookie());
   }
   throw e;
  }
  const t=now();
  await store.touchLiveSession(who.sidHash,t);
  const exp=Math.min(t+IDLE_SECONDS,who.absoluteEnd);
  return json({csrf_token:who.csrfToken,expires_in:Math.max(0,exp-t),...sessionView(who.role,who.companyId),companies:companies??[who.companyId]},200,
   {'set-cookie':await cookieFor(who.sid,who.csrfToken,exp)});
 }
 /**
  * POST /session/resume: a remembered device gets a fresh live session without the PIN. The device token rotates;
  * failures share the login IP counter, so the endpoint cannot be used to guess tokens faster than PINs.
  */
 async function resume(req){
  try{sameOrigin(req);return await resumeCore(req);}
  catch(e){if(e instanceof ApiError)return json({error:e.code},e.status);throw e;}
 }
 async function resumeCore(req){
  try{
   if(!trusted)return json({error:'TRUSTED_DEVICES_DISABLED'},404);
   const t=now(),bucket=await ipBucket(req);
   if(await store.loginFailures(bucket,t,LOGIN_WINDOW,{increment:false})>=IP_LIMIT)return json({error:'LOGIN_LOCKED'},429);
   const out=await trusted.resume(req,t);
   if(!out.ok){
    if(out.countFailure)await store.loginFailures(bucket,t,LOGIN_WINDOW,{increment:true});
    return withCookies(json({error:out.error},out.status),out.clear?trusted.clearCookie:null);
   }
   const d=out.device,sid=crypto.randomUUID()+crypto.randomUUID(),csrf=crypto.randomUUID();
   await store.createLiveSession({sid:await sha256(sid),userId:d.userId,role:d.role,companyId:d.companyId,secretFp:d.secretFp,createdAt:t,deviceId:d.deviceId});
   return withCookies(json({csrf_token:csrf,expires_in:IDLE_SECONDS,...sessionView(d.role,d.companyId),resumed:true,device_expires_at:out.expiresAt}),
    await cookieFor(sid,csrf,t+IDLE_SECONDS),out.cookie);
  }catch(e){if(e instanceof ApiError)return json({error:e.code},e.status);throw e;}
 }
 async function logout(req){
  let who=null;try{who=await verify(req,{mutation:true});}catch(e){if(e.code!=='UNAUTHENTICATED')throw e;}
  if(who)await store.revokeLiveSession(who.sidHash,now());
  // Logging out on a remembered device forgets the device too (the next open asks for the PIN again).
  const forgot=who&&trusted?await trusted.forget(req,{userId:who.userId,now:now()}):false;
  return withCookies(json({ok:true,device_forgotten:forgot},200,{'set-cookie':clearCookie}),trusted?trusted.clearCookie:null);
 }
 /** Switch the company this session works for. Conversation context resets in the executor (company mismatch). */
 async function switchCompany(req){
  const who=await verify(req,{mutation:true});
  const data=await readBody(req,512);
  const allowed=companies??[who.companyId];
  if(typeof data?.company_id!=='string'||!allowed.includes(data.company_id))throw new ApiError('COMPANY_NOT_ALLOWED',403);
  await store.setLiveSessionCompany(who.sidHash,data.company_id,now());
  return json({company_id:data.company_id});
 }
 /**
  * POST /session/step-up {pin}: re-enter YOUR PIN to unlock sensitive actions for 5 minutes on this session only.
  * Another account's PIN never works here; wrong PINs count against the same IP lockout as login.
  */
 async function stepUpSession(req){
  try{
   if(stepUp!==true||typeof store?.setLiveSessionStepUp!=='function')return json({error:'STEP_UP_DISABLED'},404);
   const who=await verify(req,{mutation:true});
   const t=now(),bucket=await ipBucket(req);
   if(await store.loginFailures(bucket,t,LOGIN_WINDOW,{increment:false})>=IP_LIMIT)return json({error:'LOGIN_LOCKED'},429);
   const data=await readBody(req,512);
   const identity=typeof data?.pin==='string'&&data.pin.length<=256?await resolvePin(data.pin,req):null;
   if(!identity||identity.userId!==who.userId||identity.role!==who.role){
    await store.loginFailures(bucket,t,LOGIN_WINDOW,{increment:true});
    // Not UNAUTHENTICATED: a wrong PIN here must not look like a lost session to the page.
    return json({error:'STEP_UP_FAILED'},403);
   }
   await store.setLiveSessionStepUp(who.sidHash,t,who.userId);
   return json({ok:true,step_up_expires_in:STEP_UP_SECONDS});
  }catch(e){if(e instanceof ApiError)return json({error:e.code},e.status);throw e;}
 }
 return {verify,login,refresh,logout,switchCompany,resume,stepUp:stepUpSession,trustedDevicesEnabled:!!trusted,stepUpEnabled:stepUp===true};
}
