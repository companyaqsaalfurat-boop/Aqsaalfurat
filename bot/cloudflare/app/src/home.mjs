// الرئيسية: «شنو لازم أسوي هسة». كل قسم يگول الحقيقة: فيه شي، ماكو، أو مطفي وليش.
import {get,errorText,AuthRequired,HttpError} from './http.mjs';
import {createApi} from '/aqsa-live/src/api.mjs';
import {installCard} from './install.mjs';
import {el,icon,section,offNote,loading,errorBox,longDate,greeting,num,money,whenText,daysUntil,dateBox} from './ui.mjs';

const VERDICT={enter:{cls:'ok',icon:'check',text:'الدراسة تگول: ندخل'},skip:{cls:'bad',icon:'x',text:'الدراسة تگول: ما ندخل'},
 unclear:{cls:'warn',icon:'warn',text:'الدراسة: مو واضح'}};
const REASON={flag_off:'هالقسم مطفي حالياً.',source_unavailable:'ما گدرنا نجيب هالمعلومات هسة. جرّب بعد شوية.',
 not_permitted:null,telegram_only:'موافقة الطباعة تبقى من التلغرام («✅ اطبعه»).'};

function header(ctx){
 const who=ctx.role==='owner'?'حارث':'أستاذ حسين';
 return el('div',{},
  el('header',{class:'topbar'},el('div',{class:'logo'},el('img',{src:'/suhail-app/icon-192.png',alt:''})),
   el('div',{class:'brandname'},'أقصى الفرات'),
   el('a',{class:'me',href:'#/account','aria-label':'حسابي'},ctx.role==='owner'?'ح':'م')),
  el('div',{class:'hello'},el('h1',{},greeting()+'، '+who),el('div',{class:'date'},longDate())));
}
function summary(todo){
 if(!todo)return el('div',{class:'allgood mt14'},icon('check',26),'ماكو شي ينتظرك هسة. كلشي تمام.');
 return el('div',{class:'summary'},el('div',{class:'n'},num(todo)),el('p',{},todo===1?'شغلة وحدة تنتظرك.':'شغلات تنتظرك.'));
}
const off=s=>s&&s.available===false?(REASON[s.reason]===null?null:offNote(REASON[s.reason]||REASON.source_unavailable)):null;

function decisionCard(d){
 const v=d.study?.ready?VERDICT[d.study.verdict]:null;
 const days=daysUntil(d.closing);
 return el('article',{class:'card'},
  v?el('span',{class:'chip '+v.cls},icon(v.icon,16),v.text):el('span',{class:'chip plain'},d.study?.ready?'الدراسة جاهزة':'بدون دراسة بعد'),
  el('h3',{},d.title||'مناقصة'),
  el('p',{class:'meta'},d.entity||'',d.entity&&days!==null?' · ':'',days!==null?el('span',{},'تنغلق ',el('b',{},whenText(days))):''),
  d.study?.headline?el('p',{class:'meta mt8'},d.study.headline):null,
  el('div',{class:'actions'},el('a',{class:'btn primary',href:'#/tender/'+encodeURIComponent(d.tender_id)},'شوف الدراسة وقرّر')));
}
function printCard(p){
 return el('article',{class:'card'},el('span',{class:'chip info'},icon('print',16),'حزمة جاهزة للطباعة'),
  el('h3',{},p.title||'حزمة'),p.detail?el('p',{class:'meta'},p.detail):null,
  offNote('الموافقة على الطباعة من التلغرام («✅ اطبعه» أو «↩️ رجّعه»).'));
}
function greenRow(t){
 const days=daysUntil(t.closing);
 return el('a',{class:'row',href:'#/tender/'+encodeURIComponent(t.id)},el('span',{class:'dot ok','aria-label':'تناسبنا'}),
  el('div',{class:'txt'},el('div',{class:'t'},t.title||'مناقصة'),el('div',{class:'s'},[t.entity||t.governorate,days!==null?'تنغلق '+whenText(days):''].filter(Boolean).join(' · '))),
  icon('go',22,'go'));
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
 const app=el('div',{class:'app'},header(ctx),installCard());
 let data;
 try{data=await get('/api/aqsa/v1/app/home');}
 catch(e){
  if(e instanceof AuthRequired)throw e;
  if(e instanceof HttpError&&e.status===404){
   app.append(el('div',{class:'state'},el('b',{},'الرئيسية بعدها تنجهّز'),'افتح المناقصات من الشريط تحت.'),askBox(ctx));return app;
  }
  app.append(errorBox(errorText(e),()=>renderHome(ctx).then(v=>{v.classList.add('view');app.replaceWith(v);})));return app;
 }
 const s=data.sections||{};
 app.append(summary(Number(data.counts?.todo)||0));
 const dec=s.decisions_waiting,pr=s.print_waiting,gr=s.new_green,up=s.upcoming;
 if(dec?.items?.length||off(dec))app.append(section('ينتظر قرارك',dec?.items?.length,...(dec?.items||[]).map(decisionCard),off(dec)));
 if(pr?.items?.length)app.append(section('جاهز للطباعة',pr.items.length,...pr.items.map(printCard)));
 else if(pr?.available===false&&pr.reason==='telegram_only'&&ctx.role==='director')app.append(offNote(REASON.telegram_only));
 const greenHead=el('div',{class:'section-head'},el('h2',{},'مناقصات جديدة تناسبنا',gr?.total?el('span',{class:'count'},num(gr.total)):null),el('a',{href:'#/tenders'},'شوف الكل'));
 if(gr?.items?.length)app.append(el('section',{class:'section'},greenHead,el('div',{class:'list'},...gr.items.map(greenRow))));
 else if(off(gr))app.append(el('section',{class:'section'},greenHead,off(gr)));
 if(up?.items?.length)app.append(section('مواعيد قريبة',0,el('div',{class:'list'},...up.items.map(upcomingRow))));
 else if(off(up))app.append(section('مواعيد قريبة',0,off(up)));
 app.append(askBox(ctx));
 return app;
}
export {loading,money};
