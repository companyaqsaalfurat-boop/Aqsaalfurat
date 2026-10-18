"""Build an isolated Cloudflare UI from the unchanged native MVP assets."""
import json
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
html=(ROOT/'nexus/static/index.html').read_text()
replacements={
'نموذج تشغيل محلي لمركز قيادة شركة أقصى الفرات — البيانات التجريبية موسومة.':'مركز قيادة شركة أقصى الفرات — إصدار سحابي أولي.',
'أدخل بيانات الحساب المحلي لمعاينة النموذج.':'ادخل برمز مكتب أقصى الفرات الحالي.',
'<label>اسم المستخدم<input id="loginUser" autocomplete="username" value="director" required></label>':'<input id="loginUser" type="hidden" value="director">',
'كلمة المرور<input':'رمز المكتب<input',
'كلمة المرور من first_run_password.txt':'رمز المكتب الحالي',
'نموذج محلي غير متصل بحسابات الشركة الفعلية. كلمة المرور الأولى تُولد تلقائياً.':'نفس صلاحية رمز المكتب: المالك لكل الأقسام، والمدير للمناقصات فقط. الجلسة ساعة واحدة.',
'النواة المحلية تعمل':'نواة سحابية · إصدار أولي',
'التكاملات الخارجية غير متصلة':'حالة الربط تظهر بعد الدخول',
'نظام محلي':'إصدار سحابي',
'DEMO + ARCHIVE REFERENCES · NOT LIVE COMPANY DATA':'CLOUD MVP · READ-ONLY LEGACY INTEGRATION',
'PROTOTYPE v0.1':'CLOUD MVP v0.2'}
for a,b in replacements.items():
    assert a in html,a
    html=html.replace(a,b)
js=(ROOT/'nexus/static/app.js').read_text()
js=js.replace('تم تسجيل الدخول إلى النسخة المحلية','تم الدخول إلى NEXUS')

js=js.replace("let toastTimer;", "let toastTimer,authGeneration=0;const inflight=new Set();")
js=js.replace("  const r=await fetch(path,{credentials:'same-origin',...opts,headers});", """  const generation=authGeneration,controller=new AbortController();inflight.add(controller);
  let r;try{r=await fetch(path,{credentials:'same-origin',...opts,headers,signal:controller.signal})}finally{inflight.delete(controller)}
  if(generation!==authGeneration)throw new Error('تغيّرت الجلسة');""")
js=js.replace("  if(!r.ok){", "  if(generation!==authGeneration)throw new Error('تغيّرت الجلسة');\n  if(!r.ok){")
js=js.replace("function showLogin(){$('#loginScreen').hidden=false;$('#shell').hidden=true;state=null}", """function showLogin(){
 authGeneration++;for(const c of inflight)c.abort();inflight.clear();
 $('#loginScreen').hidden=false;$('#shell').hidden=true;state=null;user=null;csrf='';
 chat=[];page='command';$('#page').innerHTML='';$('#modalContents').innerHTML='';
 if($('#modal').open)$('#modal').close();$('#loginPass').value='';
}""")

js=js.replace("function showShell(){$('#loginScreen').hidden=true;$('#shell').hidden=false}","""function showShell(){
 $('#loginScreen').hidden=true;$('#shell').hidden=false;
 const manager=user.role==='manager';
 document.querySelectorAll('#navigation [data-page]').forEach(b=>b.hidden=manager&&b.dataset.page!=='tenders');
 page=manager?'tenders':'command';$('#crumb').textContent=pageNames[page];
}""")
js=js.replace('function go(p){page=p;',"function go(p){if(user.role==='manager')p='tenders';page=p;")
js=js.replace('function render(){\n if(!state)return;',"""function render(){
 if(!state)return;
 const status=$('.signal-card small');if(status)status.textContent=state.integrations.legacy==='connected'?'المكتب متصل · قراءة فقط': 'تنبيه: بعض مصادر المكتب غير متاحة';
""")
js=js.replace(" attachEvents();",""" if(user.role==='manager')$('#page').querySelectorAll('[data-modal],[data-approval-subject]').forEach(b=>b.remove());
 if(!state.capabilities.storage){const upload=$('#page [data-modal="document"]');if(upload){upload.disabled=true;upload.title='R2 غير مفعّل بحساب الشركة'}}
 attachEvents();""")
