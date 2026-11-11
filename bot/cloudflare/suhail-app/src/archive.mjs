// صفحة الأرشيف: مجلدات الدرايف بنفس ترتيبها، فتح الملف، والطباعة بعد التأكيد.
import {fileIcon,fileKind,imageType,archiveError,docxParagraphs,zipEntry,driveLink,shareText,whatsappUrl,telegramUrl,printStateText,printJobState} from './archive-core.mjs';
import {hasCap} from './caps.mjs';

const $=id=>document.getElementById(id);
const API='/api/aqsa/v1/archive/';
let csrf='',current='',shown=null,objectUrl='',seq=0,sharable=null;
const node=(tag,className,text)=>{const e=document.createElement(tag);if(className)e.className=className;if(text!==undefined)e.textContent=text;return e;};
const status=(text,bad=false)=>{$('status').textContent=text;$('status').classList.toggle('bad',bad);};

async function get(path){
 const r=await fetch(API+path,{credentials:'same-origin',cache:'no-store'});
 if(r.status===401){location.replace('/suhail-app/login.html');throw new Error('login');}
 const data=await r.json().catch(()=>({}));
 if(!r.ok)throw new Error(data.error||'x');
 return data;
}
function row(icon,name,sub,onOpen){
 const b=node('button','item');b.type='button';
 b.append(node('span','ico',icon));
 const t=node('span','txt');t.append(node('b','',name));if(sub)t.append(node('small','',sub));
 b.append(t);b.addEventListener('click',onOpen);
 return b;
}
function paintTrail(trail){
 const nav=$('trail');nav.replaceChildren();
 trail.forEach((step,i)=>{
  if(i)nav.append(node('span','sep','‹'));
  const b=node('button','',step.name);b.type='button';b.disabled=i===trail.length-1;
  b.addEventListener('click',()=>void open(step.id));nav.append(b);
 });
}
async function open(folder=''){
 const mine=++seq;status('دا يفتح…');$('items').replaceChildren();
 try{
  const data=await get('list'+(folder?'?folder='+encodeURIComponent(folder):''));
  if(mine!==seq)return;
  current=data.folder;paintTrail(data.trail);
  const list=$('items');
  for(const f of data.folders)list.append(row('📁',f.name,'',()=>void open(f.id)));
  for(const f of data.files)list.append(row(fileIcon(f.name),f.name,'',()=>void view({...f,folder:current})));
  if(!data.folders.length&&!data.files.length)list.append(node('p','empty','هذا المجلد فارغ.'));
  status(data.truncated?'يظهر أول 200 ملف بهذا المجلد.':`${data.folders.length} مجلد · ${data.files.length} ملف`);
 }catch(e){if(e.message!=='login'&&mine===seq)status(archiveError(e.message),true);}
}
async function search(term){
 const mine=++seq;status('دا يدوّر…');$('items').replaceChildren();$('trail').replaceChildren(node('span','','نتائج البحث'));
 try{
  const data=await get('search?q='+encodeURIComponent(term));
  if(mine!==seq)return;
  for(const f of data.files)$('items').append(row(fileIcon(f.name),f.name,f.folder_name,()=>void view(f)));
  if(!data.files.length)$('items').append(node('p','empty','ما لكيت شي بهذا الاسم.'));
  status(`${data.files.length} نتيجة`);
 }catch(e){if(e.message!=='login'&&mine===seq)status(archiveError(e.message),true);}
}
function clearView(){
 if(objectUrl)URL.revokeObjectURL(objectUrl);
 objectUrl='';$('viewBody').replaceChildren();$('download').hidden=true;$('newTab').hidden=true;
 $('shareWa').hidden=true;$('shareTg').hidden=true;$('shareFile').hidden=true;sharable=null;
}
// واتساب وتلغرام يشاركون رابط الملف بالدرايف (أمان: الملف ما ينرفع لأي مكان)، وزر «شارك الملف» يدز الملف نفسه إذا الجهاز يدعم.
function paintShare(file,name,blob){
 const link=driveLink(file.id),text=shareText(name,link);
 $('shareWa').href=whatsappUrl(text);$('shareWa').hidden=false;
 $('shareTg').href=telegramUrl(link,name);$('shareTg').hidden=false;
 const f=new File([blob],name,{type:blob.type||'application/octet-stream'});
 if(navigator.canShare&&navigator.canShare({files:[f]})){sharable=f;$('shareFile').hidden=false;}
}
async function shareFile(){
 if(!sharable)return;
 try{await navigator.share({files:[sharable],title:sharable.name});}
 catch(e){if(e.name!=='AbortError')$('printNote').textContent='ما گدرت أشارك الملف. استعمل زر واتساب أو تلغرام.';}
}
function closeView(){clearView();resetPrint();shown=null;$('viewer').hidden=true;}
const dataUrl=blob=>new Promise((ok,no)=>{const r=new FileReader();r.onload=()=>ok(r.result);r.onerror=no;r.readAsDataURL(blob);});
async function view(file){
 clearView();shown=file;$('viewer').hidden=false;$('viewName').textContent=file.name;$('printNote').textContent='';
 $('print').hidden=!(file.printable&&(file.folder||typeof file.folder_name==='string'));resetPrint();
 const body=$('viewBody');body.append(node('p','empty','دا يحمّل الملف…'));
 try{
  const r=await fetch(API+'file?id='+encodeURIComponent(file.id),{credentials:'same-origin',cache:'no-store'});
  if(r.status===401){location.replace('/suhail-app/login.html');return;}
  if(!r.ok){const d=await r.json().catch(()=>({}));throw new Error(d.error||'x');}
  const bytes=new Uint8Array(await r.arrayBuffer());
  if(shown!==file)return;
  const realName=decodeURIComponent(r.headers.get('x-archive-name')||file.name);
  const kind=fileKind(realName);
  const blob=new Blob([bytes],{type:kind==='pdf'?'application/pdf':'application/octet-stream'});
  objectUrl=URL.createObjectURL(blob);
  $('download').href=objectUrl;$('download').download=realName;$('download').hidden=false;
  paintShare(file,realName,blob);
  body.replaceChildren();
  if(kind==='pdf'){
   const frame=node('iframe');frame.src=objectUrl;frame.title=realName;body.append(frame);
   $('newTab').href=objectUrl;$('newTab').hidden=false;
  }else if(kind==='image'){
   const img=node('img');img.alt=realName;img.src=await dataUrl(new Blob([bytes],{type:imageType(realName)}));body.append(img);
  }else if(kind==='text'){
   body.append(node('pre','',new TextDecoder().decode(bytes)));
  }else if(kind==='docx'){
   const text=node('article','doc');
   for(const p of docxParagraphs(await zipEntry(bytes,'word/document.xml')))text.append(node('p','',p));
   body.append(node('small','hint','معاينة النص بس. الشكل الكامل يطلع بالتنزيل أو الطباعة.'),text);
  }else body.append(node('p','empty','هذا النوع ما تطلع معاينته هنا. نزّله أو اطبعه.'));
 }catch(e){if(shown===file){body.replaceChildren(node('p','empty bad',e.message==='NOT_ZIP'||e.message==='ENTRY_MISSING'?'ما گدرت أقرا هذا الملف. نزّله.':archiveError(e.message)));}}
}
async function watchPrint(job,name){
 for(let i=0;i<40;i++){
  await new Promise(r=>setTimeout(r,6000));
  const s=await get('print-status?job='+encodeURIComponent(job)).catch(()=>null);
  if(!s)continue;
  if(s.pending){$('printNote').textContent=printStateText(printJobState(s))+'…';continue;}
  // «انطبع» بس إذا ويندوز أكّد (spooler_done)؛ غيرها «انرسل للطابعة».
  $('printNote').textContent=s.ok?`${name}: ${printStateText(printJobState(s),s.print_detail)}.`:`ما وصل الأمر للطابعة: ${s.error||'خلل باللابتوب'}`;
  return;
 }
 $('printNote').textContent='اللابتوب ما رد بعد. لا تعيد الطباعة قبل ما تتأكد من الطابعة.';
}
// تأكيد بضغطتين بدل confirm(): نوافذ confirm تنحجب بكثير متصفحات موبايل والتطبيقات المثبّتة، فيبين الزر «ما يشتغل».
let armTimer=0;
function resetPrint(){clearTimeout(armTimer);armTimer=0;$('print').textContent='🖨️ اطبع';$('print').disabled=false;}
function armPrint(){
 $('print').textContent='✅ اضغط مرة ثانية للتأكيد';$('printNote').textContent=`تطبع «${shown.name}» على طابعة المكتب؟`;
 armTimer=setTimeout(()=>{resetPrint();$('printNote').textContent='';},7000);
}
async function print(){
 const file=shown;if(!file)return;
 if(!armTimer){armPrint();return;}
 resetPrint();$('print').disabled=true;$('printNote').textContent='دا يرسل الأمر…';
 try{
  const r=await fetch(API+'print',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json','x-aqsa-csrf':csrf},
   body:JSON.stringify({file:file.id,folder:file.folder||'',folder_name:file.folder_name})});
  if(r.status===401){location.replace('/suhail-app/login.html');return;}
  const d=await r.json().catch(()=>({}));
  if(!r.ok)throw new Error(d.error||'x');
  $('printNote').textContent=d.online?'انرسل الأمر للابتوب…':'اللابتوب مو متصل هسة. الأمر ينتظره.';
  await watchPrint(d.job,d.name);
 }catch(e){$('printNote').textContent=archiveError(e.message);}
 finally{$('print').disabled=false;}
}
async function start(){
 try{
  const r=await fetch('/api/aqsa/v1/session',{credentials:'same-origin',cache:'no-store'});
  if(r.status===401){location.replace('/suhail-app/login.html');return;}
  const session=await r.json();
  if(!hasCap(session,'op.archive')){status(archiveError('NOT_AUTHORIZED'),true);return;}
  csrf=session.csrf_token||'';
  await open();
 }catch{status(archiveError(''),true);}
}
$('searchForm').addEventListener('submit',e=>{e.preventDefault();const t=$('q').value.trim();if(t)void search(t);else void open(current);});
$('viewClose').addEventListener('click',closeView);
$('print').addEventListener('click',()=>void print());
$('shareFile').addEventListener('click',()=>void shareFile());
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('viewer').hidden)closeView();});
void start();
