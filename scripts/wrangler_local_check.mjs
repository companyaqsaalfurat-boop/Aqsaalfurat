// Full AQSA LIVE cycle on workerd + Wrangler LOCAL D1/KV (nothing remote). Test values only, no real secrets.
//   WRANGLER=<path to wrangler bin> node scripts/wrangler_local_check.mjs
// Steps: apply both review-only migrations locally, seed the tender cache and one evaluation, start `wrangler dev
// --local`, then login → turns → /office/decide (Durable Object gate) → draft job → signed device claim/ack/start/result → job read, plus
// replay/lockout checks. Prints a JSON summary and exits non-zero on the first failed check.
import {spawn,spawnSync} from 'node:child_process';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {signDevice} from '../bot/cloudflare/aqsa-executor/crypto.mjs';
const W=process.env.WRANGLER||'wrangler';
const here=fileURLToPath(new URL('.',import.meta.url));
const CFG=join(here,'wrangler-live-dev','wrangler.jsonc');
const STATE=mkdtempSync(join(tmpdir(),'aqsa-wrangler-'));
const PORT=Number(process.env.AQSA_WRANGLER_PORT||8799),O=`http://127.0.0.1:${PORT}`;
const DEVICE_SECRET='local-check-device-secret-0123456789abcdef';
const vars={AQSA_LIVE_ENABLED:'1',AQSA_SESSION_SECRET:'local-check-session-secret-0123456789abcdef',AQSA_COMPANY_ID:'aqsa-alfurat',
 AQSA_LIVE_ORIGIN:O,OFFICE_PIN:'local-owner-pin',MANAGER_PIN:'local-manager-pin',AQSA_DEVICE_ID:'office-laptop',AQSA_DEVICE_SECRET:DEVICE_SECRET,
 AQSA_DEVICE_OPS:'device_status,draft_tender_request'};