js=js.replace('هذه لقطة تشغيلية من قاعدة البيانات المحلية — الأرقام تُحدث بعد كل إجراء.','لقطة من السجلات السحابية وقراءة المكتب الحالي — حدّث للحصول على آخر البيانات.')
js=js.replace(' (بعضها تجريبي)','').replace('تشمل أرشيفاً وتجريبياً','المكتب الحالي والإدخال اليدوي').replace('مرفوعة محلياً','المحفوظة بالأرشيف السحابي')
js=js.replace('المصادر الداخلية المسجلة، ولا يتوفر رصد مباشر حالياً','إعلانات ITP وسجل المناقصات من المكتب الحالي')
js=js.replace('◈ بيانات LMD والمرمر: أسماء ملفات مثبتة من ZIP فقط. DEMO-01 ومهامها بيانات تجريبية. لا تُفهم الأرقام أو الألوان كإثبات فوز أو إحالة أو وجود تكامل مباشر.','◈ مصادر المكتب تُقرأ فقط، ولا تعني إحالة أو فوزاً. R2 والوكلاء الذكيون والمالية بانتظار التفعيل. إدارة البوت والطباعة تبقى من المكتب الحالي.')
js=js.replace('⚠️ الرصد الحي وقراءة الإعلانات الخارجية غير متصلين بعد. الفرص الموجودة مصدرها جرد ZIP أو سجلات تجريبية موسومة.','◈ قراءة إعلانات ITP وسجل المناقصات عبر المكتب الحالي. لا تُرسل طلبات أو تُغيّر بيانات البوت من NEXUS. أي تعذر بالقراءة يظهر أعلاه.')
js=js.replace("t.source_type==='demo'?'تجريبي':t.source_type==='archive_manifest'?'فهرس ZIP':'إدخال يدوي'","t.source_type==='itp'?'ITP · المكتب':t.source_type==='bot'?'سجل البوت':'إدخال يدوي'")
js=js.replace('الوثائق الأصلية داخل ZIP لم تُنسخ إلى هذه القاعدة حفاظاً على فصل ملفات التشغيل عن الأرشيف المصدر. تستطيع رفع الملفات المطلوبة يدوياً لاختبار البحث والاستخراج.',"${state.capabilities.storage?'تخزين الملفات مفعّل. استخراج TXT متاح؛ ملفات PDF وOffice تنتظر خدمة استخراج.':'رفع الملفات متوقف: R2 غير مفعّل بحساب الشركة. لم تُنقل وثائق الأرشيف إلى هذه القاعدة.'}")
# Use one scoped cloud panel for real bot requests and link to existing office.
needle='function renderCommand(){'
js=js.replace(needle,"""function legacyPanel(){return `<section class="panel">${cardHead('طلبات البوت الحالية','قراءة فقط من المصدر', '<a class="btn" href="https://aqsa-bot.companyaqsaalfurat.workers.dev/office" target="_blank" rel="noopener">فتح المكتب والطباعة ↗</a>')}${state.legacy_requests.slice(0,12).map(a=>`<div class="entity-row row-separator"><div><b>${esc(a.type||a.id)}</b><div class="entity-detail">${esc(a.requester||a.company)} · ${esc(a.notes)}</div></div>${pill(a.status||'غير محدد')}</div>`).join('')||'<div class="empty">لا توجد طلبات مقروءة حالياً</div>'}</section>`}
function renderCommand(){""")
js=js.replace(" +`<div class=\"notice\">◈ مصادر المكتب", " +legacyPanel()+`<div class=\"notice\">◈ مصادر المكتب")
js=js.replace('مساعد محلي موثّق','مساعد قواعد موثّق').replace('RULE ENGINE · LOCAL','RULE ENGINE · CLOUD').replace('محلياً','في السجلات').replace('قاعدة البيانات المحلية','قاعدة البيانات السحابية')
# Connect the existing NEXUS UI to its same-origin office parent.
html=html.replace('<div class="top-actions">','<div class="top-actions"><button class="icon-btn" id="returnOffice" title="الرجوع إلى المكتب" aria-label="الرجوع إلى المكتب" hidden>↩</button>')
js=js.replace("let user=null", "const officeEmbedded=window.parent!==window;let officePage='command';\nlet user=null")
js=js.replace("function showLogin(){", "function showLogin(){\n const hadIdentity=!!user;")
js=js.replace(" if($('#modal').open)$('#modal').close();$('#loginPass').value='';", " if($('#modal').open)$('#modal').close();$('#loginPass').value='';\n if(hadIdentity&&officeEmbedded)window.parent.postMessage({type:'aqsa-nexus:auth-lost'},location.origin);")
js=js.replace("page=manager?'tenders':'command';", "page=manager?'tenders':officePage;")
js=js.replace("async function refresh(){state=await api('/api/bootstrap');render();}", "async function refresh(){state=await api('/api/bootstrap');render();if(officeEmbedded)window.parent.postMessage({type:'aqsa-nexus:ready'},location.origin);}")
bridge="""
if(officeEmbedded){
 $('#returnOffice').hidden=false;
 const closeOffice=()=>window.parent.postMessage({type:'aqsa-nexus:close'},location.origin);
 $('#returnOffice').onclick=closeOffice;
 window.addEventListener('message',e=>{
  if(e.origin!==location.origin||e.source!==window.parent||e.data?.type!=='aqsa-nexus:navigate'||!Object.hasOwn(pageNames,e.data.page))return;
  officePage=e.data.page;if(state)go(officePage);
 });
 document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('#modal').open){e.preventDefault();closeOffice()}});
}
"""
js=js.replace('authenticate();',bridge+'\nauthenticate();')

css=(ROOT/'nexus/static/style.css').read_text()
css+='\n[hidden]{display:none!important}button:disabled{opacity:.45;cursor:not-allowed}\n'
assets={'/':{'body':html,'type':'text/html; charset=utf-8'},'/static/app.js':{'body':js,'type':'application/javascript; charset=utf-8'},'/static/style.css':{'body':css,'type':'text/css; charset=utf-8'}}
(ROOT/'cloud/assets.mjs').write_text('export const assets='+json.dumps(assets,ensure_ascii=False)+';\n')
print('Built 3 static assets; native source preserved.')
