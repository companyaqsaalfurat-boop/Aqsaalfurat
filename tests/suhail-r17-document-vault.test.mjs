import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile,readFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {createStudioServer} from '../bot/local-studio/server.mjs';

const pythonReady=spawnSync('python',['-c','from docx import Document'],{timeout:12000}).status===0;
const SHA=b=>createHash('sha256').update(b).digest('hex');
const createWord=(dir,msg)=>{
 const f=path.join(dir,'test-'+randomUUID()+'.docx');
 const code=`from docx import Document
d=Document()
d.add_paragraph(${JSON.stringify(msg)})
d.save(${JSON.stringify(f)})
`;
 const r=spawnSync('python',['-c',code],{timeout:13000,encoding:'utf8'});
 assert.equal(r.status,0,r.stderr);return f;
};
async function session(workspace,siteOrigin){
 const studio=createStudioServer({workspace,siteOrigin});
 const running=await studio.start();
 const url=`http://127.0.0.1:${running.port}`;
 const call=async(route,method='GET',body,headers={})=>{
  const response=await fetch(url+route,{method,headers:{
   'x-suhail-local-token':studio.token,...(method!=='GET'?{origin:url}:{}),
   ...(body!==undefined?{'content-type':'application/json'}:{}),...headers},
   ...(body!==undefined?{body:JSON.stringify(body)}:{})});
  const data=response.headers.get('content-type')?.includes('application/json')?await response.json():null;
  return {status:response.status,data,response};
 };
 return {studio,call,url};
}
test('R17 local token, same-origin, DOCX validation, immutable version and retry',{skip:!pythonReady},async()=>{
 const workspace=await mkdtemp(path.join(os.tmpdir(),'suhail-r17-'));
 let x;
 try{
  const word=await readFile(createWord(workspace,'الأصل لشركة أقصى الفرات'));
  const edit=await readFile(createWord(workspace,'تعديل المدير بعد مراجعة النسخة الأصلية'));
  x=await session(workspace,'https://staging.example.com');
  const call=x.call;
  assert.equal((await call('/api/office/vault','GET',undefined,{origin:'https://staging.example.com'})).status,403);
  assert.equal((await call('/api/office/vault','POST',{name:'a.docx',base64:word.toString('base64'),source:'upload'},
   {origin:'https://staging.example.com'})).status,403);
  assert.equal((await call('/api/office/vault','POST',{name:'bad.docx',base64:Buffer.alloc(125,7).toString('base64'),source:'upload'})).status,422);
  const newItem=await call('/api/office/vault','POST',{name:'Arabic Review.docx',base64:word.toString('base64'),source:'upload'});
  assert.equal(newItem.status,201,JSON.stringify(newItem.data));
  const id=newItem.data.id;
  assert.equal(newItem.data.versions[0].sha256,SHA(word));
  assert.equal(newItem.data.approved,false);
  const original=await call(`/api/office/vault/${id}/versions/0/word`);
  assert.equal(original.status,200);
  assert.deepEqual(Buffer.from(await original.response.arrayBuffer()),word);
  const request_id=randomUUID();
  const revision={name:'edited.docx',base64:edit.toString('base64'),
   expected_sha256:SHA(word),request_id};
  const saved=await call(`/api/office/vault/${id}/revisions`,'POST',revision);
  assert.equal(saved.status,201,JSON.stringify(saved.data));
  assert.equal(saved.data.versions.length,2);
  assert.equal(saved.data.versions[1].sha256,SHA(edit));
  const retry=await call(`/api/office/vault/${id}/revisions`,'POST',revision);
  assert.equal(retry.status,201);
  assert.equal(retry.data.replayed,true);
  assert.equal(retry.data.versions.length,2);
  assert.equal((await call(`/api/office/vault/${id}/revisions`,'POST',{...revision,
   base64:word.toString('base64')})).status,409);
  assert.equal((await call(`/api/office/vault/${id}/revisions`,'POST',{...revision,
   request_id:randomUUID()})).status,409);
  assert.equal((await call(`/api/office/vault/${id}/revisions`,'POST',{...revision,
   base64:'!!!!',request_id:randomUUID()})).status,422);
  await x.studio.close();x=null;
  x=await session(workspace);
  const restored=await x.call(`/api/office/vault/${id}`);
  assert.equal(restored.status,200);
  assert.equal(restored.data.versions.length,2);
  const rev=await x.call(`/api/office/vault/${id}/versions/1/word`);
  assert.deepEqual(Buffer.from(await rev.response.arrayBuffer()),edit);
  const base=await x.call(`/api/office/vault/${id}/versions/0/word`);
  assert.deepEqual(Buffer.from(await base.response.arrayBuffer()),word);
  // Tampering after restart: all downloads reject modified on-disk artifacts.
  await writeFile(path.join(workspace,'office-document-vault-r17',id,'v0.docx'),edit);
  assert.equal((await x.call(`/api/office/vault/${id}/versions/0/word`)).status,409);
 }finally{
  if(x)await x.studio.close();
  await rm(workspace,{recursive:true,force:true});
 }
});
test('R17 UI route exists, local vault is not routed to cloud and preview capability reports truth',{skip:!pythonReady},async()=>{
 const workspace=await mkdtemp(path.join(os.tmpdir(),'suhail-r17-preview-'));
 const x=await session(workspace);
 try{
  const ui=await x.call('/vault-ui.mjs');
  assert.equal(ui.status,200);
  assert.match(await ui.response.text(),/initVaultUi/);
  const word=await readFile(createWord(workspace,'مسودة عربية للمراجعة وليست للطباعة'));
  const stored=await x.call('/api/office/vault','POST',{name:'Letter.docx',base64:word.toString('base64'),source:'upload'});
  assert.equal(stored.status,201);
  const resp=await x.call(`/api/office/vault/${stored.data.id}/versions/0/preview`);
  assert.ok([200,503].includes(resp.status),resp.status);
  if(resp.status===200){
   const b=Buffer.from(await resp.response.arrayBuffer());
   assert.equal(b.toString('utf8',0,5),'%PDF-');
   const again=await x.call(`/api/office/vault/${stored.data.id}/versions/0/preview`);
   assert.equal(again.status,200);
   assert.deepEqual(Buffer.from(await again.response.arrayBuffer()),b);
  }else{
   assert.equal(resp.data.error,'VAULT_PDF_PREVIEW_UNAVAILABLE');
  }
 }finally{await x.studio.close();await rm(workspace,{recursive:true,force:true});}
});

