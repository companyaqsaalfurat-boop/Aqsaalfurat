import {hasCap} from './caps.mjs';
const $=id=>document.getElementById(id);
async function request(url){
 const res=await fetch(url,{credentials:'same-origin',cache:'no-store'});
 const data=await res.json().catch(()=>({}));
 if(!res.ok)throw Error(data.error||`HTTP ${res.status}`);
 return data;
}
async function refresh(){
 $('refresh').disabled=true;
 try{
  const session=await request('/api/aqsa/v1/session');
  if(!hasCap(session,'admin.health'))throw Error('الصفحة لصاحب المنظومة فقط');
  const data=await request('/api/aqsa/v1/owner/health');
  $('checks').replaceChildren();
  for(const check of data.checks??[]){
   const article=document.createElement('article');
   const title=document.createElement('strong');title.textContent=(check.ok?'✓ ':'✕ ')+check.id;
   title.className=check.ok?'good':'bad';
   const note=document.createElement('small');note.textContent=String(check.note??'');
   article.append(title,note);$('checks').append(article);
  }
  $('status').textContent='آخر فحص: '+new Date().toLocaleString('ar-IQ');
 }catch(e){$('status').textContent='ما گدرت أقرأ الفحص: '+e.message;$('checks').replaceChildren();}
 finally{$('refresh').disabled=false;}
}
$('refresh').addEventListener('click',refresh);
void refresh();
