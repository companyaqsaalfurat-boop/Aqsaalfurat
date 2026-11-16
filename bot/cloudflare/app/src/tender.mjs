// صفحة المناقصة: الأساس، الدراسة، الخطوة الجاية، وقرار المدير. القرار يمر بنفس بوابة /office/decide بالخادم.
import {get,post,errorText,AuthRequired,HttpError} from './http.mjs';
import {createApi} from '/aqsa-live/src/api.mjs';
import {searchPhrase} from '/suhail-app/src/board.mjs';
import {findTender,ratingInfo} from './tenders.mjs';
import {detailRows,docLinks,itpUrl} from './tender-model.mjs';
import {batchStateText,batchReplyText} from '/suhail-app/src/tender-screen-core.mjs';
import {el,icon,appBar,loading,offNote,toast,confirmSheet,money,daysUntil,tone,countdown} from './ui.mjs';

const DECIDED={enter:{cls:'ok',icon:'check',text:'قرار المدير: ندخل'},skip:{cls:'bad',icon:'x',text:'قرار المدير: ما ندخل'}};
// نفس جمل أزرار التطبيق القديم (commands.mjs)، تمر بنفس محلل الخادم وصلاحياته.
const ACTIONS=[
 {label:'حللها',say:'حللها',icon:'tenders'},{label:'احسب الكلفة',say:'احسب كلفتها',icon:'coin'},
 {label:'شكد باقي',say:'موعد الغلق',icon:'clock'},{label:'الموردين',say:'الموردين',icon:'factory'},
 {label:'كتاب تخويل',say:'كتاب تخويل',icon:'pen'},{label:'كتاب تمديد',say:'كتاب تمديد',icon:'pen'},
 {label:'اطبعها',say:'اطبع المناقصة',icon:'print'},{label:'جهّز حزمة العطاء',say:'جهز حزمة العطاء',icon:'factory',cap:'op.package.build'}
];

async function workspace(id){
 try{return {ws:await get('/api/aqsa/v1/tenders/'+encodeURIComponent(id)+'/workspace')};}
 catch(e){
  if(e instanceof AuthRequired)throw e;
  if(e instanceof HttpError&&[404,503].includes(e.status))return {ws:null,why:e.code};
  return {ws:null,why:'ERROR',error:e};
 }
}

function headCard(h){
 const days=daysUntil(h.closing_date),c=countdown(days),tn=tone(days);
 return el('div',{class:'thead'},
  el('div',{class:'tx'},
   h.entity?el('p',{class:'entity'},h.entity):null,
   el('h2',{},h.title||'مناقصة'),
   h.number?el('span',{class:'num'},'رقم '+h.number):null,
   Number.isFinite(h.estimated_cost_iqd)?el('p',{class:'cost'},'التخميني ',el('b',{},money(h.estimated_cost_iqd))):null),
  days!==null?el('div',{class:'bigcd '+(tn==='ok'?'':tn),role:'text','aria-label':days<0?'انتهت':'باقي '+days+' يوم'},
   el('b',{},c.n),c.u?el('span',{class:'u'},c.u):null):null);
}

