// AQSA LIVE local staging check: the generated Worker on workerd (`wrangler dev --local`) with local D1, KV and the
// real Durable Object decision gate; the REAL laptop adapter (bot/laptop/agent.ps1, #region AQSA LIVE) in PowerShell 7
// talking to it through a fault-injecting proxy; and the real Python factory writing unnumbered drafts only.
// Nothing remote, no printing, no Cloudflare account, test secrets only. The legacy KV queue stays OFF.
//   WRANGLER=<wrangler bin> AQSA_PWSH=<pwsh> [AQSA_STAGING_REPORT=out.json] node scripts/aqsa_live_staging_check.mjs
// Covers: device row in D1, signed heartbeat/claim/ACK/start/result, manager approval withdrawn at every step,
// duplicate requests (request_id, nonce, start, result), network loss at ACK/start/result, Suhail memory and
// the in-app notification inbox (both on their review-only migrations).
import {spawn,spawnSync} from 'node:child_process';
import http from 'node:http';
import {mkdtempSync,readFileSync,writeFileSync,readdirSync,existsSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {signDevice} from '../bot/cloudflare/aqsa-executor/crypto.mjs';

const W=process.env.WRANGLER||'wrangler',PWSH=process.env.AQSA_PWSH||'pwsh';
const here=fileURLToPath(new URL('.',import.meta.url)),ROOT=join(here,'..');
const CFG=join(here,'wrangler-live-dev','wrangler.jsonc');
const STATE=mkdtempSync(join(tmpdir(),'aqsa-staging-'));
const PORT=Number(process.env.AQSA_WRANGLER_PORT||8805),O=`http://127.0.0.1:${PORT}`;
const DEVICE='office-laptop',SECRET='staging-device-secret-0123456789abcdef-only';
const OWNER_PIN='staging-owner-pin',MANAGER_PIN='staging-manager-pin';
const vars={AQSA_LIVE_ENABLED:'1',AQSA_SESSION_SECRET:'staging-session-secret-0123456789abcdef0123',AQSA_COMPANY_ID:'aqsa-alfurat',
 AQSA_LIVE_ORIGIN:O,OFFICE_PIN:OWNER_PIN,MANAGER_PIN,AQSA_DEVICE_ID:DEVICE,AQSA_DEVICE_SECRET:SECRET,
 AQSA_DEVICE_OPS:'device_status,printer_list,draft_tender_request',
 SUHAIL_MEMORY_V2_ENABLED:'1',SUHAIL_NOTIFICATIONS_V2_ENABLED:'1'};

// One tender per scenario: a manager «skip» blocks its tender for good.
const TENDERS=[['T100','مبروم','تجهيز كيبل نحاس مبروم'],['T200','محولات','تجهيز محولات توزيع'],['T300','عوازل','تجهيز عوازل خزفية'],
 ['T400','اعمدة','تجهيز اعمدة كونكريتية'],['T500','مقاييس','تجهيز مقاييس ذكية'],['T600','قواطع','تجهيز قواطع دورة'],
 ['T710','صواعق','تجهيز مانعات صواعق'],['T720','لوحات','تجهيز لوحات توزيع فرعية'],['T730','مفاتيح','تجهيز مفاتيح عزل'],
 ['T740','المنيوم','تجهيز اسلاك المنيوم']];

const results=[];
const ok=(group,name,cond,detail='')=>{results.push({group,name,ok:!!cond,...(cond?{}:{detail:String(detail).slice(0,400)})});return !!cond;};
const w=(...args)=>{const r=spawnSync(W,args,{encoding:'utf8',env:{...process.env,WRANGLER_SEND_METRICS:'false'}});
 if(r.status!==0)throw new Error(args.slice(0,3).join(' ')+'\n'+r.stderr.slice(-800));return r.stdout;};
const d1=sql=>JSON.parse(w('d1','execute','aqsa-live-local','--local','--config',CFG,'--persist-to',STATE,'--json','--command',sql))[0].results;

// Fault-injecting proxy between the laptop adapter and the Worker.
const counts={},faults={},before={};
const proxy=http.createServer(async(req,res)=>{
 try{
  const chunks=[];for await(const c of req)chunks.push(c);
  const path=req.url.split('?')[0];counts[path]=(counts[path]||0)+1;
  if(before[path]){const fn=before[path];delete before[path];await fn();}
  const f=faults[path];
  if(f?.count>0&&f.mode==='drop_request'){f.count--;res.writeHead(503);res.end('{}');return;}
  const headers={};for(const [k,v] of Object.entries(req.headers))if(!['host','content-length','connection'].includes(k))headers[k]=v;
  const r=await fetch(O+req.url,{method:req.method,headers,...(chunks.length?{body:Buffer.concat(chunks)}:{})});
  const buf=Buffer.from(await r.arrayBuffer());
  if(f?.count>0&&f.mode==='drop_response'){f.count--;res.writeHead(502);res.end('');return;}
  res.writeHead(r.status,{'content-type':r.headers.get('content-type')||'application/json'});res.end(buf);
 }catch(e){res.writeHead(500);res.end(JSON.stringify({proxy_error:String(e.message||e)}));}
});

const data=mkdtempSync(join(tmpdir(),'aqsa-staging-factory-')),work=mkdtempSync(join(tmpdir(),'aqsa-staging-ps-'));
const agent=readFileSync(join(ROOT,'bot/laptop/agent.ps1'),'utf8');
const region=agent.slice(agent.indexOf('#region AQSA LIVE adapter'),agent.indexOf('#endregion AQSA LIVE adapter'));
const runFactory=agent.match(/^function Run-Factory[\s\S]*?^}\n/m)[0];
let PO='';
function ps(body,{secret=SECRET}={}){
 const script=`$ErrorActionPreference='Stop'
$python='python3'; $factory=${JSON.stringify(join(ROOT,'bot/laptop/factory/factory.py'))}; $dataDir=${JSON.stringify(data)}; $env:TEMP=${JSON.stringify(work)}
function Laptop-Status { @{ computer='STAGING-LAPTOP'; version='1.9'; battery='ماكو (كهرباء)'; charger='مركّب'; defaultPrinter='EPSON TEST'; word=$false; python=$true; googleDrive=$false; disks=@(@{drive='C';freeGB=40.5}); printFolderWaiting=0; tenderJobsWaiting=0; upSince='2026-10-22 08:00'; agentSince='2026-10-22 08:01'; user='private-windows-user' } }
function Printer-List { @(@{ name='EPSON WF-5620'; default=$true; status='Normal'; jobs=0 }) }
${runFactory}
${region}
$live = Live-New ${JSON.stringify(PO)} '${DEVICE}' ${JSON.stringify(secret)} ${JSON.stringify(join(work,'receipts'))} (Live-DefaultHandlers) -AllowLoopback
${body}`;
 const file=join(work,'run.ps1');writeFileSync(file,script);
 return new Promise(resolve=>{
  const p=spawn(PWSH,['-NoProfile','-NonInteractive','-File',file],{env:{...process.env,NO_PROXY:'127.0.0.1',no_proxy:'127.0.0.1',HTTP_PROXY:'',HTTPS_PROXY:'',http_proxy:'',https_proxy:''}});
  let out='',err='';p.stdout.on('data',d=>out+=d);p.stderr.on('data',d=>err+=d);
  const timer=setTimeout(()=>p.kill(),180000);
  p.on('close',code=>{clearTimeout(timer);resolve({code,out:out.trim(),err:err.trim()});});
 });
}
const tick=()=>ps('Live-Tick $live');
const drafts=()=>{const d=join(data,'مسودات');return existsSync(d)?readdirSync(d).filter(f=>f.endsWith('.xlsx')).length:0;};
const receipt=id=>{for(const p of [join(work,'receipts',id+'.json'),join(work,'receipts','done',id+'.json')])if(existsSync(p))return JSON.parse(readFileSync(p,'utf8'));return null;};

