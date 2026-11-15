// تنزيل التطبيق على الموبايل (PWA): بعد التنزيل يصير إله أيقونة بالشاشة ويفتح كامل بدون شريط المتصفح،
// مثل تطبيقات المتجر. الكرت يختفي إذا التطبيق نازل أصلاً، أو إذا المستخدم گال «مو هسة» (أسبوع).
import {el,icon} from './ui.mjs';

let deferred=null;
addEventListener('beforeinstallprompt',e=>{e.preventDefault();deferred=e;document.dispatchEvent(new Event('aqsa-installable'));});
addEventListener('appinstalled',()=>{deferred=null;document.dispatchEvent(new Event('aqsa-installable'));});

export const standalone=()=>matchMedia('(display-mode: standalone)').matches||navigator.standalone===true;
export function registerServiceWorker(){
 if('serviceWorker' in navigator)navigator.serviceWorker.register('/app/sw.mjs',{scope:'/app/'}).catch(()=>{});
}
const UA=navigator.userAgent;
const IOS=/iPhone|iPad|iPod/.test(UA)||(/Macintosh/.test(UA)&&navigator.maxTouchPoints>1);
const ANDROID=/Android/.test(UA);
const IOS_SAFARI=IOS&&/Safari/.test(UA)&&!/CriOS|FxiOS|EdgiOS|Telegram|FBAN|FBAV|Instagram/.test(UA);
const KEY='aqsa-install-later';
function later(){try{return Number(localStorage.getItem(KEY)||0)>Date.now();}catch{return false;}}
function setLater(){try{localStorage.setItem(KEY,String(Date.now()+7*864e5));}catch{}}

function content(close){
 const head=(t,s)=>[el('div',{class:'install-head'},el('span',{class:'install-ic'},el('img',{src:'/suhail-app/icon-192.png',alt:''})),
  el('div',{},el('b',{},t),el('span',{},s)))];
 const notNow=el('button',{type:'button',class:'btn ghost',on:{click:()=>{setLater();close();}}},'مو هسة');
 if(deferred)return [...head('نزّل التطبيق على موبايلك','يصير إله أيقونة، ويفتح كامل بدون شريط المتصفح.'),
  el('div',{class:'actions two'},el('button',{type:'button',class:'btn primary',on:{click:async()=>{
   const p=deferred;deferred=null;try{await p.prompt();await p.userChoice;}catch{}close();}}},icon('up',22),' نزّله'),notNow)];
 if(IOS_SAFARI)return [...head('نزّل التطبيق على الآيفون','دوس زر المشاركة (المربع والسهم ⬆️) تحت، وبعدين «إضافة إلى الشاشة الرئيسية».'),
  el('div',{class:'actions'},notNow)];
 if(IOS)return [...head('افتح الرابط بـ Safari','التنزيل على الآيفون يصير من Safari بس: انسخ الرابط وافتحه بيه.'),el('div',{class:'actions'},notNow)];
 if(ANDROID){
  // من تلغرام أو غيره: نفتح نفس الرابط بـ Chrome، ومن هناك ينزل.
  const intent='intent://'+location.host+'/app/#Intent;scheme=https;package=com.android.chrome;end';
  return [...head('نزّل التطبيق على موبايلك','افتحه بـ Chrome، ومن القائمة ⋮ اختار «تثبيت التطبيق» أو «إضافة إلى الشاشة الرئيسية».'),
   el('div',{class:'actions two'},el('a',{class:'btn primary',href:intent},'افتح بـ Chrome'),notNow)];
 }
 return null; // كمبيوتر بدون عرض تنزيل: ما نزعّج
}

/** كرت التنزيل للرئيسية؛ null إذا ما يحتاج. يتحدث لحاله إذا المتصفح جهّز التنزيل بعد ما انرسمت الشاشة. */
export function installCard(){
 if(standalone()||later())return null;
 const card=el('section',{class:'card install',role:'region','aria-label':'تنزيل التطبيق'});
 const close=()=>{card.remove();document.removeEventListener('aqsa-installable',paint);};
 function paint(){
  if(standalone()){close();return;}
  const kids=content(close);
  if(!kids){card.hidden=true;return;}
  card.hidden=false;card.replaceChildren(...kids);
 }
 document.addEventListener('aqsa-installable',paint);
 paint();
 return card;
}
