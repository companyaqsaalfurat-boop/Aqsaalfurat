import {validateBrainResponse} from './contract.mjs';
import {normalizeTurn} from '../aqsa-live/src/model.mjs';
/**
 * Agent 2 compatibility boundary. This does not alter its frontend registry.
 * The old UI supports only one data.kind per response, so a multi-action plan
 * degrades to showing the list; Agent 2 must render uiActions sequentially.
 */
export function toAqsaLiveTurn(raw,{request_id,conversation_id}={}){
 const r=validateBrainResponse(raw);
 let action=r.uiActions.at(-1)??null;
 let speech=r.replyText;
 if(r.uiActions.length>1){
  action=r.uiActions.find(a=>a.type==='show_tenders')??null;
  speech='عرضت نتائج المناقصات. اختار وحدة من القائمة حتى أفتح تفاصيلها.';
 }
 let data={kind:'clarification'},actions=[],job=null,screen='assistant',status='ok';
 const result=tool=>r.toolResults.find(x=>x.tool===tool&&x.status==='ok')?.data;
 if(action?.type==='show_tenders'){
  const rawList=result('tender_search')??result('tender_filter');
  const rows=Array.isArray(rawList?.items)?rawList.items:Array.isArray(rawList?.records)?rawList.records:[];
  data={kind:'tender_list',items:rows.map(x=>({
    ...x,closing_date:x.closing_date??x.deadline??null,source_name:x.source_name??x.provenance?.source??'',
    source_verified:x.source_verified===true||x.provenance?.validation_status==='verified',
    is_mock:x.is_mock===true||x.provenance?.validation_status==='synthetic'
  })),total:Number.isSafeInteger(rawList?.total)?rawList.total:rows.length,
  page:Number.isSafeInteger(rawList?.page)?rawList.page:0,
  page_size:Number.isSafeInteger(rawList?.page_size)?rawList.page_size:20};
  actions=[{type:'show_tenders'}];screen='tenders';
 }else if(action&&['open_tender','show_analysis','show_cost_breakdown'].includes(action.type)){
  const kind={open_tender:'get_tender_details',show_analysis:'analyze_tender',
   show_cost_breakdown:'estimate_cost'}[action.type];
  const tool={open_tender:'tender_detail',show_analysis:'tender_analysis',
   show_cost_breakdown:'cost_calculation'}[action.type];
  data={kind,tender_id:action.tenderId,
    ...(action.type==='show_cost_breakdown'?{result:result(tool)}:{details:result(tool)})};
  actions=[{type:action.type==='show_analysis'?'show_tender_analysis':action.type,tender_id:action.tenderId}];
  screen=action.type==='open_tender'?'tenders':'assistant';
 }else if(action?.type==='return_to_idle'){
  data={kind:'idle'};actions=[{type:'return_to_idle'}];screen='tenders';
 }else if(action?.type==='show_job_status'){
  const details=result('document_draft_request')??result('job_status')??{};
  data={kind:'job_status'};
  job={job_id:r.jobStatus.jobId,state:r.jobStatus.state,title:'طلب موثّق',type:details.type??'draft_tender_request'};
  screen='work';
 }else if(r.toolResults.length){
  data={kind:'clarification',reason:r.toolResults.at(-1)?.error??null};
  status='clarification';
 }else status='clarification';
 // Reject anything the current frontend would misinterpret.
 return normalizeTurn({request_id,conversation_id,status,screen,speech_text:speech,data,actions,job,approval:null});
}
