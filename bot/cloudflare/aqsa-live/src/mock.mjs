// Entirely synthetic scenarios, only exposed by localhost developer preview.
const TODAY = () => new Date();
const dateIn = days => { const d = TODAY(); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0,10); };
const seed = () => [
  ['demo-01','كركوك','تأهيل شبكة تصريف مياه الأمطار','الأعمال المدنية',2],
  ['demo-02','بغداد','تجهيز منظومات طاقة شمسية للمباني','الكهرباء والطاقة',5],
  ['demo-03','نينوى','صيانة قاعات ومرافق خدمية','البناء والصيانة',10],
  ['demo-04','البصرة','أعمال طرق وتبليط مناطق سكنية','البنية التحتية',1],
  ['demo-05','أربيل','تجهيز مستلزمات تشغيل منشآت عامة','التجهيزات العامة',16],
  ['demo-06','كركوك','صيانة خطوط مياه ضمن مشروع خدمي','الأعمال الميكانيكية',7],
].map(([id,governorate,title,sector,days])=>({
  id,governorate,title,sector,closing_date:dateIn(days),
  source_name:'مثال تدريبي غير موثق',source_verified:false,is_mock:true
}));
const makeJob=(state='queued')=>({
  job_id:'DEMO-JOB-001',title:'مسودة كتاب تخويل — تجربة فقط',tender_title:'مستند تدريبي غير رسمي',
  state, progress:state==='running'?46:null,
  error:state==='offline'?'الجهاز التجريبي غير متصل':state==='failed'?'فشل اصطناعي للاختبار':null,
  result:state==='completed'?{
    kind:'document_preview',authorized:true,title:'معاينة تجريبية فقط',
    text:'هذه مسودة تدريبية اصطناعية، غير معتمدة وغير قابلة للطباعة أو الإرسال.'
  }:null
});
const makeTurn = (request,status,screen,speech_text,data=null,job=null,approval=null) => ({
  request_id:request.request_id,conversation_id:request.conversation_id,
  status,screen,speech_text,data,job,approval
});
export function createMockAdapter() {
  let activeJob = null;
  let jobReads = 0;
  const tenders=seed();
  const getTenders=async()=>({items:tenders,updated_at:new Date().toISOString(),mode:'mock'});
  const scenario=(type, request={request_id:'demo',conversation_id:'demo'})=>{
    switch(type) {
      case 'clarification': return makeTurn(request,'clarification','assistant','تقصد مناقصات أي محافظة؟');
      case 'approval':
        activeJob=makeJob('approval_required'); jobReads=0;
        return makeTurn(request,'approval_required','work','هذا الإجراء يحتاج موافقة من جلسة دخول موثّقة. ما أگدر أعتمده بالصوت.',null,activeJob,{required:true});
      case 'queued':case 'running':case 'completed':case 'failed':case 'offline':
        activeJob=makeJob(type); jobReads=0;
        return makeTurn(request,'ok','work',type==='completed'?'نتيجة تجريبية: المهمة مكتملة حسب محاكي التطوير.':'هذه حالة عمل تجريبية وليست تنفيذ حقيقي.',null,activeJob);
      case 'costing':
        activeJob={...makeJob('completed'),result:{kind:'costing_table',columns:['البند','الكمية','السعر','المجموع'],rows:[['مادة تجريبية','2','100,000','200,000'],['نقل تجريبي','1','50,000','50,000']]}}; jobReads=0;
        return makeTurn(request,'ok','work','هذا جدول تكلفة تجريبي.',null,activeJob);
      case 'suppliers':
        activeJob={...makeJob('completed'),result:{kind:'supplier_comparison',columns:['المجهز','السعر','الحالة'],rows:[['مجهز تجريبي أ','120,000','عرض غير موثق'],['مجهز تجريبي ب','135,000','عرض غير موثق']]}};jobReads=0;
        return makeTurn(request,'ok','work','هذه مقارنة تجريبية غير موثقة.',null,activeJob);
      case 'error':return makeTurn(request,'error','assistant','حدث خطأ تجريبي أثناء المعالجة.');
      default:return makeTurn(request,'ok','tenders','هذه أمثلة تدريبية فقط.',{kind:'tender_list',items:tenders});
    }
  };
  const turn=async request=>{
    const text=String(request.text||'').trim();
    if (/الثاني|الثانية/.test(text))return makeTurn(request,'ok','assistant','المناقصة الثانية بالعرض التجريبي هي تجهيز منظومات طاقة شمسية.',{kind:'tender_detail',item:tenders[1]});
    if (/تخويل|طبع|طباعة|إرسال|اعتمد/.test(text))return scenario('approval',request);
    if (/وين وصلت|حالة المهمة|وضع المهمة/.test(text)){
      if (!activeJob) return makeTurn(request,'clarification','assistant','أي مهمة تقصد؟ ماكو مهمة تجريبية مفتوحة.');
      return makeTurn(request,'ok','work','هاي حالة المهمة التجريبية الحالية.',null,activeJob);
    }
    if (/كركوك|مناقصات|ارجع/.test(text))
      return makeTurn(request,'ok','tenders','أعرضلك بيانات تجريبية عن المناقصات، مو نتائج حقيقية.',{kind:'tender_list',items:/كركوك/.test(text)?tenders.filter(t=>t.governorate==='كركوك'):tenders});
    if (/جهز|سوي مهمة/.test(text))return scenario('queued',request);
    if (/وضح|شنو تقصد/.test(text))return scenario('clarification',request);
    return makeTurn(request,'clarification','assistant','هذا محاكي للواجهة فقط. المحادثة الحقيقية تحتاج ربط خادم المساعد.');
  };
  const job=async id=>{
    if (!activeJob || activeJob.job_id!==id) throw new Error('المهمة التجريبية غير موجودة');
    jobReads++;
    if(activeJob.state==='queued' && jobReads >=2)activeJob=makeJob('running');
    if(activeJob.state==='running' && jobReads>=5)activeJob=makeJob('completed');
    return {...activeJob};
  };
  return {mode:'mock',getTenders,turn,job,scenario};
}
