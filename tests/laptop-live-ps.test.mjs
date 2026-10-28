// Runs the REAL laptop side of laptop_command (the AQSA LIVE region and the real Pc-Op, Allowed-Path, Backup-Existing,
// Fetch-File from bot/laptop/agent.ps1) in PowerShell 7 against the generated Worker over local HTTP.
// Not Windows PowerShell 5.1 and not the office laptop: printing, Word and the screen are stubs. Skipped if pwsh is missing.
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import http from 'node:http';
import {spawnSync,spawn} from 'node:child_process';
import {mkdtempSync,readFileSync,writeFileSync,existsSync,rmSync,mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,sep} from 'node:path';
import worker from '../bot/single/worker.js';
import {sqliteD1} from './helpers/d1.mjs';
const PWSH=process.env.AQSA_PWSH||'pwsh';
const hasPwsh=spawnSync(PWSH,['-NoProfile','-c','1'],{encoding:'utf8'}).status===0;
const ROOT=fileURLToPath(new URL('..',import.meta.url));
const SECRET='device-secret-for-tests-only-0123456789abcdef';
const psLiteral=value=>"'"+String(value).replaceAll("'","''")+"'";
const agent=readFileSync(join(ROOT,'bot/laptop/agent.ps1'),'utf8').replace(/^﻿/,'').replace(/\r\n/g,'\n');
const region=agent.slice(agent.indexOf('#region AQSA LIVE adapter'),agent.indexOf('#endregion AQSA LIVE adapter'));
const fn=name=>agent.match(new RegExp('^function '+name+'\\b[\\s\\S]*?^}\\n','m'))[0];
// Pc-Op's screenshot branch uses System.Drawing, which only exists on Windows: PowerShell on Linux cannot even compile it.
const pcOp=fn('Pc-Op').replace(/    'screenshot' \{[\s\S]*?(?=    'wake_time' \{)/,'');
assert.notEqual(pcOp,fn('Pc-Op'));
const real=['Safe-Name','Allowed-Path','Backup-Existing','Fetch-File'].map(fn).join('\n')+'\n'+pcOp;

class FileKV{
 constructor(){this.map=new Map();}
 async get(k,o){
  const v=this.map.get(k);if(v===undefined)return null;
  const type=typeof o==='string'?o:o?.type;
  if(type==='json')return JSON.parse(typeof v==='string'?v:new TextDecoder().decode(v));
  if(type==='arrayBuffer'){const u=typeof v==='string'?new TextEncoder().encode(v):v;return u.buffer.slice(u.byteOffset,u.byteOffset+u.byteLength);}
  if(type==='stream')return new Blob([v]).stream();
  return typeof v==='string'?v:new TextDecoder().decode(v);
 }
 async put(k,v){this.map.set(k,typeof v==='string'?v:new Uint8Array(v instanceof ArrayBuffer?v:v.buffer.slice(v.byteOffset,v.byteOffset+v.byteLength)));}
 async delete(k){this.map.delete(k);}
 async list({prefix=''}={}){return {keys:[...this.map.keys()].filter(k=>k.startsWith(prefix)).map(name=>({name}))};}
}

async function start(){
 const {db,adapter}=sqliteD1();
 const env={AQSA_LIVE_ENABLED:'1',AQSA_LIVE_DB:adapter,OFFICE_KV:new FileKV(),AQSA_SESSION_SECRET:'s'.repeat(48),AQSA_COMPANY_ID:'aqsa-alfurat',
  OFFICE_PIN:'owner-pin-test',PC_KEY:'pc-key-test',TG_SECRET:'tg-secret',TG_TOKEN:'tok',OWNER_ID:'111',GAS_URL:'https://gas.test/exec',
  AQSA_DEVICE_ID:'office-laptop',AQSA_DEVICE_SECRET:SECRET,AQSA_DEVICE_OPS:'device_status,printer_list,laptop_command'};
 const telegram=[];const realFetch=globalThis.fetch;
 globalThis.fetch=async(u,o={})=>{telegram.push({url:String(u),body:o.body?JSON.parse(o.body):null});return new Response('{"ok":true}');};
 const server=http.createServer(async(req,res)=>{
  const chunks=[];for await(const c of req)chunks.push(c);
  const r=await worker.fetch(new Request(env.AQSA_LIVE_ORIGIN+req.url,{method:req.method,headers:req.headers,...(chunks.length?{body:Buffer.concat(chunks)}:{})}),env,{waitUntil(){}});
  res.writeHead(r.status,Object.fromEntries(r.headers));res.end(Buffer.from(await r.arrayBuffer()));
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));env.AQSA_LIVE_ORIGIN='http://127.0.0.1:'+server.address().port;
 const O=env.AQSA_LIVE_ORIGIN;
 const call=(path,opts={})=>worker.fetch(new Request(O+path,opts),env,{waitUntil(){}});
 const work=mkdtempSync(join(tmpdir(),'aqsa-live-ps-'));
 const allowed=join(work,'archive');mkdirSync(allowed);
 return {db,env,O,work,allowed,telegram,
  pc:async(op,args={})=>(await call('/pc/cmd',{method:'POST',headers:{'X-PC-Key':'pc-key-test','content-type':'application/json'},body:JSON.stringify({op,args})})).json(),
  result:async id=>(await call('/pc/result?id='+id,{headers:{'X-PC-Key':'pc-key-test'}})).json(),
  push:async body=>(await call('/office/push',{method:'POST',headers:{'X-Bot-Secret':'tg-secret','content-type':'application/json'},body:JSON.stringify(body)})).json(),
  press:data=>call('/',{method:'POST',headers:{'X-Telegram-Bot-Api-Secret-Token':'tg-secret','content-type':'application/json'},
   body:JSON.stringify({update_id:1,callback_query:{id:'cb',from:{id:111},data,message:{chat:{id:111},message_id:5,text:'طلب'}}})}),
  ps(body){
   const script=`$ErrorActionPreference='Stop'
$utf8 = New-Object Text.UTF8Encoding $false
$allow = @(${psLiteral(allowed+sep)}); $tmpDir = ${psLiteral(work)}; $dataDir = ${psLiteral(allowed)}; $printDir = ${psLiteral(allowed)}; $python = $null
$logFile = ${psLiteral(join(work,'agent.log'))}; $reports = ${psLiteral(join(work,'reports.txt'))}
function Add-DriveRoot { return $false }
function Log($m) { }
function Report($text, $chat = '', $print = '') { Add-Content -LiteralPath $reports -Value "$chat|$text" -Encoding UTF8 }
function Print-File($path) { Report "printed $path" }
function Run-Command($c) { $c.content = $(if ($c.local) { [IO.File]::ReadAllText($c.local) } else { '' }); [IO.File]::WriteAllText(${psLiteral(join(work,'button.json'))}, ($c | ConvertTo-Json -Compress)) }
${real}
${region}
$live = Live-New ${psLiteral(O)} 'office-laptop' ${psLiteral(SECRET)} ${psLiteral(join(work,'receipts'))} (Live-DefaultHandlers) -AllowLoopback
${body}`;
   const file=join(work,'run.ps1');writeFileSync(file,script);
   return new Promise(resolve=>{
    const p=spawn(PWSH,['-NoProfile','-NonInteractive','-File',file],{env:{...process.env,NO_PROXY:'127.0.0.1',no_proxy:'127.0.0.1',HTTP_PROXY:'',HTTPS_PROXY:'',http_proxy:'',https_proxy:''}});
    let out='',err='';p.stdout.on('data',d=>out+=d);p.stderr.on('data',d=>err+=d);
    const timer=setTimeout(()=>p.kill(),120000);
    p.on('close',code=>{clearTimeout(timer);resolve({code,out:out.trim(),err:err.trim()});});
   });
  },
  close(){globalThis.fetch=realFetch;server.close();db.close();rmSync(work,{recursive:true,force:true});}};
}
const skip=!hasPwsh?'pwsh not installed (set AQSA_PWSH)':false;

test('laptop_command in PowerShell: put writes the exact file, get brings it back, outside paths are refused',{skip},async t=>{
 const k=await start();t.after(()=>k.close());
 const target=join(k.allowed,'عروض','عرض فني.txt');
 const text='شركة أقصى الفرات — عرض فني\nسطر ثاني';
 const put=await k.pc('put',{path:target,b64:Buffer.from(text).toString('base64')});
 const one=await k.ps('Live-Tick $live');assert.equal(one.out,'completed',one.err+JSON.stringify(await k.result(put.id)));
 assert.equal(readFileSync(target,'utf8'),text);
 assert.equal((await k.result(put.id)).data.path,target);
 const get=await k.pc('get',{path:target});
 assert.equal((await k.ps('Live-Tick $live')).out,'completed');
 const g=await k.result(get.id);
 assert.equal(g.data.name,'عرض فني.txt');assert.equal(Buffer.from(g.data.b64,'base64').toString('utf8'),text);
 const out=await k.pc('ls',{path:'/etc'});
 assert.equal((await k.ps('Live-Tick $live')).out,'failed');
 const bad=await k.result(out.id);
 assert.equal(bad.ok,false);assert.match(bad.error,/المسار خارج المجلدات المسموحة/);
});

test('laptop_command in PowerShell: a long answer goes up as result.json and the bridge reads it whole',{skip},async t=>{
 const k=await start();t.after(()=>k.close());
 writeFileSync(join(k.work,'agent.log'),Array.from({length:500},(_,i)=>'سطر '+i+' '+'ب'.repeat(180)).join('\n'));
 const sent=await k.pc('log',{lines:'500'});
 assert.equal((await k.ps('Live-Tick $live')).out,'completed');
 const r=await k.result(sent.id);
 assert.equal(r.data.lines.length,500);assert.match(r.data.lines[499],/^سطر 499 /);
});

test('laptop_command in PowerShell: a bot file reaches the print button handler over the signed download',{skip},async t=>{
 const k=await start();t.after(()=>k.close());
 assert.equal((await k.push({cmd:'printfile',name:'كتاب.pdf',chat:'333',b64:Buffer.from('%PDF-1.7 كتاب').toString('base64')})).ok,true);
 const r=await k.ps('Live-Tick $live');assert.equal(r.out,'completed',r.err);
 const c=JSON.parse(readFileSync(join(k.work,'button.json'),'utf8'));
 assert.equal(c.cmd,'printfile');assert.equal(c.chat,'333');assert.equal(c.name,'كتاب.pdf');assert.equal(c.content,'%PDF-1.7 كتاب');
});

test('laptop_command in PowerShell: a sensitive command runs only after the owner ✅',{skip},async t=>{
 const k=await start();t.after(()=>k.close());
 const sent=await k.pc('close_word');assert.equal(sent.awaiting_approval,true);
 assert.equal((await k.ps('Live-Tick $live')).out,'idle','nothing to run before approval');
 const ok=k.telegram.filter(x=>x.url.endsWith('/sendMessage')).at(-1).body.reply_markup.inline_keyboard[0][0].callback_data;
 await k.press(ok);
 assert.equal((await k.ps('Live-Tick $live')).out,'completed');
 assert.deepEqual((await k.result(sent.id)).data,{closed:0});
 assert.match(readFileSync(join(k.work,'reports.txt'),'utf8'),/انسد Word/);
});
