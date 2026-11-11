// DRIVE-ONE: طريق Drive واحد (باب Apps Script عبر الخادم)، بلا OAuth بالمتصفح.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {createArchiveApi,MAX_VIEW} from '../bot/cloudflare/aqsa-integration/archive.mjs';
import {searchUrl,fileUrl,searchArchive,fetchArchiveFile,MAX_IMPORT_BYTES,driveErrorText} from '../bot/cloudflare/suhail-app/src/drive-archive.mjs';
import {liveWorkerFetch} from '../bot/cloudflare/aqsa-integration/worker.mjs';
import {createSuhailV2Routes} from '../bot/cloudflare/aqsa-integration/suhail-v2.mjs';

const FILE='file-id-0000001';
function api({role='owner',get,search}={}){
 return createArchiveApi({verifySession:async()=>(role?{role}:null),
  drive:{folders:async()=>[{id:'root-folder-0001',name:'',parent:''}],ls:async()=>[],
   search:search||(async()=>[{id:FILE,name:'عرض.pdf',folder:'03_مناقصات'}]),
   get:get||(async()=>({name:'عرض.pdf',mime:'application/pdf',bytes:new Uint8Array([1,2,3])}))},
  queuePrint:async()=>({}),readJob:async()=>({})});
}
const call=(a,path,init)=>a.fetch(new Request('https://x.test/api/aqsa/v1/archive/'+path,init));

test('drive-search يرجع نتائج للمالك بنفس شكل الأرشيف',async()=>{
 const r=await call(api(),'drive-search?q='+encodeURIComponent('عرض مناقصة'));
 assert.equal(r.status,200);
 const body=await r.json();
 assert.equal(body.files[0].id,FILE);
 assert.equal(body.files[0].folder_name,'03_مناقصات');
});
test('drive-search يرفض الاستعلام الطويل والفارغ ما يرجع شي',async()=>{
 assert.equal((await call(api(),'drive-search?q='+'x'.repeat(101))).status,400);
 assert.deepEqual(await (await call(api(),'drive-search?q=')).json(),{files:[]});
});
test('drive-file يرفض المعرّف غير الصالح ويحمل حد 50MB',async()=>{
 for(const bad of ['','../../etc/passwd','a b','short','x'.repeat(200)])
  assert.equal((await call(api(),'drive-file?id='+encodeURIComponent(bad))).status,400,bad);
 let asked;
 const a=api({get:async(id,o)=>{asked=o;return {tooBig:true};}});
 assert.equal((await call(a,'drive-file?id='+FILE)).status,413);
 assert.equal(asked.max,50*1024*1024);
 assert.equal(MAX_VIEW,MAX_IMPORT_BYTES);
});
test('drive-file يخدم الملف خام (octet-stream) مع اسمه',async()=>{
 const r=await call(api(),'drive-file?id='+FILE);
 assert.equal(r.status,200);
 assert.equal(r.headers.get('content-type'),'application/octet-stream');
 assert.equal(r.headers.get('x-content-type-options'),'nosniff');
 assert.equal(decodeURIComponent(r.headers.get('x-archive-name')),'عرض.pdf');
});
test('المسارات الجديدة للمالك فقط، وبالطريقة الصحيحة فقط',async()=>{
 for(const role of ['director','viewer','assistant',null]){
  for(const p of ['drive-search?q=abc','drive-file?id='+FILE])
   assert.equal((await call(api({role}),p)).status,403,`${role} ${p}`);
 }
 assert.equal((await call(api(),'drive-search?q=abc',{method:'POST',body:'{}'})).status,405);
 assert.equal((await call(api(),'drive-file?id='+FILE,{method:'DELETE'})).status,405);
});
test('فشل باب الدرايف يرجع ARCHIVE_UNAVAILABLE بدون تسريب',async()=>{
 const a=api({search:async()=>{throw new Error('secret-url https://script.google.com/x');}});
 const r=await call(a,'drive-search?q=abc');
 assert.equal(r.status,502);
 assert.deepEqual(await r.json(),{error:'ARCHIVE_UNAVAILABLE'});
});

