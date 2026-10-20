import {ApiError,clampDisplay,requestBody} from './validation.mjs';
import {fingerprint} from './crypto.mjs';
import {parseIntent,safeAiIntent} from './intents.mjs';
import {canRequest,requireApprovalAuthority,requireUser} from './policy.mjs';
const uuid=()=>crypto.randomUUID();
const response=(body,status,speech_text,screen='assistant',data={})=>({
  request_id:body.request_id,conversation_id:body.conversation_id,status,speech_text,screen,
  data,job:null,approval:null
});
const shownTender=x=>({id:clampDisplay(x.id,128),title:clampDisplay(x.title,140),governorate:clampDisplay(x.governorate,80),sector:clampDisplay(x.sector,80),closing_date:x.deadline??null,source_name:clampDisplay(typeof x.source==='string'?x.source:'',140),source_url:typeof x.source==='string'&&x.source.startsWith('https://')?x.source:null,source_verified:x.validation_status==='verified',is_mock:x.validation_status==='synthetic'});
const shownJob=j=>({job_id:j.jobId,state:j.state,title:j.title});
const shownApproval=a=>({approval_id:a.approvalId,summary:a.summary,expires_at:new Date(a.expiresAt*1000).toISOString()});
export function createExecutor({store,ports={},enabledOperations=['mock_noop'],now=()=>Math.floor(Date.now()/1000)}) {
 if(!store)throw new Error('STORE_REQUIRED');
 const canExecute=new Set(enabledOperations.filter(t=>['mock_noop','record_decision','create_draft','print_document'].includes(t)));
 async function business(tool,args,identity,requestId) {
   if(typeof ports.runBusinessTool!=='function')throw new ApiError('BUSINESS_TOOL_UNAVAILABLE',503);
   const output=await ports.runBusinessTool({tool,args,context:{user_id:identity.userId,request_id:requestId,company_id:identity.companyId}},ports.businessPorts);
   if(!output||output.success!==true || typeof output!=='object')throw new ApiError('BUSINESS_TOOL_FAILED',502);
   return {data:output.data??{},evidence:Array.isArray(output.evidence)?output.evidence.slice(0,10):[],requires_human_review:output.requires_human_review===true};
 }
 const clarification=(body,speech,data={kind:'clarification'})=>response(body,'clarification',speech,'assistant',data);
 async function makeJob(body,identity,action,type,params,title,summary=null){
   if(summary!==null && !canRequest(identity,action))throw new ApiError('NOT_AUTHORIZED',403);
   const {job,approval}=await store.newJob({userId:identity.userId,requestId:body.request_id,action,type,params,title,approvalRequired:summary!==null,summary:summary??'',now:now()});
   const r=response(body,approval?'approval_required':'ok',approval?'هذا الإجراء يحتاج موافقة موثقة.':'سجلت المهمة بالطابور التجريبي.', 'work',{kind:'job'});
   r.job=shownJob(job);r.approval=approval?shownApproval(approval):null;
   return r;
 }
 async function handleIntent(body,identity,intent,session) {
   const args=intent.args||{};
   switch(intent.intent) {
     case 'check_laptop_connection':if(!canExecute.has('mock_noop'))return clarification(body,'ربط الجهاز الجديد معطّل إلى حين التحقق من المحوّل الآمن.');return makeJob(body,identity,'connectivity_check','mock_noop',{},'فحص اتصال آمن تجريبي');
     case 'get_laptop_status':{
       const status=await store.deviceStatus(now());
       return response(body,'ok',status.online?'الجهاز متصل حسب آخر إشارة.':'الجهاز غير متصل حالياً.','work',{kind:'device_status',online:status.online,last_seen:status.lastSeen});
     }
     case 'get_job_status':{
       if(!session.lastJobId)return clarification(body,'حدد رقم المهمة اللي تريد تعرف حالتها.');
       const j=await store.readJob(session.lastJobId);
       if(!j || j.userId!==identity.userId)throw new ApiError('NOT_FOUND',404);
       await store.expireApprovals(now());
   await store.sweepLeases(now());
   await store.updateOffline(now());
       const fresh=await store.readJob(j.jobId);
       const r=response(body,'ok',`حالة المهمة: ${fresh.state}`,'work',{kind:'job_status'});
       r.job=shownJob(fresh);return r;
     }
     case 'search_tenders':{
       const out=await business('search_tenders',args,identity,body.request_id);
       const rows=Array.isArray(out.data?.items)?out.data.items:Array.isArray(out.data?.records)?out.data.records:[];
       const safe=rows.slice(0,20).filter(x=>x && typeof x.id==='string' && /^[\w.-]{1,128}$/.test(x.id))
         .map(shownTender);
       session.tenderIds=safe.map(x=>x.id);session.selectedTenderId=null;session.analyzedTenderId=null;
       return response(body,'ok',`لكيت ${safe.length} مناقصات، اختار وحدة إذا تريد التفاصيل.`, 'tenders',{kind:'tender_list',items:safe,requires_human_review:out.requires_human_review});
     }
     case 'select_tender':{
       const selected=session.tenderIds?.[args.index];
       if(!selected)return clarification(body,'ما عندي قائمة حديثة. ابحث عن المناقصات أولاً.');
       session.selectedTenderId=selected;
       if(session.analyzedTenderId!==selected)session.analyzedTenderId=null;
       return response(body,'ok',`اخترت المناقصة رقم ${args.index+1}. شتريد أسوي بيها؟`,'tenders',{kind:'tender_selection',tender_id:selected});
     }
     case 'get_tender_details':
     case 'analyze_tender':{
       if(!session.selectedTenderId)return clarification(body,'حدد المناقصة المقصودة أولاً.');
       const tool=intent.intent;
       const out=await business(tool,{tender_id:session.selectedTenderId},identity,body.request_id);
       if(tool==='analyze_tender')session.analyzedTenderId=session.selectedTenderId;
       return response(body,'ok','هاي نتيجة القراءة الأولية. راجع المصدر قبل أي قرار رسمي.','tenders',{kind:tool,tender_id:session.selectedTenderId,details:out.data,evidence:out.evidence,requires_human_review:true});
     }
     case 'estimate_cost':case 'search_suppliers':{
       if(!session.selectedTenderId)return clarification(body,'حدد المناقصة أولاً.');
       const out=await business(intent.intent,{tender_id:session.selectedTenderId},identity,body.request_id);
       return response(body,'ok','هذه معلومات أولية، تحتاج تدقيق بشري.','assistant',{kind:intent.intent,result:out.data,evidence:out.evidence,requires_human_review:true});
     }
     case 'search_documents':{
       if(typeof ports.searchDocuments!=='function')return clarification(body,'ربط البحث بالمستندات بعده غير متوفر.');
       const out=await ports.searchDocuments({userId:identity.userId,query:body.text});
       return response(body,'ok','هاي نتائج البحث بالمستندات.','work',{kind:'documents',items:Array.isArray(out)?out.slice(0,20).map(x=>({ref:clampDisplay(x.ref,100),title:clampDisplay(x.title,120)})):[]});
     }
     case 'create_authorization_letter_draft':
     case 'create_extension_request_draft':{
       if(!session.selectedTenderId)return clarification(body,'على أي مناقصة تريد الكتاب؟ حدّدها أولاً.');
       const spec=await business('prepare_document_draft_spec',{tender_id:session.selectedTenderId,document_type:intent.intent==='create_authorization_letter_draft'?'authorization_letter':'extension_request'},identity,body.request_id);
       // A business engine spec cannot directly become a shell/process command.
       if(typeof ports.resolveDraftJob!=='function')return response(body,'ok','أعددت مواصفات المسودة الأولية. التنفيذ على الحاسبة يحتاج ربط المصنع والتحقق من القالب.','work',{kind:'draft_spec',spec:spec.data,requires_human_review:true});
       const trusted=await ports.resolveDraftJob({identity,tenderId:session.selectedTenderId,kind:intent.intent,spec:spec.data});
       if(!trusted)return clarification(body,'ما موجود قالب معتمد لهذه المسودة.');
       return makeJob(body,identity,intent.intent,'create_draft',trusted,'إنشاء مسودة قابلة للمراجعة');
     }
     case 'prepare_tender_package':{
       if(!session.selectedTenderId)return clarification(body,'حدد المناقصة أولاً.');
       if(typeof store.hasApprovedTenderDecision!=='function' || !await store.hasApprovedTenderDecision(session.selectedTenderId))
         return clarification(body,'قبل تجهيز الحزمة لازم قرار إداري موثق بالدخول للمناقصة.');
       const out=await business('get_document_requirements',{tender_id:session.selectedTenderId},identity,body.request_id);
       return response(body,'ok','حضّرت المتطلبات الأولية للمراجعة، بدون تقديم رسمي.','work',{kind:'requirements',result:out.data,requires_human_review:true});
     }
     case 'enter_tender':{
       if(!session.selectedTenderId)return clarification(body,'حدد المناقصة المراد الدخول بيها أولاً.');
       if(session.analyzedTenderId!==session.selectedTenderId)return clarification(body,'أولاً لازم نحلل المناقصة المختارة قبل قرار الدخول.');
       return makeJob(body,identity,'enter_tender','record_decision',{tender_id:session.selectedTenderId},'قرار الإدارة بشأن الدخول للمناقصة','قرار مشاركة الإدارة في مناقصة محددة؛ لا يوجد تقديم إلكتروني');
     }
     case 'request_print':{
       if(typeof ports.resolveDocumentForPrint!=='function')return clarification(body,'حدد وثيقة محفوظة ومعتمدة للطباعة أولاً.');
       const doc=await ports.resolveDocumentForPrint({identity,session,requestId:body.request_id});
       if(!doc)return clarification(body,'ما أگدر أحدد الملف المراد طباعته بأمان.');
       return makeJob(body,identity,'request_print','print_document',doc,'طلب طباعة وثيقة معتمدة','طباعة الوثيقة المحددة بعد مطابقة بصمتها');
     }
     case 'clarification':return clarification(body,'وضحلي قصدك أكثر، حتى ما أنفذ على ملف غير مقصود.');
     default:return clarification(body,'ما فهمت الطلب بصورة كافية. وضحلي شتريد بالضبط.');
   }
 }
 async function turn(bodyInput,identity) {
   requireUser(identity);
   const body=requestBody(bodyInput);const ts=now();
   const digest=await fingerprint({body,companyId:identity.companyId??null});
   const begun=await store.beginRequest({userId:identity.userId,requestId:body.request_id,hash:digest,now:ts});
   if(begun.state==='replay')return begun.response;
   if(begun.state==='pending')throw new ApiError('REQUEST_PROCESSING',409);
   let session=await store.loadSession(identity.userId,body.conversation_id,ts);
   if(session.companyId!==(identity.companyId??null))session={companyId:identity.companyId??null};
   try {
     let intent=parseIntent(body.text,session);
     if(intent.intent==='unknown' && ports.classifyWithAI?.aqsaBudgeted===true) {
       // Billing, when configured, is handled by injected provider adapter. No automatic paid calls.
       intent=safeAiIntent(await ports.classifyWithAI({text:body.text,requestId:body.request_id,userId:identity.userId}));
     }
     const result=await handleIntent(body,identity,intent,session);
     await store.saveSession(identity.userId,body.conversation_id,session,ts);
     if(result.job) {
       session.lastJobId=result.job.job_id;
       await store.saveSession(identity.userId,body.conversation_id,session,ts);
     }
     await store.finishRequest({userId:identity.userId,requestId:body.request_id,response:result,now:now()});
     return result;
   } catch(e) {
     // Do not store backend internal errors, so they can be investigated/reconciled before retry.
     if(e instanceof ApiError && e.status<500){
       await store.finishRequest({userId:identity.userId,requestId:body.request_id,response:{
          ...response(body,'error','ما اكتمل الطلب بسبب قيود التحقق.','assistant',{kind:'error',code:e.code})
       },now:now()});
     }
     throw e;
   }
 }
 async function job(jobId,identity){
   requireUser(identity);
   await store.expireApprovals(now());
   await store.sweepLeases(now());
   await store.updateOffline(now());
   const row=await store.readJob(jobId);
   if(!row || (row.userId!==identity.userId && identity.role!=='owner'))throw new ApiError('NOT_FOUND',404);
   return {job_id:row.jobId,state:row.state,title:row.title,result:row.result,error:row.error};
 }
 async function decision(approvalId,choice,identity){
   requireUser(identity);
   await store.expireApprovals(now());
   const a=await store.readApproval(approvalId);
   if(!a)throw new ApiError('NOT_FOUND',404);
   requireApprovalAuthority(identity,a,now());
   const updated=await store.decideApproval(approvalId,choice,identity.userId,now(),[...canExecute]);
   return {approval_id:approvalId,status:updated.approval.state,job:shownJob(updated.job)};
 }
 async function tenders(identity,requestId='read-only'){
   requireUser(identity);
   const out=await business('search_tenders',{},identity,requestId);
   const items=(out.data?.items??out.data?.records??[]);
   return {items:Array.isArray(items)?items.slice(0,20).filter(x=>x&&typeof x.id==='string').map(shownTender):[],source:'existing_business_tool',requires_human_review:out.requires_human_review};
 }
 return {turn,job,decision,tenders,store};
}
