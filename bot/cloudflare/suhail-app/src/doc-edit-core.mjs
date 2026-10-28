// Phase 3: edit a Word letter from the phone. Pure functions only (no DOM, no network, no model call):
// sentence -> proposed ops (rules), error texts, and the OFF-by-default route for ambiguous sentences.
// A proposal is never applied here: the page shows before/after from a dry run, then the user confirms.

const DIACRITICS=/[ً-ٰٟـ]/gu;
const AR_DIGITS=/[٠-٩۰-۹]/gu;
export const digits=s=>String(s??'').replace(AR_DIGITS,d=>{const c=d.charCodeAt(0);return String(c>=0x6f0?c-0x6f0:c-0x660);});
// keep the user's words exactly (the document is matched letter for letter); only strip marks around them
const tidy=s=>String(s??'').normalize('NFKC').replace(DIACRITICS,'').replace(/\s+/gu,' ').trim();
const unquote=s=>tidy(s).replace(/^[«"'“‘`]+|[»"'”’`.،؟?!]+$/gu,'').trim();

export function parseAmount(raw){
 const s=digits(raw).replace(/[,٬،\s]/gu,'');
 if(!/^\d{1,15}$/u.test(s))return null;
 const n=Number(s);
 return Number.isSafeInteger(n)?n:null;
}
const NUM='(\\d[\\d,٬،]*\\d|\\d)';
const VERB_CHANGE='(?:غير|بدل|استبدل|عدل|صحح|خل|خلي|اجعل)';
const TO='(?:الى|إلى|الي|ل|ب|بدل|صار|صارت|يصير|تصير)';

/**
 * ctx: {boq:{tables:[{table,grand,items:[{row,qty,unit,total}],cols:{qty,unit,total}}]}} (optional)
 * Returns {kind:'ops',ops,say} | {kind:'ask',say} | null (not an edit sentence).
 */
export function parseEditCommand(text,ctx={}){
 const raw=tidy(text);
 if(!raw||raw.length>600)return null;
 const s=raw.replace(/^(?:يا\s+)?سهيل[\s,،]+/u,'');
 let m;

 // delete a word / phrase: «احذف كلمة كذا»
 if((m=/^(?:احذف|امسح|شيل|اشيل|ازل|ازالة|حذف)\s+(?:لي\s+)?(?:كلمه|كلمة|جمله|جملة|عبارة|عبارت|نص)?\s*(.+)$/u.exec(s))){
  const word=unquote(m[1]);
  if(!word||/^(?:كلمه|كلمة|جمله|جملة|عبارة|نص)$/u.test(word))return {kind:'ask',say:'شنو الكلمة اللي تريد أحذفها؟'};
  if(/^(?:الفقره|الفقرة|السطر|الصفحه|الصفحة|الكتاب)(?:\s|$)/u.test(word))return {kind:'ask',say:'اضغط على الفقرة من القائمة واختار «احذف الفقرة».'};
  return {kind:'ops',ops:[{op:'delete_text',text:word}],say:`حذف «${word}»`};
 }

 // date: «غيّر التاريخ لـ 30/10»
 if(/تاريخ/u.test(s)&&new RegExp(`^${VERB_CHANGE}`,'u').test(s)){
  const d=/(\d{1,2}\s*[/\-.]\s*\d{1,2}(?:\s*[/\-.]\s*\d{4})?)/u.exec(digits(s));
  if(!d)return {kind:'ask',say:'شنو التاريخ الجديد؟ مثلاً «غيّر التاريخ لـ 30/10».'};
  const nd=d[1].replace(/\s+/gu,'').replace(/[-.]/gu,'/');
  const op={op:'set_date',new:nd};
  // «من 25/10/2026 إلى 30/10»: التاريخ القديم مذكور
  const both=/(\d{1,2}\s*\/\s*\d{1,2}\s*\/\s*\d{4}).*?(?:الى|إلى|ل|لـ|ب)\s*(\d{1,2}\s*[/\-.]\s*\d{1,2}(?:\s*[/\-.]\s*\d{4})?)/u.exec(digits(s));
  if(both){op.old=both[1].replace(/\s+/gu,'');op.new=both[2].replace(/\s+/gu,'').replace(/[-.]/gu,'/');}
  return {kind:'ops',ops:[op],say:`تغيير التاريخ إلى ${op.new}`};
 }

 // unit price / quantity of an item: «غيّر سعر البند 2 الى 13000» / «كمية البند 1 صارت 2000»
 if((m=new RegExp(`^${VERB_CHANGE}?\\s*(?:ال)?(سعر|كميه|كمية)(?:\\s+المفرد|\\s+الوحده|\\s+الوحدة)?\\s+(?:لل|ل|ال)?بند\\s*(?:رقم\\s*)?(\\d+)\\s+${TO}\\s+${NUM}`,'u').exec(digits(s)))){
  const field=m[1]==='سعر'?'unit':'qty',item=Number(m[2]),value=parseAmount(m[3]);
  const t=(ctx.boq?.tables||[])[0];
  if(!t)return {kind:'ask',say:'ما لكيت جدول كميات بهذا الكتاب.'};
  const it=t.items?.[item-1];
  if(!it)return {kind:'ask',say:`ما أكدر ألكى البند ${item} (الجدول فيه ${t.items?.length||0} بنود).`};
  if(value===null)return {kind:'ask',say:'الرقم الجديد مو واضح.'};
  return {kind:'ops',ops:[{op:'reprice',table:t.table,row:it.row,field,value}],
   say:`${field==='unit'?'سعر المفرد':'كمية'} البند ${item} إلى ${value.toLocaleString('en-US')} (المبالغ والمجموع تنحسب لحالها)`};
 }

 // amount: «بدّل المبلغ 7,000,000 الى 7,500,000»
 if(/(?:مبلغ|المبلغ|كفاله|كفالة|تامينات|التامينات)/u.test(s)&&new RegExp(`^${VERB_CHANGE}`,'u').test(s)){
  const nums=[...digits(s).matchAll(new RegExp(NUM,'gu'))].map(x=>parseAmount(x[1])).filter(n=>n!==null);
  if(nums.length>=2&&nums[0]!==nums[1])
   return {kind:'ops',ops:[{op:'set_amount',old:nums[0],new:nums[1]}],say:`تغيير المبلغ ${nums[0].toLocaleString('en-US')} إلى ${nums[1].toLocaleString('en-US')} (بالرقم والتفقيط)`};
  if(nums.length===1){
   const grand=(ctx.boq?.tables||[]).length===1?ctx.boq.tables[0].grand:null;
   if(grand&&grand!==nums[0])
    return {kind:'ops',ops:[{op:'set_amount',old:grand,new:nums[0]}],say:`تغيير مجموع العطاء ${grand.toLocaleString('en-US')} إلى ${nums[0].toLocaleString('en-US')} (إذا يخالف جدول الكميات يرفضه)`};
  }
  return {kind:'ask',say:'شنو المبلغ القديم والجديد؟ مثلاً «بدّل المبلغ 7,000,000 الى 7,500,000». لتغيير مجموع العطاء غيّر سعر البند.'};
 }

 // replace words: «غيّر كلمة X الى Y» / «بدّل «X» بـ «Y»»
 if(new RegExp(`^${VERB_CHANGE}\\s`,'u').test(s)){
  const q=[...s.matchAll(/[«"“]([^»"”]+)[»"”]/gu)].map(x=>x[1]);
  if(q.length>=2)return {kind:'ops',ops:[{op:'replace_text',old:tidy(q[0]),new:tidy(q[1])}],say:`استبدال «${tidy(q[0])}» بـ «${tidy(q[1])}»`};
  if((m=new RegExp(`^${VERB_CHANGE}\\s+(?:كلمه|كلمة|جمله|جملة|عبارة|نص)?\\s*(.+?)\\s+(?:الى|إلى|ل|لـ|ب|بـ|بدل)\\s+(.+)$`,'u').exec(s))){
   const a=unquote(m[1]),b=unquote(m[2]);
   if(a&&b)return {kind:'ops',ops:[{op:'replace_text',old:a,new:b}],say:`استبدال «${a}» بـ «${b}»`};
  }
  return {kind:'ask',say:'شنو الكلمة القديمة والجديدة؟ مثلاً «غيّر كلمة المبين الى المذكور».'};
 }
 return null;
}

// What a refused edit means in plain Iraqi. Codes come from factory/doc_edit.py (office: CODE: detail).
export const ERRORS=Object.freeze({
 VERSION_CONFLICT:'النسخة تغيّرت من يوم ما فتحتها (ممكن تعديل من جهاز ثاني). حدّث الصفحة وأعد.',
 IDEMPOTENCY_CONFLICT:'نفس رقم الطلب انستعمل بتعديل ثاني. أعد المحاولة.',
 PARAGRAPH_CHANGED:'الفقرة تغيّرت من يوم ما شفتها. حدّث الصفحة.',
 PARAGRAPH_HAS_OBJECTS:'هاي الفقرة بيها حقل أو رسمة؛ عدّل بكلمة بدل الفقرة كاملة.',
 PARAGRAPH_HAS_BREAKS:'هاي الفقرة بيها تاب أو سطر جديد؛ عدّل بكلمة بدل الفقرة كاملة.',
 PARAGRAPH_PROTECTED:'هاي الفقرة محمية (بيها حقل أو رسمة).',
 PARAGRAPH_NOT_FOUND:'الفقرة مو موجودة بالكتاب.',
 TEXT_NOT_FOUND:'النص مو موجود بالكتاب. تأكد من الإملاء.',
 TEXT_NOT_UNIQUE:'النص موجود بأكثر من مكان. اضغط على الفقرة وعدّلها، أو اكتب كلمة أطول.',
 MATCH_SPANS_BREAK:'النص يعبر تاب أو سطر جديد؛ عدّله على جزئين.',
 DATE_NOT_FOUND:'ماكو تاريخ بالكتاب.',
 DATE_AMBIGUOUS:'بالكتاب أكثر من تاريخ. اكتب «غيّر التاريخ من 25/10/2026 الى 30/10».',
 INVALID_DATE:'التاريخ غير صحيح.',
 UNCHANGED_DATE:'التاريخ نفسه ما تغيّر.',
 UNCHANGED_AMOUNT:'المبلغ نفسه ما تغيّر.',
 UNCHANGED_REVISION:'ماكو شي تغيّر بهالتعديل.',
 AMOUNT_NOT_FOUND:'المبلغ مو موجود بالكتاب.',
 AMOUNT_BOQ_MISMATCH:'الرقم يخالف جدول الكميات. غيّر سعر البند أو كميته (المجاميع تنحسب لحالها).',
 AMOUNT_STALE_TOTAL:'التعديل خلّى مجموع قديم بالكتاب. غيّر سعر البند بدل المجموع.',
 AMOUNT_WORDS_UNMATCHED:'المبلغ مكتوب بالحروف بصيغة غير التفقيط الرسمي؛ عدّل الفقرة يدوياً.',
 INVALID_AMOUNT:'المبلغ غير صحيح.',
 BOQ_NOT_FOUND:'هذا الجدول مو جدول كميات.',
 BOQ_ROW_NOT_FOUND:'السطر مو موجود بجدول الكميات.',
 HEADER_FOOTER_CHANGED:'التعديل كان راح يغيّر الترويسة أو التذييل، فانلغى.',
 EXPECTED_SHA_REQUIRED:'حدّث الصفحة وأعد.',
 NO_PREVIOUS_VERSION:'ماكو نسخة سابقة ترجع إلها.',
 VERSION_LIMIT:'وصلت الحد الأعلى للنسخ (50). احفظ الكتاب وابدأ من نسخة جديدة.',
 DOCUMENT_BUSY:'الكتاب مشغول بتعديل ثاني. أعد بعد ثواني.',
 NOT_DOCX:'الملف مو Word (docx).',
 MACRO_DOCUMENT_REFUSED:'الملف بيه ماكرو؛ ما نعدّله.',
 SOURCE_TOO_LARGE:'الملف أكبر من 40 ميغا.',
 PDF_CONVERTER_UNAVAILABLE:'ماكو Word ولا LibreOffice باللابتوب للمعاينة.',
 OPERATION_NOT_SUPPORTED:'برنامج اللابتوب ما يعرف هذا الأمر بعد. لازم تحديث للابتوب.',
 LEGACY_KV_QUEUE_DISABLED:'اللابتوب مو مربوط بـ AQSA LIVE بعد.'
});
export function jobErrorCode(text){
 const known=Object.keys(ERRORS);
 const s=String(text??'');
 return known.find(k=>s.includes(k))||(/\b([A-Z][A-Z_]{5,})\b/u.exec(s)?.[1]??null);
}
export function errorText(err){
 const raw=String(err?.message??err??'');
 const code=jobErrorCode(raw);
 const detail=/:\s*(.+)$/u.exec(raw.replace(/^office:\s*/u,''))?.[1];
 return ERRORS[code]?(ERRORS[code]+(detail&&!/^[A-Z_]+$/u.test(detail)&&code!==detail?` (${detail.slice(0,200)})`:'')):raw||'فشل غير معروف';
}

// ---- ambiguous sentences -> a model: OFF by default and never called from here --------------------------------
// The page may turn this on only if the owner enabled a paid wording provider (see ai-preference.mjs). The model sees
// ONLY the paragraph the user points at, and may only answer with one exact replacement that the same dry-run and
// confirmation then show. Numbers, dates and amounts are never taken from a model answer.
export const AI_EDIT_ENABLED=false;
export function buildAiEditRequest(sentence,paragraph){
 if(!paragraph||typeof paragraph.id!=='string'||typeof paragraph.text!=='string'||paragraph.text.length>1500)return null;
 const ask=tidy(sentence);
 if(!ask||ask.length>300)return null;
 return {kind:'paragraph_rewrite',paragraph_id:paragraph.id,source:paragraph.text,instruction:ask};
}
const NUMBERS=/[\d٠-٩۰-۹]+/gu;
export function validateAiEdit(request,answer){
 if(!request||typeof answer!=='string')return {ok:false,error:'AI_ANSWER_INVALID'};
 const text=answer.trim();
 if(!text||text.length>4000||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(text))return {ok:false,error:'AI_ANSWER_INVALID'};
 const nums=s=>(digits(s).match(NUMBERS)||[]).join('|');
 if(nums(text)!==nums(request.source))return {ok:false,error:'AI_NUMBERS_CHANGED'};
 if(text===request.source)return {ok:false,error:'UNCHANGED_REVISION'};
 return {ok:true,ops:[{op:'replace_paragraph',id:request.paragraph_id,expect:request.source,text}]};
}

// A paragraph edited in a BOQ price/quantity cell with a plain number is a reprice, not a text edit.
export function opForCellEdit(id,oldText,newText,boq){
 const m=/^t(\d+)\.r(\d+)\.c(\d+)\.p0$/u.exec(id);
 const t=m&&(boq?.tables||[]).find(x=>x.table===Number(m[1]));
 if(t&&t.cols){
  const col=Number(m[3]);
  const field=col===t.cols.unit?'unit':col===t.cols.qty?'qty':col===t.cols.total?'total':null;
  if(field==='total')return {error:'AMOUNT_BOQ_MISMATCH'};
  if(field&&t.items?.some(i=>i.row===Number(m[2]))){
   const value=parseAmount(newText.replace(/\s*[^\d٠-٩۰-۹,٬،\s].*$/u,''));
   if(value!==null)return {op:{op:'reprice',table:t.table,row:Number(m[2]),field,value}};
  }
 }
 return {op:{op:'replace_paragraph',id,expect:oldText,text:newText}};
}

// ---- received PDFs: simple edits with the existing pdf_* ops (never overwrite the original) ---------------------
const PAGES=/^\d{1,4}(?:-\d{1,4})?(?:,\d{1,4}(?:-\d{1,4})?)*$/u;
export function splitPath(path){
 const i=Math.max(path.lastIndexOf('\\'),path.lastIndexOf('/'));
 const dir=i>=0?path.slice(0,i):'',sep=path.includes('\\')?'\\':'/',name=path.slice(i+1);
 return {dir,sep,name,stem:name.replace(/\.[^.]+$/u,'')};
}
export function defaultOut(path,suffix='معدّل'){
 const {dir,sep,stem}=splitPath(path);
 return `${dir?dir+sep:''}${stem} (${suffix}).pdf`;
}
export function pdfToolRequest(kind,f={}){
 const path=String(f.path||'').trim();
 if(!/\.pdf$/iu.test(path)||path.length>400)return {error:'اختار ملف PDF.'};
 const out=String(f.out||'').trim()||defaultOut(path);
 if(!/\.pdf$/iu.test(out)||out.length>400)return {error:'اسم الناتج لازم ينتهي بـ .pdf'};
 if(out.toLowerCase()===path.toLowerCase())return {error:'الناتج لازم يكون ملف جديد؛ ما نكتب فوق الأصل.'};
 const pages=String(f.pages||'').trim().replace(/\s+/gu,'');
 if(kind==='delete'){
  if(!PAGES.test(digits(pages)))return {error:'اكتب أرقام الصفحات مثل 2 أو 1-3 أو 2,4.'};
  return {op:'pdf_delete_pages',args:{path,out,pages:digits(pages)}};
 }
 if(kind==='rotate'){
  const angle=Number(f.angle);
  if(![90,180,270].includes(angle))return {error:'الزاوية 90 أو 180 أو 270.'};
  if(pages&&!PAGES.test(digits(pages)))return {error:'أرقام الصفحات غير صحيحة.'};
  return {op:'pdf_rotate',args:{path,out,angle,...(pages?{pages:digits(pages)}:{})}};
 }
 if(kind==='crop'){
  const m={};
  for(const k of ['left','right','top','bottom']){
   const v=Number(digits(f[k]??0));
   if(!Number.isFinite(v)||v<0||v>600)return {error:'الهوامش بالنقاط من 0 إلى 600 (72 نقطة = إنج).'};
   m[k]=v;
  }
  if(!Object.values(m).some(v=>v>0))return {error:'حدّد هامش واحد على الأقل للقص.'};
  if(pages&&!PAGES.test(digits(pages)))return {error:'أرقام الصفحات غير صحيحة.'};
  return {op:'pdf_crop',args:{path,out,...m,...(pages?{pages:digits(pages)}:{})}};
 }
 if(kind==='merge'){
  const paths=[path,...(Array.isArray(f.paths)?f.paths:[]).map(x=>String(x).trim()).filter(Boolean)];
  if(paths.length<2||paths.length>50||paths.some(x=>!/\.pdf$/iu.test(x)||x.length>400))return {error:'للدمج: ملفين PDF أو أكثر (كل ملف بسطر).'};
  if(paths.some(x=>x.toLowerCase()===out.toLowerCase()))return {error:'الناتج لازم يكون ملف جديد.'};
  return {op:'pdf_merge',args:{paths,out}};
 }
 return {error:'عملية غير معروفة.'};
}