test('واجهة الاستيراد: عناوين صحيحة، معرّف غير صالح مرفوض قبل الطلب',()=>{
 assert.equal(searchUrl(' كتاب '),'/api/aqsa/v1/archive/drive-search?q='+encodeURIComponent('كتاب'));
 assert.throws(()=>searchUrl(''),/BAD_QUERY/);
 assert.throws(()=>searchUrl('x'.repeat(101)),/QUERY_TOO_LONG/);
 assert.throws(()=>fileUrl('../x'),/INVALID_FILE/);
 assert.throws(()=>fileUrl('short'),/INVALID_FILE/);
 assert.equal(fileUrl(FILE),'/api/aqsa/v1/archive/drive-file?id='+FILE);
});
test('searchArchive يصفّي النتائج الفاسدة ولا يتصل بغير مسار الخادم',async()=>{
 const urls=[];
 const fetchFn=async(u,o)=>{urls.push(u);assert.equal(o.credentials,'same-origin');
  return new Response(JSON.stringify({files:[{id:FILE,name:'a.pdf',folder_name:'م'},{id:'../bad',name:'x'},{id:FILE}]}));};
 const files=await searchArchive('كتاب',{fetchFn});
 assert.equal(files.length,1);
 assert.ok(urls.every(u=>u.startsWith('/api/aqsa/v1/archive/')));
});
test('fetchArchiveFile يبني File من الاسم والنوع، ويرفض الفارغ والخطأ',async()=>{
 const ok=async()=>new Response(new Blob(['abc']),{headers:{'x-archive-name':encodeURIComponent('عرض.pdf')}});
 const f=await fetchArchiveFile({id:FILE,name:'x'},{fetchFn:ok});
 assert.equal(f.name,'عرض.pdf');assert.equal(f.type,'application/pdf');assert.equal(f.size,3);
 await assert.rejects(fetchArchiveFile({id:FILE,name:'x'},{fetchFn:async()=>new Response(new Blob([]))}),/EMPTY_OR_LARGE/);
 await assert.rejects(fetchArchiveFile({id:FILE,name:'x'},{fetchFn:async()=>new Response('{"error":"FILE_TOO_BIG"}',{status:413})}),/FILE_TOO_BIG/);
 await assert.rejects(fetchArchiveFile({id:'bad'},{fetchFn:ok}),/INVALID_FILE/);
 assert.match(driveErrorText(new Error('FILE_TOO_BIG')),/50/);
});

function walk(dir,out=[]){
 for(const e of readdirSync(dir,{withFileTypes:true})){
  const p=join(dir,e.name);
  if(e.isDirectory())walk(p,out);else out.push(p);
 }
 return out;
}
test('ماكو googleapis ولا accounts.google.com بأي ملف واجهة',()=>{
 const root=new URL('../bot/cloudflare/suhail-app/',import.meta.url).pathname;
 const files=walk(decodeURIComponent(root)).filter(f=>/\.(html|mjs|js|css|json|webmanifest)$/.test(f));
 assert.ok(files.length>10);
 for(const f of files){
  const text=readFileSync(f,'utf8');
  assert.doesNotMatch(text,/googleapis|accounts\.google\.com|gsi\/client|oauth2/i,f);
 }
 assert.equal(existsSync(new URL('../bot/cloudflare/suhail-app/src/drive-browser.mjs',import.meta.url)),false);
 assert.equal(existsSync(new URL('../bot/cloudflare/suhail-app/src/drive-core.mjs',import.meta.url)),false);
});
test('CSP كل صفحات suhail-app بلا Google، وfiles.html على الافتراضي',async()=>{
 const worker=readFileSync(new URL('../bot/cloudflare/aqsa-integration/worker.mjs',import.meta.url),'utf8');
 assert.doesNotMatch(worker,/accounts\.google\.com|googleapis\.com|GOOGLE_DRIVE_CLIENT_ID/);
 const assets={'/suhail-app/files.html':{body:'<html></html>',type:'text/html'},'/suhail-app/':{body:'x',type:'text/html'}};
 const env={AQSA_LIVE_ENABLED:'1'};
 const files=await liveWorkerFetch(new Request('https://example.test/suhail-app/files.html'),env,assets);
 const home=await liveWorkerFetch(new Request('https://example.test/suhail-app/'),env,assets);
 assert.equal(files.status,200);
 assert.equal(files.headers.get('content-security-policy'),home.headers.get('content-security-policy'));
 assert.match(files.headers.get('content-security-policy'),/script-src 'self'; /);
 assert.doesNotMatch(files.headers.get('content-security-policy'),/google/);
});
test('مسار /suhail/drive/config ما يعيد client id أبداً',async()=>{
 const url='https://example.test/api/aqsa/v1/suhail/drive/config';
 const r=createSuhailV2Routes({verifySession:async()=>({role:'owner'}),store:{},driveClientId:'123456789123-demo-file-search.apps.googleusercontent.com'});
 const res=await r.fetch(new Request(url));
 const body=await res.json();
 assert.equal(body.enabled,false);
 assert.equal(JSON.stringify(body).includes('googleusercontent'),false);
});
