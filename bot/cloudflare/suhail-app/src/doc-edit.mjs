// Phase 3 page: open a Word letter on the office laptop, preview it, edit paragraph by paragraph or by sentence,
// review before/after, save as a NEW version, step back to the previous one. Nothing is printed here.
// Every laptop call goes through the fixed `office` op (doc_* / pdf_*) of AQSA LIVE; this file never builds a free command.
import {parseEditCommand,errorText,opForCellEdit,pdfToolRequest,splitPath} from './doc-edit-core.mjs';
import {hasCap} from './caps.mjs';
const $=id=>document.getElementById(id);
const pin=$('officePin'),statusBox=$('status');
// وضع لابتوب حارث: الصفحة يقدّمها doc_edit_local.py على 127.0.0.1 والأوامر تنفّذ بنفس الجهاز
const LOCAL=document.querySelector('meta[name="aqsa-local"]')?.content||'';
let authenticated=false,busy=false;
const S={path:'',sha:'',version:0,paras:[],next:null,boq:null,selected:null,pending:null,dir:'',pdfUrl:null};

function say(msg,bad=false){statusBox.textContent=msg;statusBox.classList.toggle('bad',bad);}
function el(tag,props={},...kids){
 const n=document.createElement(tag);
 for(const [k,v] of Object.entries(props)){if(k==='class')n.className=v;else if(k==='text')n.textContent=v;else n.setAttribute(k,v);}
 n.append(...kids);return n;
}
const wait=ms=>new Promise(r=>setTimeout(r,ms));

async function sessionCheck(){
 if(LOCAL){
  authenticated=true;
  const box=document.querySelector('.connector');if(box)box.style.display='none';
  const intro=document.querySelector('.intro p');if(intro)intro.textContent='الكتاب يبقى على هذا اللابتوب. كل تعديل نسخة جديدة والأصل ما ينمس، والترويسة والتذييل ومربع الإيميل يبقون مثل ما هم. التعديل ما يطبع شي.';
  $('sessionNotice').textContent='✓ وضع لابتوب حارث: الكتب تتعدّل على هذا الجهاز مباشرة، بدون إنترنت.';
  return;
 }
 try{
  const r=await fetch('/api/aqsa/v1/session',{credentials:'same-origin',cache:'no-store'});
  if(!r.ok)throw Error('SESSION_REQUIRED');
  const d=await r.json();
  if(!hasCap(d,'op.documents.edit')||!d?.company_id)throw Error('SESSION_REQUIRED');
  authenticated=true;$('sessionNotice').textContent='✓ جلسة موثقة. تعديل الكتب يحتاج رمز المكتب أيضاً.';
 }catch{
  authenticated=false;$('sessionNotice').replaceChildren(el('span',{text:'تعديل الكتب لحارث بس: سجّل دخول سُهيل. '}),el('a',{href:'/suhail-app/login.html',class:'tap-link',text:'تسجيل الدخول'}));
 }
}

