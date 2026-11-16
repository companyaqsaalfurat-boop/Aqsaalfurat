import {ApiError,clampDisplay,requestBody,DEVICE_OPERATIONS} from './validation.mjs';
import {fingerprint} from './crypto.mjs';
import {parseIntent,safeAiIntent} from './intents.mjs';
import {canRequest,requireApprovalAuthority,requireUser} from './policy.mjs';
import {can} from '../aqsa-integration/policy.mjs';
const uuid=()=>crypto.randomUUID();
const displayActions=data=>{
 const type={tender_list:'show_tenders',get_tender_details:'open_tender',analyze_tender:'show_tender_analysis',estimate_cost:'show_cost_breakdown',idle:'return_to_idle'}[data.kind];
 return type?[{type,...(data.tender_id?{tender_id:data.tender_id}:{})}]:[];
};
const response=(body,status,speech_text,screen='assistant',data={})=>({
  request_id:body.request_id,conversation_id:body.conversation_id,status,speech_text,screen,
  data,actions:displayActions(data),job:null,approval:null
});
const shownTender=x=>({sub:clampDisplay(x.sub,80)||null,observed_at:clampDisplay(x.observed_at,40)||null,issuer:clampDisplay(x.issuer,300),id:clampDisplay(x.id,128),title:clampDisplay(x.title,140),governorate:clampDisplay(x.governorate,80),sector:clampDisplay(x.sector,80),closing_date:x.deadline??null,source_name:clampDisplay(typeof x.source==='string'?x.source:'',140),source_url:typeof x.source==='string'&&x.source.startsWith('https://')?x.source:null,source_verified:x.validation_status==='verified',is_mock:x.validation_status==='synthetic',number:clampDisplay(x.number,100),subject:clampDisplay(x.subject,300),estimated_cost:x.estimated_cost??null,currency:x.currency??null,ministry:clampDisplay(x.ministry,300),place:clampDisplay(x.place,200),document_price:x.document_price??null,publish_date:clampDisplay(x.publish_date,40),pdf_url:x.pdf_url??null,rating:x.rating&&['green','yellow','red'].includes(x.rating.color)?{color:x.rating.color,reasons:Array.isArray(x.rating.reasons)?x.rating.reasons.slice(0,8).map(r=>clampDisplay(r,120)):[]}:null});
const shownJob=j=>({job_id:j.jobId,state:j.state,title:j.title});
const shownApproval=a=>({approval_id:a.approvalId,summary:a.summary,expires_at:new Date(a.expiresAt*1000).toISOString()});
export function createExecutor({store,ports={},enabledOperations=['mock_noop'],deviceRoles={},policyEnv={},now=()=>Math.floor(Date.now()/1000)}) {
 if(!store)throw new Error('STORE_REQUIRED');
 const canExecute=new Set(enabledOperations.filter(t=>['mock_noop','device_status','printer_list','draft_tender_request','record_decision','create_draft','print_document','laptop_command'].includes(t)));
 async function business(tool,args,identity,requestId) {
   if(typeof ports.runBusinessTool!=='function')throw new ApiError('BUSINESS_TOOL_UNAVAILABLE',503);
   const output=await ports.runBusinessTool({tool,args,context:{user_id:identity.userId,request_id:requestId,company_id:identity.companyId}},ports.businessPorts);
   if(!output||output.success!==true || typeof output!=='object')throw new ApiError('BUSINESS_TOOL_FAILED',502);
   return {data:output.data??{},evidence:Array.isArray(output.evidence)?output.evidence.slice(0,10):[],requires_human_review:output.requires_human_review===true};
 }
 const clarification=(body,speech,data={kind:'clarification'})=>response(body,'clarification',speech,'assistant',data);
 async function makeJob(body,identity,action,type,params,title,summary=null){
   if(summary!==null && !canRequest(identity,action,policyEnv))throw new ApiError('NOT_AUTHORIZED',403);
   const {job,approval}=await store.newJob({userId:identity.userId,requestId:body.request_id,action,type,params,title,approvalRequired:summary!==null,summary:summary??'',now:now()});
   const r=response(body,approval?'approval_required':'ok',approval?'هذا الإجراء يحتاج موافقة موثقة.':'سجلت المهمة بالطابور التجريبي.', 'work',{kind:'job'});
   r.job=shownJob(job);r.approval=approval?shownApproval(approval):null;
   return r;
 }
 async function handleIntent(body,identity,intent,session) {
   const args=intent.args||{};
   switch(intent.intent) {
     case 'return_to_idle':return response(body,'ok','رجعت للمناقصات. شغلك يبقى مستمر.','tenders',{kind:'idle'});
     case 'check_laptop_connection':if(!canExecute.has('mock_noop'))return clarification(body,'ربط الجهاز الجديد معطّل إلى حين التحقق من المحوّل الآمن.');return makeJob(body,identity,'connectivity_check','mock_noop',{},'فحص اتصال آمن تجريبي');
     case 'device_report':{
       if(!can(identity,'op.laptop.basic',policyEnv))return clarification(body,'أوامر اللابتوب لحارث بس.');
       const type=args.kind==='printers'?'printer_list':'device_status';
       if(!canExecute.has(type))return clarification(body,'قراءة حالة اللابتوب من الجهاز معطّلة لحد ما يتفعّل المحوّل على اللابتوب.');
       return makeJob(body,identity,'device_report',type,{},type==='printer_list'?'قائمة الطابعات من اللابتوب (قراءة فقط)':'تقرير حالة اللابتوب (قراءة فقط)');
     }
     case 'voice_approval':return clarification(body,'الموافقة بالكلام ما تسجّل قرار ولا تخوّل أي تنفيذ. قرار الدخول للمدير من شاشة القرارات بس.',{kind:'voice_approval_rejected'});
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
       return response(body,'ok',`أعرض أول ${safe.length} مناقصات، بحد أقصى 20. اختار وحدة إذا تريد التفاصيل.`, 'tenders',{kind:'tender_list',items:safe,limit:20,total:rows.length,truncated:rows.length>20,requires_human_review:out.requires_human_review});
     }
     case 'select_tender':{
       const selected=args.tender_id??session.tenderIds?.[args.index];
       if(!selected||!session.tenderIds?.includes(selected))return clarification(body,'اختار من القائمة الحالية، أو ابحث عن المناقصات أولاً.');
       const out=await business('get_tender_details',{tender_id:selected},identity,body.request_id);
       session.selectedTenderId=selected;
       if(session.analyzedTenderId!==selected)session.analyzedTenderId=null;
       return response(body,'ok','هاي تفاصيل المناقصة المحددة. راجع المصدر قبل أي قرار رسمي.','tenders',
         {kind:'get_tender_details',tender_id:selected,details:out.data,evidence:out.evidence,requires_human_review:true});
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
       return response(body,'ok','هذه معلومات أولية، تحتاج تدقيق بشري.','assistant',{kind:intent.intent,tender_id:session.selectedTenderId,result:out.data,evidence:out.evidence,requires_human_review:true});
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
       const ids={tender_id:session.selectedTenderId,company_id:identity.companyId??null};
       const auth=typeof ports.verifyPackageAuthorization==='function'?await ports.verifyPackageAuthorization(ids):{authorized:false,reason:'not_configured'};
       const req=await business('get_document_requirements',{tender_id:session.selectedTenderId},identity,body.request_id);
       const shown={authorized:auth.authorized===true,reason:auth.authorized?null:clampDisplay(auth.reason,60),decision_id:auth.decision_id??null,expires_at:auth.expires_at??null};
       if(!auth.authorized)return clarification(body,'ما أگدر أجهّز الحزمة: لازم قرار «ندخل» من المدير على نفس المناقصة ونفس الشركة وبعد التحليل، ولسّه صالح.',{kind:'package_blocked',authorization:shown,requirements:req.data});
       if(!can(identity,'op.package.build',policyEnv))return clarification(body,'القرار موجود، بس تجهيز الحزمة لحارث بس.',{kind:'package_blocked',authorization:shown,requirements:req.data});
       if(!canExecute.has('draft_tender_request')||typeof ports.draftRequestParams!=='function')
         return response(body,'ok','القرار صالح. تجهيز المسودة على اللابتوب بعده غير مفعّل، فهاي المتطلبات للمراجعة.','work',{kind:'requirements',authorization:shown,result:req.data,requires_human_review:true});
       const params=await ports.draftRequestParams({identity,tenderId:session.selectedTenderId,authorization:auth});
       if(!params)return clarification(body,'ما أگدر أكوّن طلب المسودة من بيانات المناقصة الحالية.');
       const r=await makeJob(body,identity,'prepare_tender_package','draft_tender_request',params,'مسودة طلب حزمة — بدون رقم صادر ولا طباعة');
       r.data={kind:'draft_job',authorization:shown,requirements:req.data};r.speech_text='سجلت طلب مسودة غير مرقّمة على اللابتوب. ما راح ينطبع ولا ينرسل.';
       return r;
     }
     case 'enter_tender':{
       // The only decision channel is the manager's /office/decide (the app's decisions screen). No job, no web approval here.
       const status=session.selectedTenderId&&typeof ports.verifyPackageAuthorization==='function'?
         await ports.verifyPackageAuthorization({tender_id:session.selectedTenderId,company_id:identity.companyId??null}):null;
       return clarification(body,'قرار الدخول للمدير بس، من شاشة القرارات بالتطبيق وبعد التحليل. الأوامر الصوتية ما تسجّل قرار.',
         {kind:'decision_channel',tender_id:session.selectedTenderId??null,package_authorized:status?.authorized===true,reason:status&&!status.authorized?clampDisplay(status.reason,60):null});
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
   // One turn at a time per conversation: selection and analysis of concurrent requests cannot interleave.
   if(typeof store.lockConversation==='function'&&!await store.lockConversation(identity.userId,body.conversation_id,body.request_id,ts))
     throw new ApiError('CONVERSATION_BUSY',409);
   try{
   const begun=await store.beginRequest({userId:identity.userId,requestId:body.request_id,hash:digest,now:ts});
   if(begun.state==='replay')return begun.response;
   if(begun.state==='pending')throw new ApiError('REQUEST_PROCESSING',409);
   let session=await store.loadSession(identity.userId,body.conversation_id,ts);
   if(session.companyId!==(identity.companyId??null))session={companyId:identity.companyId??null};
   try {
     let intent=body.action?{intent:'select_tender',args:{tender_id:body.action.tender_id}}:parseIntent(body.text,session);
     if(intent.intent==='unknown' && ports.classifyWithAI?.aqsaBudgeted===true) {
       // Provider output only suggests read-only intents; a paid service is optional.
       try{
         intent=safeAiIntent(await ports.classifyWithAI({text:body.text,requestId:body.request_id,userId:identity.userId}));
       }catch(e){
         if(!(e instanceof ApiError)||![
           'BUDGET_NOT_CONFIGURED','BUDGET_EXCEEDED','AI_REQUEST_REPLAY',
           'AI_INPUT_TOO_LONG','AI_USAGE_UNAVAILABLE','AI_PROVIDER_UNAVAILABLE','AI_PROVIDER_RESPONSE_INVALID'
         ].includes(e.code))throw e;
         intent={intent:'clarification',args:{}};
       }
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
   }finally{if(typeof store.unlockConversation==='function')await store.unlockConversation(identity.userId,body.conversation_id,body.request_id);}
 }
 /** Device claim with a fresh authorization check for package drafts (decision may have expired or changed). */
 async function claimForDevice(deviceId){
   // Harith's factory laptop takes only its own laptop commands; the office laptop never sees them.
   const role=Object.hasOwn(deviceRoles,deviceId)&&deviceRoles[deviceId]==='factory'?'factory':'office';
   const ops=role==='factory'?['laptop_command']:[...canExecute].filter(t=>DEVICE_OPERATIONS.has(t));
   for(let i=0;i<5;i++){
     const j=await store.claim(deviceId,now(),ops,undefined,role);
     if(!j)return null;
     if(j.type==='draft_tender_request'){
       const auth=typeof ports.verifyPackageAuthorization==='function'?await ports.verifyPackageAuthorization({tender_id:j.params.tender_id,company_id:j.params.company_id}):{authorized:false};
       if(!auth.authorized||auth.binding_hash!==j.params.binding_hash||auth.decision_id!==j.params.decision_id){
         await store.failLeased(j.jobId,deviceId,j.leaseToken,'AUTHORIZATION_NO_LONGER_VALID',now());continue;
       }
     }
     return j;
   }
   return null;
 }
 async function ackForDevice(jobId,deviceId,leaseToken){
  const j=await store.readJob(jobId);
  if(!j||j.state!=='running'||j.leaseDevice!==deviceId||j.leaseToken!==leaseToken)
   throw new ApiError('INVALID_LEASE',409);
  if(j.type!=='draft_tender_request')return store.ack(jobId,deviceId,leaseToken,now());
  if(typeof ports.ackDraftViaGate!=='function')
   throw new ApiError('STRONG_DEVICE_ACK_REQUIRED',503);
  return ports.ackDraftViaGate({job:j,deviceId,leaseToken});
 }
 async function startForDevice(jobId,deviceId,leaseToken){
   const j=await store.readJob(jobId);
   if(!j||j.leaseDevice!==deviceId||j.leaseToken!==leaseToken||j.state!=='running'||j.ackAt===null)
    throw new ApiError('INVALID_LEASE',409);
   if(j.type!=='draft_tender_request')throw new ApiError('START_NOT_REQUIRED',400);
   if(typeof ports.startDraftViaGate!=='function')
    throw new ApiError('STRONG_DEVICE_START_REQUIRED',503);
   return ports.startDraftViaGate({job:j,deviceId,leaseToken});
 }
 async function job(jobId,identity){
   requireUser(identity);
   await store.expireApprovals(now());
   await store.sweepLeases(now());
   await store.updateOffline(now());
   const row=await store.readJob(jobId);
   if(!row || (row.userId!==identity.userId && !can(identity,'op.jobs.others',policyEnv)))throw new ApiError('NOT_FOUND',404);
   return {job_id:row.jobId,state:row.state,title:row.title,type:row.type,result:row.result,error:row.error,uncertain:row.uncertain===true,reconciled:!!row.reconciledAt,attempts:row.attempts};
 }
 /** Best-effort stop before execution. Acknowledged side effects require manual reconciliation. */
 async function cancel(jobId,identity){
   requireUser(identity);
   if(typeof store.cancelJob!=='function')throw new ApiError('CANCELLATION_UNAVAILABLE',503);
   const j=await store.readJob(jobId);
   if(!j||(j.userId!==identity.userId&&!can(identity,'op.jobs.others',policyEnv)))
     throw new ApiError('NOT_FOUND',404);
   const stopped=await store.cancelJob(jobId,j.userId,now());
   return {job_id:stopped.jobId,state:stopped.state,cancelled:stopped.error==='CANCELLED_BEFORE_START',error:stopped.error};
 }
 async function decision(approvalId,choice,identity){
   requireUser(identity);
   await store.expireApprovals(now());
   const a=await store.readApproval(approvalId);
   if(!a)throw new ApiError('NOT_FOUND',404);
   requireApprovalAuthority(identity,a,now(),policyEnv);
   const updated=await store.decideApproval(approvalId,choice,identity.userId,now(),[...canExecute]);
   return {approval_id:approvalId,status:updated.approval.state,job:shownJob(updated.job)};
 }
 // Server-side pagination: do not send the entire tender collection to the browser.
 // The existing business tool remains the source of truth; page and filters are read-only.
 async function tenders(identity,requestId='read-only',page=0,{pageSize=100,query='',governorate=''}={}){
   requireUser(identity);
   if(!Number.isSafeInteger(page)||page<0||page>9999||
      !Number.isSafeInteger(pageSize)||pageSize<1||pageSize>100||
      typeof query!=='string'||query.length>200||/[\u0000-\u001f]/u.test(query)||
      typeof governorate!=='string'||governorate.length>80||/[\u0000-\u001f]/u.test(governorate))
     throw new ApiError('INVALID_TENDER_QUERY',400);
   const out=await business('search_tenders',{},identity,requestId);
   const items=out.data?.items??out.data?.records??[];
   if(!Array.isArray(items))throw new ApiError('TENDER_SOURCE_UNAVAILABLE',503);
   const rows=items.filter(x=>x&&typeof x.id==='string');
   const normalize=s=>String(s??'').normalize('NFKC').replace(/[أإآ]/g,'ا').replace(/ى/g,'ي').toLowerCase();
   const q=normalize(query.trim()),gov=normalize(governorate.trim());
   const governors=[...new Set(rows.map(t=>t.governorate).filter(Boolean))].sort();
   const filtered=rows.filter(t=>(!gov||normalize(t.governorate)===gov)&&
     (!q||[t.id,t.title,t.governorate,t.sector,t.issuer,t.source].some(v=>normalize(v).includes(q))));
   const offset=page*pageSize;
   return {
     items:filtered.slice(offset,offset+pageSize).map(shownTender),page,page_size:pageSize,
     total:filtered.length,next_page:offset+pageSize<filtered.length?page+1:null,
     governorates:governors,
     source:'existing_business_tool',requires_human_review:out.requires_human_review
   };
 }
 return {turn,job,decision,cancel,tenders,store,claimForDevice,ackForDevice,startForDevice};
}
