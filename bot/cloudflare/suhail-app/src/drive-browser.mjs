import {DRIVE_SCOPE,searchDrive,fetchDriveFile,driveLink,importPlan} from './drive-core.mjs';
const $=id=>document.getElementById(id);
const message={
 DRIVE_TOKEN_EXPIRED:'انتهت صلاحية دخول Google. اضغط اتصال مرة ثانية.',
 DRIVE_ACCESS_DENIED:'حساب Google رفض الوصول. تحقق من السماح بقراءة الملفات.',
 GOOGLE_DRIVE_NOT_CONFIGURED:'الربط غير مفعّل بعد. يحتاج معرّف OAuth لتطبيق ويب من Google Cloud.',
 LARGE_DRIVE_FILE:'الملف أكبر من 25MB؛ افتحه على Drive ونزّله من هناك، ثم ارفعه لسُهيل (يدعم 150MB).',
 EMPTY_OR_LARGE_DRIVE_FILE:'الملف فارغ أو أكبر من حد الاستيراد السريع.',
 FILE_CHANGED_REFRESH_SEARCH:'الملف تغيّر على Google Drive؛ أعد البحث قبل الاستيراد.',
 FORMAT_NOT_SUPPORTED:'هاي الصيغة تگدر تفتحها في Drive، لكن ما نكدر نستوردها مباشرة.',
 FOLDER_NOT_IMPORTABLE:'افتح المجلد من Drive؛ الاستيراد للملفات فقط.'
};
function errorText(e){return message[e?.message]||'تعذّر الاتصال بـGoogle Drive. حاول مرة ثانية أو افتح Drive مباشرة.';}
function formatSize(bytes){return bytes===null?'الحجم غير متوفر':bytes<1048576?Math.round(bytes/1024)+' KB':(bytes/1048576).toFixed(1)+' MB';}
export function mountDriveBrowser({onImport}){
 if(typeof onImport!=='function')throw new Error('IMPORT_CALLBACK_REQUIRED');
 const panel=$('drivePanel');if(!panel)return;
 let token='',tokenExpires=0,client=null,waiting=false,more='',requestSeq=0,importing=false;
 const cache=new Map();
 function status(s,isBad=false){const el=$('driveStatus');el.textContent=s;el.classList.toggle('bad',isBad);}
 function connected(){return !!token&&Date.now()<tokenExpires-60000;}
 function paintState(){
  const ok=connected();
  $('driveConnect').textContent=ok?'إعادة الاتصال':'ربط حساب Google';
  $('driveDisconnect').hidden=!token;
  $('driveSearch').disabled=!ok||waiting;
  $('driveQuery').disabled=!ok||waiting;
  $('driveFilter').disabled=!ok||waiting;
  $('driveMore').disabled=!ok||waiting||!more;
 }
 function clear(){
  requestSeq++;token='';tokenExpires=0;cache.clear();more='';
  $('driveResults').replaceChildren();paintState();
 }
 async function search(append=false){
  if(!connected()){clear();status('انتهى الاتصال. اضغط ربط Google مرة ثانية.',true);return;}
  if(waiting||importing)return;
  const term=$('driveQuery').value.trim(),filter=$('driveFilter').value;
  if(term.length>100){status('اكتب 100 حرف أو أقل للبحث.',true);return;}
  const page=append?more:'';
  if(append&&!page)return;
  waiting=true;const seq=++requestSeq;paintState();
  status(append?'جارٍ جلب ملفات إضافية…':'أبحث بأسماء الملفات وبياناتها فقط — بدون AI أو قراءة المحتوى.');
  try{
   const key=JSON.stringify([term,filter,page]);
   let result=cache.get(key);
   if(!result||Date.now()-result.at>45000){
    const res=await searchDrive({term,filter,pageToken:page,token});
    result={...res,at:Date.now()};cache.set(key,result);
    if(cache.size>12)cache.delete(cache.keys().next().value);
   }
   if(seq!==requestSeq)return;
   if(!append){$('driveResults').replaceChildren();}
   more=result.nextPageToken;
   render(result.files);
   status(result.files.length?`ظهر ${result.files.length} ملف بهذه الصفحة. افتحه أو أضفه لوارد سُهيل.`:'ما لكيت ملفات مطابقة. جرّب جزءاً من الاسم.');
  }catch(e){
   if(e.message==='DRIVE_TOKEN_EXPIRED')clear();
   status(errorText(e),true);
  }finally{waiting=false;paintState();}
 }
 function render(files){
  const target=$('driveResults');
  for(const item of files){
   const li=document.createElement('li');li.className='drive-item';
   const left=document.createElement('div');left.className='drive-item-info';
   const name=document.createElement('strong');name.textContent=item.name;
   const meta=document.createElement('small');
   const when=item.modifiedTime&&!Number.isNaN(Date.parse(item.modifiedTime))?new Date(item.modifiedTime).toLocaleDateString('ar-IQ'):'التاريخ غير متوفر';
   meta.textContent=`${formatSize(item.size)} · آخر تعديل: ${when}`;
   left.append(name,meta);
   const actions=document.createElement('div');actions.className='drive-actions';
   const a=document.createElement('a');a.href=driveLink(item);a.target='_blank';a.rel='noopener noreferrer';a.textContent='فتح في Drive';
   actions.append(a);
   let canImport=true;
   try{importPlan(item);}catch{canImport=false;}
   if(canImport){
    const b=document.createElement('button');b.type='button';b.textContent='أضف لوارد سُهيل';
    b.addEventListener('click',()=>void importFile(item,'inbox',b));
    actions.append(b);
    if(/\.(docx?|pdf)$/i.test(item.name)||item.mimeType==='application/vnd.google-apps.document'){
     const edit=document.createElement('button');edit.type='button';edit.textContent='اختاره كأصل للتعديل';
     edit.addEventListener('click',()=>void importFile(item,'original',edit));
     actions.append(edit);
    }
   }
   li.append(left,actions);target.append(li);
  }
 }
 async function importFile(item,mode,button){
  if(importing||!connected())return;
  importing=true;button.disabled=true;
  status(`جارٍ استيراد ${item.name} من Google Drive إلى هذه الصفحة فقط…`);
  try{
   const file=await fetchDriveFile(item,token);
   await onImport(file,mode);
   status(`صار الملف «${file.name}» جاهزاً داخل سُهيل. ما انرسل إلى الشركة ولا للطابعة بعد.`);
  }catch(e){
   if(e.message==='DRIVE_TOKEN_EXPIRED')clear();
   status(errorText(e),true);
  }finally{importing=false;button.disabled=false;paintState();}
 }
 async function init(){
  try{
   const res=await fetch('/api/aqsa/v1/suhail/drive/config',{credentials:'same-origin',cache:'no-store'});
   const config=await res.json();
   if(res.status===401){status('سجّل دخول بسُهيل حتى تستخدم Drive.',true);return;}
   if(!res.ok)throw Error('CONFIG_ERROR');
   if(!config.enabled){status(message[config.reason]||message.GOOGLE_DRIVE_NOT_CONFIGURED,true);return;}
   if(!/^\d{5,30}-[a-z0-9-]{8,100}\.apps\.googleusercontent\.com$/.test(config.client_id))throw Error('CONFIG_ERROR');
   $('driveConnect').disabled=false;
   status('اربط حسابك مرة واحدة بهذه الجلسة. البحث مباشر في Google، بلا استهلاك توكنات AI.');
   $('driveConnect').addEventListener('click',()=>{
    if(!window.google?.accounts?.oauth2){status('مكتبة Google بعدها ما تحمّلت؛ تحقق من الإنترنت وجرّب مرة ثانية.',true);return;}
    if(!client){
     client=window.google.accounts.oauth2.initTokenClient({
      client_id:config.client_id,scope:DRIVE_SCOPE,
      callback:reply=>{
       if(reply?.error||!reply?.access_token){status('Google ما أعطى صلاحية. جرّب الاتصال أو تحقق من إعداد OAuth.',true);return;}
       token=reply.access_token;tokenExpires=Date.now()+Math.max(0,Number(reply.expires_in)||0)*1000;
       cache.clear();more='';paintState();void search(false);
      },
      error_callback:()=>status('تعذر فتح نافذة Google. اسمح بالنوافذ المنبثقة أو جرّب متصفح آخر.',true)
     });
    }
    // Direct click required for Google's popup; no background access or stored refresh token.
    client.requestAccessToken({prompt:'consent'});
   });
   $('driveDisconnect').addEventListener('click',()=>{
    if(token&&window.google?.accounts?.oauth2)window.google.accounts.oauth2.revoke(token,()=>{});
    clear();status('فصلنا Google عن هذه الصفحة ومسحنا نتائج البحث المؤقتة.');
   });
   $('driveSearch').addEventListener('click',()=>void search(false));
   $('driveMore').addEventListener('click',()=>void search(true));
   $('driveQuery').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();void search(false);}});
   $('driveFilter').addEventListener('change',()=>{more='';});
  }catch{status('ما گدرت أقرأ إعداد Google Drive من الخادم. جرّب بعد تسجيل الدخول.',true);}
 }
 $('driveConnect').disabled=true;$('driveMore').disabled=true;paintState();void init();
 window.addEventListener('pagehide',()=>{token='';tokenExpires=0;cache.clear();});
}
