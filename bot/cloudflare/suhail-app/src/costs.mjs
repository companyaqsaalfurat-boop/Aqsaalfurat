import {usd,usd4,ESTIMATE_NOTE,budgetState,tierShares,currentMonth,validMonth} from './costs-core.mjs';
const $=id=>document.getElementById(id);
async function get(url){
 const res=await fetch(url,{credentials:'same-origin',cache:'no-store'});
 const data=await res.json().catch(()=>({}));
 if(!res.ok)throw Error(data.error||`HTTP ${res.status}`);
 return data;
}
const cell=(tag,text)=>{const e=document.createElement(tag);e.textContent=text;return e;};
function stat(id,label,value){
 const box=$(id);box.replaceChildren(cell('small',label),cell('strong',value),cell('small','('+ESTIMATE_NOTE+')'));
}
function fillTable(id,rows){
 const body=$(id);body.replaceChildren();
 for(const r of rows){const tr=document.createElement('tr');for(const c of r)tr.append(cell('td',String(c)));body.append(tr);}
 if(!rows.length){const tr=document.createElement('tr');const td=cell('td','ماكو بيانات لهذا الشهر');td.colSpan=4;tr.append(td);body.append(tr);}
}
async function load(){
 const month=validMonth($('month').value)?$('month').value:currentMonth();
 $('status').textContent='جارٍ التحميل…';
 try{
  const session=await get('/api/aqsa/v1/session');
  if(!(session.role==='owner'||(Array.isArray(session.capabilities)&&session.capabilities.includes('admin.ai.budget'))))throw Error('الصفحة لصاحب المنظومة فقط');
  const [budget,report]=await Promise.all([
   get('/api/aqsa/v1/suhail/ai/budget'),
   get('/api/aqsa/v1/suhail/ai/tender-costs?month='+encodeURIComponent(month)).catch(()=>null)]);
  const st=budgetState(budget);
  // السقف والمحجوز دائماً للشهر الحالي (الخادم)؛ اختيار الشهر يغيّر جداول المناقصات والطبقات بس.
  $('budgetTitle').textContent='السقف — الشهر الحالي '+(budget.month||currentMonth());
  stat('limit','السقف الشهري',usd(budget.limit_micros));
  stat('actual','المصروف الفعلي المقدّر',usd(budget.estimated_actual_micros));
  stat('reserved','المحجوز',usd(budget.reserved_micros));
  stat('calls','عدد الاستدعاءات',String(budget.api_calls??0));
  stat('errors','أخطاء المزوّد',String(budget.provider_errors??0));
  stat('saved','التوفير من الذاكرة',budget.result_cache?usd(budget.result_cache.saved_micros):'الذاكرة مطفية');
  const alert=$('alert');
  alert.hidden=!(st.level==='alert'||st.level==='over');
  alert.textContent=st.level==='over'?'🔴 السقف انتهى: الاستدعاءات المدفوعة موقوفة.':'🔴 وصلنا '+Math.round((st.ratio??0)*100)+'% من السقف الشهري.';
  $('bar').value=Math.min(100,Math.round((st.ratio??0)*100));
  $('barText').textContent=st.ratio===null?'السقف غير معروف':Math.round(st.ratio*100)+'% من السقف ('+ESTIMATE_NOTE+')';
  const shares=tierShares(report,budget);
  // اسم الطبقة 'sonnet' بالسجل يعني «الدراسة الكاملة» (من 2026-11-12 تشتغل على Opus)؛ نعرض اسم مفهوم بدل الرمز.
  const TIER_NAMES={rules:'القواعد (ببلاش)',haiku:'فرز سريع (Haiku)',sonnet:'دراسة كاملة (Opus)',cache:'من الذاكرة (ببلاش)'};
  fillTable('tiers',Object.entries(shares.tiers).map(([k,v])=>[TIER_NAMES[k]??k,v.runs,v.pct+'%',usd4(v.cost_micros)]));
  fillTable('tenders',(report?.tenders??[]).map(t=>[t.tender_id,t.entity??'—',t.runs,usd4(t.cost_micros)]));
  fillTable('entities',(report?.entities??[]).map(e=>[e.entity,e.tenders,usd4(e.average_micros),usd4(e.total_micros)]));
  $('status').textContent='شهر '+month+' · '+ESTIMATE_NOTE+' · التحقق من فاتورة المزوّد.';
 }catch(e){$('status').textContent='ما گدرت أقرأ الكلفة: '+e.message;}
}
$('month').value=currentMonth();
$('refresh').addEventListener('click',load);
$('month').addEventListener('change',load);
void load();
