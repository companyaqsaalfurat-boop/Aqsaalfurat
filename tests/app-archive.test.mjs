// V3-6b: الأرشيف بشكل التطبيق الجديد: حسابات صافية + فحص مصدر.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {badgeOf,rowModel,canPrint,applyFilter,printBody,sentText,errText} from '../bot/cloudflare/app/src/archive-model.mjs';
import {printStateText,printJobState} from '../bot/cloudflare/suhail-app/src/archive-core.mjs';
const src=p=>readFileSync(new URL('../bot/cloudflare/app/'+p,import.meta.url),'utf8');
test('شارات الأنواع',()=>{
 assert.equal(badgeOf('a.pdf').cls,'pdf');assert.equal(badgeOf('a.docx').cls,'doc');assert.equal(badgeOf('a.doc').cls,'doc');assert.equal(badgeOf('a.zip').cls,'oth');
});
test('صف النتيجة وشرط الطباعة مثل الشاشة القديمة',()=>{
 const all=()=>true,none=c=>c!=='op.print';
 const hit=rowModel({id:'x1',name:'كفالة.pdf',folder_name:'مناقصات',folder:null,printable:true});
 assert.equal(hit.sub,'مناقصات');assert.equal(canPrint(hit,all),true);assert.equal(canPrint(hit,none),false);
 const browsed=rowModel({id:'x2',name:'a.pdf',printable:true},'F9');
 assert.equal(browsed.folder,'F9');assert.equal(canPrint(browsed,all),true);
 assert.equal(canPrint(rowModel({id:'x3',name:'a.pdf',printable:true}),all),false);
 assert.equal(canPrint(rowModel({id:'x4',name:'a.zip',printable:false},'F'),all),false);
 assert.deepEqual(printBody(browsed),{file:'x2',folder:'F9',folder_name:undefined});
});
test('فلتر النوع',()=>{
 const rows=['a.pdf','b.docx','c.xlsx'].map((name,i)=>rowModel({id:'i'+i,name}));
 assert.equal(applyFilter(rows,'pdf').length,1);assert.equal(applyFilter(rows,'word').length,1);assert.equal(applyFilter(rows,'other').length,1);assert.equal(applyFilter(rows,'all').length,3);
});
test('صدق حالات الطباعة',()=>{
 assert.match(printStateText(printJobState({pending:false,print_state:'spooler_done'})),/انطبع/);
 assert.doesNotMatch(printStateText(printJobState({pending:false})),/انطبع/);
 assert.match(sentText({online:false}),/لا تعيد/);
 assert.match(errText('FILE_TOO_BIG'),/50/);
});
test('المصدر: بدون innerHTML وبدون style مضمّن، ويستورد archive-core ويربط الشاشة القديمة',()=>{
 const a=src('src/archive.mjs')+src('src/archive-model.mjs');
 assert.doesNotMatch(a,/innerHTML|outerHTML|insertAdjacentHTML|setAttribute\(\s*['"]style|\bstyle\s*:/);
 assert.match(src('src/archive.mjs'),/from '\/suhail-app\/src\/archive-core\.mjs'/);
 assert.match(src('src/archive.mjs'),/\/suhail-app\/archive\.html/);
 assert.doesNotMatch(src('src/archive.mjs'),/setInterval|retry.*print/i);
 assert.match(src('src/tools.mjs'),/archive\.mjs/);
});
