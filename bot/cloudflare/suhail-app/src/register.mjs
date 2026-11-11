import {hasCap} from './caps.mjs';
const $=id=>document.getElementById(id);
let csrf='';
async function req(path,body){
 const res=await fetch(path,{credentials:'same-origin',cache:'no-store',...(body?{
   method:'POST',headers:{'Content-Type':'application/json','X-Aqsa-Csrf':csrf},
   body:JSON.stringify(body)}:{})});
 const data=await res.json().catch(()=>({}));
 if(!res.ok)throw Error(data.error||`HTTP ${res.status}`);
 return data;
}
function cells(tr,values){for(const value of values){const td=document.createElement('td');td.textContent=value===null||value===undefined?'—':String(value);tr.append(td);}}
async function load(){
 const data=await req('/api/aqsa/v1/owner/tender-register');
 for(const id of ['tenders','expiries'])$(id).replaceChildren();
 for(const t of data.tenders??[]){
  const tr=document.createElement('tr');cells(tr,[t.tender_id,t.title,t.stage,t.closing_date,t.winner]);
  // رابط لصفحة «مشروع مناقصة» (تشتغل بس إذا SUHAIL_TENDER_WORKSPACE مفعّل؛ غير هيك تعرض «غير متاح»).
  const link=document.createElement('a');link.href='/suhail-app/tender.html?id='+encodeURIComponent(t.tender_id);link.textContent=String(t.tender_id);
  tr.firstChild.replaceChildren(link);$('tenders').append(tr);
 }
 for(const e of data.expiries??[]){
  const tr=document.createElement('tr');cells(tr,[e.ref,e.kind,e.amount_iqd,e.expiry_date]);$('expiries').append(tr);
 }
 const counts=data.counts??{};
 $('overview').textContent=`المعروضة: ${counts.total??0} · المقدّمة/المفتوحة: ${counts.submitted??0} · ربحنا: ${counts.won??0} · خسرنا: ${counts.lost??0}`;
 const suggestions=$('suggestions');suggestions.replaceChildren();
 for(const record of data.suggestions?.entities??[]){
  const item=document.createElement('p');
  item.textContent=`${record.entity}: ${record.count} نتائج · وسيط فرق السعر الفائز عن التخميني ${record.historical_median_vs_estimate_pct}% (تاريخي فقط)`;
  suggestions.append(item);
 }
 if(!(data.suggestions?.entities??[]).length)suggestions.textContent='بعد ماكو 3 نتائج موثّقة من نفس الجهة.';
 $('status').textContent=`تم تحميل ${data.tenders?.length??0} مناقصة و${data.expiries?.length??0} كفالة/مستمسك`;
}
async function initialize(){
 try{const session=await req('/api/aqsa/v1/session');
  if(!hasCap(session,'op.register')||!session.csrf_token)throw Error('جلسة المالك مطلوبة');
  csrf=session.csrf_token;
  await load();
 }catch(e){$('status').textContent='السجل غير متاح: '+e.message;}
}
for(const kind of ['outcome','expiry']){
 $(kind).addEventListener('submit',async e=>{
  e.preventDefault();if(!csrf)return;
  const form=e.currentTarget,body=Object.fromEntries(new FormData(form).entries());
  for(const key of ['offer_iqd','winning_offer_iqd','amount_iqd']){
   if(key in body){body[key]=body[key]===''?null:Number(body[key]);}
  }
  const button=form.querySelector('button[type=submit]');button.disabled=true;
  try{await req('/api/aqsa/v1/owner/tender-register/'+kind,body);form.reset();await load();}
  catch(err){$('status').textContent='تعذّر الحفظ: '+err.message;}
  finally{button.disabled=false;}
 });
}
$('refresh').addEventListener('click',()=>{void initialize();});
void initialize();
