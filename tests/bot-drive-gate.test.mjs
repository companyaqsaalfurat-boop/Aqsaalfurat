// بطاقة D 4: باب الدرايف (bot/apps-script-drive/Gate.gs) بدرايف وهمي: يشتغل بس جوّا الأرشيف ومجلد الطلبات.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const src=readFileSync(new URL('../bot/single/DriveGate.gs',import.meta.url),'utf8');
const ARCHIVE='18ypIMmqpsXTlMFNFN0LtX64V0ipAUXSY';

function fakeGoogle(){
 const items=new Map();let n=0;
 const iter=list=>{let i=0;return {hasNext:()=>i<list.length,next:()=>list[i++]};};
 const children=(id,folder)=>[...items.values()].filter(x=>x.parent===id&&x.isFolder===folder&&!x.trashed);
 function mk(name,parent,isFolder,extra={}){const id=extra.id||('i'+(++n));const o={id,name,parent,isFolder,trashed:false,mime:extra.mime||(isFolder?'folder':'application/pdf'),bytes:extra.bytes||[1,2,3]};
  o.getId=()=>o.id;o.getName=()=>o.name;o.setName=v=>{o.name=v;};o.getParents=()=>iter(o.parent&&items.has(o.parent)?[items.get(o.parent)]:[]);
  o.getMimeType=()=>o.mime;o.getSize=()=>o.bytes.length;o.getUrl=()=>'https://drive.test/'+o.id;o.isTrashed=()=>o.trashed;o.setTrashed=v=>{o.trashed=v;};
  o.getBlob=()=>({getBytes:()=>o.bytes});o.getAs=()=>({getBytes:()=>[9,9]});o.moveTo=f=>{o.parent=f.id;};
  o.getFolders=()=>iter(children(o.id,true));o.getFiles=()=>iter(children(o.id,false));
  o.getFoldersByName=nm=>iter(children(o.id,true).filter(x=>x.name===nm));o.createFolder=nm=>mk(nm,o.id,true);
  o.createFile=blob=>mk(blob.name,o.id,false,{bytes:blob.bytes,mime:blob.mime});
  items.set(id,o);return o;}
 const root=mk('أرشيف',null,true,{id:ARCHIVE});
 const tenders=mk('03_مناقصات',ARCHIVE,true);const reqRoot=mk('09_طلبات_البوت',ARCHIVE,true);
 const temp=mk('مؤقت',reqRoot.id,true);mk('الطلبات',reqRoot.id,true);
 const a=mk('عرض LMD-16.pdf',tenders.id,false);const outside=mk('سري.pdf','nowhere',false);
 const gdoc=mk('كتاب',tenders.id,false,{mime:'application/vnd.google-apps.document'});
 const tmp=mk('مرفق.pdf',temp.id,false);
 const sheetRows=[];
 const props={API_KEY:'k',ROOT_FOLDER_ID:reqRoot.id,SHEET_ID:'s'};
 const ctx={
  PropertiesService:{getScriptProperties:()=>({getProperty:k=>props[k]||null})},
  CacheService:{getScriptCache:()=>({get:()=>null,put(){}})},
  DriveApp:{getFolderById:id=>{const o=items.get(id);if(!o)throw new Error('no');return o;},getFileById:id=>{const o=items.get(id);if(!o)throw new Error('no');return o;},
   searchFiles:()=>iter([...items.values()].filter(x=>!x.isFolder)),getFilesByName:nm=>iter([...items.values()].filter(x=>x.name===nm))},
  Utilities:{base64Encode:b=>Buffer.from(b).toString('base64'),base64Decode:s=>[...Buffer.from(s,'base64')],newBlob:(bytes,mime,name)=>({bytes:typeof bytes==='string'?[...Buffer.from(bytes)]:bytes,mime,name}),formatDate:()=>'2026-11-04'},
  SpreadsheetApp:{openById:()=>({getSheetByName:()=>({appendRow:r=>sheetRows.push(r),getDataRange:()=>({getValues:()=>[['h'],['R261104-001','2026-11-04 09:00','طلب','333','علي','','','','','','','نص','','','جديد','','x']]})})})},
  MimeType:{PDF:'application/pdf'},
  ContentService:{createTextOutput:t=>({setMimeType(){return {text:t};},text:t}),MimeType:{JSON:'json'}},
 };
 vm.createContext(ctx);vm.runInContext(src,ctx);
 const call=d=>{const r=ctx.doPost({postData:{contents:JSON.stringify({api_key:'k',...d})}});return JSON.parse(r.text);};
 return {ctx,call,ids:{a:a.id,outside:outside.id,gdoc:gdoc.id,tmp:tmp.id,temp:temp.id,reqRoot:reqRoot.id,tenders:tenders.id},items,sheetRows};
}

