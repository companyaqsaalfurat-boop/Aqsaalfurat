import test from 'node:test';
import assert from 'node:assert/strict';
import {createArchiveApi,archivePath,MAX_VIEW} from '../bot/cloudflare/aqsa-integration/archive.mjs';
import {docxParagraphs,fileKind,zipEntry,driveLink,shareText,whatsappUrl,telegramUrl,archiveError} from '../bot/cloudflare/suhail-app/src/archive-core.mjs';
import {validateOperation} from '../bot/cloudflare/aqsa-executor/validation.mjs';

const ROOT='root-folder-0001',SUB='sub-folder-00001',FILE='file-id-0000001';
const folders=[{id:ROOT,name:'',parent:''},{id:SUB,name:'03_مناقصات',parent:ROOT}];
function api({role='owner',queued=[]}={}){
 return createArchiveApi({verifySession:async()=>({role}),
  drive:{folders:async()=>folders,ls:async()=>[{id:FILE,name:'عرض.pdf'},{id:'file-id-0000002',name:'شي.gdoc'}],
   search:async()=>[{id:FILE,name:'عرض.pdf',folder:'03_مناقصات'}],
   get:async()=>({name:'عرض.pdf',mime:'application/pdf',bytes:new Uint8Array([1,2])})},
  queuePrint:async x=>{queued.push(x);return {ok:true,jobId:'job-1',online:true};},
  readJob:async()=>({ok:true,pending:true,state:'running'})});
}
const call=(a,path,init)=>a.fetch(new Request('https://x.test/api/aqsa/v1/archive/'+path,init));
const post=body=>({method:'POST',body:JSON.stringify(body)});

