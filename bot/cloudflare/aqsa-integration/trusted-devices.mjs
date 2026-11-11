/**
 * «تذكر هذا الجهاز»: دخول بالرمز مرة وحدة على الجهاز، وبعدها سُهيل يرجع لحاله بدون رمز لحد ما الجهاز ينلغى أو تخلص مدته.
 *
 * Design (OAuth-style rotating refresh token, adapted to a two-user PWA on one origin):
 * - Enrolment happens only inside a successful PIN login with remember_device=true.
 * - The browser keeps `aqsa_device=<device_id>.<token>`: HttpOnly, Secure, SameSite=Strict, Path=/api/aqsa/v1/session,
 *   so it is sent only to the session endpoints, never to the rest of the API and never readable by page scripts.
 * - Only sha256(token) is stored. Every resume rotates the token. Presenting the PREVIOUS token after the grace window
 *   means a copy was taken: the device is revoked with all its live sessions (reuse detection), and audited.
 * - A device is bound to the PIN fingerprint of its role: changing the PIN logs every device of that role out.
 * - Sliding idle expiry (default 30 days) with an absolute cap (default 90 days). Revocable at any time by the owner
 *   (all devices) or by the user (own devices). Short live sessions (15 min idle / 8 h) are unchanged; a trusted device
 *   just mints a new one silently.
 */
import {sha256} from '../aqsa-executor/crypto.mjs';

export const DEVICE_COOKIE='aqsa_device';
export const DEVICE_COOKIE_PATH='/api/aqsa/v1/session';
export const RESUME_GRACE_SECONDS=30;     // two tabs resuming at once: the loser retries, nobody is revoked
export const MAX_ACTIVE_DEVICES_PER_USER=10;
const DEVICE_ID=/^dev_[a-f0-9]{24}$/,TOKEN=/^[A-Za-z0-9_-]{43}$/;

const hex=bytes=>[...bytes].map(b=>b.toString(16).padStart(2,'0')).join('');
const b64url=bytes=>btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
const randomToken=()=>b64url(crypto.getRandomValues(new Uint8Array(32)));
const tokenHash=token=>sha256('aqsa-device-token:'+token);

/** Days from an env value, clamped; a bad value falls back to the default instead of failing open. */
export function deviceDays(value,fallback,min,max){
 const n=Number(value);
 return Number.isInteger(n)&&n>=min&&n<=max?n:fallback;
}
export function trustedDeviceConfig(env={}){
 if(env.AQSA_TRUSTED_DEVICES_ENABLED!=='1')return null;
 const idle=deviceDays(env.AQSA_DEVICE_IDLE_DAYS,30,1,90),max=deviceDays(env.AQSA_DEVICE_MAX_DAYS,90,1,365);
 return Object.freeze({idleSeconds:idle*86400,absoluteSeconds:Math.max(idle,max)*86400});
}

/** Coarse, privacy-friendly label («iPhone · Safari»); the full user agent is never stored. */
export function deviceLabel(ua=''){
 const s=String(ua);
 const os=/iPhone/.test(s)?'iPhone':/iPad/.test(s)?'iPad':/Android/.test(s)?'Android':/Windows/.test(s)?'Windows':
  /Macintosh|Mac OS X/.test(s)?'Mac':/Linux/.test(s)?'Linux':'جهاز';
 const browser=/Edg\//.test(s)?'Edge':/SamsungBrowser/.test(s)?'Samsung':/Firefox|FxiOS/.test(s)?'Firefox':
  /Chrome|CriOS/.test(s)?'Chrome':/Safari/.test(s)?'Safari':'متصفح';
 return os+' · '+browser;
}

export function parseDeviceCookie(req){
 const raw=(req.headers.get('cookie')||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(DEVICE_COOKIE+'='));
 if(!raw)return null;
 const [deviceId,token,...rest]=raw.slice(DEVICE_COOKIE.length+1).split('.');
 return !rest.length&&DEVICE_ID.test(deviceId??'')&&TOKEN.test(token??'')?{deviceId,token}:null;
}