const results=[];const ok=(name,cond,detail='')=>{results.push({name,ok:!!cond,...(cond?{}:{detail:String(detail).slice(0,300)})});if(!cond)throw new Error('FAILED: '+name+' '+detail);};
const w=(...args)=>{const r=spawnSync(W,args,{encoding:'utf8',env:{...process.env,WRANGLER_SEND_METRICS:'false'}});if(r.status!==0)throw new Error(args.join(' ')+'\n'+r.stderr.slice(-800));return r.stdout;};
let dev;
try{
 for(const f of ['aqsa_executor_001_REVIEW_ONLY.sql','aqsa_executor_002_REVIEW_ONLY.sql'])
  w('d1','execute','aqsa-live-local','--local','--config',CFG,'--persist-to',STATE,'--file',join(here,'..','bot','cloudflare','aqsa-executor',f));
 ok('migrations 001+002 apply on local D1',true);
 const itp=JSON.stringify({at:Date.now(),items:[{id:'T100',title:'تجهيز كيبل نحاس 1×95 ملم² وحافظة قابلو',entity:'كهرباء كركوك',gov:'كركوك',close:'2099-03-01 12:00',number:'4/2099',cost:'500000000',cur:'IQD'}]});
 // Only a server-tagged tender_analysis with a real result can back an «enter» (security round 1).
 const jobs=JSON.stringify([{id:'a1',purpose:'tender_analysis',ref:{tender:'T100'},status:'done',result:'الحكم: ندخل بشرط التخويل. '+'الأهلية والسيولة والعمل المماثل مدروسة بالتفصيل. '.repeat(3),upd:2}]);
 const tmp=join(STATE,'seed');writeFileSync(tmp+'-itp.json',itp);writeFileSync(tmp+'-jobs.json',jobs);
 w('kv','key','put','--local','--config',CFG,'--persist-to',STATE,'--binding','OFFICE_KV','itp','--path',tmp+'-itp.json');
 w('kv','key','put','--local','--config',CFG,'--persist-to',STATE,'--binding','OFFICE_KV','ai:jobs','--path',tmp+'-jobs.json');
 const args=['dev','--local','--config',CFG,'--persist-to',STATE,'--ip','127.0.0.1','--port',String(PORT),'--show-interactive-dev-session=false'];
 for(const [k,v] of Object.entries(vars))args.push('--var',k+':'+v);
 dev=spawn(W,args,{env:{...process.env,WRANGLER_SEND_METRICS:'false'},stdio:['ignore','pipe','pipe']});
 let log='';dev.stdout.on('data',d=>log+=d);dev.stderr.on('data',d=>log+=d);
 for(let i=0;i<120;i++){try{const r=await fetch(O+'/healthz');if(r.ok)break;}catch{}await new Promise(r=>setTimeout(r,500));if(i===119)throw new Error('wrangler dev did not start\n'+log.slice(-1500));}
 ok('workerd serves the generated worker',(await (await fetch(O+'/healthz')).json()).ok===true);
 ok('unauthenticated read refused',(await fetch(O+'/api/aqsa/v1/tenders')).status===401);
 const login=async pin=>{const r=await fetch(O+'/api/aqsa/v1/session/login',{method:'POST',headers:{origin:O,'content-type':'application/json'},body:JSON.stringify({pin})});
  return {status:r.status,cookie:(r.headers.get('set-cookie')||'').split(';')[0],csrf:r.status===200?(await r.json()).csrf_token:null};};
 const h=await login('local-owner-pin');ok('owner session (cookie + CSRF)',h.status===200&&h.cookie.startsWith('aqsa_session='));
 const turn=async(text,rid=crypto.randomUUID())=>(await fetch(O+'/api/aqsa/v1/assistant/turn',{method:'POST',headers:{origin:O,cookie:h.cookie,'x-aqsa-csrf':h.csrf,'content-type':'application/json'},body:JSON.stringify({request_id:rid,conversation_id:'w',text,client:'aqsa-live'})})).json();
 ok('search',(await turn('دور مناقصات كركوك')).data?.items?.length===1);
 ok('select',(await turn('الأولى')).data?.tender_id==='T100');
 const an=await turn('حلللي هاي المناقصة');ok('analysis is preliminary, company from session',an.data?.details?.company_id==='aqsa-alfurat'&&an.data.details.eligibility_verdict==='not_decidable_from_announcement',JSON.stringify(an).slice(0,300));
 const cost=await turn('احسب الكلفة');ok('cost incomplete with Harith reference and no total',cost.data?.result?.estimated_bid_total===null&&cost.data.result.reference_prices.length>0);
 ok('spoken yes is refused',(await turn('نعم موافق')).data?.kind==='voice_approval_rejected');
 // The Durable Object gate answers first: with no decision it stays closed.
 const blocked=await turn('جهز حزمة مناقصة');
 ok('package blocked before decision',['strong_decision_gate_closed','no_management_decision'].includes(blocked.data?.authorization?.reason),JSON.stringify(blocked).slice(0,300));
 const dec=await (await fetch(O+'/office/decide',{method:'POST',headers:{'X-Office-Pin':'local-manager-pin','content-type':'application/json'},body:JSON.stringify({tender:'T100',title:'t',decision:'enter',analysis_job_id:'a1',analysis_reviewed:true})})).json();
 ok('manager decision bound in D1',dec.decision?.bound?.ok===true,JSON.stringify(dec));
 const rid=crypto.randomUUID();const q=await turn('جهز حزمة مناقصة',rid);ok('draft job queued',q.job?.state==='queued',JSON.stringify(q).slice(0,300));
 ok('request_id replay returns the same job',(await turn('جهز حزمة مناقصة',rid)).job?.job_id===q.job.job_id);
 const device=async(action,data={},nonce=crypto.randomUUID())=>{const path='/api/aqsa/v1/agent/'+action,raw=JSON.stringify(data),ts=String(Math.floor(Date.now()/1000));
  const sig=await signDevice({secret:DEVICE_SECRET,method:'POST',path,body:raw,timestamp:ts,nonce});
  const r=await fetch(O+path,{method:'POST',headers:{'x-aqsa-device-id':'office-laptop','x-aqsa-timestamp':ts,'x-aqsa-nonce':nonce,'x-aqsa-signature':sig},body:raw});return {status:r.status,body:await r.json()};};
 const n=crypto.randomUUID();ok('signed heartbeat',(await device('heartbeat',{},n)).status===200);ok('nonce replay refused (D1 unique)',(await device('heartbeat',{},n)).body.error==='DEVICE_REPLAY');
 const c=await device('claim');ok('device claims the bound draft',c.body.job?.type==='draft_tender_request'&&c.body.job.params.company_key==='أقصى الفرات');
 ok('ack',(await device('ack',{job_id:c.body.job.job_id,lease_token:c.body.job.lease_token})).status===200);
 // ACK is receipt only; the gate must reserve the start before any side effect.
 const st=await device('start',{job_id:c.body.job.job_id,lease_token:c.body.job.lease_token});
 ok('gate reserves the start',st.status===200&&st.body.started===true,JSON.stringify(st.body));
 const result={kind:'draft_request',file:'مسودة طلب - 4-2099 - أقصى الفرات.xlsx',folder:'مسودات',numbered:false,printed:false,missing:['items']};
 ok('result accepted',(await device('result',{job_id:c.body.job.job_id,lease_token:c.body.job.lease_token,state:'completed',result})).body.state==='completed');
 const job=await (await fetch(O+'/api/aqsa/v1/jobs/'+c.body.job.job_id,{headers:{cookie:h.cookie}})).json();ok('owner sees confirmed result',job.state==='completed'&&job.result.numbered===false);
 const audit=w('d1','execute','aqsa-live-local','--local','--config',CFG,'--persist-to',STATE,'--json','--command',"SELECT event_type,code FROM aqex_audit");
 ok('D1 triggers wrote the job state audit',/running->completed/.test(audit)&&/decision_bound/.test(audit),audit.slice(0,300));
 ok('audit holds no PIN or device secret',!audit.includes('local-owner-pin')&&!audit.includes(DEVICE_SECRET));
 const bad=[];for(let i=0;i<11;i++)bad.push((await login('wrong')).status);
 ok('login lockout after 10 failures (D1 counter)',bad.slice(0,10).every(s=>s===401)&&bad[10]===429,bad.join(','));
 ok('Telegram/office/NEXUS pages still served',(await fetch(O+'/office')).ok&&(await fetch(O+'/nexus')).ok&&(await fetch(O+'/')).ok);
 console.log(JSON.stringify({ok:true,runtime:'wrangler dev --local (workerd) + local D1/KV',checks:results},null,1));
}catch(e){console.log(JSON.stringify({ok:false,error:e.message.slice(0,1500),checks:results},null,1));process.exitCode=1;}
finally{if(dev)dev.kill('SIGTERM');await new Promise(r=>setTimeout(r,500));rmSync(STATE,{recursive:true,force:true});}