test('archive path follows the Drive folder chain and refuses unknown folders',()=>{
 assert.equal(archivePath(folders,SUB,'G:\\A'),'G:\\A\\03_مناقصات');
 assert.equal(archivePath(folders,ROOT,'G:\\A'),'G:\\A');
 assert.equal(archivePath(folders,'other-folder-1','G:\\A'),null);
});
test('archive lists folders and files in Drive order for the owner only',async()=>{
 const r=await (await call(api(),'list')).json();
 assert.deepEqual(r.folders.map(f=>f.name),['03_مناقصات']);
 assert.equal(r.files.find(f=>f.name==='عرض.pdf').printable,true);
 assert.equal(r.files.find(f=>f.name==='شي.gdoc').printable,false);
 assert.equal((await call(api({role:'director'}),'list')).status,403);
});
test('printing queues only a file that is really in that folder',async()=>{
 const queued=[];
 const ok=await call(api({queued}),'print',post({file:FILE,folder:SUB}));
 assert.equal(ok.status,200);
 assert.equal(queued[0].path,'G:\\My Drive\\أرشيف شركة أقصى الفرات\\03_مناقصات\\عرض.pdf');
 assert.equal((await call(api(),'print',post({file:'file-id-9999999',folder:SUB}))).status,404);
 assert.equal((await call(api(),'print',post({file:'file-id-0000002',folder:SUB}))).status,422);
 assert.equal((await call(api({role:'director'}),'print',post({file:FILE,folder:SUB}))).status,403);
 assert.equal((await call(api(),'print')).status,405);
});
test('the queued print command passes the laptop command validator',()=>{
 assert.doesNotThrow(()=>validateOperation('laptop_command',{op:'printpath',args:{path:'G:\\My Drive\\أرشيف شركة أقصى الفرات\\03_مناقصات\\عرض.pdf'}}));
});
test('a file answer is never served as a browser document',async()=>{
 const r=await call(api(),'file?id='+FILE);
 assert.equal(r.headers.get('content-type'),'application/octet-stream');
 assert.equal(decodeURIComponent(r.headers.get('x-archive-name')),'عرض.pdf');
});
test('word preview reads paragraphs from a stored zip entry',async()=>{
 const xml='<w:document><w:p ><w:r><w:t>سطر &amp; أول</w:t></w:r></w:p><w:p><w:r><w:t xml:space="preserve">ثاني</w:t></w:r></w:p></w:document>';
 assert.deepEqual(docxParagraphs(xml),['سطر & أول','ثاني']);
 const name=new TextEncoder().encode('word/document.xml'),data=new TextEncoder().encode(xml);
 const bytes=new Uint8Array(30+name.length+data.length+46+name.length+22),v=new DataView(bytes.buffer);
 v.setUint32(0,0x04034b50,true);v.setUint16(26,name.length,true);bytes.set(name,30);bytes.set(data,30+name.length);
 const c=30+name.length+data.length;
 v.setUint32(c,0x02014b50,true);v.setUint32(c+20,data.length,true);v.setUint16(c+28,name.length,true);bytes.set(name,c+46);
 const e=c+46+name.length;v.setUint32(e,0x06054b50,true);v.setUint16(e+10,1,true);v.setUint32(e+16,c,true);
 assert.equal(await zipEntry(bytes,'word/document.xml'),xml);
 assert.equal(fileKind('كتاب.DOCX'),'docx');
});
test('archive view limit is 50MB and the message says so',async()=>{
 assert.equal(MAX_VIEW,50*1024*1024);
 let asked;
 const a=createArchiveApi({verifySession:async()=>({role:'owner'}),drive:{get:async(id,o)=>{asked=o.max;return {tooBig:true};}},queuePrint:async()=>({}),readJob:async()=>({})});
 assert.equal((await call(a,'file?id='+FILE)).status,413);
 assert.equal(asked,50*1024*1024);
 assert.match(archiveError('FILE_TOO_BIG'),/50/);
});
test('share links for WhatsApp and Telegram carry the file name and Drive link',()=>{
 const link=driveLink(FILE),text=shareText('عرض 1.pdf',link);
 assert.equal(link,'https://drive.google.com/file/d/file-id-0000001/view');
 const wa=new URL(whatsappUrl(text));
 assert.equal(wa.origin+wa.pathname,'https://wa.me/');
 assert.equal(wa.searchParams.get('text'),text);
 const tg=new URL(telegramUrl(link,'عرض 1.pdf'));
 assert.equal(tg.origin+tg.pathname,'https://t.me/share/url');
 assert.equal(tg.searchParams.get('url'),link);
 assert.equal(tg.searchParams.get('text'),'عرض 1.pdf');
});
test('printing a search result works by folder name even when several folders share the name',async()=>{
 const queued=[],F2='sub-folder-00002',F3='sub-folder-00003';
 const dup=[...folders,{id:F2,name:'كتب',parent:ROOT},{id:F3,name:'كتب',parent:SUB}];
 const a=createArchiveApi({verifySession:async()=>({role:'owner'}),
  drive:{folders:async()=>dup,ls:async id=>id===F3?[{id:FILE,name:'كتاب.docx'}]:[{id:'file-id-0000009',name:'غيره.pdf'}]},
  queuePrint:async x=>{queued.push(x);return {ok:true,jobId:'job-2',online:true};},readJob:async()=>({})});
 const ok=await call(a,'print',post({file:FILE,folder_name:'كتب'}));
 assert.equal(ok.status,200);
 assert.equal(queued[0].path,'G:\\My Drive\\أرشيف شركة أقصى الفرات\\03_مناقصات\\كتب\\كتاب.docx');
 assert.equal((await call(a,'print',post({file:'file-id-7777777',folder_name:'كتب'}))).status,404);
 assert.equal((await call(a,'print',post({file:FILE}))).status,400);
});
test('a path over the laptop limit is refused with a clear code',async()=>{
 const long='x'.repeat(390)+'.pdf';
 const a=createArchiveApi({verifySession:async()=>({role:'owner'}),
  drive:{folders:async()=>folders,ls:async()=>[{id:FILE,name:long}]},queuePrint:async()=>({ok:true}),readJob:async()=>({})});
 const r=await call(a,'print',post({file:FILE,folder:SUB}));
 assert.equal(r.status,422);assert.equal((await r.json()).error,'PATH_TOO_LONG');
});
