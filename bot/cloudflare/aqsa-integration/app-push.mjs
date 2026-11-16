/**
 * V3 app: Web Push «tickle» (TG-4, flag AQSA_APP_PUSH=1) and laptop sensitive approvals (TG-3, flag AQSA_APP_LAPTOP_APPROVALS=1).
 * Both are mounted by createAppV3Api (app-v3.mjs); with a flag off the matching routes answer null (= 404) and nothing is stored.
 *
 *  Push (any logged-in owner/director):
 *   GET  /api/aqsa/v1/app/push/key          -> {ok, key}        VAPID public key only (base64url, 65 bytes uncompressed)
 *   POST /api/aqsa/v1/app/push/subscribe    {endpoint}          session + CSRF; https + known push services; max 5 per user
 *   POST /api/aqsa/v1/app/push/unsubscribe  {endpoint}
 *   GET  /api/aqsa/v1/app/push/latest       -> {ok,title,body,link}   what the service worker shows after a data-less tickle
 *   POST /api/aqsa/v1/app/push/test         owner only: tickle to the current user
 *  Laptop approvals (OWNER ONLY = isAdmin; the manager always gets 403):
 *   GET  /api/aqsa/v1/app/approvals                          -> {ok, approvals:[{id,op,desc,who,at,args}], step_up_required}
 *   POST /api/aqsa/v1/app/approvals/decide {id, decision:'approve'|'reject'}   session + CSRF + fresh step-up when AQSA_STEP_UP_ENABLED=1
 *
 * The push is data-less: an EMPTY POST signed with VAPID (RFC 8292, ES256 JWT via Web Crypto). No payload encryption, no text at the push
 * service. The service worker then fetches /push/latest with the session cookie, so a device without a session only sees a generic line.
 *
 * KV layout (OFFICE_KV, no D1 migration):
 *   push:vapid                 {jwk}  the ECDSA P-256 private JWK, generated on first use. NEVER returned by any API (only the public key is).
 *                              The owner may later move the private key to a Cloudflare secret (VAPID_PRIVATE_JWK, JSON) — it takes precedence.
 *   push:subs:owner|director   [{uid,endpoint,at}]  subscriptions by role (so no KV list is needed); max 5 per uid
 *   push:latest:owner|director {title,body,link,at}  last text to show for that role (written by sendPushTickle's `latest`)
 * For notifyEvent (other card): `await sendPushTickle(env,{audience:'owner'|'manager'|'both',userIds?,latest?:{title,body,link}})`.
 * Keep `latest` text discreet (no tender titles or amounts), exactly like the bell.
 */
import {json} from './session.mjs';
import {ApiError,safeError} from '../aqsa-executor/validation.mjs';
import {isAdmin,requireFreshStepUp} from './policy.mjs';

export const PUSH_MAX_PER_USER=5;
export const LATEST_TTL_SECONDS=3600;
const VAPID_SUB='mailto:info@aqsaalfurat.com';
const HOSTS=['fcm.googleapis.com','updates.push.services.mozilla.com','web.push.apple.com'];
const ROLE_OF={owner:'owner',manager:'director',director:'director'};
const GENERIC={title:'أقصى الفرات',body:'عندك إشعار جديد',link:'#/'};
const APPROVAL_TTL_MS=3600*1000,FEED_MAX=40;

const b64u=bytes=>btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
const unb64u=s=>Uint8Array.from(atob(String(s).replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
const utf8b64u=s=>b64u(new TextEncoder().encode(s));
const ALG={name:'ECDSA',namedCurve:'P-256'};

/** Valid push endpoint: https, no credentials, host is one of the known push services. */
export function validPushEndpoint(v){
 if(typeof v!=='string'||v.length>2048)return null;
 let u;try{u=new URL(v);}catch{return null;}
 if(u.protocol!=='https:'||u.username||u.password||u.port&&u.port!=='443')return null;
 const h=u.hostname.toLowerCase();
 if(!(HOSTS.includes(h)||/^[a-z0-9-]+(\.[a-z0-9-]+)*\.notify\.windows\.com$/.test(h)))return null;
 return u.toString();
}

/** VAPID key pair: from KV, else generated once (or a Cloudflare secret VAPID_PRIVATE_JWK if the owner added one). */
export async function loadVapid(env){
 let jwk=null;
 if(env.VAPID_PRIVATE_JWK){try{jwk=JSON.parse(env.VAPID_PRIVATE_JWK);}catch{jwk=null;}}
 if(!jwk&&env.OFFICE_KV){
  const raw=await env.OFFICE_KV.get('push:vapid');
  try{jwk=raw?JSON.parse(raw)?.jwk:null;}catch{jwk=null;}
  if(!jwk){
   const pair=await crypto.subtle.generateKey(ALG,true,['sign','verify']);
   jwk=await crypto.subtle.exportKey('jwk',pair.privateKey);
   await env.OFFICE_KV.put('push:vapid',JSON.stringify({jwk,at:Date.now()}));
   const again=await env.OFFICE_KV.get('push:vapid'); // lost a first-use race? use whoever won
   try{jwk=JSON.parse(again).jwk;}catch{/* keep ours */}
  }
 }
 if(!jwk?.d||!jwk.x||!jwk.y)throw new ApiError('PUSH_KEY_UNAVAILABLE',503);
 const publicKey=b64u(new Uint8Array([4,...unb64u(jwk.x),...unb64u(jwk.y)]));
 const key=await crypto.subtle.importKey('jwk',{kty:'EC',crv:'P-256',x:jwk.x,y:jwk.y,d:jwk.d,ext:true},ALG,false,['sign']);
 return {key,publicKey};
}
export async function vapidAuthorization(vapid,endpoint,now=Date.now()){
 const aud=new URL(endpoint).origin;
 const head=utf8b64u(JSON.stringify({typ:'JWT',alg:'ES256'}));
 const body=utf8b64u(JSON.stringify({aud,exp:Math.floor(now/1000)+12*3600,sub:VAPID_SUB}));
 const sig=await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},vapid.key,new TextEncoder().encode(head+'.'+body));
 return 'vapid t='+head+'.'+body+'.'+b64u(sig)+', k='+vapid.publicKey;
}

