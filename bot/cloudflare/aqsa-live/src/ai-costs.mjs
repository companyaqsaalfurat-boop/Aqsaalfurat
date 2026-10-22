const $=id=>document.getElementById(id);
const month=$('month'),state=$('state'),numbers=$('numbers'),warning=$('warning');
month.value=new Date().toISOString().slice(0,7);
const usd=n=>typeof n==='number'&&Number.isFinite(n)?new Intl.NumberFormat('en-US',{
 style:'currency',currency:'USD',minimumFractionDigits:2,maximumFractionDigits:4
}).format(n/1e6):'غير مضبوط';
async function refresh(){
 numbers.hidden=true;warning.textContent='';state.textContent='جاري قراءة سجلات الكلفة…';
 if(!/^20[2-9][0-9]-(0[1-9]|1[0-2])$/.test(month.value)){state.textContent='حدد شهر صحيح.';return;}
 try{
  const res=await fetch('/api/aqsa/v1/owner/ai-usage?month='+encodeURIComponent(month.value),{
   credentials:'same-origin',headers:{accept:'application/json'},cache:'no-store'});
  if(res.status===401||res.status===403){state.textContent='هذي الصفحة لحارث بجلسة المالك فقط. سجّل دخول المالك من سهيل.';return;}
  if(!res.ok)throw new Error('REPORT_FAILED');
  const data=await res.json();
  $('limit').textContent=usd(data.limitMicros);
  $('reserved').textContent=usd(data.reservedMicros);
  $('actual').textContent=usd(data.estimatedActualMicros);
  $('calls').textContent=Number.isInteger(data.apiCalls)?String(data.apiCalls):'—';
  $('errors').textContent=Number.isInteger(data.providerErrors)?String(data.providerErrors):'—';
  if(data.limitMicros===null)warning.textContent='ماكو ميزانية شهرية مثبتة: الاستدعاءات المدفوعة ممنوعة تلقائياً.';
  else if(data.warning)warning.textContent='تحذير: المحجوز وصل 80% أو أكثر من الميزانية.';
  state.textContent='تقرير شهر '+data.month+' من سجلات التطبيق.';numbers.hidden=false;
 }catch{state.textContent='تعذّر جلب التقرير. تأكد من الاتصال وجلسة المالك.';}
}
$('refresh').addEventListener('click',refresh);
month.addEventListener('change',refresh);
refresh();
