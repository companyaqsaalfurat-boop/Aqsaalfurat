document.getElementById('login').addEventListener('submit',async event=>{
 event.preventDefault();const input=document.getElementById('pin');const pin=input.value;input.value='';
 try{const r=await fetch('/api/aqsa/v1/session/login',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({pin})});if(!r.ok)throw Error();location.assign('/aqsa-live/');}
 catch{document.getElementById('error').textContent='تعذّر الدخول. تأكد من الرمز وإعدادات البيئة.';}
});
