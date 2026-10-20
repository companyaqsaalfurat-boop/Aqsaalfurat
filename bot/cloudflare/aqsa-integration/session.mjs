import {hmacSign,hmacVerify,sha256} from '../aqsa-executor/crypto.mjs';
import {ApiError} from '../aqsa-executor/validation.mjs';
export const json=(v,status=200,headers={})=>new Response(JSON.stringify(v),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff',...headers}});
export const IDLE_SECONDS=900;          // screen locks after 15 minutes without a server call
export const ABSOLUTE_SECONDS=8*3600;   // a session never outlives a working day
const LOGIN_WINDOW=900,IP_LIMIT=10,GLOBAL_LIMIT=50;
const b64=s=>btoa(String.fromCharCode(...new TextEncoder().encode(s)));
const unb64=s=>new TextDecoder().decode(Uint8Array.from(atob(s),c=>c.charCodeAt(0)));
/**
 * Signed cookie + server-side session row. The cookie alone is never enough: the row must exist, not be
 * revoked, be inside idle/absolute limits, and the PIN that created it must still be the configured PIN.
 * store: createLiveSession/readLiveSession/touchLiveSession/revokeLiveSession/setLiveSessionCompany/loginFailures.
 * resolvePin(pin) → {userId,role,companyId,secretFp}|null ; currentFp(role) → fingerprint of today's PIN for that role.
 */
export function createSessionAuth({secret,origin,resolvePin,currentFp=async()=>null,store=null,companies=null,now=()=>Math.floor(Date.now()/1000),secure=true}){
 if(typeof secret!=='string'||secret.length<32)throw new Error('SESSION_SECRET_REQUIRED');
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
  return {verified:true,userId:row.userId,role:row.role,companyId:row.companyId,csrfVerified:mutation,stepUpVerified:false,csrfToken:claims.csrf,
   sid:claims.sid,sidHash:row.sid,absoluteEnd:row.createdAt+ABSOLUTE_SECONDS};
 }
 const ipBucket=async req=>'ip:'+(await sha256('aqsa-login:'+(req.headers.get('cf-connecting-ip')||'unknown'))).slice(0,32);
 async function login(req){
  try{
   sameOrigin(req);
   if(!store)return json({error:'LIVE_NOT_CONFIGURED'},503);
   const data=await readBody(req);
   const t=now(),bucket=await ipBucket(req);
   if(await store.loginFailures(bucket,t,LOGIN_WINDOW,{increment:false})>=IP_LIMIT||
      await store.loginFailures('global',t,LOGIN_WINDOW,{increment:false})>=GLOBAL_LIMIT)return json({error:'LOGIN_LOCKED'},429);
   const identity=typeof data?.pin==='string'&&data.pin.length<=256?await resolvePin(data.pin,req):null;
   if(!identity){
    await store.loginFailures(bucket,t,LOGIN_WINDOW,{increment:true});await store.loginFailures('global',t,LOGIN_WINDOW,{increment:true});
    return json({error:'UNAUTHENTICATED'},401);
   }
   const sid=crypto.randomUUID()+crypto.randomUUID(),csrf=crypto.randomUUID();
   await store.createLiveSession({sid:await sha256(sid),userId:identity.userId,role:identity.role,companyId:identity.companyId,secretFp:identity.secretFp,createdAt:t});
   return json({csrf_token:csrf,expires_in:IDLE_SECONDS,role:identity.role,company_id:identity.companyId},200,{'set-cookie':await cookieFor(sid,csrf,t+IDLE_SECONDS)});
  }catch(e){if(e instanceof ApiError)return json({error:e.code},e.status);throw e;}
 }
 /** GET /session: proves the session is alive and slides the idle window (same sid, same CSRF token). */
 async function refresh(req){
  const who=await verify(req);const t=now();
  await store.touchLiveSession(who.sidHash,t);
  const exp=Math.min(t+IDLE_SECONDS,who.absoluteEnd);
  return json({csrf_token:who.csrfToken,expires_in:Math.max(0,exp-t),role:who.role,company_id:who.companyId,companies:companies??[who.companyId]},200,
   {'set-cookie':await cookieFor(who.sid,who.csrfToken,exp)});
 }
 async function logout(req){
  let who=null;try{who=await verify(req,{mutation:true});}catch(e){if(e.code!=='UNAUTHENTICATED')throw e;}
  if(who)await store.revokeLiveSession(who.sidHash,now());
  return json({ok:true},200,{'set-cookie':clearCookie});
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
 return {verify,login,refresh,logout,switchCompany};
}
