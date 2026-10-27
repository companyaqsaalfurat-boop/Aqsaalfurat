import test from 'node:test';
import assert from 'node:assert/strict';
import {deflateRawSync} from 'node:zlib';
import {validateReviewFile} from '../bot/cloudflare/suhail-r19/review-files.mjs';
const utf8=s=>new TextEncoder().encode(s);
function crc(bytes){let n=0xffffffff;for(const b of bytes){n^=b;for(let i=0;i<8;i++)n=(n>>>1)^((n&1)?0xedb88320:0)}return (n^0xffffffff)>>>0}
function zip(items){
 const local=[],central=[];let offset=0;
 for(const item of items){
  const name=utf8(item.name),data=item.data??utf8('<root/>'),flag=item.flag??0,method=item.method??0;
  const compressed=method===8?deflateRawSync(data):data;
  const size=item.size??data.length,packed=item.packed??compressed.length,c=crc(data);
  const l=new Uint8Array(30+name.length+compressed.length),v=new DataView(l.buffer);
  v.setUint32(0,0x04034b50,true);v.setUint16(4,20,true);v.setUint16(6,flag,true);v.setUint16(8,method,true);
  v.setUint32(14,c,true);v.setUint32(18,packed,true);v.setUint32(22,size,true);v.setUint16(26,name.length,true);l.set(name,30);l.set(compressed,30+name.length);
  const d=new Uint8Array(46+name.length),w=new DataView(d.buffer);
  w.setUint32(0,0x02014b50,true);w.setUint16(4,0x0314,true);w.setUint16(6,20,true);w.setUint16(8,flag,true);w.setUint16(10,method,true);
  w.setUint32(16,c,true);w.setUint32(20,packed,true);w.setUint32(24,size,true);w.setUint16(28,name.length,true);w.setUint32(38,item.attr??0,true);w.setUint32(42,offset,true);d.set(name,46);
  local.push(l);central.push(d);offset+=l.length;
 }
 const cdSize=central.reduce((n,b)=>n+b.length,0),end=new Uint8Array(22),v=new DataView(end.buffer);
 v.setUint32(0,0x06054b50,true);v.setUint16(8,items.length,true);v.setUint16(10,items.length,true);v.setUint32(12,cdSize,true);v.setUint32(16,offset,true);
 const out=new Uint8Array(offset+cdSize+22);let p=0;for(const part of [...local,...central,end]){out.set(part,p);p+=part.length}return out;
}
const entries=kind=>[{name:'[Content_Types].xml',data:utf8('<Types/>')},{name:'_rels/.rels',data:utf8('<Relationships/>')},
 {name:kind==='xlsx'?'xl/workbook.xml':'word/document.xml',data:utf8('<document/>')}];
