// الجرس 🔔 وشاشة #/notifications. الخادم هو المرجع: إذا الإشعارات مطفية (404) الجرس يبقى مخفي.
import {get,post,errorText,AuthRequired,HttpError} from './http.mjs';
import {el,icon,appBar,setBell,loading,errorBox,toast,num} from './ui.mjs';

const POLL_MS=60000;
let timer=0,wired=false;

export async function pollBell(){
 try{const r=await get('/api/aqsa/v1/app/notifications?summary=1');setBell({enabled:true,unread:r?.unread});}
 catch(e){
  if(e instanceof AuthRequired)setBell({enabled:false,unread:0});
  else if(e instanceof HttpError&&e.status===404)setBell({enabled:false,unread:0});
 }
}
/** استعلام خفيف كل دقيقة والشاشة ظاهرة، وعند الرجوع للتطبيق. */
export function startBellPolling(){
 pollBell();
 clearInterval(timer);timer=setInterval(()=>{if(!document.hidden)pollBell();},POLL_MS);
 if(!wired){wired=true;document.addEventListener('visibilitychange',()=>{if(!document.hidden)pollBell();});}
}
export function ago(at,now=Date.now()){
 const m=Math.max(0,Math.round((now-Number(at))/60000));
 if(m<1)return 'هسة';
 if(m<60)return 'قبل '+num(m)+' دقيقة';
 if(m<1440)return 'قبل '+num(Math.round(m/60))+' ساعة';
 return 'قبل '+num(Math.round(m/1440))+' يوم';
}

export async function renderNotifications(ctx){
 const app=el('div',{class:'app'},appBar({title:'الإشعارات',back:'#/'}));
 const body=el('div',{class:'section'},loading(3));
 app.append(body);
 let data;
 try{data=await get('/api/aqsa/v1/app/notifications?limit=50');}
 catch(e){
  if(e instanceof AuthRequired)throw e;
  body.replaceChildren(e instanceof HttpError&&e.status===404
   ?el('div',{class:'state'},el('b',{},'الإشعارات مطفية'),'تنفتح لمّا تنفعّل.')
   :errorBox(errorText(e),()=>ctx.rerender()));
  return app;
 }
 setBell({enabled:true,unread:data.unread});
 const items=Array.isArray(data.items)?data.items:[];
 if(!items.length){body.replaceChildren(el('div',{class:'state'},el('b',{},'ماكو إشعارات'),'أي شي جديد يطلع هنا.'));return app;}
 const markAll=el('button',{class:'btn ghost',type:'button',on:{click:async()=>{
  markAll.disabled=true;
  try{await post('/api/aqsa/v1/app/notifications/read',{all:true});await pollBell();ctx.rerender();}
  catch(e){if(e instanceof AuthRequired)return ctx.onAuthLost();toast(errorText(e),{bad:true});markAll.disabled=false;}
 }}},'علّم الكل مقروء');
 const row=n=>el('a',{class:'row'+(n.read?'':' unread'),href:n.link||'#/notifications',on:{click:()=>{
  if(!n.read)post('/api/aqsa/v1/app/notifications/read',{ids:[n.id]}).then(pollBell).catch(()=>{});
 }}},
  el('div',{class:'txt'},el('div',{class:'t'},n.title),n.body?el('div',{class:'s'},n.body):null,el('div',{class:'s'},ago(n.at))),
  icon('go',22,'go'));
 body.replaceChildren(el('div',{class:'notif-head'},el('b',{},data.unread>0?num(data.unread)+' غير مقروء':'كلها مقروءة'),data.unread>0?markAll:null),
  el('div',{class:'list'},...items.map(row)));
 return app;
}
