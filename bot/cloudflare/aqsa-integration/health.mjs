import {obsEnabled,obsSummary} from './obs.mjs';
// Owner-only diagnostics: never return secret values.
const SECRET_KEYS=['TG_TOKEN','OWNER_ID','OFFICE_PIN','MANAGER_PIN','API_KEY','GAS_URL','PC_KEY','AQSA_SESSION_SECRET','AQSA_DEVICE_ID','AQSA_DEVICE_SECRET','AQSA_FACTORY_DEVICE_ID','AQSA_FACTORY_DEVICE_SECRET','ANTHROPIC_API_KEY','OPENAI_API_KEY','CODEX_KEY'];
const n=v=>v===undefined||v===null||v===''?null:Number.isFinite(Number(v))?Number(v):null;
const check=(id,ok,note)=>({id,ok:!!ok,note});
async function first(db,sql,...values){if(!db?.prepare)throw Error('DB_MISSING');const q=db.prepare(sql);return (values.length?q.bind(...values):q).first();}
export async function healthSnapshot({env={},db,kv,now=Date.now}={}){
 const at=now(),secs=Math.floor(at/1000),checks=[];
 for(const key of SECRET_KEYS){const ok=typeof env[key]==='string'&&env[key].trim().length>0;checks.push(check('env:'+key,ok,ok?'موجود':'ناقص'));}
 checks.push(check('permission:laptop_command',String(env.AQSA_DEVICE_OPS||'').split(',').map(s=>s.trim()).includes('laptop_command'),'صلاحية laptop_command'));
 for(const table of ['aqex_devices','aqex_jobs','aqex_budget','aqsa_live_sessions']){
  let ok=false;try{ok=!!await first(db,"SELECT name FROM sqlite_master WHERE type='table' AND name=?",table);}catch{}
  checks.push(check('d1:'+table,ok,ok?'متاح':'غير متاح'));
 }
 for(const [label,deviceId] of [['office-laptop',env.AQSA_DEVICE_ID],['harith-laptop',env.AQSA_FACTORY_DEVICE_ID]]){
  let last=null;
  try{if(deviceId)last=n((await first(db,'SELECT last_seen FROM aqex_devices WHERE device_id=?',deviceId))?.last_seen);}catch{}
  checks.push(check('device:'+label,last!==null&&secs-last<=7200&&secs-last>=-120,last===null?'ماكو نبضة مسجلة':`آخر نبضة قبل ${Math.max(0,Math.round((secs-last)/60))} دقيقة`));
 }
 let kvOk=false,cron=null,itp=null;
 try{if(kv?.get){await kv.get('health:probe');kvOk=true;cron=n(await kv.get('health:last-cron'));itp=n(await kv.get('itp:at'));}}catch{}
 checks.push(check('kv:read',kvOk,kvOk?'القراءة متاحة':'غير متاحة'));
 checks.push(check('cron:last',cron!==null&&at-cron<=1200000&&at-cron>=-120000,cron===null?'ماكو تشغيل مسجّل':`آخر تشغيل قبل ${Math.max(0,Math.round((at-cron)/60000))} دقيقة`));
 checks.push(check('itp:last',itp!==null&&at-itp<=3600000&&at-itp>=-120000,itp===null?'ماكو سحب مسجّل':`آخر سحب قبل ${Math.max(0,Math.round((at-itp)/60000))} دقيقة`));
 const month=new Date(at).toISOString().slice(0,7);
 let row=null;try{row=await first(db,'SELECT limit_micros,reserved_micros FROM aqex_budget WHERE month=?',month);}catch{}
 const limit=n(row?.limit_micros),used=n(row?.reserved_micros);
 const percent=limit!==null&&limit>0&&used!==null?Math.round(100*used/limit):null;
 checks.push(check('budget:month',percent!==null&&percent<80,percent===null?'ميزانية الشهر غير متاحة':`استخدام محجوز ${percent}% من السقف`));
 const out={at,month,checks,summary:{ok:checks.filter(x=>x.ok).length,total:checks.length},budget:{percent}};
 // Field exists only when OBS is on; the screen reads a missing field as "tracking off".
 if(obsEnabled(env))out.errors=await obsSummary({env,db,now});
 return out;
}
export async function recordCronTick(kv,at=Date.now()){if(!kv?.put)return false;await kv.put('health:last-cron',String(at));return true;}
export async function healthAlerts({env={},db,kv,now=Date.now,notify}={}){
 if(env.AQSA_HEALTH_ALERTS!=='1'||!kv?.get||!kv?.put||typeof notify!=='function')return [];
 const report=await healthSnapshot({env,db,kv,now}),ids=['device:office-laptop','device:harith-laptop','cron:last','budget:month'],sent=[];
 for(const id of ids){
  const item=report.checks.find(c=>c.id===id);
  const bad=id==='budget:month'?report.budget.percent!==null&&report.budget.percent>=80:!item.ok;
  const key='health:alert:'+id,prev=await kv.get(key),state=bad?'bad':'good';
  if(prev===null){await kv.put(key,state);continue;}
  if(prev!==state){if(bad){const ok=await notify(`⚠️ فحص سُهيل: ${id} — ${item.note}`);if(ok===false)continue;sent.push(id);}await kv.put(key,state);}
 }
 return sent;
}