const invalid=(b,n)=>assert.throws(()=>validateReviewFile(b,n),e=>e.code==='INVALID_REVIEW_FILE'&&e.status===422);
test('accepts supported envelopes while requiring local validation for every kind',()=>{
 for(const [name,data,kind] of [['source.pdf',utf8('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF\n'),'pdf'],
  ['source.docx',zip(entries('docx')),'docx'],['source.xlsx',zip(entries('xlsx')),'xlsx'],['source.json',utf8('{"company":"aqsa"}'),'json']]){
  assert.deepEqual(validateReviewFile(data,name),{name,kind,size:data.length,requires_local_validation:true});
 }
 const compressed=zip(entries('docx').map(e=>({...e,method:8})));
 assert.equal(validateReviewFile(compressed,'compressed.docx').requires_local_validation,true);
});
test('rejects unsupported names, magic spoofing, PDF truncation and invalid JSON objects',()=>{
 for(const name of ['../a.pdf','a\\b.pdf','a/b.pdf','a\n.pdf','a.pdf.exe','CON.pdf','a..pdf','عربي.pdf'])invalid(utf8('%PDF-1.7\n%%EOF'),name);
 for(const data of ['PK fake','%PDF-1.7\nno end','%PDF-1.7\n%%EOF\nhidden'])invalid(utf8(data),'a.pdf');
 for(const data of ['[]','null','{"a":','"text"'])invalid(utf8(data),'a.json');
 invalid(new Uint8Array([123,34,120,34,58,34,255,34,125]),'a.json');
 invalid(utf8('not a ZIP'),'a.docx');invalid(zip(entries('docx')),'a.xlsx');
});
test('rejects unsafe ZIP entries, duplicates, encryption, symlinks and expansion bombs',()=>{
 for(const name of ['../escape.xml','word/../../evil','/abs.xml','word\\evil.xml','word//a.xml','word/vbaProject.bin','word/activeX/control.xml','word/embeddings/oleObject.bin'])
  invalid(zip([...entries('docx'),{name}]),'a.docx');
 invalid(zip([...entries('docx'),{name:'WORD/DOCUMENT.XML'}]),'a.docx');
 invalid(zip(entries('docx').map((e,i)=>i===2?{...e,flag:1}:e)),'a.docx');
 invalid(zip(entries('docx').map((e,i)=>i===2?{...e,attr:0xa0000000}:e)),'a.docx');
 invalid(zip(entries('docx').map((e,i)=>i===2?{...e,method:8,size:33*1024*1024}:e)),'a.docx');
 invalid(zip([...entries('docx'),...Array.from({length:260},(_,i)=>({name:'word/m'+i+'.xml'}))]),'a.docx');
});
test('rejects malformed ZIP offsets, multidisk, ZIP64, overlapping headers and checksum mismatches',()=>{
 const original=zip(entries('docx'));
 for(const mutate of [
  (v,b)=>v.setUint16(b.length-18,1,true),
  (v,b)=>v.setUint32(b.length-6,0xffffffff,true),
  (v,b)=>v.setUint32(b.length-10,1,true),
  v=>v.setUint32(18,999999,true),
  v=>v.setUint32(14,0,true),
  (v,b)=>{const cd=v.getUint32(b.length-6,true);v.setUint32(cd+42,1,true)},
 ]){const b=original.slice();mutate(new DataView(b.buffer),b);invalid(b,'a.docx')}
 invalid(original.subarray(0,original.length-1),'a.docx');
});
test('rejects stored XML external relationships, DTDs and macro content declarations',()=>{
 for(const xml of ['<Relationships><Relationship TargetMode="External" Target="https://x"/></Relationships>',
 '<Relationships><Relationship Target="file:///C:/secret"/></Relationships>',
 '<!DOCTYPE x [<!ENTITY x SYSTEM "file:///secret">]><Relationships/>',
 '<Relationships><Relationship TargetMode="Ext&#101;rnal"/></Relationships>'])
  invalid(zip([...entries('docx'),{name:'word/_rels/document.xml.rels',data:utf8(xml)}]),'a.docx');
 invalid(zip(entries('docx').map((e,i)=>i===0?{...e,data:utf8('<Types ContentType="application/vnd.ms-word.document.macroEnabled.main+xml"/>')}:e)),'a.docx');
});
test('file and JSON size bounds are enforced before parsing',()=>{
 assert.throws(()=>validateReviewFile(new Uint8Array(8*1024*1024+1),'a.pdf'),e=>e.status===413);
 assert.throws(()=>validateReviewFile(utf8('{"x":"'+'a'.repeat(3*1024*1024)+'"}'),'a.json'),e=>e.status===413);
});
test('OOXML core entries must be nonempty and use exact package paths',()=>{
 invalid(zip(entries('docx').map((e,i)=>i===2?{...e,data:new Uint8Array()}:e)),'a.docx');
 invalid(zip(entries('docx').map((e,i)=>i===2?{...e,name:'WORD/DOCUMENT.XML'}:e)),'a.docx');
 invalid(zip([...entries('docx'),{name:'word',data:utf8('file blocks folder')}]),'a.docx');
});