// Human side, straight to the Worker.
const login=async pin=>{const r=await fetch(O+'/api/aqsa/v1/session/login',{method:'POST',headers:{origin:O,'content-type':'application/json'},body:JSON.stringify({pin})});
 return {status:r.status,cookie:(r.headers.get('set-cookie')||'').split(';')[0],csrf:r.status===200?(await r.json()).csrf_token:null};};
const turn=async(s,text,conv,rid=crypto.randomUUID())=>(await fetch(O+'/api/aqsa/v1/assistant/turn',{method:'POST',
 headers:{origin:O,cookie:s.cookie,'x-aqsa-csrf':s.csrf,'content-type':'application/json'},body:JSON.stringify({request_id:rid,conversation_id:conv,text,client:'aqsa-live'})})).json();
const job=async(s,id)=>(await fetch(O+'/api/aqsa/v1/jobs/'+id,{headers:{cookie:s.cookie}})).json();
const decide=async(tender,decision)=>{const r=await fetch(O+'/office/decide',{method:'POST',headers:{'X-Office-Pin':MANAGER_PIN,'content-type':'application/json'},
 body:JSON.stringify({tender,title:tender,decision,...(decision==='enter'?{analysis_job_id:'a'+tender,analysis_reviewed:true}:{})})});return {status:r.status,body:await r.json().catch(()=>null)};};
