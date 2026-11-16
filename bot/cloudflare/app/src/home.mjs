// الرئيسية: «شنو لازم أسوي هسة». كل قسم يگول الحقيقة: فيه شي، ماكو، أو مطفي وليش.
import {get,errorText,AuthRequired,HttpError} from './http.mjs';
import {createApi} from '/aqsa-live/src/api.mjs';
import {installCard} from './install.mjs';
import {el,icon,section,offNote,loading,errorBox,longDate,greeting,num,money,whenText,daysUntil,dateBox,themeButton,bellButton,clockEl,tenderRow,tone,confirmSheet,toast} from './ui.mjs';
import {post} from './http.mjs';

const VERDICT={enter:{cls:'ok',icon:'check',text:'الدراسة تگول: ندخل'},skip:{cls:'bad',icon:'x',text:'الدراسة تگول: ما ندخل'},
 unclear:{cls:'warn',icon:'warn',text:'الدراسة: مو واضح'}};
const REASON={flag_off:'هالقسم مطفي حالياً.',source_unavailable:'ما گدرنا نجيب هالمعلومات هسة. جرّب بعد شوية.',
 not_permitted:null,telegram_only:'موافقة الطباعة تبقى من التلغرام («✅ اطبعه»).'};

function header(ctx){
 const who=ctx.role==='owner'?'حارث':'أستاذ حسين';
 return el('header',{class:'appbar home'},
  el('div',{class:'appbar-in'},el('div',{class:'brand'},el('div',{class:'logo'},el('img',{src:'/suhail-app/icon-192.png',alt:''})),'أقصى الفرات'),
   bellButton(),themeButton(),el('a',{class:'ab-btn',href:'#/account','aria-label':'حسابي'},ctx.role==='owner'?'ح':'م')),
  el('div',{class:'hello'},el('div',{},el('h1',{},greeting()+'، '+who),el('div',{class:'date'},longDate())),clockEl()));
}
/** أربع بطاقات: شنو ينتظرني، قرارات، تنغلق بأسبوع، جديد يناسبنا. «—» إذا القسم مطفي. */
function stats(data,s){
 const av=x=>x&&x.available!==false;
 const week=av(s.upcoming)?(s.upcoming.items||[]).filter(u=>{const d=Number.isFinite(u.days_left)?u.days_left:daysUntil(u.date);return d!==null&&d>=0&&d<=7;}).length:null;
 const tile=(cls,n,label)=>el('div',{class:'stat '+cls},el('b',{},n===null?'—':num(n)),el('span',{},label));
 return el('div',{class:'stats',role:'group','aria-label':'ملخص'},
  tile('blue',Number(data.counts?.todo)||0,'ينتظرني'),
  tile('orange',av(s.decisions_waiting)?(s.decisions_waiting.items||[]).length:null,'قرارات'),
  tile('amber',week,'تنغلق بأسبوع'),
  tile('green',av(s.new_green)?Number(s.new_green.total)||0:null,'🟢 جديد'));
}
function summary(todo){
 return todo?null:el('div',{class:'allgood'},icon('check',26),'ماكو شي ينتظرك هسة. كلشي تمام.');
}
const off=s=>s&&s.available===false?(REASON[s.reason]===null?null:offNote(REASON[s.reason]||REASON.source_unavailable)):null;

function decisionCard(d){
 const v=d.study?.ready?VERDICT[d.study.verdict]:null;
 const days=daysUntil(d.closing);
 return el('article',{class:'card dcard '+(v?v.cls:'')},
  v?el('span',{class:'chip '+v.cls},icon(v.icon,16),v.text):el('span',{class:'chip plain'},d.study?.ready?'الدراسة جاهزة':'بدون دراسة بعد'),
  el('h3',{},d.title||'مناقصة'),
  el('p',{class:'meta'},d.entity||'',d.entity&&days!==null?' · ':'',days!==null?el('span',{},'تنغلق ',el('b',{class:'c-'+(tone(days)||'ink3')},whenText(days))):''),
  d.study?.headline?el('p',{class:'meta mt8'},d.study.headline):null,
  el('div',{class:'actions'},el('a',{class:'btn primary',href:'#/tender/'+encodeURIComponent(d.tender_id)},'شوف الدراسة وقرّر')));
}
/** «✅ اطبعه / ↩️ رجّعه للتعديل»: نفس قلب التلغرام. الطباعة ما تصير إلا بعد «اطبعه»، و«انطبع» يطلع بس لمّا ويندوز يؤكد. */
function printCard(p,ctx){
 const base='/api/aqsa/v1/app/print-ready/'+encodeURIComponent(p.token);
 const run=async(path,body,okText)=>{
  try{const r=await post(base+path,body);toast(r?.message||okText);}
  catch(e){if(e instanceof AuthRequired)return ctx.onAuthLost();toast(errorText(e),{bad:true});}
  ctx.rerender();
 };
 const print=async()=>{
  const a=await confirmSheet({title:'نطبع هاي الحزمة؟',text:'«'+(p.title||'حزمة')+'» راح تنرسل للطابعة بلابتوب المكتب هسة.',okLabel:'✅ اطبعه'});
  if(a.ok)await run('/print',{},'انرسل للطابعة.');
 };
 const back=async()=>{
  const a=await confirmSheet({title:'نرجّعها للتعديل؟',text:'ما راح تنطبع. اكتب شنو يتعدّل (اختياري).',okLabel:'↩️ رجّعه للتعديل',okClass:'ghost',note:true,notePlaceholder:'مثلاً: غيّر التاريخ'});
  if(a.ok)await run('/return',{note:a.note},'انرجّعت للتعديل.');
 };
 return el('article',{class:'card'},el('span',{class:'chip info'},icon('print',16),'حزمة جاهزة للطباعة'),
  el('h3',{},p.title||'حزمة'),
  el('div',{class:'actions two'},el('button',{class:'btn primary',type:'button',on:{click:print}},'✅ اطبعه'),
   el('button',{class:'btn ghost',type:'button',on:{click:back}},'↩️ رجّعه للتعديل')));
}
function greenRow(t){
 return tenderRow({id:t.id,gov:t.governorate,title:t.title,issuer:t.entity,closing:t.closing,rating:{cls:'ok',label:'تناسبنا'}});
}
function upcomingRow(u){
 const days=Number.isFinite(u.days_left)?u.days_left:daysUntil(u.date);
 return el('div',{class:'row'},dateBox(u.date,days!==null&&days<=7),
  el('div',{class:'txt'},el('div',{class:'t'},u.title||''),el('div',{class:'s'},[whenText(days),u.detail].filter(Boolean).join(' · '))));
}

