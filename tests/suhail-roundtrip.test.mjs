import test from 'node:test';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {documentProblem, documentFingerprint, makeRoundtripRecord,
  roundtripComparison, roundtripReceipt} from '../bot/cloudflare/suhail-app/src/document-roundtrip.mjs';

const makeFile=(name,text)=>({
  name, size:new TextEncoder().encode(text).length,
  async arrayBuffer(){return new TextEncoder().encode(text).buffer;}
});
test('document gate accepts Word and PDF, refuses unsafe file types and names',()=>{
 for(const ext of ['doc','docx','pdf'])assert.equal(documentProblem(makeFile(`book.${ext}`,'a')),null);
 for(const ext of ['js','exe'])assert.equal(documentProblem(makeFile(`book.${ext}`,'a')),'UNSUPPORTED_FILE_TYPE');
 for(const ext of ['zip','xlsx'])assert.equal(documentProblem(makeFile(`book.${ext}`,'a')),'UNSUPPORTED_DOCUMENT_TYPE');
 assert.equal(documentProblem(makeFile('../book.pdf','a')),'UNSAFE_FILENAME');
 assert.equal(documentProblem(makeFile('book.pdf','')),'EMPTY_FILE');
});
test('content fingerprint identifies unchanged and modified documents',async()=>{
 const digest=(alg,bytes)=>webcrypto.subtle.digest(alg,bytes);
 const a=makeFile('letter.docx','alpha'),b=makeFile('letter.docx','alpha'),c=makeFile('letter-revised.docx','beta');
 const [h1,h2,h3]=await Promise.all([a,b,c].map(f=>documentFingerprint(f,digest)));
 assert.equal(h1,h2);assert.notEqual(h1,h3);assert.equal(h1.length,64);
 const r0=makeRoundtripRecord(a,h1,0,new Date('2026-10-26T00:00:00.000Z'));
 const r1=makeRoundtripRecord(b,h2,1,new Date('2026-10-26T00:01:00.000Z'));
 const r2=makeRoundtripRecord(c,h3,2,new Date('2026-10-26T00:02:00.000Z'));
 assert.equal(roundtripComparison(r0,r1).identical,true);
 assert.equal(roundtripComparison(r0,r2).identical,false);
 assert.equal(roundtripComparison(r0,r2).formatChanged,false);
});
test('a Word-to-PDF return is flagged as a format change',()=>{
 const a=makeRoundtripRecord(makeFile('a.docx','test'),'a'.repeat(64),0);
 const b=makeRoundtripRecord(makeFile('a.pdf','test'),'b'.repeat(64),1);
 assert.equal(roundtripComparison(a,b).formatChanged,true);
});
test('receipt includes metadata and job ids but never full file bodies or PIN',()=>{
 const entry={file:makeFile('confidential.pdf','SECRET_BODY'),record:makeRoundtripRecord(makeFile('confidential.pdf','SECRET_BODY'),'1'.repeat(64),0)};
 const receipt=roundtripReceipt([entry],[{version:0,operation:'inboxfile',jobId:'job-35',at:'2026-10-26'}]);
 assert.equal(receipt.versions.length,1);assert.equal(receipt.actions[0].jobId,'job-35');
 assert.equal(JSON.stringify(receipt).includes('SECRET_BODY'),false);
 assert.equal(Object.hasOwn(receipt.versions[0],'file'),false);
 assert.throws(()=>roundtripReceipt([]),/NO_DOCUMENT/);
});
test('site has a real external-editor flow, consent gate, and explicit print call',async()=>{
 const [html,js,workerStyle]=await Promise.all([
  readFile(new URL('../bot/cloudflare/suhail-app/files.html',import.meta.url),'utf8'),
  readFile(new URL('../bot/cloudflare/suhail-app/src/files.mjs',import.meta.url),'utf8'),
  readFile(new URL('../bot/cloudflare/suhail-app/files.css',import.meta.url),'utf8')
 ]);
 for(const id of ['roundtripOriginal','roundtripEdited','roundtripDownloadOriginal',
   'roundtripSaveOriginal','roundtripSaveEdited','roundtripPrint','roundtripApproval',
   'roundtripVersions','roundtripReceipt','roundtripPreview'])assert.match(html,new RegExp(`id="${id}"`));
 assert.match(js,/if\(documentState\.versions\.length<2\|\|!\$\('roundtripApproval'\)\.checked\)return/);
 assert.match(js,/await sendOfficeFile\(version\.file,mode,officeApi/);
 assert.match(js,/const mode=isPrint\?'printfile':'inboxfile'/);
 assert.match(js,/documentFingerprint\(file\)/);
 assert.match(html,/لا تُزامَن بين الأجهزة/);
 assert.match(workerStyle,/\.roundtrip-steps/);
});
test('existing cloud routing and print guard remain intact',async()=>{
 const existing=await readFile(new URL('../bot/cloudflare/suhail-app/src/file-workflow.mjs',import.meta.url),'utf8');
 assert.match(existing,/const result=await api\('\/office\/commit'/);
 assert.match(existing,/Do not retry commit automatically/);
});

test('generated Cloudflare Worker includes the standalone roundtrip module',async()=>{
  const worker=(await import('../bot/single/worker.js')).default;
  const response=await worker.fetch(new Request('https://aqsa.example/suhail-app/src/document-roundtrip.mjs'),
    {AQSA_LIVE_ENABLED:'1'},{});
  assert.equal(response.status,200);
  assert.match((await response.text()),/roundtripComparison/);
});