let owner;
async function queueDraft(tender,word,rid){
 const conv='c-'+tender;
 const found=await turn(owner,'دور مناقصات '+word,conv);
 const one=found.data?.items?.length===1&&found.data.items[0].id===tender;
 await turn(owner,'الأولى',conv);
 const d=await decide(tender,'enter');
 const q=await turn(owner,'جهز حزمة مناقصة',conv,rid);
 return {one,decided:d.status===200&&d.body?.decision?.bound?.ok===true,decision:d,job:q.job,raw:q};
}
async function nodeDevice(action,data={},{nonce=crypto.randomUUID(),ts=String(Math.floor(Date.now()/1000)),tamper=false}={}){
 const path='/api/aqsa/v1/agent/'+action,raw=JSON.stringify(data);
 const sig=await signDevice({secret:SECRET,method:'POST',path,body:raw,timestamp:ts,nonce});
 const r=await fetch(O+path,{method:'POST',headers:{'x-aqsa-device-id':DEVICE,'x-aqsa-timestamp':ts,'x-aqsa-nonce':nonce,'x-aqsa-signature':sig},body:tamper?JSON.stringify({...data,tampered:1}):raw});
 return {status:r.status,body:await r.json().catch(()=>null)};
}
const step=async(g,name,fn)=>{try{await fn();}catch(e){ok(g,name+' (crashed)',false,e.stack||e.message);}};

