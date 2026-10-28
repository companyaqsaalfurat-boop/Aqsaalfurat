// Runs the REAL "#region AQSA LIVE adapter" from bot/laptop/agent.ps1 (and its real Run-Factory) in PowerShell 7
// against the generated Worker over local HTTP, with the real Python factory writing into a temporary data folder.
// Not Windows PowerShell 5.1 and not the office laptop: no DPAPI, no COM, no printer. Skipped if pwsh is missing.
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import http from 'node:http';
import {spawnSync,spawn} from 'node:child_process';
import {mkdtempSync,readFileSync,writeFileSync,readdirSync,existsSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import worker from '../bot/single/worker.js';
import {sqliteD1,MemoryKV} from './helpers/d1.mjs';
import {memoryDecisionGate} from './helpers/gate.mjs';
const PWSH=process.env.AQSA_PWSH||'pwsh';
const hasPwsh=spawnSync(PWSH,['-NoProfile','-c','1'],{encoding:'utf8'}).status===0;
const PYTHON=process.env.SUHAIL_PYTHON_EXE||(process.platform==='win32'?'python':'python3');
const hasPython=spawnSync(PYTHON,['-c','import openpyxl'],{encoding:'utf8'}).status===0;
const ROOT=fileURLToPath(new URL('..',import.meta.url));
const SECRET='device-secret-for-tests-only-0123456789abcdef';
const agent=readFileSync(join(ROOT,'bot/laptop/agent.ps1'),'utf8').replace(/\r\n/g,'\n');
const region=agent.slice(agent.indexOf('#region AQSA LIVE adapter'),agent.indexOf('#endregion AQSA LIVE adapter'));
const runFactory=agent.match(/^function Run-Factory[\s\S]*?^}\n/m)[0];
async function start(){
 const {db,adapter}=sqliteD1();
 const kv=new MemoryKV({itp:JSON.stringify({at:Date.now(),items:[{id:'T100',title:'تجهيز كيبل نحاس',entity:'كهرباء كركوك',gov:'كركوك',close:'2099-03-01 12:00',number:'4/2099',cost:'',cur:'IQD'}]}),
  'ai:jobs':JSON.stringify([{id:'a1',purpose:'tender_analysis',ref:{tender:'T100'},status:'done',result:'مراجعة تجريبية مكتملة لشروط المناقصة والأهلية والكلفة ومدة التنفيذ والمستندات المطلوبة. '.repeat(2),upd:1}])});
 const hooks={failResults:0,results:0};
 const env={AQSA_LIVE_ENABLED:'1',AQSA_LIVE_DB:adapter,OFFICE_KV:kv,AQSA_SESSION_SECRET:'s'.repeat(48),AQSA_COMPANY_ID:'aqsa-alfurat',
  OFFICE_PIN:'owner-pin-test',MANAGER_PIN:'manager-pin-test',AQSA_DEVICE_ID:'office-laptop',AQSA_DEVICE_SECRET:SECRET,AQSA_DEVICE_OPS:'device_status,printer_list,draft_tender_request'};
 env.AQSA_DECISION_GATE=memoryDecisionGate(env);
 const server=http.createServer(async(req,res)=>{
  const chunks=[];for await(const c of req)chunks.push(c);
  if(req.url==='/api/aqsa/v1/agent/result'&&hooks.failResults>0){hooks.failResults--;res.writeHead(503);res.end('{}');return;}
  if(req.url==='/api/aqsa/v1/agent/result')hooks.results++;
  const r=await worker.fetch(new Request(env.AQSA_LIVE_ORIGIN+req.url,{method:req.method,headers:req.headers,...(chunks.length?{body:Buffer.concat(chunks)}:{})}),env,{waitUntil(){}});
  res.writeHead(r.status,Object.fromEntries(r.headers));res.end(Buffer.from(await r.arrayBuffer()));
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));env.AQSA_LIVE_ORIGIN='http://127.0.0.1:'+server.address().port;
 const O=env.AQSA_LIVE_ORIGIN;
 const login=async pin=>{const r=await fetch(O+'/api/aqsa/v1/session/login',{method:'POST',headers:{origin:O},body:JSON.stringify({pin})});return {cookie:r.headers.get('set-cookie').split(';')[0],csrf:(await r.json()).csrf_token};};
 const turn=async(s,text)=>(await fetch(O+'/api/aqsa/v1/assistant/turn',{method:'POST',headers:{origin:O,cookie:s.cookie,'x-aqsa-csrf':s.csrf},body:JSON.stringify({request_id:crypto.randomUUID(),conversation_id:'c',text,client:'aqsa-live'})})).json();
 const job=async(s,id)=>(await fetch(O+'/api/aqsa/v1/jobs/'+id,{headers:{cookie:s.cookie}})).json();
 const data=mkdtempSync(join(tmpdir(),'aqsa-factory-'));
 spawnSync(PYTHON,['-c',`import sys;sys.path.insert(0,${JSON.stringify(join(ROOT,'bot/laptop/factory'))});import seed;seed.create(${JSON.stringify(data)})`]);
 const work=mkdtempSync(join(tmpdir(),'aqsa-ps-'));
 return {db,kv,env,O,hooks,login,turn,job,data,work,receipts:join(work,'receipts'),
  async queueDraft(){const h=await login('owner-pin-test');await turn(h,'دور مناقصات كركوك');await turn(h,'الأولى');
   await fetch(O+'/office/decide',{method:'POST',headers:{'X-Office-Pin':'manager-pin-test'},body:JSON.stringify({tender:'T100',title:'t',decision:'enter',analysis_job_id:'a1',analysis_reviewed:true})});
   const q=await turn(h,'جهز حزمة مناقصة');assert.equal(q.job?.state,'queued',JSON.stringify(q));return {h,id:q.job.job_id};},
  ps(body,{secret=SECRET}={}){
   const script=`$ErrorActionPreference='Stop'
$python=${"'"+PYTHON.replaceAll("'","''")+"'"}; $factory=${JSON.stringify(join(ROOT,'bot/laptop/factory/factory.py'))}; $dataDir=${JSON.stringify(data)}; $env:TEMP=${JSON.stringify(work)}
function Laptop-Status { @{ computer='LINUX-TEST'; version='1.9'; battery='ماكو (كهرباء)'; charger='مركّب'; defaultPrinter='EPSON TEST'; word=$false; python=$true; googleDrive=$false; disks=@(@{drive='C';freeGB=12.5}); printFolderWaiting=0; tenderJobsWaiting=0; upSince='2026-10-20 08:00'; agentSince='2026-10-20 08:01'; user='secret-user-name' } }
function Printer-List { @(@{ name='EPSON WF-5620'; default=$true; status='Normal'; jobs=0 }) }
${runFactory}
${region}
$live = Live-New ${JSON.stringify(this.O)} 'office-laptop' ${JSON.stringify(secret)} ${JSON.stringify(join(work,'receipts'))} (Live-DefaultHandlers) -AllowLoopback
${body}`;
   const file=join(work,'run.ps1');writeFileSync(file,script);
   // async: the Worker under test runs in this same Node process and must keep answering
   return new Promise(resolve=>{
    const p=spawn(PWSH,['-NoProfile','-NonInteractive','-File',file],{env:{...process.env,NO_PROXY:'127.0.0.1',no_proxy:'127.0.0.1',HTTP_PROXY:'',HTTPS_PROXY:'',http_proxy:'',https_proxy:''}});
    let out='',err='';p.stdout.on('data',d=>out+=d);p.stderr.on('data',d=>err+=d);
    const timer=setTimeout(()=>p.kill(),120000);
    p.on('close',code=>{clearTimeout(timer);resolve({code,out:out.trim(),err:err.trim()});});
   });
  },
  drafts(){const d=join(data,'مسودات');return existsSync(d)?readdirSync(d).filter(f=>f.endsWith('.xlsx')):[];},
  receipt(id){for(const p of [join(work,'receipts',id+'.json'),join(work,'receipts','done',id+'.json')])if(existsSync(p))return JSON.parse(readFileSync(p,'utf8'));return null;},
  close(){server.close();db.close();rmSync(data,{recursive:true,force:true});rmSync(work,{recursive:true,force:true});}};
}
const skip=!hasPwsh?'pwsh not installed (set AQSA_PWSH)':!hasPython?'Python with openpyxl not available':false;
test('PowerShell adapter: read-only status and an unnumbered draft through the real factory',{skip},async t=>{
 const k=await start();t.after(()=>k.close());
 const h=await k.login('owner-pin-test');const st=await k.turn(h,'تقرير حالة اللابتوب');
 const companies=readFileSync(join(k.data,'الشركات.json'));
 const one=await k.ps("Live-Tick $live");assert.equal(one.code,0,one.err);assert.equal(one.out,'completed');
 const s=await k.job(h,st.job.job_id);assert.equal(s.state,'completed');assert.equal(s.result.computer,'LINUX-TEST');
 assert.equal(s.result.disks[0].free_gb,12.5);assert.ok(!JSON.stringify(s.result).includes('secret-user-name'),'only whitelisted fields leave the laptop');
 const {id}=await k.queueDraft();
 const two=await k.ps("Live-Tick $live");assert.equal(two.out,'completed',two.err);
 const d=await k.job(h,id);assert.equal(d.state,'completed');assert.equal(d.result.numbered,false);assert.equal(d.result.printed,false);
 assert.deepEqual(k.drafts(),[d.result.file]);assert.ok(d.result.missing.includes('items'));
 assert.deepEqual(readFileSync(join(k.data,'الشركات.json')),companies,'outgoing number untouched');
 assert.equal(k.receipt(id).state,'reported');
 assert.equal((await k.ps("Live-Tick $live")).out,"idle");
});
test('PowerShell adapter: network drops after execution → receipt keeps the result and it is delivered later',{skip},async t=>{
 const k=await start();t.after(()=>k.close());const {h,id}=await k.queueDraft();
 k.hooks.failResults=1;
 const first=await k.ps("Live-Tick $live");assert.equal(first.out,'result_pending',first.err);
 assert.equal(k.receipt(id).state,'executed');assert.equal(k.drafts().length,1);
 // the lease runs out while the laptop is offline: the server marks the side effect uncertain, never re-offers it
 k.db.prepare('UPDATE aqex_jobs SET lease_until=0').run();
 assert.equal((await k.job(h,id)).state,'failed');assert.equal((await k.job(h,id)).uncertain,true);
 const back=await k.ps("Live-Tick $live");assert.equal(back.code,0,back.err);
 const j=await k.job(h,id);assert.equal(j.state,'completed');assert.equal(j.reconciled,true);
 assert.equal(k.drafts().length,1,'the draft was written exactly once');
});
test('PowerShell adapter: crash during execution is reported uncertain, never re-run; duplicate offer refused',{skip},async t=>{
 const k=await start();t.after(()=>k.close());const {h,id}=await k.queueDraft();
 // simulate: claimed and acknowledged, the receipt says "executing", then the laptop died
 const crash=await k.ps(`$c = Live-Request $live 'claim' @{}; $j=$c.body.job
$r=@{job_id=$j.job_id;type=$j.type;side_effect=$true;lease_token=$j.lease_token;state='acking';outcome=$null;result=$null}; Live-SaveReceipt $live $r
[void](Live-Request $live 'ack' @{job_id=$j.job_id;lease_token=$j.lease_token}); $r.state='executing'; Live-SaveReceipt $live $r; 'crashed'`);
 assert.equal(crash.out,'crashed',crash.err);
 const after=await k.ps("Live-Tick $live");assert.equal(after.out,'idle',after.err);
 const j=await k.job(h,id);assert.equal(j.state,'failed');assert.equal(j.uncertain,true);assert.equal(k.drafts().length,0,'not executed after the crash');
 // even if the server were to re-offer it, the receipt stops a second execution
 k.db.prepare("UPDATE aqex_jobs SET state='queued',attempts=0,uncertain=0,error=NULL").run();
 const dup=await k.ps("Live-Tick $live");assert.equal(dup.out,'refused',dup.err);assert.equal(k.drafts().length,0);
 assert.equal((await k.job(h,id)).uncertain,true);
});
test('PowerShell adapter: wrong device key and unknown operations are refused',{skip},async t=>{
 const k=await start();t.after(()=>k.close());
 const bad=await k.ps("try { Live-Tick $live } catch { \"$_\" }",{secret:'x'.repeat(48)});assert.equal(bad.out,'LIVE_CLAIM_HTTP_401');
 const h=await k.login('owner-pin-test');const q=await k.turn(h,'شنو الطابعات');
 const r=await k.ps("$live.handlers.Remove('printer_list'); Live-Tick $live");assert.equal(r.out,'refused',r.err);
 const j=await k.job(h,q.job.job_id);assert.equal(j.state,'failed');assert.equal(j.result.code,'OPERATION_NOT_INSTALLED');
 const http=await k.ps("try { Live-New 'http://example.com' 'office-laptop' ('x'*40) 'r' @{} } catch { \"$_\" }");assert.equal(http.out,'LIVE_HTTPS_ORIGIN_REQUIRED');
});
