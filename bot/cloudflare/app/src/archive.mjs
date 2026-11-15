// الأرشيف بشكل التطبيق الجديد (V3-6b). نفس واجهة الخادم ونفس حماية الشاشة القديمة
// (suhail-app/archive.html تبقى مربوطة بالأسفل). كل النص textContent، ماكو HTML من الخادم.
import {driveLink,shareText,whatsappUrl,telegramUrl,printStateText,printJobState} from '/suhail-app/src/archive-core.mjs';
import {get,post,AuthRequired} from './http.mjs';
import {el,icon,loading,errorBox,offNote,confirmSheet,backBar} from './ui.mjs';
import {rowModel,canPrint,applyFilter,FILTER_LABELS,printBody,sentText,NO_ANSWER,failedText,errText} from './archive-model.mjs';

const API='/api/aqsa/v1/archive/';
const codeOf=e=>e?.code||e?.message||'';

export async function renderArchive(ctx){
 if(!ctx.can('op.archive'))return el('div',{class:'app'},el('div',{class:'title'},el('h1',{},'الأرشيف')),offNote('الأرشيف مو من صلاحية حسابك.'));
 let seq=0,rows=[],filter='all',folderId='',trail=[],note='';
 const input=el('input',{type:'search',inputmode:'search',enterkeyhint:'search',autocomplete:'off',placeholder:'دوّر… مثلاً: المرمر، كفالة، 2026','aria-label':'دوّر بالأرشيف'});
 const chips=el('div',{class:'filters',role:'group','aria-label':'نوع الملف'});
 const crumbs=el('div',{class:'filters',hidden:true});
 const list=el('div',{});
 const status=el('p',{class:'off',role:'status','aria-live':'polite'});

 const authLost=e=>{if(e instanceof AuthRequired||e?.name==='AuthRequired'){ctx.onAuthLost();return true;}return false;};
 const paintChips=()=>chips.replaceChildren(...FILTER_LABELS.map(([k,l])=>
  el('button',{type:'button',class:'chipbtn'+(k===filter?' on':''),'aria-pressed':String(k===filter),on:{click:()=>{filter=k;paintChips();paintRows();}}},l)));
 function paintRows(subfolders=[]){
  const shown=applyFilter(rows,filter);
  list.replaceChildren();
  if(subfolders.length)list.append(el('div',{class:'list mt14'},...subfolders.map(f=>
   el('button',{type:'button',class:'row rowbtn',on:{click:()=>void browse(f.id)}},icon('folder',28),el('div',{class:'txt'},el('div',{class:'t'},f.name)),icon('go',22,'go')))));
  if(!shown.length&&!subfolders.length){list.append(el('div',{class:'state'},el('b',{},'ماكو ملفات بهالاسم'),'جرّب كلمة ثانية أو أقل.'));return;}
  if(shown.length)list.append(el('div',{class:'list mt14'},...shown.map(r=>
   el('button',{type:'button',class:'row rowbtn',on:{click:()=>openSheet(r)}},
    el('span',{class:'fileicon '+r.badge.cls},r.badge.label),
    el('div',{class:'txt'},el('div',{class:'t'},r.name),r.sub?el('div',{class:'s'},r.sub):null),icon('go',22,'go')))));
 }
 function paintTrail(){
  crumbs.hidden=trail.length<2;
  crumbs.replaceChildren(...trail.map((s,i)=>el('button',{type:'button',class:'chipbtn'+(i===trail.length-1?' on':''),disabled:i===trail.length-1,on:{click:()=>void browse(s.id)}},s.name)));
 }
 const fail=(e,retry)=>{if(authLost(e))return;list.replaceChildren(errorBox(errText(codeOf(e)),retry));status.textContent='';};

 async function browse(folder=''){
  const mine=++seq;list.replaceChildren(loading(3));status.textContent='';
  try{
   const d=await get(API+'list'+(folder?'?folder='+encodeURIComponent(folder):''));
   if(mine!==seq)return;
   folderId=d.folder;trail=d.trail||[];paintTrail();
   rows=(d.files||[]).map(f=>rowModel(f,folderId));
   paintRows(d.folders||[]);
   status.textContent=d.truncated?'يظهر أول 200 ملف بهذا المجلد. دوّر بالاسم للباقي.':'';
  }catch(e){if(mine===seq)fail(e,()=>void browse(folder));}
 }
 async function search(term){
  const mine=++seq;list.replaceChildren(loading(3));status.textContent='';crumbs.hidden=true;
  try{
   const d=await get(API+'search?q='+encodeURIComponent(term));
   if(mine!==seq)return;
   rows=(d.files||[]).map(f=>rowModel(f));paintRows();
   status.textContent=rows.length>=20?'هذي أول 20 نتيجة. زيد كلمة للتضييق.':'';
  }catch(e){if(mine===seq)fail(e,()=>void search(term));}
 }
 let timer=0;
 const go=()=>{clearTimeout(timer);const t=input.value.trim();if(t)void search(t);else void browse(folderId);};
 input.addEventListener('input',()=>{clearTimeout(timer);timer=setTimeout(go,400);});
 input.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();go();}});

 function openSheet(file){
  const printNote=el('p',{class:'note',role:'status','aria-live':'polite',hidden:true});
  const say=t=>{printNote.hidden=!t;printNote.textContent=t;};
  const link=driveLink(file.id),text=shareText(file.name,link);
  const printBtn=canPrint(file,ctx.can)?el('button',{type:'button',class:'btn ghost big',on:{click:()=>doPrint()}},icon('print',22),' اطبع'):null;
  let printing=false;
  async function doPrint(){
   if(printing)return;
   const c=await confirmSheet({title:'تطبع هذا الملف؟',text:`«${file.name}» تروح لطابعة المكتب.`,okLabel:'اي، اطبع'});
   if(!c.ok||printing)return;
   printing=true;printBtn.disabled=true;say('دا يرسل الأمر…');
   try{
    const d=await post(API+'print',printBody(file));
    say(sentText(d));
    await watch(d.job,d.name||file.name);
   }catch(e){if(authLost(e))return;say(errText(codeOf(e)));}
   // ما نعيد الطباعة لحالنا أبداً؛ الزر يبقى مقفول بعد الإرسال لحد ما تفتح النافذة من جديد.
  }
  async function watch(job,name){
   for(let i=0;i<40;i++){
    await new Promise(r=>setTimeout(r,6000));
    const s=await get(API+'print-status?job='+encodeURIComponent(job)).catch(()=>null);
    if(!s)continue;
    if(s.pending){say(printStateText(printJobState(s))+'…');continue;}
    say(s.ok?`${name}: ${printStateText(printJobState(s),s.print_detail)}.`:failedText(s));return;
   }
   say(NO_ANSWER);
  }
  const sheet=el('div',{class:'sheet',role:'dialog','aria-modal':'true','aria-label':file.name},
   el('div',{class:'filehead'},el('span',{class:'fileicon '+file.badge.cls},file.badge.label),el('div',{class:'txt'},el('h2',{},file.name),file.sub?el('p',{},file.sub):null)),
   el('div',{class:'actions'},
    el('a',{class:'btn primary big',href:link,target:'_blank',rel:'noopener'},icon('go',22),' افتح'),
    el('div',{class:'actions two'},
     el('a',{class:'btn ghost big',href:whatsappUrl(text),target:'_blank',rel:'noopener'},'شارك واتساب'),
     el('a',{class:'btn ghost big',href:telegramUrl(link,file.name),target:'_blank',rel:'noopener'},'شارك تلغرام')),
    printBtn,printNote,
    el('button',{class:'btn ghost',type:'button',on:{click:()=>close()}},'سكّر')));
  const bg=el('div',{class:'sheet-bg',on:{click:e=>{if(e.target===bg)close();}}},sheet);
  const esc=e=>{if(e.key==='Escape')close();};
  function close(){bg.remove();document.removeEventListener('keydown',esc);}
  document.body.append(bg);document.addEventListener('keydown',esc);
 }

 paintChips();void browse();
 return el('div',{class:'app'},backBar(),
  el('div',{class:'title'},el('h1',{},'الأرشيف'),el('p',{},'كل ملفات الشركة بالدرايف')),
  el('div',{class:'search'},icon('search',24),input),chips,crumbs,list,status,
  offNote('الطباعة تروح للابتوب المكتب، وتگلك «انطبع» بس إذا ويندوز أكّد.'),
  el('p',{class:'mt14'},el('a',{class:'tap-link',href:'/suhail-app/archive.html'},'الأرشيف بالشاشة القديمة')));
}
