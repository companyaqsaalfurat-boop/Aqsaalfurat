// PRINT-STATES: حالات طباعة صادقة. «انطبع» بس لما ويندوز يأكّد خروج المهمة (spooler_done).
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {validateResult,PRINT_STATES,PRINT_OPS,PRINT_DETAIL_MAX} from '../bot/cloudflare/aqsa-executor/validation.mjs';
import {printStateText,printJobState,PRINT_STATE_TEXT} from '../bot/cloudflare/suhail-app/src/archive-core.mjs';
import {createArchiveApi} from '../bot/cloudflare/aqsa-integration/archive.mjs';

const ROOT=fileURLToPath(new URL('..',import.meta.url));
const ok=(op,data)=>validateResult('laptop_command','completed',{op,data});
const bad=(op,data)=>assert.throws(()=>ok(op,data),e=>e.code==='INVALID_RESULT'||/INVALID_RESULT/.test(String(e.message||e)));

test('PRINT_STATES: one fixed list, same as the UI texts',()=>{
 assert.deepEqual([...PRINT_STATES],['queued','accepted','sent_to_printer','spooler_done','printer_error']);
 assert.ok(Object.isFrozen(PRINT_STATES));
 assert.deepEqual(Object.keys(PRINT_STATE_TEXT).sort(),[...PRINT_STATES].sort());
 assert.deepEqual([...PRINT_OPS].sort(),['print','print_test','printfile','printpath']);
});

test('validateResult accepts every print state for every print op',()=>{
 for(const op of PRINT_OPS)for(const s of PRINT_STATES){
  const r=ok(op,{done:true,print_state:s,print_detail:s==='printer_error'?'الورق خلصان، الورقة بطابور ويندوز':''});
  assert.equal(r.data.print_state,s);
 }
});

test('validateResult keeps old agents working: no print_state is still accepted',()=>{
 assert.deepEqual(ok('printpath',{done:true}).data,{done:true});
 assert.deepEqual(ok('print_test',{done:true}).data,{done:true});
 assert.equal(ok('print',{printed:'G:\\x.pdf'}).data.printed,'G:\\x.pdf');
});

test('validateResult refuses a strange state or a bad detail',()=>{
 bad('printpath',{done:true,print_state:'printed'});
 bad('printpath',{done:true,print_state:'SPOOLER_DONE'});
 bad('print',{print_state:1});
 bad('printfile',{done:true,print_state:null});
 bad('printpath',{done:true,print_state:'printer_error',print_detail:'x'.repeat(PRINT_DETAIL_MAX+1)});
 bad('printpath',{done:true,print_state:'printer_error',print_detail:'سطر\nثاني'});
 bad('printpath',{done:true,print_state:'printer_error',print_detail:'tab\there'});
 bad('printpath',{done:true,print_state:'printer_error',print_detail:42});
 assert.equal(ok('printpath',{done:true,print_state:'printer_error',print_detail:'x'.repeat(PRINT_DETAIL_MAX)}).data.print_detail.length,PRINT_DETAIL_MAX);
 // non-print ops are untouched (free data as before)
 assert.equal(ok('ls',{print_state:'whatever'}).data.print_state,'whatever');
});

test('printStateText: the exact Iraqi texts; missing state = sent_to_printer',()=>{
 assert.equal(printStateText('queued'),'بالطابور، ينتظر اللابتوب');
 assert.equal(printStateText('accepted'),'اللابتوب استلم الأمر');
 assert.equal(printStateText('sent_to_printer'),'انرسل للطابعة. تأكد من خروج الورق');
 assert.equal(printStateText('spooler_done'),'انطبع ✓ (ويندوز أكّد خروج المهمة)');
 assert.equal(printStateText('printer_error','الورق عالق'),'ما انطبع: الورق عالق');
 assert.equal(printStateText('printer_error',''),'ما انطبع: خلل بالطابعة');
 assert.equal(printStateText('printer_error','a\nb'),'ما انطبع: a b');
 assert.equal(printStateText(undefined),printStateText('sent_to_printer'));
 assert.equal(printStateText(null),printStateText('sent_to_printer'));
 assert.equal(printStateText('printed'),printStateText('sent_to_printer'));
 assert.ok(printStateText('printer_error','x'.repeat(500)).length<=PRINT_STATE_TEXT.printer_error.length+120);
});

test('«انطبع» only for spooler_done (and «ما انطبع» for printer_error)',()=>{
 for(const s of [...PRINT_STATES,undefined,'other']){
  const t=printStateText(s,'سبب');
  const claims=t.replace(/ما انطبع/g,'').includes('انطبع');
  assert.equal(claims,s==='spooler_done',`${s}: ${t}`);
  if(s==='printer_error')assert.ok(t.startsWith('ما انطبع'));
 }
});

test('printJobState: pending → queued/accepted, done → laptop state or sent_to_printer',()=>{
 assert.equal(printJobState({pending:true,state:'queued'}),'queued');
 assert.equal(printJobState({pending:true,state:'offline'}),'queued');
 assert.equal(printJobState({pending:true,state:'running'}),'accepted');
 assert.equal(printJobState({ok:true,print_state:'spooler_done'}),'spooler_done');
 assert.equal(printJobState({ok:true,print_state:null}),'sent_to_printer');
 assert.equal(printJobState({ok:true,print_state:'nonsense'}),'sent_to_printer');
});

