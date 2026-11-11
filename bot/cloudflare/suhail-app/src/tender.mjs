// صفحة «مشروع مناقصة» (قراءة فقط). كل نص من الخادم يدخل بـ textContent؛ القوالب ثابتة بـ createElement.
import {SECTION_TITLES,SECTION_ORDER,OPEN_BY_DEFAULT,stateLine,formatIqd,formatDate,daysText,alertsFor,stageLabel} from './tender-core.mjs';
const $=id=>document.getElementById(id);
const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined&&text!==null)n.textContent=String(text);if(cls)n.className=cls;return n;};
const li=text=>el('li',text);
const list=(items)=>{const ul=el('ul');for(const t of items)ul.append(li(t));return ul;};

function bodyFor(key,s){
 const box=el('div');
 const line=stateLine(s);
 if(line!==null){box.append(el('p',line,'off'));return box;}
 if(key==='study'){
  box.append(el('p',s.summary_ar||'—'));
  box.append(el('small','المراجعة: '+(s.reviewed?'انراجعت من المدير':'ما انراجعت بعد')+(s.at?' · '+formatDate(s.at):'')));
 }else if(key==='decision'){
  const word={enter:'ندخل',skip:'لا ندخل',pending:'بانتظار القرار'}[s.decision]??'—';
  box.append(el('p','القرار: '+word));
  box.append(el('p','الحزمة: '+(s.package_authorized?'مسموحة':'مو مسموحة'+(s.reason?' ('+s.reason+')':'')),s.package_authorized?'ok':'warn'));
  if(s.expires_at)box.append(el('small','ينتهي: '+formatDate(s.expires_at)));
 }else if(key==='pricing'){
  box.append(el('p','المجموع: '+formatIqd(s.total_iqd)));
  box.append(el('p','التخميني: '+formatIqd(s.estimate_iqd)));
  if(s.band){const cls={ok:'ok',warn:'warn',excluded:'bad'}[s.band];
   box.append(el('p','الانحراف: '+s.deviation_pct+'% — '+{ok:'ضمن الحد',warn:'قريب من الحد',excluded:'مستبعد (≥20%)'}[s.band],cls));}
  box.append(el('small','نسخة '+s.revision+' · عرض فقط، ما يتصحح ولا يتوزع من هنا'));
 }else if(key==='deadlines'){
  box.append(el('p','الغلق: '+(s.closing_date??'—')+(Number.isFinite(s.days_left)?' · '+daysText(s.days_left):'')));
  box.append(el('small','الكفالات مو مربوطة بالمناقصة بعد'));
 }else if(key==='ai_cost'){
  box.append(el('p','كلفة الذكاء '+s.month+': '+s.cost_micros+' ميكرو دولار · '+s.runs+' تشغيل'));
 }else if(key==='night'){
  box.append(el('p','الحالة: '+s.status+(s.fit?' · '+s.fit:'')));
  if(s.reason)box.append(el('small',s.reason));
 }else if(key==='files'){
  box.append(list((s.items??[]).map(f=>f.name+' ('+f.size+' بايت)')));
 }else if(key==='evidence'){
  box.append(list((s.items??[]).map(e=>e.name+' · '+e.pages+' صفحة'+(e.complete?'':' (ناقص)'))));
 }
 if(s.truncated)box.append(el('small','القائمة مقصوصة (أول 20)'));
 return box;
}

function render(data){
 const root=$('root');root.replaceChildren();
 const h=data.header??{};
 const head=el('div','', 'card');
 head.append(el('h1',h.title||data.tender_id));
 head.append(el('p',[h.entity,h.number,h.governorate].filter(Boolean).join(' · ')));
 head.append(el('p','التخميني: '+formatIqd(h.estimated_cost_iqd)));
 const d=data.sections?.deadlines;
 head.append(el('p','الغلق: '+(h.closing_date??'—')+(d?.state==='ok'&&Number.isFinite(d.days_left)?' · '+daysText(d.days_left):'')));
 head.append(el('span',stageLabel(h.stage),'badge'));
 if(h.itp_url&&/^https:\/\/itp\.iq\//.test(h.itp_url)){
  const a=el('a','صفحة المنصة ↗');a.href=h.itp_url;a.target='_blank';a.rel='noopener';
  head.append(el('span',' · '),a);
 }
 root.append(head);
 const next=el('div','', 'card next');
 next.append(el('strong','الخطوة التالية: '));next.append(el('span',data.next_step?.text_ar||'—'));
 root.append(next);
 for(const a of alertsFor(data))root.append(el('div',a,'alert'));
 for(const key of SECTION_ORDER){
  const s=data.sections?.[key];
  const det=el('details');if(OPEN_BY_DEFAULT.has(key))det.open=true;
  const sum=el('summary',SECTION_TITLES[key]);
  if(stateLine(s)!==null)sum.append(el('small',' — '+stateLine(s),'off'));
  det.append(sum,bodyFor(key,s));root.append(det);
 }
 const ev=el('details'),es=el('summary','السجل الزمني');ev.append(es);
 const line=stateLine(data.events_state);
 if(line!==null)ev.append(el('p',line,'off'));
 else ev.append(list((data.events??[]).map(e=>formatDate(e.at)+' · '+stageLabel(e.stage)+' · '+e.actor+(e.notes?' — '+e.notes:''))));
 root.append(ev);
}

async function init(){
 const id=new URLSearchParams(location.search).get('id');
 if(!id){$('status').textContent='ماكو رقم مناقصة بالرابط';return;}
 try{
  const res=await fetch('/api/aqsa/v1/tenders/'+encodeURIComponent(id)+'/workspace',{credentials:'same-origin',cache:'no-store'});
  const data=await res.json().catch(()=>({}));
  if(!res.ok){
   $('status').textContent=res.status===404&&data.error==='NOT_FOUND'?'صفحة المناقصة غير مفعّلة':
    res.status===404?'المناقصة مو بالسجل':res.status===401?'سجّل دخول أول':res.status===403?'ما عندك صلاحية':'غير متاح ('+(data.error||res.status)+')';
   return;
  }
  $('status').textContent='';
  render(data);
 }catch{$('status').textContent='تعذّر الاتصال';}
}
void init();
