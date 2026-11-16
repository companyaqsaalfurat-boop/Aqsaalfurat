// رفع مناقصة ودراستها (Opus): اختار PDF، اختار المناقصة، شوف التقدير، ابدي. النتيجة تنحفظ وتبين بصفحة المناقصة.
import {get,post,errorText,AuthRequired,HttpError} from './http.mjs';
import {el,icon,toast,loading,appBar} from './ui.mjs';

const MAX_BYTES=20*1024*1024; // نفس DOCUMENT_LANE_LIMITS.maxPdfBytes بالخادم
const TOO_BIG='الملف أكبر من 20 ميغا. صغّره أو قسّمه، والرفع الكبير يشتغل بعد تفعيل R2';
const STUDY='/api/aqsa/v1/suhail/documents/study';

function readBase64(file){
 return new Promise((resolve,reject)=>{
  const r=new FileReader();
  r.onerror=()=>reject(new Error('READ_FAILED'));
  r.onload=()=>{const s=String(r.result||''),i=s.indexOf(',');resolve(i>=0?s.slice(i+1):'');};
  r.readAsDataURL(file);
 });
}
const studyError=e=>e instanceof HttpError?({
 AI_CONSENT_REQUIRED:'لازم توافق على الصرف أول.',SUHAIL_DOCUMENT_LANE_DISABLED:'مسار الدراسة مطفي هسة.',
 OWNER_ONLY:'الدراسة لحارث بس.',PAYLOAD_TOO_LARGE:TOO_BIG,INVALID_PDF:'الملف مو PDF صحيح.',
 BUDGET_EXCEEDED:'سقف الذكاء الشهري وصل حده.',TIMEOUT:'الدراسة تأخرت. شيّك صفحة المناقصة بعد شوية، يمكن خلصت.'
}[e.code]||errorText(e)):errorText(e);