let dev;
try{
 for(const f of ['bot/cloudflare/aqsa-executor/aqsa_executor_001_REVIEW_ONLY.sql','bot/cloudflare/aqsa-executor/aqsa_executor_002_REVIEW_ONLY.sql',
  'bot/cloudflare/suhail-memory/migrations/0001_preferences_REVIEW_ONLY.sql','bot/cloudflare/suhail-notifications/migrations/0001_suhail_notifications_REVIEW_ONLY.sql'])
  w('d1','execute','aqsa-live-local','--local','--config',CFG,'--persist-to',STATE,'--file',join(ROOT,f));
 ok('setup','4 review-only migrations apply on local D1',true);
 const itp={at:Date.now(),items:TENDERS.map(([id,,title],i)=>({id,title,entity:'كهرباء كركوك',gov:'كركوك',close:'2099-03-01 12:00',number:(i+1)+'/2099',cost:'',cur:'IQD'}))};
 const jobs=TENDERS.map(([id])=>({id:'a'+id,purpose:'tender_analysis',ref:{tender:id},status:'done',upd:1,
  result:'دراسة تجريبية: الأهلية والسيولة والعمل المماثل والكلفة ومدة التنفيذ والضمانات والغرامات مراجعة كاملة. الحكم: ندخل بشرط التخويل.'}));
 writeFileSync(join(STATE,'itp.json'),JSON.stringify(itp));writeFileSync(join(STATE,'jobs.json'),JSON.stringify(jobs));
 w('kv','key','put','--local','--config',CFG,'--persist-to',STATE,'--binding','OFFICE_KV','itp','--path',join(STATE,'itp.json'));
 w('kv','key','put','--local','--config',CFG,'--persist-to',STATE,'--binding','OFFICE_KV','ai:jobs','--path',join(STATE,'jobs.json'));
 spawnSync('python3',['-c',`import sys;sys.path.insert(0,${JSON.stringify(join(ROOT,'bot/laptop/factory'))});import seed;seed.create(${JSON.stringify(data)})`]);
 const companies=readFileSync(join(data,'الشركات.json'));
 const args=['dev','--local','--config',CFG,'--persist-to',STATE,'--ip','127.0.0.1','--port',String(PORT),'--show-interactive-dev-session=false'];
 for(const [k,v] of Object.entries(vars))args.push('--var',k+':'+v);
 dev=spawn(W,args,{env:{...process.env,WRANGLER_SEND_METRICS:'false'},stdio:['ignore','pipe','pipe']});
 let log='';dev.stdout.on('data',d=>log+=d);dev.stderr.on('data',d=>log+=d);
 for(let i=0;i<160;i++){try{if((await fetch(O+'/healthz')).ok)break;}catch{}await new Promise(r=>setTimeout(r,500));if(i===159)throw new Error('wrangler dev did not start\n'+log.slice(-1500));}
 await new Promise(r=>proxy.listen(0,'127.0.0.1',r));PO='http://127.0.0.1:'+proxy.address().port;
 ok('setup','workerd serves the generated worker; laptop proxy up',true);

 await step('security','baseline',async()=>{
  ok('security','unauthenticated tender read refused',(await fetch(O+'/api/aqsa/v1/tenders')).status===401);
  const poll=await fetch(O+'/office/poll?beat=1',{headers:{'X-Office-Pin':OWNER_PIN}});
  const heartbeat=await poll.json();
  ok('security','legacy KV queue stays OFF (/office/poll)',poll.status===200&&heartbeat.legacy===false&&Array.isArray(heartbeat.cmds)&&heartbeat.cmds.length===0);
  owner=await login(OWNER_PIN);ok('security','owner session with HttpOnly cookie + CSRF',owner.status===200&&owner.cookie.startsWith('aqsa_session=')&&!!owner.csrf);
  ok('security','spoken/typed «yes» is never an approval',(await turn(owner,'نعم موافق','c-yes')).data?.kind==='voice_approval_rejected');
 });

 await step('device','registration',async()=>{
  const bad=await ps("try { Live-Tick $live } catch { \"$_\" }",{secret:'w'.repeat(48)});
  ok('device','wrong device key refused (401)',bad.out==='LIVE_CLAIM_HTTP_401',bad.out+' '+bad.err);
  ok('device','no device row before a valid signed request',d1('SELECT COUNT(*) AS n FROM aqex_devices')[0].n===0);
  const hb=await ps("(Live-Request $live 'heartbeat' @{}).status");
  ok('device','signed heartbeat from the real adapter (200)',hb.out==='200',hb.out+' '+hb.err);
  const row=d1(`SELECT device_id,last_seen FROM aqex_devices`);
  ok('device','device appears in D1 aqex_devices',row.length===1&&row[0].device_id===DEVICE&&Math.abs(Date.now()/1000-row[0].last_seen)<120,JSON.stringify(row));
  const st=await turn(owner,'تقرير حالة اللابتوب','c-status');
  const t=await tick();ok('device','read-only status job: claim → ack → result',t.out==='completed',t.out+' '+t.err);
  const j=await job(owner,st.job?.job_id);
  ok('device','only whitelisted laptop fields leave the device',j.state==='completed'&&j.result?.computer==='STAGING-LAPTOP'&&!JSON.stringify(j).includes('private-windows-user'),JSON.stringify(j).slice(0,300));
 });

 await step('cycle','full signed draft cycle',async()=>{
  for(const k of Object.keys(counts))delete counts[k];
  const q=await queueDraft('T100','مبروم');
  ok('cycle','search finds exactly the tender; manager «ندخل» bound in D1 + gate',q.one&&q.decided,JSON.stringify(q.decision));
  ok('cycle','draft job queued only after the bound decision',q.job?.state==='queued',JSON.stringify(q.raw).slice(0,300));
  const t=await tick();ok('cycle','adapter tick completes',t.out==='completed',t.out+' '+t.err);
  const seq=['claim','ack','start','result'].map(a=>counts['/api/aqsa/v1/agent/'+a]||0);
  ok('cycle','each step hit the Worker once: claim, ACK, start, result',seq.every(n=>n===1),seq.join(','));
  const j=await job(owner,q.job.job_id);
  ok('cycle','job completed with an unnumbered, unprinted draft',j.state==='completed'&&j.result?.numbered===false&&j.result?.printed===false,JSON.stringify(j).slice(0,300));
  ok('cycle','exactly one draft written; outgoing number untouched',drafts()===1&&readFileSync(join(data,'الشركات.json')).equals(companies),drafts());
  ok('cycle','device receipt archived as reported',receipt(q.job.job_id)?.state==='reported');
  ok('cycle','next tick is idle (no re-offer)',(await tick()).out==='idle');
  const audit=d1(`SELECT event_type,code FROM aqex_audit WHERE entity_id IN ('${q.job.job_id}','${q.decision.body?.decision?.bound?.id}')`).map(r=>r.event_type+':'+r.code).join(' ');
  ok('cycle','D1 audit holds the decision binding and job transitions',/decision_bound/.test(audit)&&/running->completed/.test(audit),audit);
 });

 await step('revoke','approval withdrawn',async()=>{
  // A: before the laptop claims
  const a=await queueDraft('T200','محولات');await decide('T200','skip');
  const ta=await tick();const ja=await job(owner,a.job.job_id);
  ok('revoke','skip before claim → job refused at claim, nothing runs',ta.out==='idle'&&ja.state==='failed'&&drafts()===1,ta.out+' '+JSON.stringify(ja).slice(0,200));
  // B: claimed, skip lands before the ACK reaches the gate
  const b=await queueDraft('T300','عوازل');before['/api/aqsa/v1/agent/ack']=()=>decide('T300','skip');
  const tb=await tick();const jb=await job(owner,b.job.job_id);
  ok('revoke','skip between claim and ACK → ACK refused, nothing runs',tb.out==='ack_failed'&&jb.state==='failed'&&drafts()===1,tb.out+' '+JSON.stringify(jb).slice(0,200));
  await tick();ok('revoke','leftover «acking» receipt settles without running',['rejected','reported'].includes(receipt(b.job.job_id)?.state)&&drafts()===1,JSON.stringify(receipt(b.job.job_id)));
  // C: ACKed, skip lands before START
  const c=await queueDraft('T400','اعمدة');before['/api/aqsa/v1/agent/start']=()=>decide('T400','skip');
  const tc=await tick();const jc=await job(owner,c.job.job_id);
  ok('revoke','skip between ACK and START → gate refuses start, no side effect',tc.out==='start_not_confirmed'&&drafts()===1,tc.out+' '+tc.err);
  ok('revoke','that job is reported uncertain for human reconciliation, never re-run',jc.state==='failed'&&jc.uncertain===true&&(await tick()).out==='idle'&&drafts()===1,JSON.stringify(jc).slice(0,200));
  // D: skip after START (side effect already happened) → honest result, no false cancel; future packages blocked
  const d=await queueDraft('T500','مقاييس');before['/api/aqsa/v1/agent/result']=()=>decide('T500','skip');
  const td=await tick();const jd=await job(owner,d.job.job_id);
  ok('revoke','skip after START → the real result is recorded (no fake cancel)',td.out==='completed'&&jd.state==='completed'&&drafts()===2,td.out+' '+JSON.stringify(jd).slice(0,200));
  const again=await turn(owner,'جهز حزمة مناقصة','c-T500');
  ok('revoke','after the skip a new package for that tender is blocked',!again.job&&/skip|decided_not|gate_closed/.test(again.data?.authorization?.reason||''),JSON.stringify(again).slice(0,300));
 });

 await step('dup','duplicates',async()=>{
  const rid=crypto.randomUUID();const q=await queueDraft('T600','قواطع',rid);
  const replay=await turn(owner,'جهز حزمة مناقصة','c-T600',rid);
  ok('dup','same request_id returns the same job (no second job)',replay.job?.job_id===q.job?.job_id,JSON.stringify(replay).slice(0,200));
  const t=await tick();ok('dup','that one job runs once',t.out==='completed'&&drafts()===3&&(await tick()).out==='idle',t.out);
  const r=receipt(q.job.job_id);
  const ack2=await ps(`(Live-Request $live 'ack' @{job_id='${q.job.job_id}';lease_token='${r.lease_token}'}).status`);
  const start2=await ps(`(Live-Request $live 'start' @{job_id='${q.job.job_id}';lease_token='${r.lease_token}'}).status`);
  ok('dup','second ACK and second START on a finished job refused (409)',ack2.out==='409'&&start2.out==='409',ack2.out+'/'+start2.out);
  const same=await ps(`(Live-Request $live 'result' @{job_id='${q.job.job_id}';lease_token='${r.lease_token}';state='completed';result=(Get-Content -Raw '${join(work,'receipts','done',q.job.job_id+'.json')}' | ConvertFrom-Json).result}).status`);
  const other=await ps(`(Live-Request $live 'result' @{job_id='${q.job.job_id}';lease_token='${r.lease_token}';state='failed';result=@{code='X'}}).status`);
  ok('dup','re-posting the same result is idempotent (200); a different result is refused (409)',same.out==='200'&&other.out==='409',same.out+'/'+other.out);
  const n=crypto.randomUUID();const h1=await nodeDevice('heartbeat',{},{nonce:n}),h2=await nodeDevice('heartbeat',{},{nonce:n});
  ok('dup','replayed nonce refused (DEVICE_REPLAY, D1 unique)',h1.status===200&&h2.status===409&&h2.body?.error==='DEVICE_REPLAY',h1.status+'/'+h2.status);
  const old=await nodeDevice('heartbeat',{},{ts:String(Math.floor(Date.now()/1000)-600)});
  const tam=await nodeDevice('heartbeat',{},{tamper:true});
  ok('dup','stale timestamp and tampered body refused (401)',old.status===401&&tam.status===401,old.status+'/'+tam.status);
 });

 await step('net','network loss',async()=>{
  // a) result request never reaches the Worker
  const a=await queueDraft('T710','صواعق');faults['/api/aqsa/v1/agent/result']={mode:'drop_request',count:1};
  const ta=await tick();
  ok('net','result lost on the way → receipt keeps it (result_pending)',ta.out==='result_pending'&&receipt(a.job.job_id)?.state==='executed'&&drafts()===4,ta.out+' '+ta.err);
  const ra=await tick();const ja=await job(owner,a.job.job_id);
  ok('net','next tick delivers it; job completed; draft written once',ja.state==='completed'&&drafts()===4&&receipt(a.job.job_id)?.state==='reported',ra.out+' '+JSON.stringify(ja).slice(0,200));
  // b) the Worker stored the result but the reply was lost
  const b=await queueDraft('T720','لوحات');faults['/api/aqsa/v1/agent/result']={mode:'drop_response',count:1};
  const tb=await tick();await tick();const jb=await job(owner,b.job.job_id);
  ok('net','result stored but reply lost → resend is idempotent, completed once',tb.out==='result_pending'&&jb.state==='completed'&&drafts()===5&&receipt(b.job.job_id)?.state==='reported',tb.out+' '+JSON.stringify(jb).slice(0,200));
  // c) the gate reserved START but the reply was lost
  const c=await queueDraft('T730','مفاتيح');faults['/api/aqsa/v1/agent/start']={mode:'drop_response',count:1};
  const tc=await tick();const jc=await job(owner,c.job.job_id);
  ok('net','START reply lost → no side effect, reported uncertain, never replayed',tc.out==='start_not_confirmed'&&drafts()===5&&jc.state==='failed'&&jc.uncertain===true&&(await tick()).out==='idle',tc.out+' '+JSON.stringify(jc).slice(0,200));
  // d) the ACK was stored but the reply was lost
  const d=await queueDraft('T740','المنيوم');faults['/api/aqsa/v1/agent/ack']={mode:'drop_response',count:1};
  const td=await tick();await tick();const jd=await job(owner,d.job.job_id);
  ok('net','ACK reply lost → laptop never starts; settles as not started',td.out==='ack_failed'&&drafts()===5&&jd.state==='failed'&&jd.uncertain!==true,td.out+' '+JSON.stringify(jd).slice(0,200));
  const nested=readdirSync(join(work,'receipts')).filter(f=>f.endsWith('.json'));
  ok('net','no receipt left in a pending state',nested.length===0,nested.join(','));
 });

 await step('memory','Suhail memory',async()=>{
  const mem=(s,method,body,csrf=true)=>fetch(O+'/api/aqsa/v1/suhail/memory/preference',{method,headers:{origin:O,cookie:s.cookie,accept:'application/json',
   ...(body?{'content-type':'application/json'}:{}),...(csrf&&method!=='GET'?{'x-aqsa-csrf':s.csrf}:{})},...(body?{body:JSON.stringify(body)}:{})});
  const put=await mem(owner,'PUT',{governorate:'Kirkuk'});const got=await (await mem(owner,'GET')).json();
  ok('memory','owner saves and reads a preference',put.status===200&&got.preference?.governorate==='Kirkuk',JSON.stringify(got));
  const director=await login(MANAGER_PIN);const dg=await (await mem(director,'GET')).json();
  ok('memory','director cannot see the owner preference (per-user isolation)',!dg.preference?.governorate,JSON.stringify(dg));
  ok('memory','write without CSRF refused',(await mem(owner,'PUT',{governorate:'Baghdad'},false)).status===403);
  ok('memory','value outside the allow-list refused',(await mem(owner,'PUT',{governorate:'Paris'})).status===400);
  ok('memory','unknown field refused',(await mem(owner,'PUT',{governorate:'Kirkuk',note:'x'})).status===400);
  const del=await mem(owner,'DELETE');const after=await (await mem(owner,'GET')).json();
  ok('memory','delete clears it',del.status===200&&!after.preference?.governorate,JSON.stringify(after));
 });

 await step('notify','in-app notifications',async()=>{
  const n=(s,p='',opt={})=>fetch(O+'/api/aqsa/v1/suhail/notifications'+p,{...opt,headers:{origin:O,cookie:s.cookie,...(opt.headers||{})}});
  ok('notify','no session → refused',(await fetch(O+'/api/aqsa/v1/suhail/notifications')).status===401);
  const list=await (await n(owner,'?limit=50')).json();
  ok('notify','owner inbox holds job events derived from D1',Array.isArray(list.items)&&list.items.length>0,JSON.stringify(list).slice(0,300));
  const count=await (await n(owner,'/unread-count')).json();
  ok('notify','unread count matches',Number.isSafeInteger(count.unread)&&count.unread>=1,JSON.stringify(count));
  const id=list.items?.[0]?.id;
  const noCsrf=await n(owner,'/'+id+'/read',{method:'POST'});
  const read=await n(owner,'/'+id+'/read',{method:'POST',headers:{'x-aqsa-csrf':owner.csrf}});
  const count2=await (await n(owner,'/unread-count')).json();
  ok('notify','mark-read needs CSRF and lowers the count',noCsrf.status===403&&read.status===200&&count2.unread===count.unread-1,noCsrf.status+'/'+read.status+' '+count.unread+'→'+count2.unread);
  const director=await login(MANAGER_PIN);const dl=await (await n(director,'?limit=50')).json();
  ok('notify','director does not receive the owner job events',Array.isArray(dl.items)&&!dl.items.some(x=>list.items.some(y=>y.id===x.id)),JSON.stringify(dl).slice(0,200));
 });

 await step('d1','storage hygiene',async()=>{
  const dump=JSON.stringify([d1('SELECT * FROM aqex_audit'),d1('SELECT * FROM aqex_jobs'),d1('SELECT * FROM aqsa_decisions'),d1('SELECT * FROM suhn_events')]);
  ok('d1','no PIN, session or device secret stored in D1',![OWNER_PIN,MANAGER_PIN,SECRET,vars.AQSA_SESSION_SECRET].some(s=>dump.includes(s)));
  const states=d1('SELECT state,uncertain,COUNT(*) AS n FROM aqex_jobs GROUP BY state,uncertain').map(r=>r.state+(r.uncertain?'(uncertain)':'')+'='+r.n).join(' ');
  ok('d1','job states summary: '+states,true);
 });
}catch(e){ok('fatal','run aborted',false,e.stack||e.message);}
finally{
 try{proxy.close();}catch{}
 if(dev)dev.kill('SIGTERM');await new Promise(r=>setTimeout(r,800));
 for(const p of [STATE,data,work])rmSync(p,{recursive:true,force:true});
 const failed=results.filter(r=>!r.ok);
 const summary={ok:failed.length===0,runtime:'wrangler dev --local (workerd) + local D1/KV + Durable Object; agent.ps1 AQSA LIVE region in PowerShell; real factory (drafts only)',
  passed:results.length-failed.length,failed:failed.length,checks:results};
 if(process.env.AQSA_STAGING_REPORT)writeFileSync(process.env.AQSA_STAGING_REPORT,JSON.stringify(summary,null,1));
 for(const r of results)console.log((r.ok?'✔':'✘')+' ['+r.group+'] '+r.name+(r.ok?'':'  → '+r.detail));
 console.log(`\n${summary.passed} passed, ${summary.failed} failed`);
 process.exitCode=failed.length?1:0;
}
