const status=document.querySelector('#status'),list=document.querySelector('#checks');
async function refresh(){
 status.textContent='جاري الفحص…';list.replaceChildren();
 try {const r=await fetch('/api/aqsa/v1/health',{credentials:'same-origin',cache:'no-store'});
  if(!r.ok)throw Error(r.status===403?'هذا الفحص لصاحب البوت فقط.':r.status===401?'سجّل الدخول أولاً.':'الفحص غير متاح أو غير مفعّل.');
  const data=await r.json();for(const check of data.checks){const li=document.createElement('li');li.textContent=`${check.ok?'✅':'⚠️'} ${check.id}: ${check.note}`;list.append(li);}
  status.textContent='اكتمل الفحص.';
 }catch(e){status.textContent=e.message;}
}
document.querySelector('#refresh').addEventListener('click',refresh);refresh();
