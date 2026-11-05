// Plan P / Agent 04. Internal preview CSV + XLSX only; NO official bid builder.
import {ensure,id,isoInstant,plain,str} from '../../shared.mjs';

const encoder=new TextEncoder();
const text=v=>v===null||v===undefined?'':String(v);
function safeCell(v){
  let s=text(v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/gu,'');
  // Prevent formula injection when CSV opened in desktop spreadsheet software.
  if(/^\s*[=+\-@\t\r]/u.test(s))s="'"+s;
  return s;
}
function csvRows(rows){
  return '\ufeff'+rows.map(row=>row.map(v=>'"'+safeCell(v).replace(/"/g,'""')+'"').join(',')).join('\r\n')+'\r\n';
}
function xml(v){return safeCell(v).replace(/&/g,'&amp;').replace(/</g,'&lt;')
  .replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&apos;');}
function a1(n){let s='';for(let x=n;x;x=Math.floor((x-1)/26))s=String.fromCharCode(65+(x-1)%26)+s;return s;}
function sheetXml(rows){
  const data=rows.map((row,r)=>'<row r="'+(r+1)+'">'+row.map((v,c)=>
    `<c r="${a1(c+1)}${r+1}" t="inlineStr"><is><t xml:space="preserve">${xml(v)}</t></is></c>`).join('')+'</row>').join('');
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'+
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'+
    data+'</sheetData></worksheet>';
}
function crc32(data){
  let crc=0xffffffff;
  for(const x of data){crc^=x;for(let j=0;j<8;j++)crc=(crc&1)?(crc>>>1)^0xedb88320:crc>>>1;}
  return (crc^0xffffffff)>>>0;
}
function u16(d,p,n){d[p]=n&255;d[p+1]=(n>>>8)&255;}
function u32(d,p,n){d[p]=n&255;d[p+1]=(n>>>8)&255;d[p+2]=(n>>>16)&255;d[p+3]=(n>>>24)&255;}
function join(parts){
  const out=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));let at=0;
  for(const p of parts){out.set(p,at);at+=p.length;}
  return out;
}
// Minimal standards-compliant STORE ZIP. No compression/dependency/runtime IO.
function zip(entries){
  const local=[],central=[];
  let offset=0;
  for(const [name,content] of entries){
    const n=encoder.encode(name),v=encoder.encode(content),crc=crc32(v);
    ensure(n.length<=65535&&v.length<100000000,'xlsx_entry_too_large');
    const lh=new Uint8Array(30+n.length);
    u32(lh,0,0x04034b50);u16(lh,4,20);u16(lh,6,0x800);u16(lh,8,0);
    u32(lh,14,crc);u32(lh,18,v.length);u32(lh,22,v.length);u16(lh,26,n.length);lh.set(n,30);
    const ch=new Uint8Array(46+n.length);
    u32(ch,0,0x02014b50);u16(ch,4,20);u16(ch,6,20);u16(ch,8,0x800);u16(ch,10,0);
    u32(ch,16,crc);u32(ch,20,v.length);u32(ch,24,v.length);u16(ch,28,n.length);
    u32(ch,42,offset);ch.set(n,46);
    local.push(lh,v);central.push(ch);offset+=lh.length+v.length;
  }
  ensure(entries.length<=65535,'too_many_zip_entries');
  const center=join(central),trailer=new Uint8Array(22);
  u32(trailer,0,0x06054b50);u16(trailer,8,entries.length);u16(trailer,10,entries.length);
  u32(trailer,12,center.length);u32(trailer,16,offset);
  return join([...local,center,trailer]);
}
function xlsxSheets(sheets){
  const names=sheets.map(([name])=>name),rowFiles=sheets.map(([,rows])=>sheetXml(rows));
  const types=['<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
    '<Default Extension="xml" ContentType="application/xml"/>',
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>',
    ...sheets.map((_,i)=>`<Override PartName="/xl/worksheets/sheet${i+1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`),
    '</Types>'].join('');
  const rootRels='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'+
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'+
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>';
  const book='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'+
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '+
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>'+
    names.map((n,i)=>`<sheet name="${xml(n)}" sheetId="${i+1}" r:id="rId${i+1}"/>`).join('')+
    '</sheets></workbook>';
  const bookRels='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'+
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'+
    sheets.map((_,i)=>`<Relationship Id="rId${i+1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i+1}.xml"/>`).join('')+
    '</Relationships>';
  return zip([['[Content_Types].xml',types],['_rels/.rels',rootRels],['xl/workbook.xml',book],
    ['xl/_rels/workbook.xml.rels',bookRels],
    ...rowFiles.map((content,i)=>[`xl/worksheets/sheet${i+1}.xml`,content])]);
}
function snapshotRows(result){
  const disclaimer='نسخة داخلية للمراجعة فقط — ليست عطاءً رسمياً';
  const summary=[
    ['الصفة','القيمة'],
    ['تنبيه',disclaimer],['المناقصة',result.tender_id],['إصدار التسعير',result.version],
    ['تاريخ التقييم',result.as_of],['حالة الاعتماد',result.release_status],
    ['المجموع المعلوم (ليس النهائي)',result.known_cost_iqd],
    ['كلفة منخفضة',result.total_low_iqd],['كلفة مرجحة',result.total_point_iqd],
    ['كلفة مرتفعة',result.total_high_iqd],['فئات التكلفة الناقصة',result.unknown_items.join('; ')],
    ['البيانات تجريبية',result.synthetic?'نعم - لا تمثل السوق':'لا'],
    ['المسموح بالإرسال الرسمي','لا'],['المسموح بالطباعة الرسمية','لا']
  ];
  const lines=[['تنبيه',disclaimer],['إصدار التسعير',result.version],['BOQ','الوصف الأصلي','المواصفة','المحافظة','الصفحة','نطاق العمل','الوحدة','الكمية','وحدة السعر','الكمية بعد التطبيع',
    'المصدر المختار','الثقة','الحالة','سعر الوحدة الأدنى IQD','سعر الوحدة المرجح IQD','سعر الوحدة الأعلى IQD',
    'مجموع أدنى IQD','مجموع مرجح IQD','مجموع أعلى IQD'],
  ...result.lines.map(x=>[x.boq_id,x.original_description,x.spec,x.governorate,x.evidence_page,x.scope_type,x.unit,x.quantity,x.price_unit,
    x.quantity_in_price_unit,x.selected_evidence_ids.join(' | '),x.confidence_level,x.status,
    x.unit_price_low_iqd,x.unit_price_point_iqd,x.unit_price_high_iqd,x.line_low_iqd,
    x.line_point_iqd,x.line_high_iqd])];
  const costs=[['تنبيه',disclaimer],['الفئة','المصدر','الحالة','منخفض IQD','مرجح IQD','مرتفع IQD'],
    ...result.additional_costs.map(x=>[x.category,x.evidence_ids.join(' | '),x.status,x.low_iqd,x.point_iqd,x.high_iqd])];
  const scenarios=[['تنبيه',disclaimer],['السيناريو','الحالة','الكلفة IQD','سعر العرض الحسابي IQD','ربح حسابي IQD',
    'أساس النسبة','النسبة %','الهامش الفعلي %','الزيادة على التكلفة %'],
    ...result.bid_scenarios.map(x=>[x.scenario,x.status,x.cost_iqd,x.bid_iqd,x.profit_iqd,
      x.margin_basis,x.rate_percent,x.actual_margin_on_sale_percent,x.actual_markup_on_cost_percent])];
  const audit=[['تنبيه',disclaimer],['نوع','البند أو الفئة','المصدر','القيمة'],
    ...result.audit.map(x=>[x.step,x.boq_id??x.category??'',(x.price_evidence_ids??x.evidence_ids??[]).join(' | '),
      x.computed_iqd??x.version??''])];
  const warnings=[['تنبيه',disclaimer],['نوع الخطر','الموضوع','الخطورة'],
    ...result.risks.map(x=>[x.code,x.boq_id??x.category??'',x.severity??''])];
  return [['ملخص',summary],['البنود',lines],['المصروفات',costs],['السيناريوهات',scenarios],['الأدلة',audit],['المخاطر',warnings]];
}
export function buildPriceExport(result){
  ensure(plain(result)&&Array.isArray(result.lines)&&Array.isArray(result.bid_scenarios),'invalid_price_result');
  id(result.tender_id,'tender_id');id(result.version,'pricing_version');
  ensure(result.can_submit===false&&result.official_document_allowed===false,'official_document_boundary_required');
  const sheets=snapshotRows(result);
  const csv=csvRows(sheets[1][1]);
  const xlsx=xlsxSheets(sheets);
  const safeName=`SUHAIL_P6_${result.tender_id}_${result.version}`;
  return {version:result.version,release_status:result.release_status,internal_only:true,
    csv:{filename:safeName+'.csv',mime:'text/csv;charset=utf-8',content:csv},
    xlsx:{filename:safeName+'.xlsx',mime:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',bytes:xlsx}};
}
export async function buildFactoryGReviewPacket(result,{
  actor_id,role,server_authorized,checker_result,expected_version
}={}){
  id(actor_id,'actor_id');
  ensure(role==='owner'&&server_authorized===true,'owner_authorization_required');
  ensure(result?.release_status==='approved_for_internal_use'&&!result.synthetic,'not_approved_for_internal_use');
  ensure(expected_version===result.version,'stale_pricing_version');
  ensure(plain(checker_result)&&checker_result.passed===true &&
    checker_result.pricing_version===result.version&&typeof checker_result.checker_id==='string',
    'auditor_approval_required');
  id(checker_result.checker_id,'checker_id');
  ensure(globalThis.crypto?.subtle,'crypto_not_available');
  const snapshot=encoder.encode(JSON.stringify(result));
  const digest=await globalThis.crypto.subtle.digest('SHA-256',snapshot);
  const sha256=[...new Uint8Array(digest)].map(b=>b.toString(16).padStart(2,'0')).join('');
  // No document is generated/sent/printed. Integration manager must re-run
  // the auditor against the immutable version on the server before enabling G.
  return {intent:'internal_factory_G_review_only',tender_id:result.tender_id,
    pricing_version:result.version,pricing_snapshot_sha256:sha256,
    checker_id:checker_result.checker_id,requested_by:actor_id,not_official_bid:true,
    must_revalidate_on_server:true};
}