async function officeApi(path,options={}){
 const secret=pin.value.trim();
 if(!secret)throw Error('أدخل رمز المكتب أولاً.');
 const r=await fetch(path,{...options,credentials:'same-origin',cache:'no-store',headers:{...options.headers,'X-Office-Pin':secret}});
 let json;try{json=await r.json();}catch{}
 if(!r.ok||json?.ok===false)throw Object.assign(new Error(r.status===401||r.status===403?'رمز المكتب غير صحيح أو الصلاحية مرفوضة.':
  r.status===429?'المحاولات كثيرة؛ جرّب بعد انتهاء الحظر.':(json?.error||`تعذر الطلب (HTTP ${r.status}).`)),{status:r.status});
 return json;
}
// one laptop command: queue, then poll the job until the laptop answers
async function laptop(op,args){
 if(!authenticated)throw Error('SESSION_REQUIRED');
 if(LOCAL){
  const r=await fetch('/local/pc',{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json','X-Local-Token':LOCAL},body:JSON.stringify({op,args})});
  let json;try{json=await r.json();}catch{}
  if(!r.ok||!json?.ok)throw Error(json?.error||`تعذر الطلب (HTTP ${r.status}).`);
  return json.data;
 }
 // الكتب تتعدّل على لابتوب حارث (المصنع)، مو لابتوب المكتب (الطباعة بس)
 const sent=await officeApi('/office/pc',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({op,args,target:'factory'})});
 if(sent.awaiting_approval)throw Error('الأمر هذا يحتاج موافقتك بالتلغرام.');
 if(!sent.id)throw Error('ما انسجل الطلب.');
 for(let i=0;i<150;i++){
  await wait(i<4?900:2000);
  const a=await officeApi('/office/pc?id='+encodeURIComponent(sent.id));
  if(a.pending){if(i>8)say('بعدنا ننتظر لابتوب حارث…');continue;}
  if(a.ok===false)throw Error(a.error||'فشل الأمر');
  return a.data??a;
 }
 throw Error('لابتوب حارث ما رد. تأكد إنه شغّال ومتصل وبرنامج المصنع يشتغل.');
}
const office=(op,args)=>laptop('office',{op,...args});
async function guarded(fn,label){
 if(busy)return;busy=true;document.body.setAttribute('aria-busy','true');
 try{await fn();}catch(e){say(`${label?label+': ':''}${errorText(e)}`,true);}
 finally{busy=false;document.body.removeAttribute('aria-busy');}
}

// ---- 1. browse and open --------------------------------------------------------------------------------------
async function browse(path){
 const list=$('browseList');
 if(!path){
  const r=await laptop('roots',{});
  list.replaceChildren(...(r.roots||[]).map(p=>folderItem(String(p),String(p))));
  $('browseUp').disabled=true;return;
 }
 const r=await laptop('ls',{path});
 S.dir=r.path||path;$('pathBox').value=S.dir;$('browseUp').disabled=false;
 const items=(r.items||[]).filter(i=>i.dir||/\.docx$/iu.test(i.name)).sort((a,b)=>Number(b.dir)-Number(a.dir)||String(a.name).localeCompare(String(b.name),'ar'));
 const sep=S.dir.includes('/')&&!S.dir.includes('\\')?'/':'\\';
 list.replaceChildren(...items.map(i=>i.dir?folderItem('📁 '+i.name,S.dir.replace(/[\\/]$/u,'')+sep+i.name):fileItem(i,S.dir.replace(/[\\/]$/u,'')+sep+i.name)));
 if(!items.length)list.replaceChildren(el('li',{text:'ماكو مجلدات ولا ملفات Word هنا.'}));
}
const folderItem=(label,path)=>{const li=el('li',{class:'dir',text:label});li.addEventListener('click',()=>void guarded(()=>browse(path)));return li;};
const fileItem=(i,path)=>{const li=el('li',{text:`📄 ${i.name} — ${(Number(i.size)/1024).toFixed(0)} KB — ${i.modified||''}`});li.addEventListener('click',()=>{$('pathBox').value=path;void guarded(()=>openDoc(path));});return li;};

// ---- 2. open and list paragraphs -----------------------------------------------------------------------------
async function openDoc(path){
 path=(path||$('pathBox').value).trim();
 if(!/\.docx$/iu.test(path))throw Error('اختار ملف Word بصيغة .docx');
 say('أفتح الكتاب على اللابتوب…');
 const d=await office('doc_paras',{path,max:400});
 Object.assign(S,{path,sha:d.sha256,paras:d.paragraphs,next:d.truncated?d.next:null,boq:d.boq,selected:null,pending:null});
 const v=await office('doc_versions',{path});
 S.version=v.current;S.dir=v.dir;S.file=v.file;S.versions=v.versions;
 paint(d);cancelProposal();
 say(`انفتح الكتاب (نسخة ${S.version}). اضغط فقرة أو اكتب جملة تعديل.`);
}
function paint(d){
 $('editor').hidden=false;
 $('docTitle').textContent=splitPath(S.path).name;
 $('docMeta').textContent=`النسخة ${S.version} · بصمة ${S.sha.slice(0,12)} · ${S.paras.length} فقرة${S.next!==null?' (وفيه أكثر)':''}`;
 const prot=(d?.protected??S.protected??[]);S.protected=prot;
 $('protectedNote').textContent=prot.length?`محمي ما ينمس: ${prot.map(p=>p.text).join(' | ').slice(0,220)}`:'ماكو ترويسة أو تذييل نصي.';
 const b=S.boq?.tables||[];
 $('boqNote').hidden=!b.length;
 $('boqNote').textContent=b.length?`جدول كميات: ${b.map(t=>`${t.rows} بنود، المجموع ${t.grand.toLocaleString('en-US')} ${t.consistent?'(مطابق)':'(فيه تناقض)'}`).join(' · ')}. غيّر سعر البند أو كميته والمجاميع والتفقيط تنحسب لحالها.`:'';
 $('revertDoc').disabled=S.version<1;
 const ol=$('paraList');ol.replaceChildren(...S.paras.map(p=>{
  const b2=el('button',{type:'button','aria-current':String(S.selected===p.id)},el('span',{class:'pid',text:p.id}),document.createTextNode(p.text));
  b2.addEventListener('click',()=>select(p.id));
  return el('li',{class:(p.kind==='cell'?'cell ':'')+(p.locked?'lock':'')},b2);
 }));
 $('moreParas').hidden=S.next===null;
 $('versionList').replaceChildren(...(S.versions||[]).slice().reverse().map(v=>el('li',{text:`نسخة ${v.n} — ${v.note||''} — ${(v.at||'').replace('T',' ').replace('Z','')} — ${v.sha256.slice(0,10)}${v.n===S.version?' ◀ الحالية':''}`})));
}
function select(id){
 const p=S.paras.find(x=>x.id===id);if(!p)return;
 S.selected=id;$('paraEditor').value=p.text;$('paraEditor').disabled=false;
 $('paraLabel').textContent=`فقرة ${id}${p.cut?' (النص مقصوص بالعرض؛ ما تنعدّل كاملة، استعمل استبدال كلمة)':''}`;
 $('paraReplace').disabled=!!p.cut;$('paraDelete').disabled=!!p.locked||!!p.cut;
 for(const b of $('paraList').querySelectorAll('button'))b.setAttribute('aria-current',String(b.firstChild.textContent===id));
}

// ---- 3. proposals: dry run first, then confirm ---------------------------------------------------------------
function cancelProposal(){S.pending=null;$('proposal').hidden=true;$('proposalChanges').replaceChildren();}
async function propose(ops,sayText){
 say('أحضّر التعديل وأقارن قبل/بعد…');
 const r=await office('doc_edit',{path:S.path,ops,dry:true});
 if(r.sha256!==S.sha)throw Error('VERSION_CONFLICT');
 S.pending={ops,request:crypto.randomUUID(),sha:r.sha256,changes:r.changes};
 $('proposalSay').textContent=sayText||'تعديل مقترح';
 $('proposalChanges').replaceChildren(...r.changes.map(c=>el('li',{},
  el('span',{class:'tag',text:`${c.id} · ${c.op}`}),el('div',{class:'old',text:c.before||'(فارغ)'}),el('div',{class:'new',text:c.after||'(محذوف)'}))));
 const g=(r.boq?.tables||[])[0];
 $('proposalBoq').textContent=g?`جدول الكميات بعد التعديل: المجموع ${g.grand.toLocaleString('en-US')} ${g.consistent?'— مطابق':'— فيه تناقض'}`:'';
 $('proposal').hidden=false;$('proposal').scrollIntoView?.({block:'nearest'});
 say(`${r.changes.length} تغيير. راجع قبل/بعد وبعدين اعتمد (الأصل ما يتغيّر).`);
}
async function apply(){
 const p=S.pending;if(!p)return;
 say('أحفظ نسخة جديدة…');
 // the same request id on a retry returns the same version, so a flaky connection cannot make two copies
 const r=await office('doc_edit',{path:S.path,ops:p.ops,expect:S.sha,request:p.request,note:$('proposalSay').textContent.slice(0,100)});
 cancelProposal();
 await openDoc(S.path);
 invalidatePreview();
 say(`انحفظت نسخة ${r.version}${r.repeated?' (نفس الطلب انحفظ قبل)':''}. الأصل ما تغيّر.`);
}
function invalidatePreview(){
 if(S.pdfUrl){URL.revokeObjectURL(S.pdfUrl);S.pdfUrl=null;}
 $('previewFrame').hidden=true;$('previewFrame').removeAttribute('src');$('previewOpen').hidden=true;$('previewInfo').textContent='النسخة تغيّرت: حوّل PDF جديد للمعاينة.';
}
async function revert(){
 if(S.version<1)return;
 if(!confirm(`ترجع للنسخة ${S.version-1}؟ تنعمل نسخة جديدة بمحتواها، وما ينمسح شي (تكدر تتراجع).`))return;
 say('أرجّع النسخة السابقة…');
 const r=await office('doc_revert',{path:S.path,expect:S.sha,request:crypto.randomUUID()});
 await openDoc(S.path);invalidatePreview();
 say(`انعملت نسخة ${r.version} بمحتوى النسخة السابقة.`);
}

// ---- 4. preview and download ---------------------------------------------------------------------------------
function b64Blob(b64,type){
 const bin=atob(b64),u=new Uint8Array(bin.length);
 for(let i=0;i<bin.length;i++)u[i]=bin.charCodeAt(i);
 return new Blob([u],{type});
}
async function preview(){
 say('اللابتوب يحوّل الكتاب لـ PDF…');
 const r=await office('doc_preview',{path:S.path});
 const f=await laptop('get',{path:r.pdf});
 if(!f.b64)throw Error('PDF_TRANSFER_FAILED');
 if(S.pdfUrl)URL.revokeObjectURL(S.pdfUrl);
 S.pdfUrl=URL.createObjectURL(b64Blob(f.b64,'application/pdf'));
 $('previewFrame').src=S.pdfUrl;$('previewFrame').hidden=false;
 $('previewOpen').href=S.pdfUrl;$('previewOpen').hidden=false;
 $('previewInfo').textContent=`${r.pages} صفحة · ${r.engine} · نسخة ${r.version}. إذا المتصفح ما يعرض PDF بالإطار افتحه بتبويب.`;
 say('المعاينة جاهزة.');
}
async function download(){
 const f=await laptop('get',{path:S.file||S.path});
 const a=el('a',{href:URL.createObjectURL(b64Blob(f.b64,'application/vnd.openxmlformats-officedocument.wordprocessingml.document')),download:f.name||'document.docx'});
 document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),4000);
}