test('R17 imports a completed R16 command artifact into immutable history',{skip:!pythonReady},async()=>{
 const workspace=await mkdtemp(path.join(os.tmpdir(),'suhail-r17-command-import-'));
 const x=await session(workspace);
 try{
  const plan=await x.call('/api/commands/plan','POST',{
   prompt:'جهزلي كتاب إلى دائرة الكهرباء بخصوص طلب فحص'});
  assert.equal(plan.status,200);
  const submit=await x.call('/api/commands/execute','POST',{
   plan_id:plan.data.plan_id,request_id:randomUUID(),
   confirmation:'CREATE_REVIEW_DRAFT_ONLY',
   fields:{recipient:'دائرة الكهرباء',subject:'طلب فحص',body:'نرجو بيان موعد فحص المعدات المحددة.'}});
  assert.equal(submit.status,202);
  let state;
  for(let i=0;i<110;i++){
   state=(await x.call('/api/commands/jobs/'+submit.data.id)).data;
   if(['completed','refused'].includes(state.state))break;
   await new Promise(ok=>setTimeout(ok,200));
  }
  assert.equal(state.state,'completed',state.error);
  const imported=await x.call('/api/office/vault','POST',{command_id:submit.data.id});
  assert.equal(imported.status,201,JSON.stringify(imported.data));
  assert.equal(imported.data.source,'command');
  const original=await x.call('/api/commands/jobs/'+submit.data.id+'/word');
  const protectedWord=await x.call(`/api/office/vault/${imported.data.id}/versions/0/word`);
  assert.deepEqual(Buffer.from(await protectedWord.response.arrayBuffer()),
   Buffer.from(await original.response.arrayBuffer()));
  assert.equal(imported.data.approved,false);
  assert.equal(imported.data.printed,false);
 }finally{await x.studio.close();await rm(workspace,{recursive:true,force:true});}
});