// «ادرسها الليلة»: الخادم يقرر. أي رد غير ناجح (مطفية، ما عندك صلاحية) = الزر ما يبين. 404 = مطفية: ما نعيد السؤال بهالجلسة.
let batchOff=false;
async function batchQueue(){
 if(batchOff)return null;
 try{const d=await get('/api/aqsa/v1/suhail/batch/queue');return d&&d.enabled===true&&d.items?d.items:null;}
 catch(e){if(e instanceof AuthRequired)throw e;if(e instanceof HttpError&&e.status===404)batchOff=true;return null;}
}
async function batchBlock(ctx,id){
 if(!ctx.can('op.tenders.batch'))return null;
 let items=await batchQueue();if(!items)return null;
 const stateEl=el('p',{class:'meta',role:'status','aria-live':'polite'}),btn=el('button',{class:'btn big',type:'button'},icon('clock',24),' ادرسها الليلة');
 const paint=(extra='')=>{const e=items[id];stateEl.textContent=[extra,batchStateText(e)].filter(Boolean).join(' — ');btn.disabled=!!e&&e.state!=='failed';};
 paint();
 btn.addEventListener('click',async()=>{
  btn.disabled=true;let msg;
  try{msg=batchReplyText(await post('/api/aqsa/v1/suhail/batch/queue',{tender_id:id}));}
  catch(e){if(e instanceof AuthRequired)return ctx.onAuthLost();msg=batchReplyText(e instanceof HttpError?{error:e.code}:null);}
  items=(await batchQueue().catch(()=>null))||items;paint(msg);if(!items[id])btn.disabled=false;
 });
 return el('div',{class:'night'},btn,stateEl);
}
/** تفاصيل مناقصة المنصة (نفس لوحة الشاشة القديمة + التقييم وأسبابه) وأزرارها. */
async function platformBlock(ctx,id,t,uploadHere){
 const r=ratingInfo(t.rating?.color),link=itpUrl(id),docs=docLinks(t);
 const rows=detailRows(t,{money});
 const night=await batchBlock(ctx,id);
 return el('div',{class:'card mt14'},
  el('h3',{},'تفاصيل المناقصة'),
  r?el('p',{class:'rating'},el('span',{class:'dot '+r.cls}),el('b',{},r.label)):null,
  t.rating?.reasons?.length?el('ul',{class:'plain'},...t.rating.reasons.map(x=>el('li',{},x))):null,
  rows.length?el('dl',{class:'kv'},...rows.flatMap(([k,v])=>[el('dt',{},k),el('dd',{},v)])):null,
  el('div',{class:'actions'},
   link?el('a',{class:'btn ghost big',href:link,target:'_blank',rel:'noopener noreferrer'},'افتحها بالمنصة'):null,
   ...docs.map(d=>el('a',{class:'btn ghost big',href:d.url,target:'_blank',rel:'noopener noreferrer'},d.label)),
   uploadHere&&ctx.can('op.tenders.study')?el('a',{class:'btn primary big',href:'#/upload/'+encodeURIComponent(id)},icon('up',22),' ارفع وادرس'):null),
  night);
}
const VERDICT={enter:{cls:'',icon:'check',text:'ندخل'},skip:{cls:' skip',icon:'x',text:'ما ندخل'},unclear:{cls:' unclear',icon:'info',text:'مو واضح'}};
const CHECK={ok:{cls:'c-ok',icon:'check'},warn:{cls:'c-warn',icon:'warn'},bad:{cls:'c-bad',icon:'x'}};
async function storedStudy(id){
 try{return await get('/api/aqsa/v1/app/study/'+encodeURIComponent(id));}
 catch(e){if(e instanceof AuthRequired)throw e;return null;}
}
const list=(title,arr)=>Array.isArray(arr)&&arr.length?el('details',{class:'mt14'},el('summary',{},title,icon('go',20,'go')),
 el('div',{class:'body'},el('ul',{class:'plain'},...arr.map(x=>el('li',{},String(x)))))):null;
/** بطاقة الحكم من الدراسة المخزونة (Opus). كل سبب ويه رقم صفحته. */
function verdictCard(rec){
 const st=rec.study||{},r=st.recommendation,v=r&&VERDICT[r.verdict]||null;
 const date=rec.at?new Date(rec.at).toLocaleDateString('ar-IQ'):'';
 const nodes=[];
 if(v){
  nodes.push(el('div',{class:'verdict'+v.cls},
   el('div',{class:'head'},icon(v.icon,30),el('div',{},el('div',{class:'big'},v.text),el('small',{},r.headline))),
   (r.reasons||[]).length?el('ul',{class:'reasons'},...r.reasons.map(x=>el('li',{},el('div',{},x.text),
    ...(x.pages||[]).map(p=>el('span',{class:'page'},'ص '+p))))):null,
   el('div',{class:'by'},'درسها Opus من الوثيقة كاملة · '+date+' · كل سبب عليه رقم صفحته')));
 }else{
  nodes.push(el('div',{class:'verdict unclear'},el('div',{class:'head'},icon('tenders',30),el('div',{},el('div',{class:'big'},'الدراسة جاهزة'),el('small',{},'بدون حكم صريح'))),
   el('div',{class:'by'},'درسها Opus من الوثيقة كاملة · '+date)));
 }
 const checks=Array.isArray(st.legal_checks)?st.legal_checks:[];
 if(checks.length)nodes.push(el('div',{class:'card mt14'},el('h3',{},'فحوص التعليمات 1/2025'),
  el('ul',{class:'reasons'},...checks.map(c=>{const k=CHECK[c.status]||{cls:'c-ink3',icon:'info'};
   return el('li',{},el('span',{class:k.cls},icon(k.icon,22)),el('div',{},c.text_ar),c.rule?el('span',{class:'page'},c.rule):null);}))));
 nodes.push(list('الأهلية',st.eligibility_notes),list('التناقضات',st.contradictions),list('الناقص',st.missing_information));
 return el('div',{},...nodes.filter(Boolean));
}
function studyCard(ctx,study,id){
 if(study?.state==='ok'){
  return el('div',{class:'verdict unclear'},
   el('div',{class:'head'},icon('tenders',30),el('div',{},el('div',{class:'big'},'الدراسة جاهزة'),el('small',{},study.reviewed?'المدير راجعها':'تنتظر قرار المدير'))),
   el('div',{class:'by'},study.summary_ar||''),
   el('div',{class:'by'},'هذا ملخص. الدراسة كاملة وصلت بالتلغرام، وتكدر تطلب «حللها» من تحت.'));
 }
 return el('div',{class:'card mt14'},el('h3',{},'ماكو دراسة بعد'),
  el('p',{class:'meta'},ctx.can('op.tenders.study')?'ارفع وثائق المناقصة حتى تندرس.':'حارث يرفع الوثائق ويدرسها، وتوصلك هنا.'),
  ctx.can('op.tenders.study')?el('div',{class:'actions'},el('a',{class:'btn primary',href:'#/upload/'+encodeURIComponent(id)},icon('up',22),' ارفع وادرس')):null);
}

