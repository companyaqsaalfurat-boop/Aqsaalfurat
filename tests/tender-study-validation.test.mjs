import test from 'node:test';
import assert from 'node:assert/strict';
import {validateOperation} from '../bot/cloudflare/aqsa-executor/validation.mjs';
test('signed laptop study accepts only a file reference and digest and cannot request a build',()=>{
 const op=validateOperation('laptop_command',{op:'tender_study',args:{file_ref:'a'.repeat(32),sha256:'b'.repeat(64)}});
 assert.equal(op.params.op,'tender_study');
 assert.throws(()=>validateOperation('laptop_command',{op:'tender_study',args:{file_ref:'a'.repeat(32),sha256:'b'.repeat(64),build:true}}));
 assert.throws(()=>validateOperation('laptop_command',{op:'tender_study',args:{file_ref:'../x',sha256:'b'.repeat(64)}}));
});
import {readFileSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {tmpdir} from 'node:os';
import path from 'node:path';
const ps=process.env.AQSA_PWSH||'pwsh';
const py=process.env.SUHAIL_PYTHON_EXE||(process.platform==='win32'?'python':'python3');
const canRun=spawnSync(ps,['-NoProfile','-Command','1'],{encoding:'utf8'}).status===0 && spawnSync(py,['-c','import pypdf'],{encoding:'utf8'}).status===0;
test('laptop study runs the real engine and does not build for an unknown PDF',{skip:!canRun,timeout:30000},()=>{
 const folder=mkdtempSync(path.join(tmpdir(),'tender-study-'));
 try{
  const pdf=path.join(folder,'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa-blank.pdf');
  const made=spawnSync(py,['-c','from pypdf import PdfWriter;import sys;w=PdfWriter();w.add_blank_page(width=200,height=200);w.write(sys.argv[1])',pdf],{encoding:'utf8'});
  assert.equal(made.status,0,made.stderr);
  const agent=readFileSync(new URL('../bot/laptop/agent.ps1',import.meta.url),'utf8').replace(/\r\n/g,'\n');
  let fn=agent.match(/^function Pc-Op\b[\s\S]*?^}\n/m)?.[0];assert.ok(fn);
  fn=fn.replace(/    'screenshot' \{[\s\S]*?(?=    'wake_time' \{)/,'');
  const lit=x=>"'"+x.replaceAll("'","''")+"'";
  const digest=createHash('sha256').update(readFileSync(pdf)).digest('hex');
  const script=`$ErrorActionPreference='Stop'\n$dir=${lit(path.resolve('bot/laptop'))}; $python=${lit(py)}; $inboxDir=${lit(folder)}\n${fn}\n$r=Pc-Op @{op='tender_study';args=@{file_ref='aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';sha256=${lit(digest)}}}\nConvertTo-Json -InputObject $r -Depth 15 -Compress`;
  const file=path.join(folder,'test.ps1');writeFileSync(file,script,'utf8');
  const run=spawnSync(ps,['-NoProfile','-File',file],{encoding:'utf8',timeout:20000,env:{...process.env,PYTHONIOENCODING:'utf-8'}});
  assert.equal(run.status,0,run.stderr);const data=JSON.parse(run.stdout.trim());
  assert.equal(data.status,'unsupported_or_unreadable');assert.equal(data.authorized_to_build,false);
  writeFileSync(file,script.replace(lit(digest),lit('0'.repeat(64))),'utf8');
  const changed=spawnSync(ps,['-NoProfile','-File',file],{encoding:'utf8',timeout:20000});
  assert.notEqual(changed.status,0,'a mismatched digest must refuse the study');
 }finally{rmSync(folder,{recursive:true,force:true})}
});