export async function renderUpload(ctx,presetId=''){
 if(!ctx.can('op.tenders.study'))return el('div',{class:'app'},appBar({title:'ارفع مناقصة وادرسها',back:'#/'}),el('div',{class:'state'},el('b',{},'الدراسة لحارث بس'),'هالشاشة مو من صلاحيتك.'));
 const st={file:null,tender:presetId?{id:presetId,title:''}:null,estimate:null,busy:false};
 const fileInput=el('input',{type:'file',accept:'application/pdf,.pdf',id:'upFile',class:'visually-hidden'});
 // زر كبير بالعربي بدل زر المتصفح الإنگليزي «Choose File».
 const fileLabel=el('label',{for:'upFile',class:'drop'},el('div',{class:'circle'},icon('up',34)),el('b',{},'اختار ملف PDF من الموبايل'),el('span',{},'لحد 20 ميغا'));
 const fileInfo=el('p',{class:'meta mt8',role:'status'});
 const picked=el('div',{class:'mt8'});
 const q=el('input',{type:'search',placeholder:'دوّر بعنوان المناقصة أو جهتها','aria-label':'دوّر بالمناقصات',maxlength:200});
 const results=el('div',{class:'list mt8',hidden:true});
 // مناقصة أو دعوة مو بالمنصة (وصلت بالإيميل مثلاً): نعطيها رقم داخلي m-<تاريخ>-<عشوائي> حتى تنحفظ دراستها ويقرر بيها المدير.
 const manualTitle=el('input',{type:'text',placeholder:'اسم المناقصة والجهة (مثلاً: دعوة كهرباء كركوك 3/2026)','aria-label':'اسم المناقصة',maxlength:200});
 const manual=el('details',{class:'mt8'},el('summary',{},'مو بالمنصة؟ اكتب اسمها'),
  el('div',{class:'body'},manualTitle,el('button',{type:'button',class:'btn ghost mt8',on:{click:()=>{
   const title=manualTitle.value.trim();if(title.length<4){manualTitle.focus();return;}
   const day=new Date().toISOString().slice(0,10).replace(/-/g,'');
   const rnd=[...crypto.getRandomValues(new Uint8Array(3))].map(b=>b.toString(16).padStart(2,'0')).join('');
   st.tender={id:'m-'+day+'-'+rnd,title};manualTitle.value='';refresh();if(st.file)estimate();}}},'اعتمد هالاسم')));
 const est=el('div',{class:'note',role:'status','aria-live':'polite',hidden:true});
 const go=el('button',{type:'button',class:'btn primary big mt14',disabled:true},icon('tenders',24),' ابدي الدراسة');
 const prog=el('div',{class:'note',role:'status','aria-live':'polite',hidden:true});
 const tenderBox=el('div',{});
 const refresh=()=>{
  picked.replaceChildren(...(st.tender?[el('div',{class:'picked'},el('span',{},st.tender.title||('مناقصة '+st.tender.id)),
   presetId?null:el('button',{type:'button',class:'btn ghost',on:{click:()=>{st.tender=null;st.estimate=null;refresh();}}},'غيّرها'))]:[]));
  tenderBox.hidden=!!st.tender;
  go.disabled=st.busy||!(st.file&&st.tender&&st.estimate);
 };
 const body=file=>({request_id:crypto.randomUUID(),tender_id:st.tender.id,name:file.name.slice(0,200),task:'new_study'});
 let reqId='';
 async function estimate(){
  st.estimate=null;est.hidden=true;refresh();
  if(!st.file||!st.tender)return;
  est.hidden=false;est.replaceChildren(icon('clock',20),'دا أحسب التقدير…');
  try{
   const b64=await readBase64(st.file);reqId=crypto.randomUUID();
   const r=await post(STUDY,{...body(st.file),request_id:reqId,pdf_base64:b64,dry_run:true},{timeoutMs:60000});
   const usd=Number(r?.estimate_micros_max)/1e6;
   st.estimate=Number.isFinite(usd)?usd:0;
   est.replaceChildren(icon('coin',20),'تقريباً '+(st.estimate<0.01?'أقل من 0.01':st.estimate.toFixed(2))+'$ (حد أقصى)'+(r.cached?' · الجواب محفوظ من قبل':''));
  }catch(e){
   if(e instanceof AuthRequired)return ctx.onAuthLost();
   est.replaceChildren(icon('warn',20),studyError(e));
  }
  refresh();
 }
 fileInput.addEventListener('change',()=>{
  const f=fileInput.files?.[0];st.file=null;st.estimate=null;est.hidden=true;fileInfo.textContent='';
  if(f){
   if(!/\.pdf$/i.test(f.name))fileInfo.textContent='اختار ملف PDF.';
   else if(f.size>MAX_BYTES)fileInfo.textContent=TOO_BIG;
   else{st.file=f;fileInfo.textContent=f.name+' · '+(f.size/1048576).toFixed(1)+' ميغا';}
  }
  refresh();if(st.file&&st.tender)estimate();
 });
 let timer=0;
 q.addEventListener('input',()=>{
  clearTimeout(timer);
  timer=setTimeout(async()=>{
   const v=q.value.trim();if(v.length<2){results.hidden=true;return;}
   results.hidden=false;results.replaceChildren(loading(1));
   try{
    const r=await get('/api/aqsa/v1/tenders?query='+encodeURIComponent(v));
    const items=(r?.items||[]).slice(0,8);
    results.replaceChildren(...(items.length?items.map(t=>el('button',{type:'button',class:'row',on:{click:()=>{
     st.tender={id:String(t.id),title:String(t.title||'')};results.hidden=true;q.value='';refresh();if(st.file)estimate();}}},
     el('div',{class:'txt'},el('div',{class:'t'},t.title),el('div',{class:'s'},t.issuer||t.governorate||'')))):[el('p',{class:'meta'},'ماكو نتائج.')]));
   }catch(e){if(e instanceof AuthRequired)return ctx.onAuthLost();results.replaceChildren(el('p',{class:'meta'},errorText(e)));}
  },350);
 });
 go.addEventListener('click',async()=>{
  if(st.busy||!st.file||!st.tender)return;
  st.busy=true;refresh();
  prog.hidden=false;prog.replaceChildren(icon('clock',20),el('div',{},'Opus دا يقرا الوثيقة… ممكن ياخذ دقيقتين',el('div',{class:'progress'},el('i',{}))));
  try{
   const b64=await readBase64(st.file);
   const r=await post(STUDY,{...body(st.file),request_id:crypto.randomUUID(),pdf_base64:b64,consent:'I_APPROVE_PAID_AI_REQUEST'},{timeoutMs:300000});
   if(r&&r.ok===false)throw new HttpError(r.reason||'STUDY_FAILED',200);
   toast(r?.persisted===false?'الدراسة خلصت بس ما انحفظت للمدير. جرّب مرة ثانية.':'خلصت الدراسة وانحفظت.',{bad:r?.persisted===false,ms:6000});
   location.hash='#/tender/'+encodeURIComponent(st.tender.id);
  }catch(e){
   if(e instanceof AuthRequired)return ctx.onAuthLost();
   prog.replaceChildren(icon('warn',20),studyError(e));st.busy=false;refresh();
  }
 });
 const app=el('div',{class:'app'},
  appBar({title:'ارفع مناقصة وادرسها',sub:'الدراسة بـ Opus',back:presetId?'#/tender/'+encodeURIComponent(presetId):'#/tools'}),
  el('p',{class:'pagehint'},'Opus يقرا الوثيقة كاملة ويطلع حكم ويه أرقام الصفحات'),
  el('div',{class:'card mt14'},el('h3',{},'1. ملف المناقصة'),fileInput,fileLabel,fileInfo),
  el('div',{class:'card mt14'},el('h3',{},'2. المناقصة'),picked,
   (tenderBox.append(el('label',{class:'search'},icon('search',22),q),results,manual),tenderBox)),
  el('div',{class:'card mt14'},el('h3',{},'3. التقدير'),est,el('p',{class:'meta mt8'},'الدراسة تنصرف من سقف الذكاء الشهري.'),go,prog));
 refresh();
 return app;
}
