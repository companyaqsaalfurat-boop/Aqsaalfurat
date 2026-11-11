// بحث واستيراد من أرشيف الدرايف عبر خادم سُهيل (باب Apps Script بحساب الشركة).
// ماكو OAuth ولا توكن Google بالمتصفح؛ الجلسة (كوكي) هي الصلاحية الوحيدة.
export const MAX_IMPORT_BYTES=50*1024*1024;
export const MAX_QUERY=100;
const ID=/^[\w-]{10,120}$/;
const SEARCH='/api/aqsa/v1/archive/drive-search';
const FILE='/api/aqsa/v1/archive/drive-file';
const MIME={pdf:'application/pdf',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
 doc:'application/msword',xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',xls:'application/vnd.ms-excel',
 txt:'text/plain',jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png'};
export const driveMessage={
 NOT_AUTHORIZED:'البحث بالأرشيف لحساب المالك فقط.',
 INVALID_FILE:'معرّف الملف غير صالح.',
 QUERY_TOO_LONG:'اكتب 100 حرف أو أقل للبحث.',
 FILE_TOO_BIG:'الملف أكبر من 50 ميغابايت؛ افتحه من الأرشيف.',
 FILE_UNAVAILABLE:'الملف غير متاح هسة.',
 ARCHIVE_UNAVAILABLE:'باب الدرايف ما رد. جرّب بعد شوي.',
 EMPTY_OR_LARGE_DRIVE_FILE:'الملف فارغ أو أكبر من الحد.',
 BAD_QUERY:'اكتب جزء من اسم الملف.',
 NETWORK:'تعذّر الاتصال بسُهيل.'
};
export function driveErrorText(e){return driveMessage[e?.message]||driveMessage.ARCHIVE_UNAVAILABLE;}
export function searchUrl(term){
 const q=String(term??'').trim();
 if(!q)throw new Error('BAD_QUERY');
 if(q.length>MAX_QUERY)throw new Error('QUERY_TOO_LONG');
 return SEARCH+'?q='+encodeURIComponent(q);
}
export function fileUrl(id){
 if(typeof id!=='string'||!ID.test(id))throw new Error('INVALID_FILE');
 return FILE+'?id='+encodeURIComponent(id);
}
async function failure(r){
 const body=await r.json().catch(()=>({}));
 return new Error(typeof body.error==='string'&&driveMessage[body.error]?body.error:'ARCHIVE_UNAVAILABLE');
}
export async function searchArchive(term,{fetchFn=fetch}={}){
 const r=await fetchFn(searchUrl(term),{credentials:'same-origin',cache:'no-store'}).catch(()=>{throw new Error('NETWORK');});
 if(!r.ok)throw await failure(r);
 const data=await r.json();
 return (Array.isArray(data.files)?data.files:[]).filter(f=>f&&ID.test(String(f.id))&&f.name)
  .map(f=>({id:String(f.id),name:String(f.name).slice(0,250),folder_name:String(f.folder_name||'')}));
}
export async function fetchArchiveFile(item,{fetchFn=fetch}={}){
 const r=await fetchFn(fileUrl(item?.id),{credentials:'same-origin',cache:'no-store'}).catch(()=>{throw new Error('NETWORK');});
 if(!r.ok)throw await failure(r);
 const data=await r.blob();
 if(!data.size||data.size>MAX_IMPORT_BYTES)throw new Error('EMPTY_OR_LARGE_DRIVE_FILE');
 let name=item.name;
 try{name=decodeURIComponent(r.headers.get('x-archive-name')||item.name);}catch{}
 const ext=(name.match(/\.(\w{2,5})$/)||[])[1]?.toLowerCase();
 let type=MIME[ext]||'';
 if(!type)try{type=decodeURIComponent(r.headers.get('x-archive-mime')||'');}catch{}
 return new File([data],name,{type:type||'application/octet-stream'});
}
export function mountDriveBrowser({onImport}){
 if(typeof onImport!=='function')throw new Error('IMPORT_CALLBACK_REQUIRED');
 const $=id=>document.getElementById(id),panel=$('drivePanel');
 if(!panel)return;
 let busy=false;
 const status=(s,bad=false)=>{const el=$('driveStatus');el.textContent=s;el.classList.toggle('bad',bad);};
 function render(files){
  const ul=$('driveResults');ul.replaceChildren();
  for(const item of files){
   const li=document.createElement('li');li.className='drive-item';
   const left=document.createElement('div');left.className='drive-item-info';
   const name=document.createElement('strong');name.textContent=item.name;
   const meta=document.createElement('small');meta.textContent='المجلد: '+(item.folder_name||'الأرشيف');
   left.append(name,meta);
   const actions=document.createElement('div');actions.className='drive-actions';
   const add=(label,mode)=>{
    const b=document.createElement('button');b.type='button';b.textContent=label;
    b.addEventListener('click',()=>void importFile(item,mode,b));actions.append(b);
   };
   add('أضف لوارد سُهيل','inbox');
   if(/\.(docx?|pdf)$/i.test(item.name))add('اختاره كأصل للتعديل','original');
   li.append(left,actions);ul.append(li);
  }
 }
 async function search(){
  if(busy)return;
  busy=true;$('driveSearch').disabled=true;status('أبحث بأسماء الملفات بالأرشيف — بدون AI.');
  try{
   const files=await searchArchive($('driveQuery').value);
   render(files);
   status(files.length?`ظهر ${files.length} ملف. أضفه لوارد سُهيل أو اختاره كأصل للتعديل.`:'ما لكيت ملفات مطابقة. جرّب جزءاً من الاسم.');
  }catch(e){status(driveErrorText(e),true);}
  finally{busy=false;$('driveSearch').disabled=false;}
 }
 async function importFile(item,mode,button){
  if(busy)return;
  busy=true;button.disabled=true;status(`جارٍ جلب ${item.name} من الأرشيف إلى هذه الصفحة فقط…`);
  try{
   const file=await fetchArchiveFile(item);
   await onImport(file,mode);
   status(`صار الملف «${file.name}» جاهزاً داخل سُهيل. ما انرسل للشركة ولا للطابعة بعد.`);
  }catch(e){status(driveErrorText(e),true);}
  finally{busy=false;button.disabled=false;}
 }
 $('driveSearch').addEventListener('click',()=>void search());
 $('driveQuery').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();void search();}});
}
