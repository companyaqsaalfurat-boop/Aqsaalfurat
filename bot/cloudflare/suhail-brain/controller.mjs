import {requestBody,ApiError} from '../aqsa-executor/validation.mjs';
import {requireUser} from '../aqsa-executor/policy.mjs';
import {fingerprint} from '../aqsa-executor/crypto.mjs';
import {interpretDeterministic,validateAIInterpretation} from './interpret.mjs';
import {freshResponse,validateBrainResponse} from './contract.mjs';
import {safeToClassifyRemotely} from './approved-ai.mjs';

function inputBody(input){
 if(!input||typeof input!=='object'||Array.isArray(input)||
    Object.keys(input).some(k=>!['request_id','conversation_id','client','text','input_mode','ai_provider','ai_mode'].includes(k))||
    (input.input_mode!==undefined&&!['typed_text','browser_speech'].includes(input.input_mode))||
    (input.ai_provider!==undefined&&!['claude','openai','gemini','all'].includes(input.ai_provider))||
    (input.ai_mode!==undefined&&!['single','compare'].includes(input.ai_mode))||
    ((input.ai_provider==='all')!==(input.ai_mode==='compare'))&&(input.ai_provider==='all'||input.ai_mode==='compare'))
   throw new ApiError('INVALID_BRAIN_INPUT');
 return {...requestBody({request_id:input.request_id,conversation_id:input.conversation_id,
  client:input.client,text:input.text}),
  ...(input.ai_provider?{ai_provider:input.ai_provider}:{}),
  ...(input.ai_mode?{ai_mode:input.ai_mode}:{})};
}
const rowsOf=data=>Array.isArray(data?.items)?data.items:Array.isArray(data?.records)?data.records:[];
const safeId=id=>typeof id==='string'&&/^[A-Za-z0-9_-]+(?:[.][A-Za-z0-9_-]+)*$/.test(id)&&id.length<=128;
const outcome=(tool,res)=>({
 tool,status:res.status,data:res.status==='ok'?res.data:null,
 evidence:res.status==='ok'&&Array.isArray(res.evidence)?res.evidence.slice(0,10):[],
 missing:res.missing??[],...(res.error?{error:res.error}: {})
});
const replyError={
 CURRENT_TENDER_REQUIRED:'حدد المناقصة أولاً حتى أشتغل على بياناتها الحقيقية.',
 OWNER_ONLY:'هالإجراء يحتاج صلاحية صاحب الشركة من جلسة موثّقة.',
 DECISION_DATABASE_UNAVAILABLE:'قاعدة القرارات ما متوفرة، لذلك تجهيز الملف متوقف.',
 DECISION_NOT_AUTHORIZED:'تجهيز الملف يحتاج آخر قرار موثّق «ندخل»، وتحليل موافق عليه.',
 DECISION_REVOKED_OR_CHANGED:'تغيّر قرار المشاركة أو بيانات التحقق، ووقفت تجهيز الملف.',
 SAFE_DRAFT_EXECUTION_NOT_CONNECTED:'إنشاء المسودة مو مربوط بمسار التنفيذ الآمن حالياً.',
 BUSINESS_RESULT_MISSING:'المصدر ما رجّع بيانات موثّقة كافية.'
};
export function createSuhailBrain({store,registry,provider=null,reasoner=null,
 now=()=>Math.floor(Date.now()/1000),onUsage=()=>{},readMemoryPreference=null}={}){
 if(!store||!['loadSession','saveSession','beginRequest','finishRequest','lockConversation','unlockConversation'].every(k=>typeof store[k]==='function'))
   throw new Error('PERSISTENT_SESSION_AND_IDEMPOTENCY_STORE_REQUIRED');
 if(!registry||typeof registry.execute!=='function')throw new Error('ALLOWLISTED_REGISTRY_REQUIRED');
 const exec=(name,args,identity,requestId)=>registry.execute(name,args,identity,requestId);
 async function turn(input,identity){
  requireUser(identity);
  if(!safeId(identity.companyId))throw new ApiError('VERIFIED_COMPANY_REQUIRED',403);
  const body=inputBody(input),t=now();
  // Validate explicit paid-lane choice BEFORE creating an idempotency record or acquiring
  // the conversation lock. This never invokes a paid model.
  let preferred=null;
  if(body.ai_provider!==undefined){
   if(typeof provider?.select!=='function')throw new ApiError('AI_PROVIDER_UNAVAILABLE',503);
   try{preferred=provider.select(body.ai_provider,body.ai_mode??'single',identity.role);}
   catch{throw new ApiError('AI_PROVIDER_NOT_APPROVED',403);}
  }
  const hash=await fingerprint({body,companyId:identity.companyId});
  if(!await store.lockConversation(identity.userId,body.conversation_id,body.request_id,t))
   throw new ApiError('CONVERSATION_BUSY',409);
  try{
   const prior=await store.beginRequest({userId:identity.userId,requestId:body.request_id,hash,now:t});
   if(prior.state==='replay')return validateBrainResponse(prior.response);
   if(prior.state!=='new')throw new ApiError('REQUEST_PROCESSING',409);
   let session=await store.loadSession(identity.userId,body.conversation_id,t);
   if(session.companyId!==identity.companyId)session={companyId:identity.companyId,tenderIds:[],selectedTenderId:null,analyzedTenderId:null,lastJobId:null};
   // Sanitize context loaded from shared persistence. No client-supplied tender IDs.
   session.tenderIds=Array.isArray(session.tenderIds)?session.tenderIds.filter(safeId).slice(0,20):[];
   const cleanSearchArgs=a=>a&&typeof a==='object'&&!Array.isArray(a)?
    Object.fromEntries(Object.entries(a).filter(([k,v])=>['governorate','sector','query'].includes(k)&&
      typeof v==='string'&&v.length>0&&v.length<=(k==='query'?200:80)&&!/[\u0000-\u001f]/u.test(v))):{};
   session.searchArgs=cleanSearchArgs(session.searchArgs);
   session.searchPage=Number.isSafeInteger(session.searchPage)&&session.searchPage>=0&&session.searchPage<1000?session.searchPage:0;
   if(!session.tenderIds.includes(session.selectedTenderId))session.selectedTenderId=null;
   const response=freshResponse();
   let plan=interpretDeterministic(body.text,session);
   if(!plan){
    if(safeToClassifyRemotely(body.text)&&provider?.enabled===true&&typeof provider.classify==='function'&&provider.classify.aqsaBudgeted===true){
     // Client may choose only an explicitly approved provider. Compare is owner-only and
     // requires an operator flag; provider errors MUST NOT trigger costly hidden retries.
     const selected=preferred??provider;
     try{
      const classified=await selected.classify({text:body.text,requestId:body.request_id,userId:identity.userId,
       context:{hasSelectedTender:!!session.selectedTenderId,hasTenderResults:session.tenderIds.length>0}});
      // createBudgetedClassifier returns validated "result", never direct execution.
      const interpreted=validateAIInterpretation(classified);
      plan=interpreted?[interpreted]:[{intent:'clarification',args:{}}];
      response.usage.mode='ai';
      response.usage.provider=selected.name??null;response.usage.model=selected.model??null;
     }catch{
      plan=[{intent:'clarification',args:{}}];
      response.usage.mode='fallback';response.usage.fallback=true;
     }
    }else{
     plan=[{intent:'clarification',args:{}}];
     response.usage.mode='mock';response.usage.fallback=true;
    }
   }
   if(plan.length>2)throw new ApiError('PLAN_BOUND_EXCEEDED');
   for(const step of plan){
    const intent=step.intent,args=step.args??{};
    let name=null,toolArgs={},isFilter=false,isNavigation=false;
    if(intent==='search_tenders'){
     name='tender_search';toolArgs={...args};
     // Only explicit, user-saved preference may narrow an unscoped search.
     // D1 failures must never create an authorization or a fabricated result.
     if(!toolArgs.governorate&&typeof readMemoryPreference==='function'){
      try{
       const pref=await readMemoryPreference(identity);
       if(pref?.governorate)toolArgs.governorate=pref.governorate;
      }catch{/* Memory is optional; an unscoped read-only search is safe. */}
     }
    }
    else if(intent==='search_company_knowledge'){
      name='company_knowledge';toolArgs={query:args.query};
     }
     else if(intent==='filter_results'){
     if(!session.tenderIds.length){response.replyText='ماكو نتائج حالية حتى أفلترها؛ جيب المناقصات أولاً.';break;}
     // Re-query the entire authenticated source, not merely the visible first 20 IDs.
     name='tender_search';toolArgs={...session.searchArgs,sector:args.sector};isFilter=true;
    }
    else if(intent==='navigate_results'){
     if(!session.tenderIds.length){response.replyText='ابحث عن المناقصات أولاً حتى تگدر تغيّر الصفحة.';break;}
     name='tender_search';toolArgs={...session.searchArgs};isNavigation=true;
    }
    else if(intent==='select_tender'){
     const id=args.tender_id??session.tenderIds[args.index];
     if(!safeId(id)||!session.tenderIds.includes(id)){response.replyText='ما عندي قائمة حديثة بيها هالاختيار. ابحث عن المناقصات أولاً.';break;}
     name='tender_detail';toolArgs={tender_id:id};
    }else if(['get_tender_details','analyze_tender','estimate_cost','prepare_tender_package'].includes(intent)){
     if(!session.selectedTenderId){response.replyText='حدد المناقصة من نتائج هالمحادثة أولاً.';break;}
     name={get_tender_details:'tender_detail',analyze_tender:'tender_analysis',
      estimate_cost:'cost_calculation',prepare_tender_package:'document_draft_request'}[intent];
     toolArgs={tender_id:session.selectedTenderId};
    }else if(intent==='get_job_status'){
     if(!safeId(session.lastJobId)){response.replyText='حدد رقم المهمة أولاً.';break;}
     name='job_status';toolArgs={job_id:session.lastJobId};
    }else if(intent==='return_to_idle'){
     name='application_screen_action';toolArgs={action:'return_to_idle'};
    }else if(intent==='voice_approval'){
     response.replyText='الموافقة بالكلام مو تخويل. قرار المشاركة من شاشة القرارات وبصلاحية المدير.';break;
    }else{
     response.replyText=response.usage.fallback?'خدمة الفهم الإضافي مو متوفرة هسه. وضحلي الطلب حتى أنفذه بأمان.':
      'وضحلي شتريد، حتى ما أنفذ شي على مناقصة غلط.';break;
    }
    let result;
    try{result=await exec(name,toolArgs,identity,body.request_id);}
    catch(e){
     result={status:'error',data:null,evidence:[],missing:[],error:e instanceof ApiError?e.code:'BUSINESS_TOOL_ERROR'};
    }
    response.toolResults.push(outcome(name,result));
    if(result.status!=='ok'){
     response.replyText=replyError[result.error]??(result.status==='unavailable'?
      'هالخدمة بعد ما مربوطة ربط حقيقي، وما نفذت أي عملية.':'تعذّر تنفيذ الطلب بأمان. راجع البيانات والصلاحيات.');
     break;
    }
    if(name==='tender_search'||name==='tender_filter'){
     // Persist only a bounded page of IDs; preserve trusted server-side search filters.
     // Re-running an identical deterministic search loads the next page without an LLM.
     const distinct=new Set();
     const found=rowsOf(result.data).filter(x=>safeId(x?.id)&&!distinct.has(x.id)&&distinct.add(x.id));
     const total=found.length,pages=Math.max(1,Math.ceil(total/20));
     let current=0;
     if(isNavigation){
      const wanted=Number.isInteger(args.page)?args.page-1:
       session.searchPage+(args.direction==='next'?1:-1);
      current=Math.max(0,Math.min(pages-1,wanted));
     }else{
      session.searchArgs=cleanSearchArgs(toolArgs);
     }
     session.searchPage=current;
     const visible=found.slice(current*20,(current+1)*20);
     session.tenderIds=visible.map(x=>x.id);session.selectedTenderId=null;session.analyzedTenderId=null;
     // Never send thousands of full tender records back in a voice response.
     response.toolResults.at(-1).data={items:visible,total,page:current,page_size:20,pages};
     response.uiActions.push({type:'show_tenders',tenderIds:[...session.tenderIds]});
     response.replyText=isFilter
      ?`فلترت كل نتائج المصدر: ${total} مناقصة كهربائية. صفحة ${current+1} من ${pages}.`
      :`لقيت ${total} مناقصة بالمصدر. هاي الصفحة ${current+1} من ${pages}، بيها ${visible.length} نتيجة. گدر تطلب الصفحة التالية أو تفتح مناقصة برقم ترتيبها بهالصفحة.`;
    }else if(name==='tender_detail'){
     session.selectedTenderId=toolArgs.tender_id;session.analyzedTenderId=null;
     response.uiActions.push({type:'open_tender',tenderId:toolArgs.tender_id});
     response.replyText='فتحت المناقصة المختارة من البيانات الموجودة، مو من تخمين.';
    }else if(name==='tender_analysis'){
     session.analyzedTenderId=toolArgs.tender_id;
     response.uiActions.push({type:'show_analysis',tenderId:toolArgs.tender_id});
     response.replyText='هذا التحليل من بيانات المناقصة والشركة المتوفرة. النواقص تحتاج تدقيق بشري.';
     if(args.extended===true&&reasoner?.enabled===true&&reasoner.reason?.aqsaBudgeted===true){
      // Strictly bounded factual projection. No tender documents or chat history leave the server.
      const sources=(result.data.evidence??result.evidence??[]).map(e=>e.record_id).filter(safeId).slice(0,10);
      const facts={sources,flags:(result.data.flags??[]).slice(0,15).map(x=>({code:x.code,severity:x.severity,field:x.field})),
       missing:(result.data.missing_information??[]).slice(0,20),assessment:result.data.assessment};
      try{
       const selectedReasoner=typeof reasoner.select==='function'?
         reasoner.select(body.ai_provider==='all'?undefined:body.ai_provider):reasoner;
       const advisory=await selectedReasoner.reason({text:JSON.stringify(facts).slice(0,4400),
         requestId:body.request_id+'-reason',userId:identity.userId});
       if(Array.isArray(advisory?.findings)&&advisory.findings.every(f=>sources.includes(f.source_id))){
        response.toolResults.at(-1).data={...result.data,ai_advisory:advisory};
        response.replyText+=' أضفت ملاحظات تفسيرية مرتبطة بمصادر، مو قرار مشاركة.';
       }
      }catch{response.replyText+=' التحليل الإضافي مو متاح، والنتيجة الحتمية بعدها ظاهرة.';}
     }
    }else if(name==='cost_calculation'){
     response.uiActions.push({type:'show_cost_breakdown',tenderId:toolArgs.tender_id});
     const missing=Array.isArray(result.data.missing_inputs)?result.data.missing_inputs:[];
     response.replyText=missing.length?'هاي الكلفة حسب الأسعار المسجلة، بس أكو مدخلات ناقصة؛ ما أگدر أثبت مجموع غير محسوب.':
      'حسبت الكلفة بالمحرّك الحسابي من البيانات والأسعار المسجلة، وتحتاج مراجعة.';
    }else if(name==='document_draft_request'||name==='job_status'){
     const jobId=result.data.job_id;
     session.lastJobId=jobId;
     response.jobStatus={jobId,state:result.data.state};
     response.uiActions.push({type:'show_job_status',jobId});
     response.replyText=name==='document_draft_request'?
      'سجلت طلب مسودة غير مرقّمة؛ لا طباعة ولا إرسال. صلاحية القرار تنفحص مرة ثانية عند سحب المهمة.':
      `حالة المهمة المسجلة: ${result.data.state}.`;
    }else if(name==='company_knowledge'){
      const count=Array.isArray(result.data?.items)?result.data.items.length:0;
      response.replyText=count?
       `لقيت ${count} مرجع من سجلات الشركة اليدوية. المصادر وبصماتها معلنة من المالك وتحتاج تدقيق قبل الاعتماد.`:
       'ما لقيت مرجع مطابق بالسجل المعرفي اليدوي للشركة.';
    }else if(name==='application_screen_action'){
     response.uiActions.push({type:'return_to_idle'});response.replyText='رجعت لعرض المناقصات.';
    }
   }
   if(!response.replyText)response.replyText='وضحلي شنو تحتاج حتى ما يصير تنفيذ بالغلط.';
   response.contextPatch={companyId:identity.companyId,tenderIds:[...session.tenderIds],
    selectedTenderId:session.selectedTenderId??null,analyzedTenderId:session.analyzedTenderId??null,lastJobId:session.lastJobId??null};
   const final=validateBrainResponse(response);
   await store.saveSession(identity.userId,body.conversation_id,session,t);
   await store.finishRequest({userId:identity.userId,requestId:body.request_id,response:final,now:now()});
   onUsage({requestId:body.request_id,userId:identity.userId,...final.usage});
   return final;
  }finally{await store.unlockConversation(identity.userId,body.conversation_id,body.request_id);}
 }
 return Object.freeze({turn});
}