/** تحديد المناقصة بالخادم مثل التطبيق القديم: بحث بعنوانها ثم «افتح المناقصة المحددة». */
async function selectOnServer(api,conversation,t){
 const turn=(text,action)=>api.turn({request_id:crypto.randomUUID(),conversation_id:conversation,text,client:'aqsa-live',...(action?{action}:{})});
 const phrase=searchPhrase(t.title)||searchPhrase(t.issuer||t.entity||'');
 if(phrase){const found=await turn('دور مناقصات '+phrase);if(!(found?.data?.items||[]).some(x=>x?.id===t.id))return null;}
 const opened=await turn('افتح المناقصة المحددة',{type:'open_tender',tender_id:t.id});
 return opened?.data?.kind==='get_tender_details'?turn:null;
}
function actionsBlock(ctx,t){
 const api=createApi({useSessionCsrf:true}),conversation=crypto.randomUUID();
 const reply=el('div',{class:'note',role:'status','aria-live':'polite',hidden:true});
 let turn=null,busy=false;
 const run=async a=>{
  if(busy)return;busy=true;reply.hidden=false;reply.replaceChildren(icon('clock',20),'دا أشتغل على «'+a.label+'»…');
  try{
   turn=turn||await selectOnServer(api,conversation,t);
   if(!turn){reply.replaceChildren(icon('info',20),'ما گدرت أحدد هالمناقصة بالخادم. جرّب من شاشة المناقصات.');return;}
   const res=await turn(a.say);
   reply.replaceChildren(icon('info',20),res?.speech_text||'انطلب. تابع الإشعارات.');
  }catch(e){if(e?.name==='AuthRequired'||e instanceof AuthRequired)return ctx.onAuthLost();reply.replaceChildren(icon('warn',20),e?.message||errorText(e));}
  finally{busy=false;}
 };
 const shown=ACTIONS.filter(a=>!a.cap||ctx.can(a.cap));
 return el('details',{class:'mt14'},el('summary',{},icon('tools',22),'شغلات ثانية',icon('go',20,'go')),
  el('div',{class:'body'},el('div',{class:'tiles'},...shown.map(a=>el('button',{type:'button',class:'tile',on:{click:()=>run(a)}},
   el('span',{class:'ic'},icon(a.icon,24)),el('b',{},a.label)))),reply));
}

function decisionBar(ctx,id,title,current,analysis,onDone){
 if(ctx.role!=='director')return null;
 const go=async decision=>{
  const enter=decision==='enter';
  const ans=await confirmSheet({title:enter?'ندخل بهالمناقصة؟':'ما ندخل بهالمناقصة؟',
   text:(enter?'حارث يبدي يجهّز الحزمة بعد قرارك.':'المناقصة تتسكّر وما تنجهّز حزمة.')+' القرار يوصل لحارث مباشرة.',
   okLabel:enter?'نعم، ندخل':'نعم، ما ندخل',okClass:enter?'ok':'bad',note:true,notePlaceholder:'ملاحظة لحارث (اختياري)'});
  if(!ans.ok)return;
  try{
   // «ندخل» ينربط بالدراسة اللي انعرضت هنا (نفس hq): بدونها الخادم يرفض بـ MANAGER_REVIEWED_ANALYSIS_REQUIRED.
   await post('/api/aqsa/v1/app/decision',{tender_id:id,decision,title:String(title||'').slice(0,200),note:ans.note,
    ...(analysis?{analysis_job_id:analysis,analysis_reviewed:true}:{})});
   toast(enter?'انحفظ قرارك: ندخل ✓':'انحفظ قرارك: ما ندخل');onDone();
  }catch(e){
   if(e instanceof AuthRequired)return ctx.onAuthLost();
   toast(e instanceof HttpError&&e.code==='MANAGER_REVIEWED_ANALYSIS_REQUIRED'?'«ندخل» يحتاج دراسة جاهزة ومعروضة هنا أول.':e instanceof HttpError&&e.status===404?'القرار من التطبيق بعده مطفي. استعمل صفحة القرارات القديمة.':'ما انحفظ القرار: '+errorText(e),{bad:true,ms:7000});
  }
 };
 return el('div',{class:'decision'},el('div',{class:'in'},
  el('div',{class:'q'},current&&current!=='pending'?'تكدر تغيّر قرارك. يوصل لحارث مباشرة.':'قرارك يوصل لحارث مباشرة'),
  el('div',{class:'actions'},
   el('button',{type:'button',class:'btn ok big',on:{click:()=>go('enter')}},icon('check',24),' ندخل'),
   el('button',{type:'button',class:'btn bad big',on:{click:()=>go('skip')}},icon('x',22),' ما ندخل'))));
}

