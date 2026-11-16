import {loadAiPreference,saveAiPreferenceForLanes} from './ai-preference.mjs';
const $=id=>document.getElementById(id);
let csrf='',active=false,conv=crypto.randomUUID(),features=null;
const text=(id,value)=>{$(id).textContent=String(value);};
async function jsonRequest(url,options={}){
 const res=await fetch(url,{credentials:'same-origin',cache:'no-store',...options});
 let payload={};try{payload=await res.json();}catch{}
 if(!res.ok)throw new Error(payload.error||`HTTP ${res.status}`);
 return payload;
}
function renderFeatures(data){
 features=data;
 const dropdown=$('provider');dropdown.replaceChildren();
 const labels={claude:'Claude',openai:'OpenAI',gemini:'Google Gemini'};
 const available=[...new Set([...(data.available??[]),...(data.wording_available??[])])];
 for(const name of ['claude','openai','gemini']){
  const ready=available.includes(name),routine=(data.available??[]).includes(name),wording=(data.wording_available??[]).includes(name);
  text(name+'State',ready?(routine&&wording?'مفعّل للمساعد والصياغة':routine?'مفعّل للمساعد':'مفعّل للصياغة'):'غير مفعّل — يحتاج إعداد الخدمة');
  const opt=document.createElement('option');opt.value=name;opt.disabled=!ready;opt.textContent=labels[name]+(ready?'':' — غير مفعّل');dropdown.append(opt);
 }
 if(data.compare_enabled===true){
  const opt=document.createElement('option');opt.value='all';opt.textContent='الثلاثة معاً — مقارنة مدفوعة (المالك فقط)';dropdown.append(opt);
 }
 dropdown.value=loadAiPreference(available)??(available.includes(data.default)?data.default:data.wording_default??available[0]??'');
 dropdown.disabled=!available.length;$('saveProvider').disabled=!available.length;updateSend();
 text('serviceStatus',available.length?'الخدمات المتاحة: '+available.map(x=>labels[x]).join(' / '):'الخدمات المدفوعة غير مفعّلة حالياً. التنسيق المجاني يبقى متاحاً.');
}
function updateSend(){const p=$('provider').value;$('send').disabled=active||!features?.enabled||(p!=='all'&&!features.available?.includes(p));}
$('provider').addEventListener('change',updateSend);
$('saveProvider').addEventListener('click',()=>{
 const p=$('provider').value;
 if(![...(features?.available??[]),...(features?.wording_available??[])].includes(p))return text('savedState','المقارنة اختيار مؤقت، ولا تتحول لتشغيل تلقائي.');
 const saved=saveAiPreferenceForLanes(p,features);
 text('savedState',saved.length?'تم حفظ اختيارك على هذا المتصفح '+(saved.length===2?'للمساعد والصياغة.':saved[0]==='routine'?'للمساعد فقط.':'للصياغة فقط؛ اختيار المساعد يبقى مثل ما هو.'):'تعذّر حفظ الاختيار في المتصفح.');
});
async function initialize(){
 try{
  const [session,data]=await Promise.all([
   jsonRequest('/api/aqsa/v1/session'),
   jsonRequest('/api/aqsa/v1/suhail/ai/providers')
  ]);
  if(session.role!=='owner')throw Error('الصفحة لصاحب المنظومة فقط');
  if(!session.csrf_token)throw Error('SESSION_CSRF_REQUIRED');
  csrf=session.csrf_token;renderFeatures(data);
 }catch(e){text('serviceStatus','ما گدرت أتحقق من صلاحية الدخول أو إعدادات الذكاء: '+e.message);}
}
$('send').addEventListener('click',async()=>{
 if(active||!features?.enabled)return;
 const utterance=$('prompt').value.trim();
 if(utterance.length<2||utterance.length>240){text('requestState','اكتب طلباً نصياً قصيراً.');return;}
 const p=$('provider').value,compare=p==='all';
 if(compare&&!window.confirm('مقارنة ثلاثة نماذج قد تستهلك ثلاثة استدعاءات مدفوعة. تريد تكمل؟'))return;
 active=true;$('send').disabled=true;text('requestState','جارٍ المعالجة…');
 try{
  const body={request_id:crypto.randomUUID(),conversation_id:conv,text:utterance,
   client:'aqsa-live',input_mode:'typed_text',ai_provider:p,ai_mode:compare?'compare':'single'};
  const r=await jsonRequest('/api/aqsa/v1/suhail/turn',{
   method:'POST',headers:{'Content-Type':'application/json','X-Aqsa-Csrf':csrf},body:JSON.stringify(body)
  });
  text('result',r.replyText??'ماكو جواب');
  text('requestState','المسار: '+(r.usage?.mode??'غير محدد')+
   ' | المزوّد: '+(r.usage?.provider??'محرك محلي')+
   (r.usage?.fallback?' | تم استخدام الرد الاحتياطي':''));
 }catch(e){text('requestState','تعذّر إكمال الطلب: '+e.message);text('result','ماكو تنفيذ مثبت لهذا الطلب.');}
 finally{active=false;updateSend();}
});
initialize();