function askBox(ctx){
 const api=createApi({useSessionCsrf:true}),conversation=crypto.randomUUID();
 const input=el('input',{type:'text',placeholder:'مثلاً: دوّر مستندات المرمر، حالة الطلب، شنو الإشعارات','aria-label':'اطلب أي شي',maxlength:240});
 const reply=el('div',{class:'note',role:'status','aria-live':'polite',hidden:true});
 let busy=false;
 const send=async e=>{
  e?.preventDefault();const text=input.value.trim();if(!text||busy)return;busy=true;input.value='';
  reply.hidden=false;reply.replaceChildren(icon('clock',20),'«'+text+'»… لحظة');
  try{const r=await api.turn({request_id:crypto.randomUUID(),conversation_id:conversation,text,client:'aqsa-live'});
   const items=Array.isArray(r?.data?.items)?r.data.items.filter(x=>x&&typeof x.id==='string').slice(0,5):[];
   reply.replaceChildren(icon('info',20),el('div',{},r?.speech_text||'ماكو جواب.',
    items.length?el('div',{class:'list mt8'},...items.map(x=>el('a',{class:'row',href:'#/tender/'+encodeURIComponent(x.id)},el('div',{class:'txt'},el('div',{class:'t'},String(x.title||x.id).slice(0,200))),icon('go',22,'go')))):null));}
  catch(x){if(x?.name==='AuthRequired'||x instanceof AuthRequired)return ctx.onAuthLost();reply.replaceChildren(icon('warn',20),x?.message||errorText(x));}
  finally{busy=false;}
 };
 return el('section',{class:'section'},el('div',{class:'section-head'},el('h2',{},'تريد شي ثاني؟')),
  el('form',{class:'askbox',on:{submit:send}},input,el('button',{class:'send',type:'submit','aria-label':'دز'},icon('send',22))),reply);
}

export async function renderHome(ctx){
 const inst=installCard()||[],app=el('div',{class:'app'},header(ctx));
 let data;
 try{data=await get('/api/aqsa/v1/app/home');}
 catch(e){
  if(e instanceof AuthRequired)throw e;
  if(e instanceof HttpError&&e.status===404){
   app.append(...[inst].flat(),el('div',{class:'state'},el('b',{},'الرئيسية بعدها تنجهّز'),'افتح المناقصات من الشريط تحت.'),askBox(ctx));return app;
  }
  app.append(...[inst].flat(),errorBox(errorText(e),()=>renderHome(ctx).then(v=>{v.classList.add('view');app.replaceWith(v);})));return app;
 }
 const s=data.sections||{};
 app.append(stats(data,s),...[inst].flat());const sm=summary(Number(data.counts?.todo)||0);if(sm)app.append(sm);
 const dec=s.decisions_waiting,pr=s.print_waiting,gr=s.new_green,up=s.upcoming;
 if(dec?.items?.length||off(dec))app.append(section('ينتظر قرارك',dec?.items?.length,...(dec?.items||[]).map(decisionCard),off(dec)));
 if(pr?.items?.length)app.append(section('جاهز للطباعة',pr.items.length,...pr.items.map(p=>printCard(p,ctx))));
 else if(pr?.available===false&&pr.reason==='telegram_only'&&ctx.role==='director')app.append(offNote(REASON.telegram_only));
 const greenHead=el('div',{class:'section-head'},el('h2',{},'مناقصات جديدة تناسبنا',gr?.total?el('span',{class:'count'},num(gr.total)):null),el('a',{href:'#/tenders'},'شوف الكل'));
 if(gr?.items?.length)app.append(el('section',{class:'section'},greenHead,el('div',{class:'tlist'},...gr.items.map(greenRow))));
 else if(off(gr))app.append(el('section',{class:'section'},greenHead,off(gr)));
 if(up?.items?.length)app.append(section('مواعيد قريبة',0,el('div',{class:'list'},...up.items.map(upcomingRow))));
 else if(off(up))app.append(section('مواعيد قريبة',0,off(up)));
 app.append(askBox(ctx));
 return app;
}
export {loading,money};
