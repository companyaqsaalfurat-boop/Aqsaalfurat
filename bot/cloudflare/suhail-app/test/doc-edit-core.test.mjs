import test from 'node:test';
import assert from 'node:assert/strict';
import {parseEditCommand,parseAmount,errorText,jobErrorCode,opForCellEdit,buildAiEditRequest,validateAiEdit,AI_EDIT_ENABLED,ERRORS} from '../src/doc-edit-core.mjs';

const boq={tables:[{table:0,grand:5550000,cols:{qty:1,unit:2,total:3},
 items:[{row:1,qty:1000,unit:1500,total:1500000},{row:2,qty:200,unit:12500,total:2500000},{row:3,qty:50,unit:31000,total:1550000}]}]};

test('delete a word, as said by voice or typed',()=>{
 for(const s of ['احذف كلمة المذكورة','امسح كلمة «المذكورة»','سهيل شيل كلمة المذكورة','احذفلي المذكورة'.replace('احذفلي','احذف')]){
  const r=parseEditCommand(s,{boq});
  assert.equal(r.kind,'ops',s);
  assert.deepEqual(r.ops,[{op:'delete_text',text:'المذكورة'}],s);
 }
 assert.equal(parseEditCommand('احذف كلمة',{}).kind,'ask');
 assert.equal(parseEditCommand('احذف الفقرة',{}).kind,'ask');
});
test('change the date: «غيّر التاريخ لـ 30/10» and Arabic-Indic digits',()=>{
 assert.deepEqual(parseEditCommand('غيّر التاريخ لـ 30/10',{}).ops,[{op:'set_date',new:'30/10'}]);
 assert.deepEqual(parseEditCommand('غير التاريخ الى ٣٠/١٠/٢٠٢٦',{}).ops,[{op:'set_date',new:'30/10/2026'}]);
 assert.deepEqual(parseEditCommand('بدّل التاريخ من 25/10/2026 الى 30/10',{}).ops,[{op:'set_date',old:'25/10/2026',new:'30/10'}]);
 assert.equal(parseEditCommand('غيّر التاريخ',{}).kind,'ask');
});
test('amounts: both numbers, or the grand total, or ask',()=>{
 assert.deepEqual(parseEditCommand('بدّل المبلغ 7,000,000 الى 7,500,000',{}).ops,[{op:'set_amount',old:7000000,new:7500000}]);
 assert.deepEqual(parseEditCommand('بدل المبلغ ٧٠٠٠٠٠٠ الى ٧٥٠٠٠٠٠',{}).ops,[{op:'set_amount',old:7000000,new:7500000}]);
 assert.deepEqual(parseEditCommand('غيّر المبلغ الى 6000000',{boq}).ops,[{op:'set_amount',old:5550000,new:6000000}]);
 assert.equal(parseEditCommand('بدّل المبلغ',{boq}).kind,'ask');
 assert.equal(parseEditCommand('غير المبلغ الى 6000000',{}).kind,'ask');
});
test('unit price and quantity by item number go through reprice',()=>{
 assert.deepEqual(parseEditCommand('غيّر سعر البند 2 الى 13,000',{boq}).ops,[{op:'reprice',table:0,row:2,field:'unit',value:13000}]);
 assert.deepEqual(parseEditCommand('سعر المفرد للبند 3 صار 32000',{boq}).ops,[{op:'reprice',table:0,row:3,field:'unit',value:32000}]);
 assert.deepEqual(parseEditCommand('غير كمية البند 1 الى 2000',{boq}).ops,[{op:'reprice',table:0,row:1,field:'qty',value:2000}]);
 assert.equal(parseEditCommand('غيّر سعر البند 9 الى 100',{boq}).kind,'ask');
 assert.equal(parseEditCommand('غيّر سعر البند 1 الى 100',{}).kind,'ask');
});
test('replace words, quoted or plain',()=>{
 assert.deepEqual(parseEditCommand('غيّر «المبين» الى «المذكور»',{}).ops,[{op:'replace_text',old:'المبين',new:'المذكور'}]);
 assert.deepEqual(parseEditCommand('بدّل كلمة المبين بـ المذكور',{}).ops,[{op:'replace_text',old:'المبين',new:'المذكور'}]);
 assert.equal(parseEditCommand('غيّر الكتاب',{}).kind,'ask');
});
test('anything else is not an edit sentence, so it is left to the normal Suhail routes',()=>{
 for(const s of ['اعرض المناقصات','مناقصات كركوك','شنو الاشعارات','حللها','','x'.repeat(700)])assert.equal(parseEditCommand(s,{boq}),null,s);
});
test('amount parsing is strict',()=>{
 assert.equal(parseAmount('7,500,000'),7500000);
 assert.equal(parseAmount('٧٬٥٠٠٬٠٠٠'),7500000);
 for(const bad of ['','abc','1.5','12345678901234567','-4'])assert.equal(parseAmount(bad),null,bad);
});
test('a plain number typed into a price or quantity cell becomes a reprice; a total cell is refused',()=>{
 assert.deepEqual(opForCellEdit('t0.r2.c2.p0','12,500','13,000',boq),{op:{op:'reprice',table:0,row:2,field:'unit',value:13000}});
 assert.deepEqual(opForCellEdit('t0.r1.c1.p0','1,000 عدد','2,000 عدد',boq),{op:{op:'reprice',table:0,row:1,field:'qty',value:2000}});
 assert.deepEqual(opForCellEdit('t0.r2.c3.p0','2,500,000','1',boq),{error:'AMOUNT_BOQ_MISMATCH'});
 assert.deepEqual(opForCellEdit('p4','قديم','جديد',boq),{op:{op:'replace_paragraph',id:'p4',expect:'قديم',text:'جديد'}});
 assert.deepEqual(opForCellEdit('t0.r2.c0.p0','المنت فيوز','فيوز',boq).op.op,'replace_paragraph');
});
test('every refusal code the engine can return has an Iraqi explanation',()=>{
 for(const code of ['VERSION_CONFLICT','AMOUNT_BOQ_MISMATCH','TEXT_NOT_UNIQUE','DATE_AMBIGUOUS','HEADER_FOOTER_CHANGED','PARAGRAPH_CHANGED','NO_PREVIOUS_VERSION'])
  assert.ok(ERRORS[code],code);
 assert.equal(jobErrorCode('office: VERSION_CONFLICT: النسخة الحالية تغيّرت (2)'),'VERSION_CONFLICT');
 assert.match(errorText(new Error('office: AMOUNT_BOQ_MISMATCH: المبلغ 1 لا يساوي الكمية')),/جدول الكميات/u);
 assert.equal(errorText(new Error('something unexpected')),'something unexpected');
});
test('the model route is OFF, takes one paragraph only, and cannot change numbers',()=>{
 assert.equal(AI_EDIT_ENABLED,false);
 const req=buildAiEditRequest('خلي الصياغة أرسمي',{id:'p4',text:'نحن شركة نقدم عرضنا بمبلغ 5,550,000 دينار.'});
 assert.deepEqual(Object.keys(req).sort(),['instruction','kind','paragraph_id','source']);
 assert.equal(buildAiEditRequest('x',{id:'p4',text:'y'.repeat(2000)}),null);
 assert.equal(buildAiEditRequest('',{id:'p4',text:'y'}),null);
 const ok=validateAiEdit(req,'تتشرف شركتنا بتقديم عرضها بمبلغ ٥,٥٥٠,٠٠٠ دينار.');
 assert.equal(ok.ok,true);
 assert.deepEqual(ok.ops,[{op:'replace_paragraph',id:'p4',expect:req.source,text:'تتشرف شركتنا بتقديم عرضها بمبلغ ٥,٥٥٠,٠٠٠ دينار.'}]);
 assert.equal(validateAiEdit(req,'نقدم عرضنا بمبلغ 6,000,000 دينار.').error,'AI_NUMBERS_CHANGED');
 assert.equal(validateAiEdit(req,req.source).error,'UNCHANGED_REVISION');
 assert.equal(validateAiEdit(req,'').error,'AI_ANSWER_INVALID');
});