const readList=async(kv,role)=>{try{const v=JSON.parse(await kv.get('push:subs:'+role)||'[]');return Array.isArray(v)?v:[];}catch{return [];}};
const roles=aud=>aud==='owner'?['owner']:aud==='manager'?['director']:aud==='both'?['owner','director']:[];

/**
 * Send an EMPTY signed push to every subscribed device of the audience. Never throws (a failed push must not break the caller).
 * `latest` (optional) is stored for the audience so the service worker can show it; without it the worker shows the previous
 * text or the generic line. 404/410 from the push service removes that subscription.
 */
export async function sendPushTickle(env,{audience,userIds=null,latest=null}={},{fetchImpl=globalThis.fetch,now=Date.now}={}){
 const out={sent:0,removed:0,failed:0};
 try{
  if(env?.AQSA_APP_PUSH!=='1'||!env.OFFICE_KV)return {...out,skipped:true};
  const rs=roles(audience);if(!rs.length)return {...out,skipped:true};
  if(latest){
   const t={title:String(latest.title||GENERIC.title).slice(0,80),body:String(latest.body||GENERIC.body).slice(0,160),
    link:typeof latest.link==='string'&&/^#\/[\w\/%.-]{0,120}$/.test(latest.link)?latest.link:'#/',at:now()};
   for(const r of rs)await env.OFFICE_KV.put('push:latest:'+r,JSON.stringify(t),{expirationTtl:LATEST_TTL_SECONDS});
  }
  const vapid=await loadVapid(env);
  for(const role of rs){
   const list=await readList(env.OFFICE_KV,role),dead=new Set();
   for(const s of list){
    if(Array.isArray(userIds)&&!userIds.includes(s.uid))continue;
    try{
     const r=await fetchImpl(s.endpoint,{method:'POST',headers:{TTL:'3600',Urgency:'high',Authorization:await vapidAuthorization(vapid,s.endpoint,now()),'Content-Length':'0'}});
     if(r.status===404||r.status===410){dead.add(s.endpoint);out.removed++;}
     else if(r.ok)out.sent++;else out.failed++;
    }catch{out.failed++;}
   }
   if(dead.size)await env.OFFICE_KV.put('push:subs:'+role,JSON.stringify((await readList(env.OFFICE_KV,role)).filter(s=>!dead.has(s.endpoint))));
  }
 }catch(e){console.warn('PUSH_TICKLE_FAILED',e?.message);out.failed++;}
 return out;
}

async function readJson(req){
 if(req.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase()!=='application/json')throw new ApiError('JSON_REQUIRED',415);
 const text=await req.text();
 if(text.length>4096)throw new ApiError('PAYLOAD_TOO_LARGE',413);
 try{const v=JSON.parse(text);if(!v||typeof v!=='object'||Array.isArray(v))throw 0;return v;}catch{throw new ApiError('BAD_JSON',400);}
}
const method=(req,m)=>{if(req.method!==m)throw new ApiError('METHOD_NOT_ALLOWED',405);};

/** Pending sensitive laptop approvals still within their hour (same KV list the Telegram flow writes: ap:list). */
async function pendingApprovals(kv){
 let l=[];try{l=JSON.parse(await kv.get('ap:list')||'[]');}catch{l=[];}
 const now=Date.now();return (Array.isArray(l)?l:[]).filter(a=>a&&typeof a.id==='string'&&now-a.at<APPROVAL_TTL_MS);
}

/**
 * @param decideApproval (id,'approve'|'reject') => decideLaptopApproval(env,...) — the SAME core the Telegram lvok:/lvno: buttons call.
 */
export function createAppPushApi({verifySession,policyEnv={},env={},kv=null,decideApproval=null}){
 const pushOn=env.AQSA_APP_PUSH==='1'&&!!kv,approvalsOn=env.AQSA_APP_LAPTOP_APPROVALS==='1'&&!!kv&&typeof decideApproval==='function';
 if(!pushOn&&!approvalsOn)return null;
 const push={env:{...env,OFFICE_KV:kv}};
 return {async fetch(req,path){
  try{
   if(pushOn&&path.startsWith('/api/aqsa/v1/app/push/')){
    const rest=path.slice('/api/aqsa/v1/app/push/'.length),role=r=>ROLE_OF[r];
    if(rest==='key'){
     method(req,'GET');await verifySession(req,{mutation:false});
     return json({ok:true,key:(await loadVapid(push.env)).publicKey});
    }
    if(rest==='latest'){
     method(req,'GET');const who=await verifySession(req,{mutation:false});
     let t=null;try{t=JSON.parse(await kv.get('push:latest:'+role(who.role))||'null');}catch{t=null;}
     const ok=t&&Date.now()-t.at<LATEST_TTL_SECONDS*1000;
     return json({ok:true,title:ok?t.title:GENERIC.title,body:ok?t.body:GENERIC.body,link:ok?t.link:GENERIC.link});
    }
    if(rest==='subscribe'||rest==='unsubscribe'){
     method(req,'POST');const who=await verifySession(req,{mutation:true}),r=role(who.role);
     if(!r)throw new ApiError('NOT_AUTHORIZED',403);
     const b=await readJson(req),endpoint=validPushEndpoint(b.endpoint);
     if(!endpoint)throw new ApiError('PUSH_ENDPOINT_INVALID',400);
     let list=(await readList(kv,r)).filter(s=>s.endpoint!==endpoint);
     if(rest==='subscribe'){
      const mine=list.filter(s=>s.uid===who.userId);
      if(mine.length>=PUSH_MAX_PER_USER){ // oldest of this user's goes, the new device wins
       const drop=new Set(mine.sort((a,c)=>a.at-c.at).slice(0,mine.length-PUSH_MAX_PER_USER+1).map(s=>s.endpoint));
       list=list.filter(s=>!drop.has(s.endpoint));
      }
      list.push({uid:who.userId,endpoint,at:Date.now()});
     }
     await kv.put('push:subs:'+r,JSON.stringify(list));
     return json({ok:true,subscribed:rest==='subscribe'});
    }
    if(rest==='test'){
     method(req,'POST');const who=await verifySession(req,{mutation:true});
     if(!isAdmin(who))throw new ApiError('NOT_AUTHORIZED',403);
     const r=await sendPushTickle(push.env,{audience:'owner',userIds:[who.userId],latest:{title:'أقصى الفرات',body:'تجربة الإشعار: شغّال',link:'#/tools'}});
     return json({ok:true,...r});
    }
    return null;
   }
   if(approvalsOn&&(path==='/api/aqsa/v1/app/approvals'||path==='/api/aqsa/v1/app/approvals/decide')){
    if(path.endsWith('/approvals')){
     method(req,'GET');const who=await verifySession(req,{mutation:false});
     if(!isAdmin(who))throw new ApiError('NOT_AUTHORIZED',403);
     const list=await pendingApprovals(kv);
     return json({ok:true,step_up_required:policyEnv.AQSA_STEP_UP_ENABLED==='1',
      approvals:list.map(a=>({id:a.id,op:String(a.op||'').slice(0,40),desc:String(a.desc||'').slice(0,200),who:String(a.who||'').slice(0,60),at:a.at,
       args:(Array.isArray(a.args)?a.args:[]).slice(0,6).map(x=>String(x).slice(0,160))}))});
    }
    method(req,'POST');const who=await verifySession(req,{mutation:true});
    if(!isAdmin(who))throw new ApiError('NOT_AUTHORIZED',403);
    requireFreshStepUp(who,policyEnv);
    const b=await readJson(req);
    if(!/^apr-[0-9a-f-]{36}$/.test(String(b.id))||!['approve','reject'].includes(b.decision))throw new ApiError('BAD_REQUEST',400);
    const r=await decideApproval(b.id,b.decision);
    if(!r.ok){
     const map={APPROVAL_REPLAY:409,APPROVAL_EXPIRED:410,NOT_FOUND:404,NOT_A_LAPTOP_APPROVAL:404};
     return json({ok:false,error:r.error||'LIVE_ERROR'},map[r.error]||502);
    }
    // same bookkeeping as the Telegram callback: drop it from the pending list and write the feed line
    const pending=(await pendingApprovals(kv)),item=pending.find(a=>a.id===b.id);
    await kv.put('ap:list',JSON.stringify(pending.filter(a=>a.id!==b.id)));
    let feed=[];try{feed=JSON.parse(await kv.get('feed')||'[]');}catch{feed=[];}
    const ok=b.decision==='approve';
    feed.unshift({k:ok?'ok':'no',t:Date.now(),x:((ok?'✅ وافقت: ':'❌ رفضت: ')+String(item?.desc||'أمر حساس')).slice(0,600)});
    await kv.put('feed',JSON.stringify(feed.slice(0,FEED_MAX)));
    return json({ok:true,decision:b.decision,state:r.state??null,sent:ok&&r.state==='queued'});
   }
   return null;
  }catch(e){const {code,status}=safeError(e);return json({error:code},status);}
 }};
}
