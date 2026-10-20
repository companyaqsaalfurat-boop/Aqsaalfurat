import {hmacSign,hmacVerify} from '../aqsa-executor/crypto.mjs';
import {ApiError} from '../aqsa-executor/validation.mjs';
export const json=(v,status=200,headers={})=>new Response(JSON.stringify(v),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff',...headers}});
export function createSessionAuth({secret,origin,resolvePin,now=()=>Math.floor(Date.now()/1000),secure=true}){
 if(typeof secret!=='string'||secret.length<32)throw new Error('SESSION_SECRET_REQUIRED');
 const sameOrigin=req=>{if(req.headers.get('origin')!==origin)throw new ApiError('ORIGIN_REQUIRED',403);};
 async function verify(req,{mutation=false}={}){
  const token=(req.headers.get('cookie')||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('aqsa_session='))?.slice(13);
  try{
   if(!token||token.length>3000)throw Error();
   const [payload,sig,...rest]=token.split('.');if(rest.length||!await hmacVerify(secret,payload,sig))throw Error();
   const s=JSON.parse(atob(payload));if(s.exp<=now()||s.exp>now()+900||s.aud!==origin||!['owner','director'].includes(s.role))throw Error();
   if(mutation){sameOrigin(req);if(req.headers.get('x-aqsa-csrf')!==s.csrf)throw new ApiError('CSRF_VERIFICATION_REQUIRED',403);}
   return {verified:true,userId:s.userId,role:s.role,companyId:s.companyId,csrfVerified:mutation,stepUpVerified:false,csrfToken:s.csrf};
  }catch(e){if(e instanceof ApiError)throw e;throw new ApiError('UNAUTHENTICATED',401);}
 }
 async function login(req){
  sameOrigin(req);
  if(Number(req.headers.get('content-length'))>2048)return json({error:'PAYLOAD_TOO_LARGE'},413);
  if(!req.body)return json({error:'BAD_JSON'},400);
  const reader=req.body.getReader(),chunks=[];let size=0;
  while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>2048){await reader.cancel();return json({error:'PAYLOAD_TOO_LARGE'},413);}chunks.push(value);}
  const bytes=new Uint8Array(size);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.byteLength;}
  const raw=new TextDecoder().decode(bytes);
  let data;try{data=JSON.parse(raw);}catch{return json({error:'BAD_JSON'},400);}
  const identity=typeof data?.pin==='string'&&data.pin.length<=256?await resolvePin(data.pin,req):null;
  if(!identity)return json({error:'UNAUTHENTICATED'},401);
  const csrf=crypto.randomUUID();const payload=btoa(JSON.stringify({...identity,csrf,exp:now()+900,aud:origin}));
  const token=payload+'.'+await hmacSign(secret,payload);
  return json({csrf_token:csrf,expires_in:900},200, {'set-cookie':`aqsa_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=900${secure?'; Secure':''}`});
 }
 return {verify,login};
}
