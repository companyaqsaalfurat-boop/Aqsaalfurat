import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile,readFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {createStudioServer} from '../bot/local-studio/server.mjs';
import {classifyCommand} from '../bot/local-studio/command-engine.mjs';

const pythonReady=spawnSync('python',['-c','import docx'],{encoding:'utf8',timeout:7000}).status===0;
async function startStudio(workspace){
 const studio=createStudioServer({workspace});
 const running=await studio.start(),url=`http://127.0.0.1:${running.port}`;
 const call=async(route,method='GET',data=null,options={})=>{
  const headers={'x-suhail-local-token':studio.token};
  if(method!=='GET')headers.origin=options.origin||url;
  if(data!==null)headers['content-type']='application/json';
  const response=await fetch(url+route,{method,headers,...(data!==null?{body:JSON.stringify(data)}:{})});
  let json=null;
  if(response.headers.get('content-type')?.includes('application/json'))json=await response.json();
  return {status:response.status,data:json,response};
 };
 return {studio,call,url};
}
async function poll(call,id){
 for(let i=0;i<140;i++){
  const job=await call('/api/commands/jobs/'+id);
  if(job.data?.state==='completed'||job.data?.state==='refused')return job.data;
  await new Promise(resolve=>setTimeout(resolve,150));
 }
 throw Error('COMMAND_TIMEOUT');
}
const fields={recipient:'دائرة الكهرباء',subject:'طلب إجراء فحص',body:'نرجو تزويدنا بمعلومات عن موعد إجراء الكشف على الموقع المحدد.'};
test('R16 Arabic classifier does not invent facts or treat tender as letter',()=>{
 const c=classifyCommand('سهيل جهزلي كتاب إلى دائرة الكهرباء بخصوص طلب كشف');
 assert.equal(c.intent,'official_letter_draft');
 assert.equal(c.fields.recipient,'دائرة الكهرباء');
 assert.equal(c.fields.subject,'طلب كشف');
 assert.equal(c.fields.body,'');
 assert.ok(c.missing.some(m=>m.includes('نص الكتاب')));
 assert.equal(classifyCommand('هاي المناقصة ادرسها').intent,'tender_review');
 assert.equal(classifyCommand('جهزلي كتاب لهذه المناقصة').intent,'needs_clarification');
 assert.equal(classifyCommand('اطبع فوراً').intent,'unsupported');
 assert.throws(()=>classifyCommand('hi'),/COMMAND_TEXT_INVALID/);
});
test('R16 commands require token, same-origin, plan, explicit approval and actual fields',async()=>{
 const workspace=await mkdtemp(path.join(os.tmpdir(),'suhail-command-sec-'));
 const {studio,call}=await startStudio(workspace);
 try{
  const url='/api/commands/plan';
  assert.equal((await call(url,'POST',{prompt:'جهزلي كتاب إلى دائرة الكهرباء بخصوص كشف'}, {origin:'https://evil.invalid'})).status,403);
  const plan=await call(url,'POST',{prompt:'جهزلي كتاب إلى دائرة الكهرباء بخصوص طلب كشف'});
  assert.equal(plan.status,200);assert.equal(plan.data.ai_calls,0);
  assert.equal(plan.data.remote_actions,false);
  assert.equal((await call('/api/commands/execute','POST',{
   plan_id:plan.data.plan_id,request_id:randomUUID(),confirmation:'CREATE_REVIEW_DRAFT_ONLY',
   fields:{...fields,body:''}})).status,422);
  assert.equal((await call('/api/commands/execute','POST',{
   plan_id:plan.data.plan_id,request_id:randomUUID(),confirmation:'PRINT_AND_SEND',
   fields})).status,422);
  const tender=await call(url,'POST',{prompt:'أريد دراسة مناقصة جديدة'});
  assert.equal(tender.data.intent,'tender_review');
  assert.equal((await call('/api/commands/execute','POST',{
   plan_id:tender.data.plan_id,request_id:randomUUID(),confirmation:'CREATE_REVIEW_DRAFT_ONLY',
   fields})).status,409);
 }finally{await studio.close();await rm(workspace,{recursive:true,force:true});}
});
test('R16 vertical slice makes review-only Word, formats it, idempotent and survives restart',{skip:!pythonReady},async()=>{
 const workspace=await mkdtemp(path.join(os.tmpdir(),'suhail-command-e2e-'));
 let session;
 try{
  session=await startStudio(workspace);
  const plan=(await session.call('/api/commands/plan','POST',{prompt:'سويلي كتاب إلى دائرة الكهرباء بخصوص طلب كشف'})).data;
  const request_id=randomUUID();
  const request={plan_id:plan.plan_id,request_id,confirmation:'CREATE_REVIEW_DRAFT_ONLY',fields};
  const first=await session.call('/api/commands/execute','POST',request);
  assert.equal(first.status,202);
  const same=await session.call('/api/commands/execute','POST',request);
  assert.equal(same.status,202);
  assert.equal(same.data.id,first.data.id);
  assert.equal(same.data.replayed,true);
  const altered=await session.call('/api/commands/execute','POST',{...request,fields:{...fields,subject:'موضوع آخر'}});
  assert.equal(altered.status,409);
  const completed=await poll(session.call,first.data.id);
  assert.equal(completed.state,'completed',completed.error);
  assert.equal(completed.approved,false);
  assert.equal(completed.printed,false);
  assert.equal(completed.submitted,false);
  assert.equal(completed.ai_calls,0);
  const word=await session.call('/api/commands/jobs/'+first.data.id+'/word');
  assert.equal(word.status,200);
  const buffer=Buffer.from(await word.response.arrayBuffer());
  assert.ok(buffer.subarray(0,2).toString()==='PK');
  assert.equal(completed.artifact.bytes,buffer.length);
  const output=path.join(workspace,'inspect.docx');
  await writeFile(output,buffer);
  const script=`from docx import Document
d=Document(${JSON.stringify(output)})
s=' '.join(p.text for p in d.paragraphs)
assert 'دائرة الكهرباء' in s
assert 'طلب إجراء فحص' in s
assert 'موعد إجراء الكشف' in s
assert 'مسودة' in s
assert 'التوقيع والختم' in s
assert len(d.sections)==1
`;
  const verify=spawnSync('python',['-c',script],{encoding:'utf8',timeout:9000});
  assert.equal(verify.status,0,verify.stderr);
  const formatting=await session.call('/api/commands/jobs/'+first.data.id+'/format','POST',{
   recipe_id:'aqsa-letter-preserve-v1'});
  assert.equal(formatting.status,200,JSON.stringify(formatting.data));
  assert.ok(formatting.data.files.some(f=>f.name.endsWith('.docx')));
  assert.equal(formatting.data.approved,false);
  await session.studio.close();session=null;
  session=await startStudio(workspace);
  const recovered=await session.call('/api/commands/jobs/'+first.data.id);
  assert.equal(recovered.data.state,'completed');
  const replayAfterRestart=await session.call('/api/commands/execute','POST',request);
  assert.equal(replayAfterRestart.status,202);
  assert.equal(replayAfterRestart.data.id,first.data.id);
  assert.equal(replayAfterRestart.data.replayed,true);
  const afterRestart=await session.call('/api/commands/jobs/'+first.data.id+'/word');
  assert.equal(afterRestart.status,200);
  await writeFile(path.join(workspace,'command-'+first.data.id,'LETTER_DRAFT_REVIEW_ONLY.docx'),'tampered');
  assert.equal((await session.call('/api/commands/jobs/'+first.data.id+'/word')).status,409);
 }finally{if(session)await session.studio.close();await rm(workspace,{recursive:true,force:true});}
});