// ---- 5. received PDFs ----------------------------------------------------------------------------------------
function pdfFields(){
 const kind=$('pdfKind').value;
 for(const l of document.querySelectorAll('.pdf-grid [data-for]'))l.hidden=!l.dataset.for.split(' ').includes(kind);
}
async function pdfRun(){
 const kind=$('pdfKind').value;
 const req=pdfToolRequest(kind,{path:$('pdfPath').value,out:$('pdfOut').value,pages:$('pdfPages').value,angle:$('pdfAngle').value,
  left:$('pdfLeft').value,right:$('pdfRight').value,top:$('pdfTop').value,bottom:$('pdfBottom').value,paths:$('pdfMore').value.split('\n')});
 if(req.error){say(req.error,true);return;}
 say('اللابتوب يعدّل الـ PDF…');
 const r=await office(req.op,req.args);
 const box=$('pdfResult');box.hidden=false;box.textContent=`تم. الناتج: ${r.out} (${r.pages??r.rotated??r.cropped??''})`;
 say('انحفظ ملف PDF جديد. الأصل ما تغيّر.');
}

// ---- wiring --------------------------------------------------------------------------------------------------
$('browseGo').addEventListener('click',()=>void guarded(()=>browse($('pathBox').value.trim())));
$('browseUp').addEventListener('click',()=>{const {dir}=splitPath(S.dir.replace(/[\\/]$/u,''));void guarded(()=>browse(dir));});
$('openDoc').addEventListener('click',()=>void guarded(()=>openDoc()));
$('refreshDoc').addEventListener('click',()=>void guarded(()=>openDoc(S.path)));
$('moreParas').addEventListener('click',()=>void guarded(async()=>{
 const d=await office('doc_paras',{path:S.path,start:S.next,max:400});
 S.paras=S.paras.concat(d.paragraphs);S.next=d.truncated?d.next:null;paint(d);
}));
$('paraReplace').addEventListener('click',()=>void guarded(async()=>{
 const p=S.paras.find(x=>x.id===S.selected);if(!p)return;
 const text=$('paraEditor').value;if(text===p.text){say('ماكو تغيير بالنص.',true);return;}
 const r=opForCellEdit(p.id,p.text,text,S.boq);
 if(r.error)throw Error(r.error);
 await propose([r.op],r.op.op==='reprice'?'سعر أو كمية بجدول الكميات (المجاميع تنحسب لحالها)':`تعديل الفقرة ${p.id}`);
}));
$('paraDelete').addEventListener('click',()=>void guarded(async()=>{
 const p=S.paras.find(x=>x.id===S.selected);if(!p)return;
 await propose([{op:'delete_paragraph',id:p.id,expect:p.text}],`حذف الفقرة ${p.id}`);
}));
$('sentenceGo').addEventListener('click',()=>void guarded(async()=>{
 const text=$('sentence').value;
 const r=parseEditCommand(text,{boq:S.boq});
 if(!r){say('ما فهمت الجملة. أمثلة: «غيّر التاريخ لـ 30/10»، «احذف كلمة المذكورة»، «غيّر سعر البند 2 الى 13000»، أو اضغط فقرة وعدّلها.',true);return;}
 if(r.kind==='ask'){say(r.say,true);return;}
 await propose(r.ops,r.say);
}));
$('sentence').addEventListener('keydown',e=>{if(e.key==='Enter')$('sentenceGo').click();});
$('applyEdit').addEventListener('click',()=>void guarded(apply,'ما انحفظ'));
$('cancelEdit').addEventListener('click',()=>{cancelProposal();say('انلغى التعديل. ما انحفظ شي.');});
$('revertDoc').addEventListener('click',()=>void guarded(revert));
$('previewBtn').addEventListener('click',()=>void guarded(preview));
$('downloadDoc').addEventListener('click',()=>void guarded(download));
$('pdfKind').addEventListener('change',pdfFields);
$('pdfGo').addEventListener('click',()=>void guarded(pdfRun));
$('forgetPin').addEventListener('click',()=>{pin.value='';say('تم مسح الرمز من الصفحة.');});
window.addEventListener('pagehide',()=>{pin.value='';if(S.pdfUrl)URL.revokeObjectURL(S.pdfUrl);});
pdfFields();
void sessionCheck();
