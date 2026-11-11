import {hasCap} from './caps.mjs';
const $=id=>document.getElementById(id);
async function request(url){
 const res=await fetch(url,{credentials:'same-origin',cache:'no-store'});
 const data=await res.json().catch(()=>({}));
 if(!res.ok)throw Error(data.error||`HTTP ${res.status}`);
 return data;
}
const ERR_TEXT={off:'التتبع مطفي',no_table:'الجدول ما انضاف بعد',empty:'ماكو أخطاء',ok:''};
export function renderErrors(errors,doc=document){
 const state=doc.getElementById('errors-state'),total=doc.getElementById('errors-total'),top=doc.getElementById('errors-top');
 top.replaceChildren();total.textContent='';
 const st=errors&&typeof errors==='object'&&ERR_TEXT[errors.state]!==undefined?errors.state:'off';
 state.textContent=ERR_TEXT[st];
 if(st!=='ok')return;
 total.textContent='المجموع: '+Number(errors.total||0);
 for(const row of (errors.top??[]).slice(0,5)){
  const a=doc.createElement('article'),t=doc.createElement('strong'),n=doc.createElement('small');
  t.textContent=String(row.route);n.textContent=String(row.code)+' · '+Number(row.count||0);
  a.append(t,n);top.append(a);
 }
}
async function refresh(){
 $('refresh').disabled=true;
 try{
  const session=await request('/api/aqsa/v1/session');
  if(!hasCap(session,'admin.health'))throw Error('الصفحة لصاحب المنظومة فقط');
  const data=await request('/api/aqsa/v1/owner/health');
  renderErrors(data.errors);
  $('checks').replaceChildren();
  for(const check of data.checks??[]){
   const article=document.createElement('article');
   const title=document.createElement('strong');title.textContent=(check.ok?'✓ ':'✕ ')+check.id;
   title.className=check.ok?'good':'bad';
   const note=document.createElement('small');note.textContent=String(check.note??'');
   article.append(title,note);$('checks').append(article);
  }
  $('status').textContent='آخر فحص: '+new Date().toLocaleString('ar-IQ');
 }catch(e){$('status').textContent='ما گدرت أقرأ الفحص: '+e.message;$('checks').replaceChildren();renderErrors(null);}
 finally{$('refresh').disabled=false;}
}
if(typeof document!=='undefined'&&document.getElementById('refresh')){$('refresh').addEventListener('click',refresh);void refresh();}
