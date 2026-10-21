const form=document.getElementById('login');
const error=document.getElementById('error');
form.addEventListener('submit',async e=>{
 e.preventDefault();
 const field=document.getElementById('pin'),pin=field.value;field.value='';
 const btn=form.querySelector('button');btn.disabled=true;error.textContent='';
 try {
   const res=await fetch('/api/aqsa/v1/session/login',{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({pin})});
   if(!res.ok)throw Error('AUTH');
   location.replace('/suhail-app/');
 } catch {error.textContent='ما تم تسجيل الدخول. تأكد من رمز حسابك وإعدادات الاتصال.';}
 finally {btn.disabled=false;}
});
