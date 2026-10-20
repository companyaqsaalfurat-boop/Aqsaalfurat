import {understand} from './core.js';
const $ = id => document.getElementById(id);
let pin='', data=null, context={}, lastInteraction=Date.now(), refreshTimer, idleTimer, busy=false;
let sessionGeneration=0, activeStatus=null, snapshotAt=0, snapshotClock=0;
let recognition=null, listenTimer, micGeneration=0, speechGeneration=0, muted=false;
let costText='',costImport=false,costQuotes=false,costGeneration=0,costController=null,costBusy=false;
const Recognition=window.SpeechRecognition||window.webkitSpeechRecognition;
const text=(id,value)=>{$(id).textContent=value};
function state(mode,label){document.body.dataset.mode=mode;text('state',label)}
function stopVoice(){micGeneration++;speechGeneration++;clearTimeout(listenTimer);if(recognition){recognition.abort();recognition=null}window.speechSynthesis?.cancel();$('mic').setAttribute('aria-pressed','false')}
function idle(){clearCosting();stopVoice();context={};activeStatus=null;$('status-panel').hidden=true;state('idle','جاهز لطلب جديد');$('detail').hidden=true;text('list-title','شريط الفرص');lastInteraction=Date.now();renderCards(data?.items||[],true)}
function speak(message){
  if(muted||!$('speak').checked||!window.speechSynthesis)return;
  const voice=window.speechSynthesis.getVoices().find(v=>v.localService&&v.lang.startsWith('ar'));
  if(!voice){text('voice-note','ما متوفر صوت عربي محلي بالجهاز. الرد يبقى ظاهر بالشاشة.');return}
  const utterance=new SpeechSynthesisUtterance(message);utterance.voice=voice;utterance.lang=voice.lang;
  const generation=++speechGeneration, mode=document.body.dataset.mode, label=$('state').textContent;
  const active=()=>generation===speechGeneration&&!!pin&&!muted&&$('speak').checked;
  utterance.onstart=()=>{if(active())state('speaking','دا أحچي')};
  utterance.onend=()=>{if(active())state(mode,label)};
  utterance.onerror=()=>{if(active())state(mode,label)};window.speechSynthesis.speak(utterance);
}
function renderCards(items,scroll=false){
  const cards=$('cards');cards.replaceChildren();
  const visible=items.slice(0,scroll?12:30);
  context.ids=visible.map(x=>x.id);
  const render=(item,index,duplicate=false)=>{
    const card=document.createElement('button');card.className='card';
    for(const [tag,value] of [['strong',`${index+1}. ${item.title||'عنوان غير متوفر'}`],['small',item.entity||'الجهة غير متوفرة']]){const e=document.createElement(tag);e.textContent=value;card.append(e)}
    const meta=document.createElement('div');meta.className='meta';
    const gov=document.createElement('span');gov.textContent=item.gov||'المحافظة غير محددة';
    const closing=document.createElement('span');closing.textContent='الغلق: '+(item.close||'غير متوفر');meta.append(gov,closing);card.append(meta);
    if(duplicate){card.tabIndex=-1;card.setAttribute('aria-hidden','true')}
    card.onclick=()=>{lastInteraction=Date.now();stopVoice();context.selected=item.id;showDetail(item.id)};
    cards.append(card);
  };
  visible.forEach((item,i)=>render(item,i));
  const animate=scroll&&visible.length>=4;
  if(animate)visible.forEach((item,i)=>render(item,i,true));cards.classList.toggle('scrolling',animate);
  if(!visible.length){const p=document.createElement('p');p.textContent='ماكو نتائج ضمن البيانات المحمّلة.';cards.append(p)}
  $('viewport').scrollTop=0;
}
function showDetail(id){
  const item=data?.items.find(x=>x.id===id);if(!item){text('answer','المناقصة ما عادت ضمن البيانات المحمّلة. ابحث مرة ثانية.');return}
  clearCosting(false);activeStatus=null;$('status-panel').hidden=true;
  state('work','تفاصيل المناقصة · قراءة فقط');$('detail').hidden=false;text('detail-title',item.title);
  const dl=$('detail-fields');dl.replaceChildren();
  for(const [label,value] of [['رقم المناقصة',item.number],['الجهة',item.entity],['المحافظة',item.gov],['الغلق',item.close],['التخميني من المصدر',item.cost?`${item.cost} ${item.cur||'عملة غير محددة'}`:null]]){
    const dt=document.createElement('dt');dt.textContent=label;const dd=document.createElement('dd');dd.textContent=value||'غير متوفر — يحتاج تحقق';dl.append(dt,dd);
  }
}
function showStatus(kind){
  clearCosting(false);
  activeStatus=kind;$('detail').hidden=true;$('status-panel').hidden=false;
  state('work','حالة مسجّلة · قراءة فقط');
  const rows=$('status-items');rows.replaceChildren();
  const at=value=>value?new Date(value).toLocaleString('ar-IQ',{timeZone:'Asia/Baghdad'}):'وقت غير متوفر';
  text('status-observed','آخر قراءة للسجل: '+at(snapshotAt)+' · ما أرسلنا أي طلب تنفيذ من هالمعاينة.');
  let message;
  if(kind==='laptop_status'){
    text('status-title','اتصال الحاسبة الرئيسية');
    const laptop=data?.laptop;
    const observedNow=snapshotAt+Math.max(0,performance.now()-snapshotClock);
    const recent=laptop&&Number.isFinite(laptop.seen)&&laptop.seen>0&&laptop.seen<=snapshotAt&&observedNow-laptop.seen<600000;
    message=!laptop?'حالة الحاسبة مخفية حسب الصلاحية الحالية.':recent?'آخر قراءة بيها نبضة حديثة من الحاسبة؛ مو تأكيد تنفيذ أي مهمة.':'ماكو نبضة حديثة من الحاسبة حسب آخر قراءة؛ الاتصال الحالي مو مؤكد.';
    if(laptop){const li=document.createElement('li');li.textContent='آخر نبضة: '+at(laptop.seen);rows.append(li)}
  }else{
    text('status-title','حالات مهام NEXUS');
    const tasks=data?.tasks;
    message=!tasks?'حالات المهام مخفية حسب الصلاحية الحالية.':!tasks.available?'تعذّر قراءة سجل المهام؛ ما نكدر نحدد حالتها.':!tasks.items.length?'ماكو مهام NEXUS بالسجل حسب آخر قراءة. هالمعاينة ما أنشأت أي مهمة.':'هاي حالات NEXUS حسب آخر قراءة؛ مو تأكيد تنفيذ من الحاسبة، وما ربطنا طلبك الصوتي بمهمة معيّنة.';
    const labels={new:'جديدة بالسجل',working:'قيد العمل حسب السجل',done:'مُبلّغ عنها منجزة — مو تنفيذ مؤكد',cancel:'ملغاة بالسجل',unknown:'حالة غير معروفة'};
    if(tasks?.available)for(const item of tasks.items){
      const li=document.createElement('li'),title=document.createElement('strong'),meta=document.createElement('small');
      title.textContent=item.title;meta.textContent=`${labels[item.status]||labels.unknown} · ${item.id} · ${at(item.updated)}`;
      li.append(title,meta);rows.append(li);
    }
  }
  text('answer',message);return message;
}
function run(command){
  clearCosting(false);
  if(!data||!command.trim())return;lastInteraction=Date.now();stopVoice();state('assistant','دا أعرض طلبك');
  activeStatus=null;$('status-panel').hidden=true;
  text('transcript',command);const result=understand(command,context,data.items);context=result.context;text('answer',result.message);
  if(result.kind==='search'){text('list-title','نتائج طلبك');const byId=new Map(data.items.map(x=>[x.id,x]));renderCards(result.ids.map(id=>byId.get(id)).filter(Boolean));$('detail').hidden=true}
  if(result.kind==='detail')showDetail(result.id);
  if(result.kind==='blocked'){state('work','لم يُرسل أي طلب تنفيذ');$('detail').hidden=true}
  speak(result.kind==='task_status'||result.kind==='laptop_status'?showStatus(result.kind):result.message);
}
async function refresh(){
  if(!pin||busy||document.hidden)return;busy=true;
  const generation=sessionGeneration;
  try{
    const r=await fetch('/live/data',{headers:{'X-Office-Pin':pin},cache:'no-store',signal:AbortSignal.timeout(10000)});
    if(generation!==sessionGeneration)return false;
    if(r.status===403||r.status===429){lock();text('login-error','انتهى الدخول أو الرمز مو صحيح.');return}
    if(!r.ok)throw Error('unavailable');const next=await r.json();
    if(generation!==sessionGeneration)return false;
    if(!next.ok||!Array.isArray(next.items))throw Error('invalid');data=next;
    $('costing-panel').hidden=!canCost();if(!canCost())clearCosting();
    snapshotAt=Number.isFinite(next.now)&&next.now>0?next.now:Date.now();snapshotClock=performance.now();
    text('connection',next.demo?'بيانات اختبار':'متصل بالمصدر المخزّن');
    text('source-label',next.demo?'بيانات مصطنعة للاختبار — ليست مناقصات فعلية':'قراءة من KV فقط · لا تشغيل للابتوب');
    text('total',String(next.items.length));const age=next.at?Math.max(0,Math.floor((Date.now()-next.at)/60000)):null;
    text('freshness',`${next.at?'آخر تحديث '+new Date(next.at).toLocaleString('ar-IQ',{timeZone:'Asia/Baghdad'}):'وقت التحديث غير متوفر'}${age===null||age>60?' · البيانات تحتاج تحديث بالمصدر':''} · ${next.items.length} من ${next.total??next.items.length}`);
    text('laptop',next.laptop?(next.laptop.online?'وصلت نبضة حديثة من الحاسبة':'ماكو نبضة حديثة من الحاسبة'):'حالة الحاسبة مخفية حسب الصلاحية');
    if(document.body.dataset.mode==='idle')renderCards(next.items,true);
    else {
      const byId=new Map(next.items.map(x=>[x.id,x]));
      renderCards((context.ids||[]).map(id=>byId.get(id)).filter(Boolean));
      if(context.selected&&!byId.has(context.selected)){
        context.selected=null;$('detail').hidden=true;text('answer','المناقصة ما عادت ضمن البيانات المحمّلة. ابحث مرة ثانية.');
      }else if(context.selected&&!$('detail').hidden)showDetail(context.selected);
      if(activeStatus)showStatus(activeStatus);
    }
    return true;
  }catch{if(generation===sessionGeneration){text('connection','الاتصال منقطع — آخر بيانات محفوظة بالشاشة');text('freshness','تعذّر تحديث المصدر. المعلومات الظاهرة قديمة، وما أرسلنا أي طلب تنفيذ.')}return false}finally{busy=false}
}
function lock(){
  sessionGeneration++;
  clearCosting();$('costing-panel').hidden=true;
  stopVoice();clearInterval(refreshTimer);clearInterval(idleTimer);pin='';data=null;context={};muted=false;activeStatus=null;snapshotAt=0;snapshotClock=0;
  $('workspace').hidden=true;$('login').hidden=false;$('logout').hidden=true;$('pin').value='';$('command').value='';
  $('voice-consent').checked=false;$('speak').checked=false;$('mic').disabled=true;$('mute').setAttribute('aria-pressed','false');
  text('mute','كتم المايك والصوت');text('transcript','');text('answer','گلي: «مناقصات كركوك»، وبعدين «شوف الثانية».');text('connection','الشاشة مقفلة');
  $('cards').replaceChildren();$('detail-fields').replaceChildren();text('detail-title','');text('source-label','لا طباعة ولا إرسال وظائف من هذه الشاشة');
  $('status-panel').hidden=true;$('status-items').replaceChildren();text('status-title','');text('status-observed','');
}
$('login-form').onsubmit=async event=>{event.preventDefault();if(busy)return;const generation=++sessionGeneration;pin=$('pin').value;$('pin').value='';text('login-error','');
  const loaded=await refresh();if(generation!==sessionGeneration)return;
  if(loaded){$('login').hidden=true;$('workspace').hidden=false;$('logout').hidden=false;idle();refreshTimer=setInterval(refresh,120000);idleTimer=setInterval(()=>{if(Date.now()-lastInteraction>Number($('idle-seconds').value)*1000)idle()},5000)}else if(pin){pin='';text('login-error','تعذّر تحميل المناقصات. تحقق من الاتصال وبيانات المصدر.')}};