test('auth and unknown action',()=>{
 const g=fakeGoogle();
 assert.equal(JSON.parse(g.ctx.doPost({postData:{contents:JSON.stringify({action:'folders',api_key:'bad'})}}).text).error,'unauthorized');
 assert.match(g.call({action:'list'}).error,/أمر غير معروف/);
});

test('get: archive files only (requests too with scope any); Google docs → PDF; size cap',()=>{
 const g=fakeGoogle();
 const ok=g.call({action:'get',file:g.ids.a});
 assert.equal(ok.ok,true);assert.equal(ok.b64,Buffer.from([1,2,3]).toString('base64'));assert.equal(ok.in_archive,true);
 assert.equal(g.call({action:'get',file:g.ids.outside,scope:'any'}).error,'not_in_archive');
 assert.equal(g.call({action:'get',file:'missing'}).error,'not_found');
 // 09_طلبات_البوت تحت الأرشيف (مثل setup())، فملفاته تعتبر بالأرشيف مثل القديم؛ المهم ما يطلع شي برّا
 const pdf=g.call({action:'get',file:g.ids.gdoc,pdf:true});assert.equal(pdf.mime,'application/pdf');assert.equal(pdf.name,'كتاب.pdf');
 assert.equal(g.call({action:'get',file:g.ids.gdoc}).too_big,true,'google doc without pdf is not sent raw');
 assert.equal(g.call({action:'get',file:g.ids.a,max:2}).too_big,true);
});

test('put: only temp/receipts/backup or a folder inside the requests root',()=>{
 const g=fakeGoogle();
 assert.equal(g.call({action:'put',where:'temp',name:'a/b.pdf',b64:'AAE='}).name,'a-b.pdf');
 assert.equal(g.call({action:'put',where:{folder:g.ids.tenders},name:'x',b64:'AA=='}).error,'folder_not_allowed');
 const mk=g.call({action:'mkreq',req:{id:'R261104-001',type:'طلب',company:'',number:''},files:[g.ids.tmp,g.ids.a]});
 assert.equal(mk.files.length,1,'only temp files are moved');assert.equal(g.items.get(g.ids.a).parent,g.ids.tenders);
 const put=g.call({action:'put',where:{folder:mk.results_folder_id},name:'نتيجة.pdf',b64:'AA=='});
 assert.equal(put.ok,true);
 assert.match(g.call({action:'mkreq',req:{id:'../x'}}).error,/bad request id/);
});

test('trash_temp touches temp only; receipt moves and logs a sheet row; sheet_requests reads the old queue',()=>{
 const g=fakeGoogle();
 assert.equal(g.call({action:'trash_temp',files:[g.ids.a,g.ids.tmp]}).trashed,1);
 assert.equal(g.items.get(g.ids.a).trashed,false);
 const t2=g.call({action:'put',where:'temp',name:'وصل.jpg',b64:'AA=='});
 const r=g.call({action:'receipt',file:t2.id,requester:'علي',amount:250000,description:'وثيقة'});
 assert.equal(r.ok,true);assert.equal(g.sheetRows.length,1);assert.equal(g.sheetRows[0][2],250000);
 assert.match(g.call({action:'receipt',file:g.ids.a}).error,/temp/);
 const rows=g.call({action:'sheet_requests'}).requests;
 assert.equal(rows[0].id,'R261104-001');assert.equal(rows[0].status,'جديد');
});
