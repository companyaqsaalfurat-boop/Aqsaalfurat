/* AQSA NEXUS local-first client. All API-sourced strings are HTML escaped. */
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, x => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]));
const fmt = x => x == null ? 'غير محدد' : String(x);
const fmtMoney = x => x == null ? 'غير موثق' : Number(x).toLocaleString('ar-IQ') + ' د.ع';
const relativeDate = iso => iso ? new Date(iso + (iso.includes('T')?'':'T00:00:00')).toLocaleDateString('ar-IQ',{year:'numeric',month:'short',day:'numeric'}) : 'بلا موعد';
const today = () => new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Baghdad',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const statusText={under_review:'قيد الدراسة',interested:'مهتم',preparing:'إعداد الملف',archived:'أرشيف',withdrawn:'انسحاب',submitted:'مقدّم موثّق',awarded:'إحالة مثبتة',open:'مفتوحة',working:'قيد التنفيذ',done:'منجزة',pending:'بانتظار الموافقة',approved:'موافق عليه',rejected:'مرفوض',unverified:'غير موثق',active:'قيد التنفيذ',completed:'مكتمل'};
const pageNames={command:'مركز القيادة',brain:'AQSA BRAIN',tenders:'ذكاء المناقصات',tasks:'المهام والالتزامات',factory:'مصنع المستندات',archive:'الذاكرة والأرشيف',projects:'التوأم الرقمي',finance:'المالية والضمانات',hq:'المقر الرقمي',approvals:'طلبات الموافقة',audit:'سجل التدقيق'};
const agents=[
  ['◈','وكيل المناقصات','مقارنة الفرص والشروط'],['◫','وكيل التسعير','تحليل جداول الكميات'],
  ['⚖','وكيل العقود','الالتزامات والمواعيد'],['◇','الوكيل المالي','السيولة والضمانات'],
  ['▤','وكيل المستمسكات','الصلاحيات والنواقص'],['⌖','وكيل المشاريع','متابعة الإنجاز'],
  ['▣','وكيل الأرشيف','البحث بالمحتوى'],['✧','وكيل الإدارة','قرارات قابلة للمراجعة']
];
let user=null,csrf='',state=null,page='command',filters={tenders:'all',tasks:'all'};
let chat=[{who:'bot',text:'هلا بيك بمركز AQSA BRAIN. أگدر أقرأ سجلات المناقصات والمهام والمشاريع والوثائق الموجودة محلياً، وأعرض مصادرها. هاي نسخة قواعد محلية، مو نموذج ذكاء اصطناعي متصل.'}];
let toastTimer;
function toast(message,error=false){const e=$('#toast');e.textContent=message;e.className='show'+(error?' error':'');clearTimeout(toastTimer);toastTimer=setTimeout(()=>e.className='',4800)}
async function api(path,opts={}){
  let headers={...opts.headers};if(!(opts.body instanceof FormData)&&opts.body!==undefined)headers['Content-Type']='application/json';
  if(opts.method&&opts.method!=='GET')headers['X-CSRF-Token']=csrf;
  const r=await fetch(path,{credentials:'same-origin',...opts,headers});
  let out;try{out=await r.json()}catch{out={detail:'الخادم رجّع جواب غير صالح'}}
  if(!r.ok){if(r.status===401){showLogin()}throw new Error(typeof out.detail==='string'?out.detail:`فشل الطلب (${r.status})`)}
  return out;
}
function showLogin(){$('#loginScreen').hidden=false;$('#shell').hidden=true;state=null}
function showShell(){$('#loginScreen').hidden=true;$('#shell').hidden=false}
async function refresh(){state=await api('/api/bootstrap');render();}
async function authenticate(){
 try{const a=await api('/api/me');user=a.user;csrf=a.csrf;showShell();await refresh()}
 catch{showLogin()}
}
$('#loginForm').addEventListener('submit',async e=>{
 e.preventDefault();
 try{const r=await api('/api/login',{method:'POST',body:JSON.stringify({username:$('#loginUser').value.trim(),password:$('#loginPass').value})});user=r.user;csrf=r.csrf;$('#loginPass').value='';showShell();await refresh();toast('تم تسجيل الدخول إلى النسخة المحلية')}
 catch(err){toast(err.message,true)}
});
$('#logoutBtn').addEventListener('click',async()=>{try{await api('/api/logout',{method:'POST'})}catch{}csrf='';showLogin()});
$('#navigation').addEventListener('click',e=>{const b=e.target.closest('[data-page]');if(b)go(b.dataset.page)});
$('#menuBtn').onclick=()=>$('.sidebar').classList.toggle('open');
$('#themeBtn').onclick=()=>{document.body.classList.toggle('light');try{localStorage.setItem('aqsa-theme',document.body.classList.contains('light')?'light':'dark')}catch{}};
try{if(localStorage.getItem('aqsa-theme')==='light')document.body.classList.add('light')}catch{}
function go(p){page=p;$('.sidebar').classList.remove('open');document.querySelectorAll('[data-page]').forEach(n=>n.classList.toggle('active',n.dataset.page===p));$('#crumb').textContent=pageNames[p]||p;render();window.scrollTo({top:0,behavior:'smooth'})}
const heading=(eyebrow,title,subtitle,buttons='')=>`<div class="page-heading"><div><div class="eyebrow">${eyebrow}</div><h1>${title}</h1><p>${subtitle}</p></div><div class="heading-actions">${buttons}</div></div>`;
const pill=(text,kind='')=>`<span class="badge ${kind}">${esc(text)}</span>`;
const cardHead=(title,sub='',action='')=>`<div class="panel-head"><div><h3>${title}</h3>${sub?`<p class="subtitle">${sub}</p>`:''}</div>${action}</div>`;
function render(){
 if(!state)return;
 const map={command:renderCommand,brain:renderBrain,tenders:renderTenders,tasks:renderTasks,factory:renderFactory,archive:renderArchive,projects:renderProjects,finance:renderFinance,hq:renderHQ,approvals:renderApprovals,audit:renderAudit};
 $('#page').innerHTML=(map[page]||renderCommand)();
 attachEvents();
}
function metric(icon,label,value,sub,color){return `<div class="metric" style="--metricColor:${color||'var(--teal)'}"><div class="metric-top"><span>${label}</span><span class="metric-icon">${icon}</span></div><b>${esc(value)}</b><div class="metric-sub">${sub}</div></div>`}
function tenderRows(data,compact=false){
 if(!data.length)return `<div class="empty">ماكو سجلات بهذا القسم.</div>`;
 return data.map(t=>`<div class="entity-row row-separator"><div class="entity-main"><div class="entity-icon">▥</div><div style="min-width:0"><div class="entity-title">${esc(t.title)}</div><div class="entity-detail"><span class="mono">${esc(t.code)}</span> · ${esc(t.entity)} · ${esc(t.province)} ${t.source_type==='demo'?'· <span class="gold">تجريبي</span>':''}</div></div></div><div class="entity-side">${pill(statusText[t.status]||t.status,t.status==='archived'?'muted-badge':'')}<small>${esc(relativeDate(t.deadline))}</small></div></div>`).join('');
}
function taskRows(data,compact=false){
 if(!data.length)return '<div class="empty">ماكو مهام.</div>';
 return data.map(t=>`<div class="entity-row row-separator"><div class="entity-main"><div class="entity-icon">${t.status==='done'?'✓':'☷'}</div><div><div class="entity-title">${esc(t.title)}</div><div class="entity-detail">${esc(t.owner)} · ${esc(relativeDate(t.due))}</div></div></div><div class="entity-side">${pill(statusText[t.status],t.status==='done'?'muted-badge':t.priority==='urgent'?'negative':'mellow')}${!compact&&t.status!=='done'?`<small><button class="btn small-btn" data-task="${t.id}" data-status="done">إنجاز ✓</button></small>`:''}</div></div>`).join('');
}
function renderCommand(){
 const m=state.metrics, overdue=state.tasks.filter(t=>t.status!=='done'&&t.due&&t.due<today()).length;
 const hello=new Date().getHours()<12?'صباح الخير':'مساء الخير';
 let active=state.tenders.filter(t=>['under_review','interested','preparing'].includes(t.status));
 let recent=state.activities.slice(0,5);
 return heading('OPERATIONS / OVERVIEW',`${hello}، مركز القيادة جاهز`, 'هذه لقطة تشغيلية من قاعدة البيانات المحلية — الأرقام تُحدث بعد كل إجراء.',`<span class="date-chip">◷ ${esc(new Date().toLocaleDateString('ar-IQ',{weekday:'long',day:'numeric',month:'long',year:'numeric'}))}</span><button class="btn" id="refreshBtn">↻ تحديث</button>`)
 +`<div class="hero"><div class="hero-content"><div class="eyebrow">EXECUTIVE INTELLIGENCE BRIEFING / 30 SEC</div><h2>كل قرار واضح. وكل معلومة إلها مصدر.</h2><p>عندك <b class="gold">${m.pending_tasks}</b> مهام مفتوحة، منها <b class="gold">${m.overdue_tasks}</b> متأخرة، و<b class="gold">${m.open_tenders}</b> فرص قيد الدراسة (بعضها تجريبي). توجد <b>${m.pending_approvals}</b> طلبات موافقة معلقة. لا توجد مشاريع مثبتة كمنجزة من بيانات الأرشيف وحدها.</p><div class="hero-actions"><button class="btn primary" data-go="brain">✧ اسأل AQSA BRAIN</button><button class="btn ghost" data-go="hq">⬡ دخول المقر الرقمي</button></div></div><div class="hero-orb"><span>✣</span></div></div>`
 +`<div class="metric-grid">${metric('▥','سجلات المناقصات',m.tenders,'تشمل أرشيفاً وتجريبياً','var(--teal)')}${metric('☷','المهام المفتوحة',m.pending_tasks,`${overdue} متأخرة`,'var(--gold)')}${metric('▤','الوثائق المفهرسة',m.documents,'مرفوعة محلياً','var(--blue)')}${metric('✓','موافقات معلّقة',m.pending_approvals,'تنفيذ خارجي معطّل', 'var(--danger)')}</div>`
 +`<div class="dashboard-grid"><div><section class="panel">${cardHead('رادار المناقصات','المصادر الداخلية المسجلة، ولا يتوفر رصد مباشر حالياً',`<button class="inline-link" data-go="tenders">عرض الكل ←</button>`)}${tenderRows(state.tenders.slice(0,4),true)}</section><section class="panel">${cardHead('العمل الجاري','المسؤوليات ومواعيد الإنجاز',`<button class="inline-link" data-go="tasks">مركز المهام ←</button>`)}${taskRows(state.tasks.slice(0,4),true)}</section></div><div><section class="panel">${cardHead('الأحداث ذات الأولوية','تحذيرات محسوبة من البيانات المتوفرة')}${state.alerts.length?state.alerts.slice(0,5).map(a=>`<div class="warning ${a.severity==='high'?'high':''}"><span class="warning-icon">⚑</span><div>${esc(a.title)}<div class="alert-help">${esc(a.source)}</div></div></div>`).join(''):'<p class="muted small">لا توجد إنذارات من البيانات المحلية حالياً.</p>'}</section><section class="panel">${cardHead('سجل النشاط','أحدث الإجراءات المسجلة')}${recent.length?recent.map(a=>`<div class="timeline-item"><span class="timeline-dot"></span><div><b>${esc(a.action)} · ${esc(a.entity)} #${a.entity_id}</b><small>${esc(a.actor)} · ${esc(relativeDate(a.created_at))}</small></div></div>`).join(''):'<div class="empty">لا توجد أنشطة</div>'}</section><section class="panel">${cardHead('توزيع سجلات المناقصات')}${renderBars()}</section></div></div>`
 +`<div class="notice">◈ بيانات LMD والمرمر: أسماء ملفات مثبتة من ZIP فقط. DEMO-01 ومهامها بيانات تجريبية. لا تُفهم الأرقام أو الألوان كإثبات فوز أو إحالة أو وجود تكامل مباشر.</div>`;
}
function renderBars(){
 const status=['under_review','interested','preparing','archived','withdrawn'];
 const labels=['دراسة','اهتمام','تحضير','أرشيف','انسحاب'];
 const values=status.map(s=>state.tenders.filter(t=>t.status===s).length);
 const max=Math.max(1,...values);
 return `<div class="chart-bars">${values.map((v,i)=>`<div style="height:${Math.max(4,v/max*100)}%"><span>${v}</span></div>`).join('')}</div><div class="chart-labels">${labels.map(s=>`<div>${s}</div>`).join('')}</div>`;
}
function renderTenders(){
 let ts=state.tenders.filter(t=>filters.tenders==='all'||t.status===filters.tenders);
 return heading('TENDER INTELLIGENCE / PIPELINE','ذكاء المناقصات','ملفات الأرشيف ليست إحالات. قيم الملاءمة غير محسوبة من دون وثائق تصنيف فعلية.',`<button class="btn primary" data-modal="tender">＋ إضافة مناقصة</button>`)
 +`<div class="notice">⚠️ الرصد الحي وقراءة الإعلانات الخارجية غير متصلين بعد. الفرص الموجودة مصدرها جرد ZIP أو سجلات تجريبية موسومة.</div>`
 +`<div class="panel"><div class="filter-bar">${[['all','الكل'],['under_review','قيد الدراسة'],['preparing','تحضير'],['archived','الأرشيف'],['withdrawn','انسحاب']].map(([k,v])=>`<button class="filter ${filters.tenders===k?'active':''}" data-filter-tender="${k}">${v}</button>`).join('')}</div><div class="table-scroll"><table class="content-table"><thead><tr><th>رقم الملف</th><th>الوصف</th><th>الجهة</th><th>الغلق</th><th>ميزانية/تخميني</th><th>المصدر</th><th>الحالة</th><th>إجراء</th></tr></thead><tbody>${ts.map(t=>`<tr><td class="mono">${esc(t.code)}</td><td><b>${esc(t.title)}</b><div class="micro muted">${esc(t.notes.slice(0,80))}</div></td><td>${esc(t.entity)}</td><td>${esc(relativeDate(t.deadline))}</td><td>${esc(fmtMoney(t.budget))}</td><td>${pill(t.source_type==='demo'?'تجريبي':t.source_type==='archive_manifest'?'فهرس ZIP':'إدخال يدوي',t.source_type==='demo'?'mellow':'muted-badge')}</td><td>${pill(statusText[t.status]||t.status)}</td><td><button class="btn small-btn" data-approval-subject="${esc(t.code+' — '+t.title)}">طلب موافقة</button></td></tr>`).join('')}</tbody></table>${!ts.length?'<div class="empty">لا توجد سجلات مطابقة</div>':''}</div></div>`;
}
function renderTasks(){
 let ts=state.tasks.filter(t=>filters.tasks==='all'||t.status===filters.tasks);
 return heading('WORKFLOW / RESPONSIBILITIES','مركز المهام','المهام موزعة على أصحابها، مع إمكانية إنجازها وتسجيل الأثر.',`<button class="btn primary" data-modal="task">＋ مهمة جديدة</button>`)
 +`<div class="metric-grid">${metric('☷','جميع المهام',state.tasks.length,'بما فيها المنجزة')}${metric('◷','مفتوحة',state.tasks.filter(t=>t.status==='open').length,'مطلوبة المتابعة','var(--gold)')}${metric('⚑','متأخرة',state.metrics.overdue_tasks,'حسب المواعيد المحفوظة','var(--danger)')}${metric('✓','منجزة',state.tasks.filter(t=>t.status==='done').length,'مُسجّلة بالأثر')}</div>`
 +`<div class="panel"><div class="filter-bar">${[['all','الكل'],['open','مفتوحة'],['working','قيد التنفيذ'],['done','منجزة']].map(([k,v])=>`<button class="filter ${filters.tasks===k?'active':''}" data-filter-task="${k}">${v}</button>`).join('')}</div>${taskRows(ts)}</div>`;
}
function renderBrain(){
 return heading('COGNITIVE OPERATIONS / ORCHESTRATION','AQSA BRAIN','مساعد محلي موثّق، مصمم لتطويره لاحقاً إلى نظام وكلاء متعدد.',pill('RULE ENGINE · LOCAL','mellow'))
 +`<div class="notice">هذه النسخة تجيب بقواعد واستعلامات حقيقية على قاعدة البيانات، وليست LLM متصلة. الوكلاء الثمانية أدناه توصيفات هندسية؛ لا تدّعي المنظومة أنهم يعملون آلياً الآن.</div>`
 +`<div class="brain-layout"><div class="panel">${cardHead('محادثة قيادة الشركة','اسأل بالعراقي، وأجوبتك تطلع مع مراجع السجلات')}<div class="conversation" id="conversation">${chat.map(m=>`<div class="message ${m.who}">${esc(m.text)}${m.citations?.length?`<div>${m.citations.map(c=>`<span class="citation">${esc(c.label)} · ${esc(c.source)}</span>`).join('')}</div>`:''}${m.confidence?`<div class="confidence">${esc(m.confidence)}</div>`:''}</div>`).join('')}</div><form id="askForm" class="ask-row"><input name="question" aria-label="اسأل المساعد" placeholder="مثلاً: شنو المستمسكات اللي راح تنتهي قريب؟" required><button type="submit" class="btn primary">↗ أرسل</button></form><div class="filter-bar" style="margin-top:13px">${['شنو المناقصات المفتوحة؟','شنو المهام المتأخرة؟','جهزلي ملخص عن المشراق'].map(s=>`<button class="filter" data-question="${esc(s)}">${esc(s)}</button>`).join('')}</div></div><div class="panel">${cardHead('منظومة الوكلاء','خارطة تخصصات مخطط ربطها')}<div class="agent-grid">${agents.map(([symbol,name,desc])=>`<div class="agent-card"><div class="agent-symbol">${symbol}</div><b>${name}</b><small>${desc}</small><div class="agent-status">◌ بحاجة إلى توصيل</div></div>`).join('')}</div></div></div>`;
}
function renderFactory(){
 return heading('DOCUMENT FACTORY X / DRAFTS','مصنع المستندات','مسودات كتب رسمية بالعربية، بدون اختلاق أختام أو توقيعات أو أرقام صادر.',`<button class="btn primary" data-modal="draft">＋ إنشاء مسودة</button>`)
 +`<div class="dashboard-grid"><div><div class="panel">${cardHead('المسودات المُنشأة','تصدير Word وExcel أو فتح نسخة طباعة PDF')}${state.drafts.length?state.drafts.map(d=>`<div class="entity-row row-separator"><div class="entity-main"><div class="entity-icon">▤</div><div><div class="entity-title">${esc(d.subject)}</div><div class="entity-detail">${esc(d.recipient)} · ${esc(relativeDate(d.created_at))}</div></div></div><div class="entity-side">${pill('غير معتمد','mellow')}<small><button class="inline-link" data-draft="${d.id}">فتح / تصدير</button></small></div></div>`).join(''):'<div class="empty">ابدأ بإنشاء مسودة جديدة</div>'}</div></div><div><section class="panel">${cardHead('بوابة السلامة','كل مستند يمر بمراجعة بشرية')}<div class="pill-box"><strong>01 · صياغة مسودة</strong><small>تتحول تعليمات المستخدم إلى نص مبدئي واضح.</small></div><div class="pill-box"><strong>02 · مراجعة المحتوى والمرفقات</strong><small>التأكد من المبالغ والشروط والبيانات القانونية.</small></div><div class="pill-box"><strong>03 · موافقة المخوّل</strong><small>توقيع وختم وترقيم وفق سياسة الشركة، خارج النموذج.</small></div><div class="pill-box"><strong>04 · إرسال/أرشفة</strong><small>التكامل الخارجي غير مفعّل بهذا الإصدار.</small></div></section></div></div>`;
}
function renderArchive(){
 return heading('ENTERPRISE MEMORY / DOCUMENTS','الذاكرة والأرشيف','ارفع مستنداً؛ يُفهرس نصه محلياً وتُحسب بصمته ويُحفظ إصدار جديد بالعنوان نفسه.',`<button class="btn" id="searchArchive">⌕ بحث</button><button class="btn primary" data-modal="document">＋ رفع وثيقة</button>`)
 +`<div class="notice">الوثائق الأصلية داخل ZIP لم تُنسخ إلى هذه القاعدة حفاظاً على فصل ملفات التشغيل عن الأرشيف المصدر. تستطيع رفع الملفات المطلوبة يدوياً لاختبار البحث والاستخراج.</div>`
 +`<div class="panel">${cardHead('المستندات المرفوعة','PDF وWord وExcel وTXT · حد 12 ميغابايت')}<div class="table-scroll"><table class="content-table"><thead><tr><th>الوثيقة</th><th>النوع</th><th>الإصدار</th><th>الصلاحية</th><th>البصمة</th><th>فتح</th></tr></thead><tbody>${state.docs.map(d=>`<tr><td>${esc(d.title)}<div class="micro muted">${esc(d.filename)}</div></td><td>${esc(d.filename.split('.').pop().toUpperCase())}</td><td>v${d.version}</td><td>${esc(relativeDate(d.expires))}</td><td class="mono">${esc(d.sha256.slice(0,12))}…</td><td><a href="/api/documents/${d.id}/download" target="_blank" rel="noopener">تنزيل ↗</a></td></tr>`).join('')}</tbody></table>${!state.docs.length?'<div class="empty">لا توجد وثائق مرفوعة بعد؛ سجل النسخة يبدأ فارغاً.</div>':''}</div></div>`;
}
function renderProjects(){
 return heading('DIGITAL TWIN / PROJECT INTELLIGENCE','التوأم الرقمي للمشاريع','تصور بيانات المواقع والمراحل مع فصل الحقيقة المثبتة عن الإدخالات اليدوية.',pill('المواقع غير مثبتة','mellow'))
 +`<div class="notice">لا توجد في ZIP إحداثيات مشاريع موثقة أو نسب إنجاز مؤرخة. الخريطة هنا تخطيط بصري فقط وليست خريطة جغرافية دقيقة.</div>`
 +`<div class="dashboard-grid"><div class="panel">${cardHead('مخطط المشروع','تمثيل رمزي · الموقع الفعلي غير مثبت')}<div class="map-box"><div class="map-pin">⌖</div><div class="map-label">المشراق · الموقع غير موثق</div></div></div><div class="panel">${cardHead('ملفات المشاريع','حالة كل مشروع وفق المستندات المتوفرة')}${state.projects.map(p=>`<div class="pill-box"><div class="info-tag">PROJECT #${p.id}</div><strong>${esc(p.title)}</strong><small>${esc(p.note)}</small><div style="margin-top:10px">${pill(statusText[p.status]||p.status,'mellow')} ${pill('التقدم: غير مثبت','muted-badge')}</div></div>`).join('')}<p class="muted small">لاحقاً: تقارير يومية وصور Geo-tagged وكميات مخططة/منفذة وفواتير ومستخلصات.</p></div></div>`;
}
function renderFinance(){
 return heading('FINANCIAL INTELLIGENCE / CONTROL','الماليات والضمانات','نافذة بيانات مالية مستقبلية؛ لا توجد دفاتر حسابات أو أرصدة متصلة بهذا الإصدار.',pill('بيانات مالية غير متصلة','mellow'))
 +`<div class="notice">مبالغ المناقصات أو الضمانات الموجودة في الأرشيف ليست إيرادات محققة ولا نقدية متاحة. لا يُحسب ربح أو تدفق نقدي من مستندات العروض وحدها.</div>`
 +`<div class="metric-grid">${metric('◇','الرصيد البنكي','—','يتطلب اتصالاً مصرفياً موثقاً','var(--blue)')}${metric('↗','المستحقات','—','تحتاج سجلات فواتير','var(--gold)')}${metric('▤','الضمانات السارية','—','تحتاج تدقيقاً مع المصارف','var(--teal)')}${metric('▥','تكاليف المشاريع','—','تحتاج قيوداً موثقة','var(--danger)')}</div>`
 +`<div class="panel">${cardHead('خطة طبقة البيانات المالية','لا إنشاء لقيود أو مبالغ افتراضية')}<div class="agent-grid"><div class="pill-box"><strong>مدفوعات ومصاريف</strong><small>إدخال المستند والمبلغ والعملة وربطه بمشروع مع تدقيق محاسبي.</small></div><div class="pill-box"><strong>الضمانات المصرفية</strong><small>المصدر، رقم الضمان، القيمة، مدة النفاذ، وحالة صحة الصدور.</small></div><div class="pill-box"><strong>المستخلصات والتحصيل</strong><small>المبالغ المستحقة والمحصلة والتواريخ والمصدر.</small></div><div class="pill-box"><strong>سيناريوهات التدفق النقدي</strong><small>الحسابات تعتمد على مستندات مثبتة وافتراضات موسومة.</small></div></div></div>`;
}
function renderApprovals(){
 return heading('HUMAN CONTROL / APPROVAL GATE','طلبات الموافقة','الإجراءات الحساسة لا تنفذ تلقائياً، والطلب والموافقة يجب أن يكونا من شخصين مختلفين.')
 +`<div class="notice">الموافقة هنا قرار داخلي مسجل فقط. لا يُرسل عطاء، أو تعهد، أو تحويل مصرفي عبر هذه النسخة.</div>`
 +`<section class="panel">${cardHead('سجل الموافقات','الموافقة متاحة فقط لمدير غير مقدم الطلب')}${state.approvals.length?state.approvals.map(a=>`<div class="entity-row row-separator"><div class="entity-main"><div class="entity-icon">✓</div><div><div class="entity-title">${esc(a.subject)}</div><div class="entity-detail">نوع: ${esc(a.action)} · طلبه: ${esc(a.requested_by)} · ${esc(relativeDate(a.created_at))}</div></div></div><div class="entity-side">${pill(statusText[a.status]||a.status,a.status==='pending'?'mellow':'muted-badge')}${a.status==='pending'&&user.role==='director'&&a.requested_by!==user.username?`<small><button class="btn small-btn" data-approval-id="${a.id}" data-decision="approved">موافقة</button> <button class="btn small-btn warn" data-approval-id="${a.id}" data-decision="rejected">رفض</button></small>`:''}</div></div>`).join(''):'<div class="empty">لا يوجد طلبات موافقة.</div>'}</section>`;
}
function renderAudit(){
 if(user.role!=='director')return heading('SECURITY / AUDIT LOG','سجل التدقيق','هذا القسم محصور بدور المدير.')+'<div class="notice">ليست لديك صلاحية عرض السجل.</div>';
 return heading('SECURITY / AUDIT LOG','سجل التدقيق','قائمة أحداث محلية غير قابلة للتعديل من الواجهة.')
 +`<div class="panel">${cardHead('آخر 30 عملية','الحدث، الفاعل، المرجع، وقت الإجراء')}<div class="table-scroll"><table class="content-table"><thead><tr><th>الحدث</th><th>المستخدم</th><th>الكيان</th><th>الوقت</th></tr></thead><tbody>${state.activities.map(a=>`<tr><td>${esc(a.action)}</td><td>${esc(a.actor)}</td><td>${esc(a.entity)} #${a.entity_id}</td><td>${esc(a.created_at)}</td></tr>`).join('')}</tbody></table></div></div>`;
}
function renderHQ(){
 const rooms=[['◈','غرفة القيادة','command',()=>`${state.metrics.pending_tasks} مهام`],['▥','غرفة المناقصات','tenders',()=>`${state.metrics.tenders} سجل`],['⌖','غرفة المشاريع','projects',()=>`${state.projects.length} مشروع مرجعي`],['▣','غرفة الأرشيف','archive',()=>`${state.docs.length} وثيقة`],['◇','غرفة الماليات','finance',()=>`بانتظار ربط المالية`],['✧','غرفة المساعدين','brain',()=>`8 وكلاء مخططون`]];
 return heading('AQSA DIGITAL HQ / IMMERSIVE WORKSPACE','المقر الرقمي','ملاحة مكانية مصممة كبداية للتجربة ثلاثية الأبعاد. كل غرفة توصلك إلى وظيفة فعلية.',pill('2.5D NAVIGATOR · MVP'))
 +`<div class="hq-canvas"><div class="room-status">◌ LOCAL PREVIEW · لا توجد حساسات حية</div><div class="hq-grid">${rooms.map(([ic,label,p,sub])=>`<button class="room" data-go="${p}"><span class="room-symbol">${ic}</span><b>${label}</b><small>${esc(sub())}</small></button>`).join('')}</div></div><div class="panel" style="margin-top:18px">${cardHead('خطة التحويل إلى مقر 3D كامل','مشاهد WebGL اختيارية مع بديل 2D للهواتف')}<p class="small muted">هذه واجهة ملاحة بمنظور مجسّم خفيف (2.5D)، وليست محاكاة WebGL فعلية. المرحلة التالية تضيف غرف Three.js بتحميل عند الطلب، حركة لوحة المفاتيح واللمس، ولوحات معلومات تتصل بالـ API نفسها بدون ازدواجية تنفيذ.</p></div>`;
}
function attachEvents(){
 $('#page').querySelectorAll('[data-go]').forEach(b=>b.addEventListener('click',()=>go(b.dataset.go)));
 $('#page').querySelectorAll('[data-modal]').forEach(b=>b.addEventListener('click',()=>openForm(b.dataset.modal)));
 $('#page').querySelectorAll('[data-filter-tender]').forEach(b=>b.addEventListener('click',()=>{filters.tenders=b.dataset.filterTender;render()}));
 $('#page').querySelectorAll('[data-filter-task]').forEach(b=>b.addEventListener('click',()=>{filters.tasks=b.dataset.filterTask;render()}));
 $('#page').querySelectorAll('[data-task]').forEach(b=>b.addEventListener('click',()=>updateTask(b.dataset.task,b.dataset.status)));
 $('#page').querySelectorAll('[data-approval-subject]').forEach(b=>b.addEventListener('click',()=>requestApproval(b.dataset.approvalSubject)));
 $('#page').querySelectorAll('[data-approval-id]').forEach(b=>b.addEventListener('click',()=>decideApproval(b.dataset.approvalId,b.dataset.decision)));
 $('#page').querySelectorAll('[data-draft]').forEach(b=>b.addEventListener('click',()=>viewDraft(Number(b.dataset.draft))));
 $('#page').querySelectorAll('[data-question]').forEach(b=>b.addEventListener('click',()=>askBrain(b.dataset.question)));
 if($('#refreshBtn'))$('#refreshBtn').onclick=refresh;
 if($('#searchArchive'))$('#searchArchive').onclick=openSearch;
 if($('#askForm'))$('#askForm').onsubmit=e=>{e.preventDefault();const input=e.target.elements.question;let q=input.value;input.value='';askBrain(q)};
}
async function updateTask(id,status){try{await api('/api/tasks/'+id,{method:'PATCH',body:JSON.stringify({status})});await refresh();toast('انحفظت حالة المهمة بسجل التدقيق')}catch(e){toast(e.message,true)}}
async function requestApproval(subject){
 try{let result=await api('/api/approvals',{method:'POST',body:JSON.stringify({action:'tender_submit',subject,payload:{notice:'طلب مراجعة فقط، لا إرسال آلي'}})});await refresh();toast(`انفتح طلب موافقة #${result.id} — من دون تقديم خارجي`)}
 catch(e){toast(e.message,true)}
}
async function decideApproval(id,decision){
 try{await api(`/api/approvals/${id}/${decision}`,{method:'POST'});await refresh();toast('تم تسجيل القرار بدون أي إرسال خارجي')}
 catch(e){toast(e.message,true)}
}
async function askBrain(question){
 if(!question?.trim())return;
 chat.push({who:'user',text:question});render();
 try{const r=await api('/api/brain/ask',{method:'POST',body:JSON.stringify({question})});chat.push({who:'bot',text:r.answer,citations:r.citations,confidence:r.confidence});render();let conv=$('#conversation');if(conv)conv.scrollTop=conv.scrollHeight}
 catch(e){chat.push({who:'bot',text:'تعذر الاستعلام: '+e.message});render()}
}
const modal=$('#modal');
function closeModal(){modal.close()}
function showModal(contents){$('#modalContents').innerHTML=contents;modal.showModal()}
function formField(label,name,type='text',extra=''){
 return `<label class="field"><span>${label}</span><input name="${name}" type="${type}" ${extra}></label>`;
}
const selectField=(label,name,opts)=>`<label class="field"><span>${label}</span><select name="${name}">${opts.map(([v,t])=>`<option value="${v}">${t}</option>`).join('')}</select></label>`;
function openForm(type){
 let forms={
 tender:()=>`<h2 class="modal-title">＋ إضافة فرصة / مناقصة</h2><p class="muted small">إدخال محلي، لا يُرسل لأي جهة.</p><form id="createForm" data-kind="tender"><div class="form-grid">${formField('الرمز / رقم الدعوة','code','text','required maxlength="80"')}${formField('اسم المناقصة','title','text','required maxlength="250"')}${formField('الجهة','entity')}${formField('المحافظة','province')}${formField('آخر موعد','deadline','date')}${formField('القيمة / المبلغ التخميني (د.ع)','budget','number','min="0" step="any"')}${formField('مصدر المعلومة','source','text','placeholder="الرابط أو رقم المستند"')}<label class="field full">ملاحظات<textarea name="notes"></textarea></label></div>${formActions('حفظ المناقصة')}</form>`,
 task:()=>`<h2 class="modal-title">＋ إنشاء مهمة</h2><p class="muted small">المهمة تنضاف فوراً لسجل النشاط.</p><form id="createForm" data-kind="task"><div class="form-grid">${formField('عنوان المهمة','title','text','required')}${formField('المسؤول','owner','text','placeholder="اسم أو قسم"')}${formField('الموعد','due','date')}${selectField('الأهمية','priority',[['normal','عادية'],['high','عالية'],['urgent','عاجلة']])}</div>${formActions('حفظ المهمة')}</form>`,
 document:()=>`<h2 class="modal-title">▤ رفع وثيقة للأرشيف</h2><p class="muted small">تُحفظ نسخة محلية ويُستخرج النص القابل للقراءة.</p><form id="createForm" data-kind="document" enctype="multipart/form-data"><div class="form-grid">${formField('اسم المستند (اختياري)','title')}${formField('تاريخ انتهاء الصلاحية (اختياري)','expires','date')}<label class="field full">الملف (PDF / DOCX / XLSX / TXT)<input name="file" type="file" accept=".pdf,.docx,.xlsx,.txt" required></label></div>${formActions('فهرسة المستند')}</form>`,
 draft:()=>`<h2 class="modal-title">✧ إنشاء مسودة رسمية</h2><p class="muted small">أدخل مضمون الطلب بالعراقي أو بالفصحى. المسودة تحتاج مراجعة بشرية.</p><form id="createForm" data-kind="draft"><div class="form-grid">${selectField('نوع المستند','kind',[['letter','كتاب رسمي'],['apology','اعتذار'],['interest','إبداء رغبة'],['memo','مذكرة داخلية']])}${formField('الجهة المخاطبة','recipient','text','required')}${formField('الموضوع','subject','text','required')}<label class="field full">التعليمات / التفاصيل<textarea name="instructions" placeholder="مثلاً: جهزلي كتاب طلب توضيح بخصوص مواصفات..." ></textarea></label></div>${formActions('إنشاء المسودة')}</form>`
 };
 showModal(forms[type]());
 $('#createForm').onsubmit=async e=>{
 e.preventDefault();
 const f=e.target,kind=f.dataset.kind,fd=new FormData(f);
 let btn=f.querySelector('button[type=submit]');btn.disabled=true;
 try{
  let path={tender:'/api/tenders',task:'/api/tasks',document:'/api/documents',draft:'/api/factory/drafts'}[kind];
  let body;
  if(kind==='document')body=fd;
  else{let obj=Object.fromEntries(fd.entries());Object.keys(obj).forEach(k=>{if(obj[k]==='')delete obj[k]});body=JSON.stringify(obj)}
  let result=await api(path,{method:'POST',body});
  closeModal();await refresh();toast(kind==='document'?`تم فهرسة المستند: ${result.extracted_chars} حرف مستخرج`:kind==='draft'?'تم إنشاء المسودة غير المعتمدة':'تم حفظ السجل في قاعدة البيانات');
  if(kind==='draft')viewDraft(result.id);
 }catch(error){toast(error.message,true);btn.disabled=false}
 };
}
function formActions(label){return `<div class="modal-actions"><button type="submit" class="btn primary">${label} ↗</button><button type="button" class="btn ghost" id="cancelModal">إلغاء</button></div>`}
modal.addEventListener('click',e=>{if(e.target===modal||e.target.id==='cancelModal')closeModal()});
function viewDraft(id){
 const d=state.drafts.find(x=>x.id===id);if(!d)return;
 showModal(`<h2 class="modal-title">${esc(d.subject)}</h2><p class="muted small">مسودة غير معتمدة — لا رقم صادر ولا توقيع ولا ختم</p><div class="draft-body">${esc(d.body)}</div><div class="modal-actions"><a class="btn primary" href="/api/factory/drafts/${id}/export/docx">تنزيل Word</a><a class="btn" href="/api/factory/drafts/${id}/export/xlsx">تنزيل Excel</a><a class="btn" href="/api/factory/drafts/${id}/export/html" target="_blank" rel="noopener">طباعة / حفظ PDF ↗</a><button class="btn ghost" id="cancelModal">إغلاق</button></div>`);
}
function openSearch(){
 showModal(`<h2 class="modal-title">⌕ البحث الموحد</h2><p class="muted small">ابحث بسجلات المناقصات والمهام والمشاريع ومحتوى الوثائق المرفوعة.</p><input id="searchInput" placeholder="اكتب كلمة أو رقم دعوة..." autocomplete="off"><div id="searchResults" style="margin-top:18px"></div>`);
 $('#searchInput').focus();let handle;
 $('#searchInput').addEventListener('input',e=>{clearTimeout(handle);let q=e.target.value;handle=setTimeout(async()=>{
 if(q.trim().length<2){$('#searchResults').innerHTML='<p class="muted small">اكتب حرفين على الأقل.</p>';return}
 try{let r=await api('/api/search?q='+encodeURIComponent(q));$('#searchResults').innerHTML=r.items.length?r.items.map(x=>`<div class="pill-box"><div class="info-tag">${esc(x.type)} · ${esc(x.source)}</div><strong>${esc(x.title)}</strong><small>${esc(x.snippet)}</small>${x.download?`<a class="small" href="${esc(x.download)}">فتح الوثيقة</a>`:''}</div>`).join(''):'<div class="empty">ماكو نتائج موثقة مطابقة</div>'}
 catch(err){toast(err.message,true)}
 },270)});
}
$('#quickSearch').onclick=openSearch;
document.addEventListener('keydown',e=>{
 if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();if(!$('#shell').hidden)openSearch()}
 if(e.key==='Escape')$('.sidebar').classList.remove('open');
});
authenticate();
