const form=document.getElementById('login');
const error=document.getElementById('error');
const remember=document.getElementById('remember');
// جهاز متذكَّر؟ الخادم يرجّع الجلسة لحاله (بدون رمز) ونفوت مباشرة. غير هيچ يبقى نموذج الرمز.
(async()=>{
 try{
  // 6 ثواني كحد: إذا الشبكة بطيئة يطلع نموذج الرمز بدل شاشة فارغة.
  const r=await fetch('/api/aqsa/v1/session',{credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout?.(6000)});
  if(r.ok){const s=await r.json();if(s.role==='owner'||s.role==='director'){location.replace('/suhail-app/');return;}}
 }catch{}
 form.hidden=false;
})();
form.addEventListener('submit',async e=>{
 e.preventDefault();
 const field=document.getElementById('pin'),pin=field.value;field.value='';
 const btn=form.querySelector('button');btn.disabled=true;error.textContent='';
 try {
   const res=await fetch('/api/aqsa/v1/session/login',{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({pin,remember_device:remember?.checked===true})});
   if(res.status===429){error.textContent='الدخول مقفول ربع ساعة بسبب محاولات غلط.';return;}
   if(!res.ok)throw Error('AUTH');
   location.replace('/suhail-app/');
 } catch {error.textContent='ما تم تسجيل الدخول. تأكد من رمز حسابك وإعدادات الاتصال.';}
 finally {btn.disabled=false;}
});
