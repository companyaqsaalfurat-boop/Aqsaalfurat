const REQUIRED=['TG_TOKEN','OWNER_ID','OFFICE_PIN','MANAGER_PIN','API_KEY','GAS_URL','PC_KEY','AQSA_SESSION_SECRET','AQSA_DEVICE_ID','AQSA_DEVICE_SECRET','AQSA_FACTORY_DEVICE_ID','AQSA_FACTORY_DEVICE_SECRET','ANTHROPIC_API_KEY','OPENAI_API_KEY','CODEX_KEY'];
const TABLES=['aqex_requests','aqex_sessions','aqex_jobs','aqex_approvals','aqex_audit','aqex_devices','aqex_nonces','aqex_budget','aqex_usage','aqsa_live_sessions','aqsa_login_attempts','aqex_conversation_locks','aqsa_decisions','aqsa_tender_costs'];
export async function collectHealth(env, now=Date.now()) {
 const checks=[];
 const add=(id,ok,note)=>checks.push({id,ok:!!ok,note});
 const stamp=value=>Number.isFinite(value)&&value>0&&value<=now?value:0;
 for(const key of REQUIRED) add(key,typeof env[key]==='string'&&env[key].trim().length>0,env[key]?'موجود':'ناقص');
 const ops=String(env.AQSA_DEVICE_OPS||'').split(',').map(x=>x.trim());
 add('laptop_command',ops.includes('laptop_command'),ops.includes('laptop_command')?'مفعّل':'ناقص');
 let dbOk=false;
 try { if(!env.AQSA_LIVE_DB) throw 0; await env.AQSA_LIVE_DB.prepare('SELECT 1').first(); dbOk=true; } catch {}
 add('D1',dbOk,dbOk?'متصل':'غير متصل');
 let present=[];
 if(dbOk) try {const rows=await env.AQSA_LIVE_DB.prepare("SELECT name FROM sqlite_master WHERE type='table'").all(); present=(rows.results||[]).map(x=>x.name);} catch {}
 for(const name of TABLES) add('table:'+name,present.includes(name),present.includes(name)?'موجود':'غير متاح');
 for(const device of ['office-laptop','harith-laptop']) {
  let seen=0; try {const row=await env.AQSA_LIVE_DB.prepare('SELECT last_seen FROM aqex_devices WHERE device_id=?').bind(device).first(); seen=stamp(Number(row?.last_seen)*1000)/1000;} catch {}
  add('device:'+device,seen>0&&now-seen*1000<=7200000,seen?new Date(seen*1000).toISOString():'ماكو نبضة');
 }
 let kvOk=false,cron=0,itp=0;
 let cached=null; try {if(!env.OFFICE_KV) throw 0; const values=await Promise.all([env.OFFICE_KV.get('health:cron'),env.OFFICE_KV.get('itp')]); await env.OFFICE_KV.put('health:probe','ok',{expirationTtl:60}); kvOk=true; cron=stamp(Number(values[0])); cached=values[1];} catch {}
 try {itp=stamp(Number(JSON.parse(cached||'null')?.at));} catch {}
 add('KV',kvOk,kvOk?'متصل':'غير متصل');
 add('cron',cron>0&&now-cron<=1200000,cron?new Date(cron).toISOString():'ماكو تشغيل مسجّل');
 add('itp',itp>0,itp?new Date(itp).toISOString():'ماكو سحب مسجّل');
 let budget=null,usage=null; try {const month=new Date(now).toISOString().slice(0,7); budget=await env.AQSA_LIVE_DB.prepare('SELECT limit_micros FROM aqex_budget WHERE month=?').bind(month).first(); usage=await env.AQSA_LIVE_DB.prepare('SELECT COALESCE(SUM(charged_micros),0) AS cost FROM aqex_usage WHERE month=?').bind(month).first();} catch {}
 const limit=Number(budget?.limit_micros),spent=Number(usage?.cost);
 const valid=!!budget&&!!usage&&Number.isFinite(limit)&&Number.isFinite(spent)&&limit>0;
 add('budget',valid&&spent/limit<=0.8,valid?`${(spent/1000000).toFixed(2)} / ${(limit/1000000).toFixed(2)} USD`:'الميزانية غير متاحة');
 return checks;
}
export async function healthRoute(request,env,verifySession) {
 const reply=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'}});
 if(env.AQSA_HEALTH_ENABLED!=='1')return reply({error:'HEALTH_DISABLED'},503);
 if(request.method!=='GET')return reply({error:'METHOD_NOT_ALLOWED'},405);
 const provided=request.headers.get('X-PC-Key'); let pc=false;
 if(provided&&typeof env.PC_KEY==='string'&&env.PC_KEY){
  const digest=async v=>new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(v)));
  const [a,b]=await Promise.all([digest(provided),digest(env.PC_KEY)]);let diff=0;for(let i=0;i<a.length;i++)diff|=a[i]^b[i];pc=diff===0;
 }
 if(!pc){let identity;try{identity=await verifySession(request);}catch{return reply({error:'UNAUTHENTICATED'},401);}
  if(identity?.role!=='owner')return reply({error:'FORBIDDEN'},403);
 }
 return reply({checks:await collectHealth(env)});
}
export async function checkHealthAlerts(env,checks,send){
 if(env.AQSA_HEALTH_ALERTS!=='1'||!env.OFFICE_KV||!env.OWNER_ID||!env.TG_TOKEN)return;
 const names={'device:office-laptop':'لابتوب المكتب','device:harith-laptop':'لابتوب حارث','cron':'المجدول','budget':'ميزانية الذكاء'};
 for(const check of checks){
  if(!Object.hasOwn(names,check.id))continue;
  if(check.id.startsWith('device:') && (check.note==='ماكو نبضة'||checks.some(x=>x.id==='D1'&&!x.ok)))continue;
  if(check.id==='budget'&&check.note==='الميزانية غير متاحة')continue;
  if(check.id==='cron'&&check.note==='ماكو تشغيل مسجّل')continue;
  const key='health:alert:'+check.id,old=await env.OFFICE_KV.get(key),state=check.ok?'ok':'alert';
  if(old===state)continue;
  if(old===null&&check.ok){await env.OFFICE_KV.put(key,state);continue;}
  const ok=await send(`${check.ok?'🟢 رجع طبيعي':'🔴 تنبيه'}: ${names[check.id]}`);
  if(ok)await env.OFFICE_KV.put(key,state);
 }
}
export async function healthTick(env,send,now=Date.now()){
 if(!env.OFFICE_KV||(env.AQSA_HEALTH_ENABLED!=='1'&&env.AQSA_HEALTH_ALERTS!=='1'))return;
 try{if(env.AQSA_HEALTH_ALERTS==='1')await checkHealthAlerts(env,await collectHealth(env,now),send);}
 finally{await env.OFFICE_KV.put('health:cron',String(now));}
}