$('command-form').onsubmit=event=>{event.preventDefault();run($('command').value);$('command').value=''};
function canCost(){return !!pin&&data?.demo===true&&data?.capabilities?.local_costing===true}
function clearCosting(clearInput=true){
  costGeneration++;costController?.abort();costController=null;costBusy=false;
  $('cost-calculate').disabled=false;$('cost-result').hidden=true;
  for(const id of ['cost-summary','cost-issues','cost-lines'])$(id).replaceChildren();
  for(const id of ['cost-result-title','cost-scope','cost-count','cost-provenance'])text(id,'');
  if(clearInput){costText='';costImport=false;costQuotes=false;$('cost-file').value=''}
  text('cost-message',costText?'الجدول المختار جاهز للحساب.':'اختار جدولاً مهيأ أو جرّب المثال الوهمي.');
}
function displayCostReport(report){
  const amount=value=>typeof value==='string'&&/^-?\d+$/.test(value);
  if(!report||report.schemaVersion!==1||report.currency!=='IQD'||typeof report.complete!=='boolean'||
    !amount(report.known_subtotal)||!Array.isArray(report.lines)||report.lines.length>1000||
    !Array.isArray(report.missing)||!Array.isArray(report.warnings)||
    (report.complete?(!amount(report.estimate_total)||!amount(report.target_price)):(report.estimate_total!==null||report.target_price!==null)))throw Error('invalid report');
  const add=(tag,value)=>{const el=document.createElement(tag);el.textContent=value;return el};
  const dinars=value=>amount(value)?value.replace(/\B(?=(\d{3})+(?!\d))/g,',')+' دينار':'غير مكتمل';
  text('cost-result-title',report.complete?'الحسبة جاهزة · مو سعر عطاء معتمد':'الحسبة ناقصة · ماكو مجموع نهائي');
  text('cost-scope',`تاريخ الحسبة: ${report.as_of} · تخص المدخلات فقط، مو ضمان اكتمال كل كلف المشروع. بيانات التحقق المدخلة مو موافقة رسمية.`);
  const summary=$('cost-summary');summary.replaceChildren();
  for(const [label,value] of [['مجموع الأسطر المسعّرة',report.known_subtotal],['كلفة المدخلات والكلف الصريحة',report.estimate_total],['سعر حسابي حسب هدف الربح',report.target_price]])summary.append(add('dt',label),add('dd',dinars(value)));
  if(report.complete){
    for(const [label,key] of [['كلف إدارية صريحة','overhead'],['احتياط صريح','risk'],['ضريبة صريحة','tax']])summary.append(add('dt',label),add('dd',dinars(report.charges?.[key])));
    summary.append(add('dt','هدف الربح المدخل'),add('dd',`${report.policy?.profit_mode==='margin'?'هامش من سعر البيع':'زيادة على الكلفة'} · ${report.policy?.profit_pct||'0'}%`));
    if(report.policy?.tax_basis==='provided_contract_value')summary.append(add('dt','أساس الضريبة'),add('dd','قيمة العقد المعطاة: '+report.policy.contract_value+' دينار'));
  }
  const reasons={missing_price:'السعر ناقص',unit_mismatch:'وحدة السعر مختلفة',material_mismatch:'السعر لمادة ثانية',unverified_price:'السعر غير موثّق',historical_price:'السعر تاريخي ويحتاج إذناً صريحاً',missing_fx_rate:'سعر الصرف الموثّق ناقص',unverified_fx_rate:'سعر الصرف غير موثّق',historical_fx_rate:'سعر الصرف تاريخي'};
  const evidence={verified:'موثّق حسب البيانات المدخلة',historical:'تاريخي',unverified:'غير موثّق'};
  $('cost-issues').replaceChildren();
  for(const issue of report.missing.slice(0,50))$('cost-issues').append(add('li',`${issue.line_id}: ${reasons[issue.reason]||'بيانات تحتاج مراجعة'}`));
  if(report.warnings.length)$('cost-issues').append(add('li','تنبيه: استُخدمت بيانات تاريخية بإذن إعدادات الحسبة؛ مو أسعار حالية مؤكدة.'));
  $('cost-lines').replaceChildren();
  text('cost-count',`أعرض ${Math.min(50,report.lines.length)} من ${report.lines.length} سطر؛ الحساب يشمل كل الأسطر المدخلة. النواقص: ${report.missing.length}.`);
  for(const line of report.lines.slice(0,50)){
    const li=add('li','');li.append(add('strong',line.material_id),add('small',`${line.quantity} ${line.unit} · ${dinars(line.amount)}${line.historical?' · بيانات تاريخية':''}`));
    if(line.price){li.append(add('small',`سعر الوحدة: ${line.price.amount} ${line.price.currency} · المصدر: ${line.price.source} · ${line.price.observed_on} · ${line.price.location} · الحالة: ${evidence[line.price.verification]||'تحتاج مراجعة'}`));}
    if(line.fx_rate)li.append(add('small',`التحويل: ${line.fx_rate.rate} IQD/USD · المصدر: ${line.fx_rate.source} · ${line.fx_rate.observed_on} · ${line.fx_rate.location}`));
    $('cost-lines').append(li);
  }
  $('cost-result').hidden=false;state('work',report.complete?'نتيجة حسبة محلية':'بيانات الكلفة ناقصة');
}
function displayQuotationComparison(value){
  const amount=v=>typeof v==='string'&&/^\d+$/.test(v);
  const dinars=v=>amount(v)?v.replace(/\B(?=(\d{3})+(?!\d))/g,',')+' دينار':'لا يوجد مجموع مقارنة صالح';
  if(!value||value.schemaVersion!==1||value.currency!=='IQD'||value.scope!=='provided_lines_only_not_procurement_recommendation'||!Array.isArray(value.quotes)||!value.quotes.length||value.quotes.length>10)throw Error('comparison');
  for(const quote of value.quotes){
    const report=quote.report;
    if(!quote.terms||!['included','excluded','unknown'].includes(quote.terms.delivery)||!['included','excluded','unknown'].includes(quote.terms.tax)||!['current','expired','unknown'].includes(quote.validity)||!report||report.schemaVersion!==1||report.currency!=='IQD'||typeof report.complete!=='boolean'||!amount(report.known_subtotal)||!Array.isArray(report.lines)||report.lines.length>500||!Array.isArray(report.missing))throw Error('comparison');
    if(quote.comparison_total!==null&&(!amount(quote.comparison_total)||!report.complete||quote.validity!=='current'||quote.comparison_total!==report.estimate_total))throw Error('comparison');
  }
  const add=(tag,value)=>{const el=document.createElement(tag);el.textContent=value;return el};
  text('cost-result-title','مقارنة عروض مدخلة · مو قرار شراء');
  text('cost-scope',`تاريخ المقارنة: ${value.as_of} · نفس الكميات بكل عرض. المبالغ تخص المدخلات فقط؛ لا إضافة تلقائية للشحن أو الضرائب أو كلف ناقصة، ولا اختيار مورد.`);
  text('cost-provenance','أسماء الموردين والمصادر والشروط بيانات مدخلة؛ مو تصديق للجهة أو للسعر. العرض المنتهي أو مجهول الصلاحية ما عنده مجموع مقارنة صالح.');
  $('cost-summary').replaceChildren(add('dt','عدد العروض المدخلة'),add('dd',String(value.quotes.length)));
  $('cost-lines').replaceChildren();$('cost-issues').replaceChildren();
  const terms={included:'مشمول حسب العرض',excluded:'مستبعد',unknown:'غير معروف'};
  const validity={current:'ضمن التاريخ المدخل',expired:'منتهي',unknown:'صلاحية غير معروفة'};
  const reasons={missing_price:'سعر ناقص',unit_mismatch:'اختلاف الوحدة',material_mismatch:'اختلاف المادة',unverified_price:'سعر غير موثّق',historical_price:'سعر تاريخي',missing_fx_rate:'تحويل موثّق ناقص',unverified_fx_rate:'تحويل غير موثّق',historical_fx_rate:'تحويل تاريخي'};
  for(const quote of value.quotes){
    const li=add('li','');li.append(add('strong',quote.supplier),add('small',`مرجع العرض: ${quote.reference} · ${validity[quote.validity]} · ينتهي: ${quote.valid_until||'غير مذكور'}`),add('small',`الشحن: ${terms[quote.terms.delivery]} · الضريبة: ${terms[quote.terms.tax]}`),add('small','مجموع المدخلات للمقارنة: '+dinars(quote.comparison_total)));
    if(!quote.report.complete)li.append(add('small',`جمع الأسطر المعروفة فقط: ${dinars(quote.report.known_subtotal)} · النواقص: ${quote.report.missing.length}؛ مو مجموع العرض.`));
    for(const line of quote.report.lines.slice(0,10)){
      li.append(add('small',`${line.material_id} · ${line.quantity} ${line.unit} · ${amount(line.amount)?dinars(line.amount):'غير مسعّر'}`));
      if(line.price)li.append(add('small',`سعر الوحدة: ${line.price.amount} ${line.price.currency} · المصدر: ${line.price.source} · ${line.price.observed_on} · ${line.price.location}`));
      if(line.fx_rate)li.append(add('small',`التحويل: ${line.fx_rate.rate} IQD/USD · ${line.fx_rate.source} · ${line.fx_rate.observed_on} · ${line.fx_rate.location}`));
    }
    if(quote.report.lines.length>10)li.append(add('small',`أعرض أول 10 من ${quote.report.lines.length} بند؛ الحساب شمل الكل.`));
    for(const missing of quote.report.missing.slice(0,10))$('cost-issues').append(add('li',`${quote.supplier} · ${missing.line_id}: ${reasons[missing.reason]||'بيانات تحتاج مراجعة'}`));
    $('cost-lines').append(li);
  }
  text('cost-count','العروض بترتيب إدخالها؛ لا ترتيب أرخص أو توصية شراء. راجع الكلف المستبعدة والشروط قبل أي قرار.');
  $('cost-result').hidden=false;state('work','مقارنة المدخلات والنواقص');
}
$('cost-quotes-example').onclick=async()=>{
  if(!canCost())return;clearCosting();const generation=costGeneration;lastInteraction=Date.now();
  try{const response=await fetch('/live/costing/quotes-example',{headers:{'X-Office-Pin':pin},cache:'no-store',signal:AbortSignal.timeout(10000)});
    const raw=await response.text();if(generation!==costGeneration||!canCost())return;if(!response.ok)throw Error('example');
    costText=raw;costQuotes=true;text('cost-message','عروض وهمية جاهزة للمقارنة؛ اضغط احسب الكلفة. ماكو مورد أو سعر حقيقي.');
  }catch{if(generation===costGeneration)text('cost-message','تعذّر تحميل مثال المقارنة المحلي.')}
};
$('cost-example').onclick=async()=>{
  if(!canCost())return;clearCosting();const generation=costGeneration;lastInteraction=Date.now();
  try{const response=await fetch('/live/costing/example',{headers:{'X-Office-Pin':pin},cache:'no-store',signal:AbortSignal.timeout(10000)});
    const raw=await response.text();if(generation!==costGeneration||!canCost())return;if(!response.ok)throw Error('example');
    costText=raw;text('cost-message','مثال اختبار وهمي جاهز. اضغط احسب؛ مو سعر سوق أو عرض حقيقي.');
  }catch{if(generation===costGeneration)text('cost-message','تعذّر تحميل المثال المحلي. ما حسبنا نتيجة.')}
};
$('cost-file').onchange=async()=>{
  if(!canCost())return;const file=$('cost-file').files?.[0];clearCosting();lastInteraction=Date.now();
  if(!file)return;if(file.size>2097152){text('cost-message','حجم الجدول أكبر من الحد التجريبي 2 ميغابايت.');return}
  const generation=costGeneration;
  try{const csvFile=typeof file.name==='string'&&/\.csv$/i.test(file.name);
    const raw=csvFile?new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(await file.arrayBuffer()):await file.text();if(generation!==costGeneration||!canCost())return;costImport=csvFile;costQuotes=!csvFile&&typeof file.name==='string'&&/\.quotes\.json$/i.test(file.name);
    costText=costImport?JSON.stringify({schemaVersion:1,as_of:new Date().toISOString().slice(0,10),filename:file.name,csv:raw,prices:[]}):raw;
    text('cost-message','الجدول بذاكرة الصفحة فقط. اضغط احسب لإرساله لمحرك المعاينة المحلي.');}
  catch{if(generation===costGeneration)text('cost-message','تعذّرت قراءة الجدول؛ ما أرسلنا بيانات.')}
};
$('cost-calculate').onclick=async()=>{
  if(!canCost()||costBusy)return;if(!costText){text('cost-message','اختار جدولاً مهيأ أو جرّب المثال أولاً.');return}
  clearCosting(false);stopVoice();activeStatus=null;$('status-panel').hidden=true;$('detail').hidden=true;
  const generation=costGeneration;costBusy=true;costController=new AbortController();const controller=costController;
  const timer=setTimeout(()=>controller.abort(),15000);$('cost-calculate').disabled=true;lastInteraction=Date.now();state('work','دا أحسب المدخلات بالكود');text('cost-message','جارٍ الحساب محلياً؛ ما أرسلنا وظيفة للحاسبة.');
  try{const response=await fetch(costQuotes?'/live/costing/compare':costImport?'/live/costing/import':'/live/costing',{method:'POST',headers:{'X-Office-Pin':pin,'Content-Type':'application/json'},body:costText,cache:'no-store',signal:controller.signal});
    const result=await response.json();if(generation!==costGeneration||!canCost())return;
    if(response.status===403){lock();text('login-error','الحسبة مو مسموحة بهالدخول.');return}
    if(costQuotes){
      if(response.status===422&&result.error==='comparison_output_too_large'){text('cost-message','المقارنة أكبر من حد العرض المحلي. قسّم العروض أو البنود إلى دفعات أصغر؛ ما عرضنا نتيجة جزئية.');state('work','المقارنة تحتاج دفعة أصغر');return}
      if(!response.ok||result.ok!==true||result.preview!==true||result.source!=='local-python-quotation-comparison')throw Error('comparison');
      displayQuotationComparison(result.comparison);lastInteraction=Date.now();text('cost-message','مقارنة محلية من البيانات المدخلة فقط؛ ما تحققنا من الموردين وما أرسلنا طلب شراء.');
      const message='المقارنة والنواقص على الشاشة. راجع الصلاحية والشحن والضريبة؛ مو قرار شراء.';text('answer',message);speak(message);return;
    }
    if(response.status===400&&costImport){
      const reasons={invalid_headers:'عناوين الجدول غير مطابقة. استخدم id, material_id, unit, quantity.',invalid_quantity:'الكمية لازم تكون رقماً موجباً واضحاً، بدون فواصل آلاف أو معادلات.',invalid_row:'سطر الجدول ناقص أو عدد خلاياه مختلف.',duplicate_id:'معرّف البند مكرر.',empty_boq:'الجدول ما بيه بنود.',too_many_rows:'حد المعاينة 500 بند.',invalid_csv:'صيغة CSV أو علامات الاقتباس تحتاج تصحيح.',cell_too_large:'نص خلية أطول من الحد.',invalid_category:'صنف الكلفة غير مدعوم.'};
      const row=Number.isInteger(result.row)&&result.row>=1&&result.row<=2097152?` بالسطر ${result.row}`:'';
      text('cost-message',(reasons[result.error]||'بيانات جدول الكميات تحتاج تصحيح.')+row+' ماكو نتيجة جديدة.');state('work','الجدول يحتاج تصحيح');return;
    }
    if(!response.ok||result.ok!==true||result.preview!==true||result.source!==(costImport?'local-python-boq':'local-python-calculator'))throw Error('calculation');
    displayCostReport(result.report);
    if(costImport){if(!result.provenance||typeof result.provenance.filename!=='string'||!Array.isArray(result.provenance.rows)||result.provenance.rows.length!==result.report.lines.length)throw Error('provenance');
      text('cost-provenance',`مصدر الكميات: ${result.provenance.filename} · ${result.provenance.rows.length} سطر مستورد. تاريخ الحسبة من ساعة جهاز المعاينة؛ راجعه قبل التسعير.`);
    }
    lastInteraction=Date.now();text('cost-message','نتيجة محرك Python المحلي؛ مو تنفيذ أو اعتماد من لابتوب الشركة.');
    const message=result.report.complete?'الحسبة جاهزة، والتفاصيل على الشاشة. مو سعر عطاء معتمد.':'الحسبة ناقصة. بيّنتلك البيانات المطلوبة على الشاشة، وما طلّعت مجموع نهائي.';text('answer',message);speak(message);
  }catch{if(generation===costGeneration){clearCosting(false);text('cost-message','تعذّرت الحسبة أو البيانات تحتاج تصحيح؛ ماكو نتيجة جديدة.');state('work','الحسبة ما اكتملت')}}
  finally{clearTimeout(timer);if(generation===costGeneration){costBusy=false;costController=null;$('cost-calculate').disabled=false}}
};
for(const button of document.querySelectorAll('[data-search]'))button.onclick=()=>run(button.dataset.search);
$('return-idle').onclick=idle;$('logout').onclick=lock;
$('pause').onclick=()=>{const paused=document.body.classList.toggle('paused');$('pause').setAttribute('aria-pressed',String(paused));text('pause',paused?'تشغيل الحركة':'إيقاف الحركة')};
$('fullscreen').onclick=async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen()}catch{text('connection','ملء الشاشة غير متاح؛ استخدم زر المتصفح')}};
$('voice-consent').onchange=()=>{stopVoice();$('mic').disabled=!Recognition||!$('voice-consent').checked||muted;if(!$('voice-consent').checked)state('assistant','المايك متوقف')};
$('speak').onchange=()=>{if(!$('speak').checked){speechGeneration++;window.speechSynthesis?.cancel();if(document.body.dataset.mode==='speaking')state(activeStatus?'work':'assistant','الرد ظاهر بالشاشة')}};
$('mute').onclick=()=>{muted=!muted;stopVoice();$('mic').disabled=muted||!Recognition||!$('voice-consent').checked;$('mute').setAttribute('aria-pressed',String(muted));text('mute',muted?'إلغاء الكتم':'كتم المايك والصوت');state('assistant',muted?'المايك والصوت مكتومين':'جاهز للمتابعة')};
$('mic').onclick=()=>{
  if(recognition){stopVoice();state('assistant','توقف الاستماع');return}
  if(!Recognition||muted||!$('voice-consent').checked||!pin)return;
  stopVoice();lastInteraction=Date.now();const generation=micGeneration;const rec=new Recognition();recognition=rec;rec.lang='ar-IQ';rec.continuous=false;rec.interimResults=false;
  rec.onstart=()=>{state('listening','دا أسمعك · 15 ثانية');$('mic').setAttribute('aria-pressed','true')};
  rec.onresult=event=>{if(generation!==micGeneration||muted||!pin)return;run(event.results[0][0].transcript)};
  rec.onerror=event=>{if(generation!==micGeneration)return;text('voice-note',event.error==='not-allowed'?'المايك ما عنده إذن. اسمح من إعدادات المتصفح أو اكتب طلبك.':'تعذّر الإملاء الصوتي. اكتب طلبك وحاول لاحقاً.');state('assistant','اكتب طلبك بالأسفل')};
  rec.onend=()=>{if(generation!==micGeneration)return;clearTimeout(listenTimer);recognition=null;$('mic').setAttribute('aria-pressed','false');if(document.body.dataset.mode==='listening')state('assistant','انتهى الاستماع')};
  try{rec.start();listenTimer=setTimeout(()=>{stopVoice();state('assistant','انتهت مهلة الاستماع')},15000)}catch{stopVoice();text('voice-note','المتصفح ما سمح بتشغيل المايك. اكتب طلبك.')}
};
if(!Recognition)text('voice-note','الإملاء الصوتي مو مدعوم بهالمتصفح. استخدم الكتابة؛ ماكو تسجيل بالخلفية.');
document.addEventListener('visibilitychange',()=>{if(document.hidden){stopVoice();if(document.body.dataset.mode==='listening')state('assistant','الاستماع متوقف')}else if(pin)refresh()});
window.addEventListener('pagehide',lock);