export async function renderTender(ctx,id){
 const bar=appBar({title:'تفاصيل المناقصة',back:'#/tenders'});
 const app=el('div',{class:'app'},bar,loading(2));
 // الدراسة المحفوظة تكفي لحالها: مناقصة من «ينتظر قرارك» ممكن ما تكون بالسجل ولا بقائمة الشاشة.
 const [{ws,why,error},stored]=await Promise.all([workspace(id),storedStudy(id)]);
 const base=await findTender(id),st=stored?.study?.tender||null;
 app.lastChild.remove();
 if(!ws&&!base&&!st){
  app.append(el('div',{class:'state'+(why==='ERROR'?' err':'')},el('b',{},'ما لگينا المناقصة'),why==='ERROR'?errorText(error):'افتحها من قائمة المناقصات.'));
  return app;
 }
 const isoDay=v=>/^\d{4}-\d{2}-\d{2}/.test(String(v??''))?String(v).slice(0,10):null;
 const iqd=v=>{const n=Number(String(v??'').replace(/[^\d]/g,''));return Number.isSafeInteger(n)&&n>0?n:null;};
 const h=ws?.header?.state==='ok'?ws.header:{title:base?.title||st?.title,entity:base?.issuer||st?.entity,number:st?.number||null,
  closing_date:base?.closing_date||isoDay(st?.closing),estimated_cost_iqd:iqd(st?.estimated_cost),
  itp_url:/^\d{1,20}$/.test(id)?'https://itp.iq/BUSINESS/tenders/'+id:null};
 app.append(headCard(h));
 if(base)app.append(await platformBlock(ctx,id,base,!!stored?.study));
 else if(h.itp_url)app.append(el('p',{class:'meta mt8'},el('a',{class:'btn ghost big',href:h.itp_url,target:'_blank',rel:'noopener noreferrer'},'افتحها بالمنصة')));
 const s=ws?.sections||{};
 const d=s.decision?.state==='ok'?s.decision:null;
 if(d&&DECIDED[d.decision])app.append(el('div',{class:'decided'},el('span',{class:'chip '+DECIDED[d.decision].cls},icon(DECIDED[d.decision].icon,16),DECIDED[d.decision].text)));
 if(ws?.next_step?.text_ar)app.append(el('div',{class:'note'},icon('info',20),ws.next_step.text_ar));
 // مناقصة من المنصة بدون سجل ولا دراسة: هذا الطبيعي، فما نطلّع ملاحظة تحيّر. بس الخطأ الحقيقي يبين.
 if(!ws&&!stored?.study&&why==='ERROR')app.append(offNote('ما گدرنا نجيب تفاصيل السجل هسة.'));
 app.append(stored?.study?verdictCard(stored):studyCard(ctx,s.study,id));
 app.append(actionsBlock(ctx,{id,title:h.title,issuer:h.entity}));
 let analysis=null;
 if(ctx.role==='director'&&s.study?.state==='ok'&&!stored?.study){
  try{const r=await get('/api/aqsa/v1/app/decisions');
   const evals=(r?.evals||[]).filter(e=>String(e.tender)===id&&e.purpose==='tender_analysis'&&e.status==='done'&&e.id);
   analysis=evals.length?String(evals.reduce((a,b)=>Number(b.upd??b.at??0)>=Number(a.upd??a.at??0)?b:a).id):null;}
  catch(e){if(e instanceof AuthRequired)throw e;}
 }
 if(stored?.study&&stored.job_id)analysis=String(stored.job_id); // نفس الدراسة اللي انعرضت
 const dbar=decisionBar(ctx,id,h.title,d?.decision,analysis,()=>ctx.rerender());
 if(dbar){app.classList.add('has-decision');app.append(dbar);}
 return app;
}
