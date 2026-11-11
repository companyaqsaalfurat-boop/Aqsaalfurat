// حسابات الأرشيف بدون صفحة، حتى تنفحص لوحدها.
const KINDS={pdf:'pdf',jpg:'image',jpeg:'image',png:'image',gif:'image',webp:'image',txt:'text',csv:'text',docx:'docx',doc:'office',xls:'office',xlsx:'office',ppt:'office',pptx:'office'};
const ICONS={pdf:'📕',image:'🖼️',text:'📄',docx:'📘',office:'📗',other:'📎'};
const IMAGE_TYPES={jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',gif:'image/gif',webp:'image/webp'};
export const extension=name=>(String(name).match(/\.([^.]+)$/)?.[1]||'').toLowerCase();
export const fileKind=name=>KINDS[extension(name)]||'other';
export const fileIcon=name=>ICONS[fileKind(name)];
export const imageType=name=>IMAGE_TYPES[extension(name)]||'';

const ERRORS={NOT_AUTHORIZED:'الأرشيف لحارث بس.',FILE_TOO_BIG:'الملف أكبر من 50 ميغا، فما ينفتح هنا. تكدر تطبعه.',
 ARCHIVE_UNAVAILABLE:'باب الدرايف ما رد. جرّب بعد شوية.',FOLDER_NOT_FOUND:'هذا المجلد مو موجود بالأرشيف.',
 FILE_NOT_IN_FOLDER:'الملف مو بهذا المجلد. حدّث الصفحة.',NOT_PRINTABLE:'هذا النوع ما ينطبع.',PATH_TOO_LONG:'مسار الملف طويل هواية، ما يندز للطباعة. انقله لمجلد أقصر.',
 INVALID_PATH:'مسار الملف مو مقبول للطباعة.',INVALID_FILE:'الملف مو معروف. حدّث الصفحة وجرّب.',CSRF_VERIFICATION_REQUIRED:'انتهت الجلسة. حدّث الصفحة.',
 DEVICE_NOT_CONFIGURED:'لابتوب المكتب مو مربوط.',OP_DISABLED:'الطباعة مطفية بالإعدادات.',LIVE_DISABLED:'الخدمة مطفية.'};
/** رابط الملف بالدرايف (يفتح فقط لمن عنده صلاحية الدرايف). */
export const driveLink=id=>'https://drive.google.com/file/d/'+encodeURIComponent(id)+'/view';
/** نص المشاركة: اسم الملف + الرابط. */
export const shareText=(name,link)=>`${name}\n${link}`;
export const whatsappUrl=text=>'https://wa.me/?text='+encodeURIComponent(text);
export const telegramUrl=(link,text)=>'https://t.me/share/url?url='+encodeURIComponent(link)+'&text='+encodeURIComponent(text);
export const archiveError=code=>ERRORS[code]||'صار خلل. جرّب مرة ثانية.';

/** نص ملف Word من document.xml، بدون مكتبات. يرجّع فقرات. */
export function docxParagraphs(xml){
 const decode=s=>s.replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&apos;/g,"'").replace(/&amp;/g,'&');
 return [...String(xml).matchAll(/<w:p[ >][\s\S]*?<\/w:p>/g)]
  .map(p=>decode([...p[0].matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)].map(t=>t[1]).join('')).trim())
  .filter(Boolean);
}

/** يطلّع ملف واحد من zip (docx) باستعمال فك الضغط المدمج بالمتصفح. */
export async function zipEntry(bytes,wanted){
 const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 let end=-1;
 for(let i=bytes.length-22;i>=0&&i>=bytes.length-65557;i--)if(view.getUint32(i,true)===0x06054b50){end=i;break;}
 if(end<0)throw new Error('NOT_ZIP');
 let at=view.getUint32(end+16,true);
 const count=view.getUint16(end+10,true),decoder=new TextDecoder();
 for(let n=0;n<count;n++){
  if(view.getUint32(at,true)!==0x02014b50)break;
  const method=view.getUint16(at+10,true),size=view.getUint32(at+20,true),nameLength=view.getUint16(at+28,true);
  const extra=view.getUint16(at+30,true),note=view.getUint16(at+32,true),local=view.getUint32(at+42,true);
  const name=decoder.decode(bytes.subarray(at+46,at+46+nameLength));
  if(name===wanted){
   const start=local+30+view.getUint16(local+26,true)+view.getUint16(local+28,true);
   const data=bytes.subarray(start,start+size);
   if(method===0)return decoder.decode(data);
   const stream=new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
   return await new Response(stream).text();
  }
  at+=46+nameLength+extra+note;
 }
 throw new Error('ENTRY_MISSING');
}

// PRINT-STATES: نص صادق لكل حالة طباعة. «انطبع» بس إذا ويندوز أكّد خروج المهمة من الطابور (spooler_done).
// نفس قائمة PRINT_STATES بـ aqsa-executor/validation.mjs (اختبار يفحص التطابق).
export const PRINT_STATE_TEXT=Object.freeze({
 queued:'بالطابور، ينتظر اللابتوب',
 accepted:'اللابتوب استلم الأمر',
 sent_to_printer:'انرسل للطابعة. تأكد من خروج الورق',
 spooler_done:'انطبع ✓ (ويندوز أكّد خروج المهمة)',
 printer_error:'ما انطبع: '
});
/** حالة الطباعة ← نص عراقي. غياب الحالة (برنامج قديم) = «انرسل للطابعة». */
export function printStateText(state,detail){
 const s=Object.hasOwn(PRINT_STATE_TEXT,state)?state:'sent_to_printer';
 if(s!=='printer_error')return PRINT_STATE_TEXT[s];
 const why=String(detail??'').replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,120);
 return PRINT_STATE_TEXT.printer_error+(why||'خلل بالطابعة');
}
/** حالة مهمة الطباعة: المعلّقة ← queued (أو accepted إذا اللابتوب سحبها: running)، والمنتهية ← print_state من اللابتوب. */
export function printJobState(view){
 if(!view||view.pending)return view?.state==='running'?'accepted':'queued';
 return Object.hasOwn(PRINT_STATE_TEXT,view.print_state)?view.print_state:'sent_to_printer';
}