test('UI files: no hard-coded «انطبع» for an unconfirmed print',()=>{
 for(const f of ['archive.mjs','files.mjs','file-workflow.mjs','finish-file.mjs','drive-archive.mjs','commands.mjs','local-controls.mjs']){
  let src;try{src=readFileSync(join(ROOT,'bot/cloudflare/suhail-app/src',f),'utf8');}catch{continue;}
  // comments are not shown to anyone
  const code=src.split('\n').map(l=>l.replace(/(^|\s)\/\/.*$/,'')).join('\n');
  const hits=code.replace(/ما انطبع/g,'').match(/[^\n]{0,40}انطبع[^\n]{0,40}/g)||[];
  assert.deepEqual(hits,[],f);
 }
 const archive=readFileSync(join(ROOT,'bot/cloudflare/suhail-app/src/archive.mjs'),'utf8');
 assert.match(archive,/printStateText\(printJobState\(s\),s\.print_detail\)/);
 assert.doesNotMatch(archive,/innerHTML/);
 const files=readFileSync(join(ROOT,'bot/cloudflare/suhail-app/src/files.mjs'),'utf8');
 assert.match(files,/printStateText\(answer\.data\?\.print_state,answer\.data\?\.print_detail\)/);
});

test('archive print-status passes the laptop print state through',async()=>{
 const views={j1:{ok:true,data:{done:true,print_state:'spooler_done'}},j2:{ok:true,data:{done:true}},
  j3:{ok:true,data:{done:true,print_state:'printer_error',print_detail:'الورق خلصان'}},j4:{ok:true,pending:true,state:'running'}};
 const api=createArchiveApi({verifySession:async()=>({role:'owner'}),drive:{},queuePrint:async()=>({}),readJob:async j=>views[j.replace('job-xx','j')]});
 const get=async id=>(await api.fetch(new Request('https://x/api/aqsa/v1/archive/print-status?job='+id))).json();
 const a=await get('job-xx1');assert.equal(a.print_state,'spooler_done');assert.equal(printStateText(printJobState(a),a.print_detail),'انطبع ✓ (ويندوز أكّد خروج المهمة)');
 const b=await get('job-xx2');assert.equal(b.print_state,null);assert.equal(printStateText(printJobState(b)),'انرسل للطابعة. تأكد من خروج الورق');
 const c=await get('job-xx3');assert.equal(printStateText(printJobState(c),c.print_detail),'ما انطبع: الورق خلصان');
 const d=await get('job-xx4');assert.equal(printJobState(d),'accepted');
});

test('agent.ps1: Print-File watches the Windows spooler (≤90 s, try/catch) and print returns its state',()=>{
 const agent=readFileSync(join(ROOT,'bot/laptop/agent.ps1'),'utf8').replace(/^\uFEFF/,'').replace(/\r\n/g,'\n');
 const fn=name=>agent.match(new RegExp('^function '+name+'\\b[\\s\\S]*?^}\\n','m'))?.[0]||'';
 const snap=fn('Print-QueueSnapshot'),watch=fn('Print-Watch'),file=fn('Print-File');
 assert.match(snap,/Get-PrintJob/);assert.match(snap,/try \{/);assert.match(snap,/catch \{ return \$null \}/);
 assert.match(watch,/Get-PrintJob/);assert.match(watch,/AddSeconds\(90\)/);assert.match(watch,/Start-Sleep -Seconds 2/);
 // No job seen within 20 s = give up early as sent_to_printer (night audit finding 3), not a silent 90 s wait.
 assert.match(watch,/AddSeconds\(20\)/);assert.match(watch,/if \(-not \$seen\.Count -and \(Get-Date\) -gt \$firstBy\) \{ break \}/);
 assert.match(watch,/try \{[\s\S]*\} catch \{ \}/);
 for(const s of ['sent_to_printer','spooler_done','printer_error'])assert.match(watch,new RegExp(`'${s}'`));
 assert.match(watch,/PaperOut/);assert.match(watch,/PaperJam/);assert.match(watch,/Offline/);assert.match(watch,/UserIntervention/);
 // monitoring never touches the queue or the default printer
 assert.doesNotMatch(snap+watch,/Remove-PrintJob|SetDefaultPrinter|Set-Printer|Restart-Service/);
 assert.match(file,/Print-QueueSnapshot/);assert.match(file,/return \(Print-Watch \$snap\)/);
 const printOp=agent.match(/^    'print' \{[^\n]*$/m)[0];
 assert.match(printOp,/\$ps = Print-File/);assert.match(printOp,/print_state = \$ps\.state/);
 assert.doesNotMatch(printOp,/print_state = 'sent_to_printer'/);
 assert.match(agent,/'printpath' \{[\s\S]*?\$ps = Print-File \$p[\s\S]*?print_state = \$ps\.state/);
 assert.match(agent,/\$d\.print_state = /);
 assert.equal(readFileSync(join(ROOT,'bot/laptop/VERSION'),'utf8').trim(),'2.2');
});
