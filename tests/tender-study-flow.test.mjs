import test from 'node:test';
import assert from 'node:assert/strict';
import {studyReference,queueStudy} from '../bot/cloudflare/suhail-app/src/tender-study-flow.mjs';
test('study is only queued after actual saved PDF receipt with file hash',async()=>{
 const receipt={saved:true,file_ref:'a'.repeat(32),sha256:'b'.repeat(64),printed:false};
 assert.deepEqual(studyReference('example.pdf',receipt),{file_ref:receipt.file_ref,sha256:receipt.sha256});
 assert.equal(studyReference('example.pdf',{...receipt,saved:false}),null);
 assert.equal(studyReference('example.docx',receipt),null);
 let request;
 const result=await queueStudy(receipt,async(path,options)=>{request={path,body:JSON.parse(options.body)};return {ok:true,id:'job-1'};});
 assert.equal(result.id,'job-1');assert.equal(request.path,'/office/pc');
 assert.deepEqual(request.body,{op:'tender_study',args:{file_ref:receipt.file_ref,sha256:receipt.sha256}});
});
