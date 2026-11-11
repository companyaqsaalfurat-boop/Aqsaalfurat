// OBS: trace_id on error replies, a sanitised structured log, and an hourly error counter in D1.
// Everything is behind env.SUHAIL_OBS_ENABLED==='1'. Off => responses are returned untouched (same object).
// Never logged or stored: bodies, headers, query string, cookies, env values. Only route (path), method, status, code, ms.
export const OBS_ALERT_THRESHOLD=5;
export const obsEnabled=env=>env?.SUHAIL_OBS_ENABLED==='1';
const CODE_OK=/^[A-Z0-9][A-Z0-9_:-]{0,59}$/;
const SAFE_SEGMENT=/^[a-zA-Z][a-zA-Z_-]{0,24}$/;
const SAFE_VERSION=/^v\d{1,2}$/;

export function traceIdFor(request){
 const ray=String(request?.headers?.get?.('cf-ray')??'').trim();
 if(/^[A-Za-z0-9-]{4,64}$/.test(ray))return ray;
 const b=new Uint8Array(6);crypto.getRandomValues(b);
 return 'r-'+[...b].map(x=>x.toString(16).padStart(2,'0')).join('');
}
// Path only (no query). A segment that is not a short plain word (ids, tokens, numbers) becomes ':id', so a token in the URL never reaches the log or D1.
export function safeRoute(url){
 let p='';try{p=new URL(url).pathname;}catch{return '/';}
 const out=p.split('/').map(s=>s===''||SAFE_SEGMENT.test(s)||SAFE_VERSION.test(s)?s:':id');
 return out.join('/').slice(0,120)||'/';
}
export function safeCode(v){const s=typeof v==='string'?v:'';return CODE_OK.test(s)?s:'UNKNOWN';}
export function hourBucket(at){return new Date(at).toISOString().slice(0,13);}
export function logLine({level,trace_id,route,method,status,code,ms}){
 return JSON.stringify({level,trace_id,route,method:String(method||'').slice(0,10),status:Number(status)||0,code:safeCode(code),ms:Math.max(0,Math.round(Number(ms)||0))});
}
// Only server failures are counted; ordinary 4xx (401 sign-out, 404, 429...) are not errors.
export const isCountedError=status=>status>=500&&status<=599;

async function withTrace(response,trace_id){
 const type=response.headers.get('content-type')||'';
 let code=null,out=response;
 if(response.status>=400&&/application\/json/i.test(type)){
  try{
   const body=await response.clone().json();
   if(body&&typeof body==='object'&&!Array.isArray(body)){
    code=typeof body.error==='string'?body.error:null;
    if(!('trace_id' in body)){
     const headers=new Headers(response.headers);headers.delete('content-length');
     out=new Response(JSON.stringify({...body,trace_id}),{status:response.status,statusText:response.statusText,headers});
    }
   }
  }catch{}
 }
 return {response:out,code};
}
export async function recordError(db,{route,code,trace_id,at,notify}){
 if(!db?.prepare)return null;
 try{
  const hour=hourBucket(at);
  await db.prepare('INSERT INTO suhail_obs_errors(hour,route,code,count,last_trace_id) VALUES(?,?,?,1,?) ON CONFLICT(hour,route,code) DO UPDATE SET count=count+1,last_trace_id=excluded.last_trace_id')
   .bind(hour,route,code,trace_id).run();
  const row=await db.prepare('SELECT count FROM suhail_obs_errors WHERE hour=? AND route=? AND code=?').bind(hour,route,code).first();
  const count=Number(row?.count)||0;
  if(count>=OBS_ALERT_THRESHOLD&&typeof notify==='function'){
   // Claim the alert in D1 (once per hour per key, across isolates); only the winner sends.
   const claim=await db.prepare('UPDATE suhail_obs_errors SET alerted_at=? WHERE hour=? AND route=? AND code=? AND alerted_at IS NULL').bind(at,hour,route,code).run();
   if((claim?.meta?.changes??claim?.changes)===1){
    await notify(`⚠️ تكرار خطأ بسُهيل: ${route} · ${code} · ${count} مرات بهالساعة · trace ${trace_id}`);
   }
  }
  return count;
 }catch{return null;} // missing table / DB problem never affects the reply
}
export async function obsSummary({env={},db,now=Date.now}={}){
 if(!obsEnabled(env))return {state:'off',total:0,top:[]};
 if(!db?.prepare)return {state:'no_table',total:0,top:[]};
 try{
  const since=hourBucket(now()-23*3600000);
  const tot=await db.prepare('SELECT COALESCE(SUM(count),0) AS n FROM suhail_obs_errors WHERE hour>=?').bind(since).first();
  const rows=await db.prepare('SELECT route,code,SUM(count) AS n FROM suhail_obs_errors WHERE hour>=? GROUP BY route,code ORDER BY n DESC,route LIMIT 5').bind(since).all();
  const total=Number(tot?.n)||0;
  return {state:total>0?'ok':'empty',total,top:(rows?.results??[]).map(r=>({route:String(r.route),code:String(r.code),count:Number(r.n)||0}))};
 }catch{return {state:'no_table',total:0,top:[]};}
}
// Wraps a fetch-style handler. Off: returns exactly what the handler returns (a throw propagates as before).
export async function observe(handler,request,env,ctx,{notify,now=Date.now}={}){
 if(!obsEnabled(env))return handler();
 const started=now(),trace_id=traceIdFor(request),route=safeRoute(request.url),method=request.method;
 let response,thrown=false;
 try{response=await handler();}
 catch{thrown=true;response=new Response(JSON.stringify({error:'INTERNAL_ERROR'}),{status:500,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store'}});}
 const traced=await withTrace(response,trace_id);
 const status=traced.response.status,code=safeCode(thrown?'INTERNAL_ERROR':traced.code??'HTTP_'+status);
 if(status>=400){
  try{console.log(logLine({level:status>=500?'error':'warn',trace_id,route,method,status,code,ms:now()-started}));}catch{}
 }
 if(isCountedError(status)){
  const job=recordError(env.AQSA_LIVE_DB,{route,code,trace_id,at:now(),notify});
  if(ctx?.waitUntil)ctx.waitUntil(job);
 }
 return traced.response;
}