export function createTrustedDevices({store,config,currentFp,roles=['owner','director'],secure=true}){
 if(!config)return null;
 for(const k of ['createTrustedDevice','readTrustedDevice','rotateTrustedDevice','revokeTrustedDevice','listTrustedDevices'])
  if(typeof store?.[k]!=='function')throw Error('TRUSTED_DEVICE_STORE_REQUIRED');
 const {idleSeconds,absoluteSeconds}=config;
 const cookie=(deviceId,token,maxAge)=>
  `${DEVICE_COOKIE}=${deviceId}.${token}; HttpOnly; SameSite=Strict; Path=${DEVICE_COOKIE_PATH}; Max-Age=${Math.max(0,maxAge)}${secure?'; Secure':''}`;
 const clearCookie=`${DEVICE_COOKIE}=; HttpOnly; SameSite=Strict; Path=${DEVICE_COOKIE_PATH}; Max-Age=0${secure?'; Secure':''}`;
 const fail=(status,error,{countFailure=false,clear=true}={})=>({ok:false,status,error,countFailure,clear});

 /** Called only after the PIN was verified. Returns the Set-Cookie value for the new device. */
 async function enroll({identity,req,now}){
  const deviceId='dev_'+hex(crypto.getRandomValues(new Uint8Array(12))),token=randomToken();
  const expiresAt=now+Math.min(idleSeconds,absoluteSeconds);
  // Keep the list short and meaningful: the oldest active device of this user makes room.
  const active=(await store.listTrustedDevices({userId:identity.userId})).filter(d=>!d.revokedAt&&d.expiresAt>now);
  for(const old of active.sort((a,b)=>a.lastUsedAt-b.lastUsedAt).slice(0,Math.max(0,active.length-MAX_ACTIVE_DEVICES_PER_USER+1)))
   await store.revokeTrustedDevice(old.deviceId,{reason:'limit',actor:identity.userId,now});
  await store.createTrustedDevice({deviceId,userId:identity.userId,role:identity.role,companyId:identity.companyId,
   secretFp:identity.secretFp,label:deviceLabel(req.headers.get('user-agent')),tokenHash:await tokenHash(token),createdAt:now,expiresAt});
  return {deviceId,expiresAt,cookie:cookie(deviceId,token,expiresAt-now)};
 }

 /** Validates and ROTATES the device token. On success the caller mints a new live session for `device`. */
 async function resume(req,now){
  const parsed=parseDeviceCookie(req);
  if(!parsed)return fail(401,'DEVICE_NOT_REMEMBERED',{clear:false});
  const row=await store.readTrustedDevice(parsed.deviceId);
  if(!row)return fail(401,'DEVICE_UNKNOWN',{countFailure:true});
  if(row.revokedAt)return fail(401,'DEVICE_REVOKED');
  if(row.expiresAt<=now||now-row.createdAt>=absoluteSeconds||!roles.includes(row.role))return fail(401,'DEVICE_EXPIRED');
  const fp=await currentFp(row.role);
  if(!fp||fp!==row.secretFp){
   await store.revokeTrustedDevice(row.deviceId,{reason:'pin_changed',actor:'system',now});
   return fail(401,'DEVICE_EXPIRED');
  }
  const presented=await tokenHash(parsed.token);
  if(presented!==row.tokenHash){
   if(row.prevTokenHash&&presented===row.prevTokenHash){
    // Another tab (or a retried request) rotated a moment ago; the cookie jar already holds the new token.
    if(now-(row.rotatedAt??0)<=RESUME_GRACE_SECONDS)return fail(409,'RESUME_RETRY',{clear:false});
    await store.revokeTrustedDevice(row.deviceId,{reason:'token_reuse',actor:'system',now});
    return fail(401,'DEVICE_REVOKED');
   }
   return fail(401,'DEVICE_UNKNOWN',{countFailure:true});
  }
  const token=randomToken(),expiresAt=Math.min(now+idleSeconds,row.createdAt+absoluteSeconds);
  const rotated=await store.rotateTrustedDevice({deviceId:row.deviceId,oldHash:presented,newHash:await tokenHash(token),now,expiresAt});
  if(!rotated)return fail(409,'RESUME_RETRY',{clear:false});
  return {ok:true,device:row,expiresAt,cookie:cookie(row.deviceId,token,expiresAt-now)};
 }

 /** Logout on a remembered device forgets it, but only when the request proves it holds the device's current token. */
 async function forget(req,{userId,now}){
  const parsed=parseDeviceCookie(req);
  if(!parsed)return false;
  const row=await store.readTrustedDevice(parsed.deviceId);
  if(!row||row.revokedAt||row.userId!==userId)return false;
  const presented=await tokenHash(parsed.token);
  if(presented!==row.tokenHash&&presented!==row.prevTokenHash)return false;
  await store.revokeTrustedDevice(row.deviceId,{reason:'logout',actor:userId,now});
  return true;
 }
 return Object.freeze({enroll,resume,forget,clearCookie,config});
}
