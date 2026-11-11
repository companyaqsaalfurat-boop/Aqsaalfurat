import {ApiError} from '../aqsa-executor/validation.mjs';
import {can} from '../aqsa-integration/policy.mjs';
import {json} from '../aqsa-integration/session.mjs';
import {createPricingStore} from './store.mjs';
import {buildPlanPInternalPreview} from '../../aqsa-core/src/pricing/integration/preview.mjs';
import {reviewForInternalUse} from '../../aqsa-core/src/pricing/feasibility/engine.mjs';
import {buildPriceExport} from '../../aqsa-core/src/pricing/export/engine.mjs';
import {importPricingItems} from '../../aqsa-core/src/pricing/boq/index.mjs';
import {buildIndicativeTenderDraft} from '../../aqsa-core/src/pricing/estimate/indicative.mjs';
import {buildPricingWorkbook,workbookCsv,OFFER_REGIONS} from '../../aqsa-core/src/pricing/workbook/engine.mjs';
import {addCandidates,applyWorkbookEdit,defaultSettings,validateSettings} from './workbook.mjs';

const PREFIX='/api/aqsa/v1/pricing';
const fail=(code,status=400)=>{throw new ApiError(code,status);};
const object=x=>x&&typeof x==='object'&&!Array.isArray(x);
const ident=x=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(x);
async function readJson(req){
 if(!/^application\/json(?:;|$)/i.test(req.headers.get('content-type')??''))fail('JSON_REQUIRED',415);
 const limit=131072;if(Number(req.headers.get('content-length'))>limit)fail('PAYLOAD_TOO_LARGE',413);
 if(!req.body)fail('BAD_JSON');
 const reader=req.body.getReader(),chunks=[];let size=0;
 while(true){const r=await reader.read();if(r.done)break;size+=r.value.length;
  if(size>limit){await reader.cancel();fail('PAYLOAD_TOO_LARGE',413);}chunks.push(r.value);}
 const bytes=new Uint8Array(size);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.length;}
 try{const value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));if(!object(value))fail('BAD_JSON');return value;}
 catch{fail('BAD_JSON');}
}
function candidates(input){return Object.fromEntries(Object.entries(input.approved_observations_by_boq??{})
 .map(([boq,list])=>[boq,list.map(o=>({id:o.id,source_id:o.source_id,observed_at:o.observed_at,status:o.status}))]));}
const emptyWorkbook=asOf=>({offers_by_boq:{},settings:defaultSettings(asOf)});
const workbookOf=input=>input.workbook??emptyWorkbook(input.as_of);
// Derived on read from the stored input, so every saved revision can be recomputed exactly.
function workbookView(input){
 const workbook=workbookOf(input),items=importPricingItems(input).items;
 return {workbook,workbook_result:buildPricingWorkbook({items,workbook,asOf:input.as_of}),
  items:items.map(i=>({boq_id:i.boq_id,description:i.original_description,quantity:i.quantity,unit:i.unit}))};
}
function payload(row){return {result:row.result,candidates_by_boq:candidates(row.input),revision:row.revision,...workbookView(row.input)};}
function validateInput(raw){
 if(!object(raw)||!object(raw.review)||!ident(raw.review.tender_id)||
  !Array.isArray(raw.review.part_four?.rows)||raw.review.part_four.rows.length<1||raw.review.part_four.rows.length>500)
  fail('INVALID_PRICING_INPUT');
 const keys=['review','governorate','metadata_by_boq_id','reviewed_boq_ids','approved_observations_by_boq',
  'evidence','extra_costs','policy','margin_assumption','as_of','indicative_cost_inputs'];
 const input=Object.fromEntries(keys.filter(k=>Object.hasOwn(raw,k)).map(k=>[k,structuredClone(raw[k])]));
 if(!object(input.approved_observations_by_boq??{}))fail('INVALID_PRICING_INPUT');
 const ids=new Set(input.review.part_four.rows.map(r=>r.boq_id));
 for(const [key,values] of Object.entries(input.approved_observations_by_boq??{}))
  if(!ids.has(key)||!Array.isArray(values)||values.length>50||values.some(o=>!object(o)||typeof o.id!=='string'))fail('INVALID_PRICING_EVIDENCE');
 return input;
}
export function createPricingApi({db,enabled=false,verifySession,now=()=>new Date().toISOString(),searchPricesFactory=null,webPriceFinder=null,policyEnv={}}={}){
 if(typeof verifySession!=='function')throw Error('CANONICAL_AUTH_REQUIRED');
 const store=createPricingStore(db);
 async function compute(input){
  const preview=await buildPlanPInternalPreview({...input,
   policy:input.policy??{version:'WEB-v1',source_id:'INTERNAL-DEFAULT',categories:[{id:'transport',required:true},{id:'taxes',required:true},{id:'other_obligations',required:true}]},
   env:{SUHAIL_PRICE_ENGINE_ENABLED:'1'},version:'P-'+crypto.randomUUID()});
  // This boundary deliberately retains the core's synthetic preview contract.
  // A new real-data engine must be integrated explicitly, never by flipping its label.
  let indicative_preview=null;
  if(input.market_results_by_boq){
   const imported=importPricingItems(input),costs=input.indicative_cost_inputs??{};
   indicative_preview=await buildIndicativeTenderDraft({items:imported.items,
    searchPrices:async item=>input.market_results_by_boq[item.boq_id],
    asOf:input.as_of,fxRates:costs.fx_rates??[],landedCosts:costs.landed_costs??{},
    requiredCostCategories:costs.required_cost_categories??['transport','taxes','other_obligations'],
    extraCosts:costs.extra_costs??[],marginAssumption:costs.margin_assumption??null});
  }
  return {...preview.financial_result,can_submit:false,official_document_allowed:false,
   ...(indicative_preview?{indicative_preview,market_results_by_boq:input.market_results_by_boq}:{})};
 }
 return {async fetch(req){
  try{
   const url=new URL(req.url);const path=url.pathname.slice(PREFIX.length);
   const mutation=req.method==='POST';
   const who=await verifySession(req,{mutation});
   if(!can(who,'op.pricing',policyEnv)||!who.companyId||!who.userId)fail('NOT_AUTHORIZED',403);
   if(path==='/status'&&req.method==='GET')return json({enabled:enabled===true,source_search_enabled:typeof searchPricesFactory==='function',web_search_enabled:typeof webPriceFinder==='function',mode:'internal_preview',can_submit:false});
   if(!enabled)fail('PRICING_DISABLED',503);
   if(!db)fail('PRICING_STORAGE_UNAVAILABLE',503);
   if(path==='/drafts'&&req.method==='GET')return json({items:await store.list(who.companyId)});
   if(path==='/drafts'&&req.method==='POST'){
    const body=await readJson(req),input=validateInput(body.input),tender=input.review.tender_id;
    const prev=await store.latest(who.companyId,tender);
    if(body.expected_version!==(prev?.pricing_version??null))fail('STALE_PRICING_VERSION',409);
    // A new tender starts from the company's last rates and percents, never its estimate.
    input.workbook=prev?workbookOf(prev.input):emptyWorkbook(input.as_of);
    if(!prev){
     const last=(await store.list(who.companyId))[0];
     const carried=last&&(await store.latest(who.companyId,last.tender_id))?.input.workbook?.settings;
     if(carried)input.workbook.settings={...carried,estimate_iqd:null};
     if(body.estimate_iqd!==undefined)input.workbook.settings=validateSettings({...input.workbook.settings,estimate_iqd:body.estimate_iqd});
    }
    const result=await compute(input);
    await store.append({company:who.companyId,tender,previous:prev,input,result,actor:who.userId,action:'compute',at:now()});
    return json(payload({input,result,revision:(prev?.revision??0)+1}));
   }
   const match=path.match(/^\/tenders\/([A-Za-z0-9][A-Za-z0-9_.-]{0,127})(?:\/(select|review|export|search|workbook|find))?$/);
   if(!match)fail('NOT_FOUND',404);
   const [,tender,action]=match;
   const row=await store.latest(who.companyId,tender);if(!row)fail('NOT_FOUND',404);
   if(!action&&req.method==='GET')return json(payload(row));
   if(action==='export'&&req.method==='GET'){
    if(url.searchParams.get('expected_version')!==row.pricing_version)fail('STALE_PRICING_VERSION',409);
    const format=url.searchParams.get('format');if(!['csv','xlsx','workbook'].includes(format))fail('INVALID_EXPORT_FORMAT');
    if(format==='workbook')return new Response(workbookCsv(workbookView(row.input).workbook_result),{headers:{'content-type':'text/csv;charset=utf-8',
     'content-disposition':'attachment; filename="SUHAIL_COST_'+tender+'.csv"','cache-control':'private, no-store','x-content-type-options':'nosniff'}});
    const exported=buildPriceExport(row.result)[format];
    return new Response(exported.content??exported.bytes,{headers:{'content-type':exported.mime,
     'content-disposition':'attachment; filename="'+exported.filename+'"','cache-control':'private, no-store','x-content-type-options':'nosniff'}});
   }
   if(!['select','review','search','workbook','find'].includes(action)||req.method!=='POST')fail('METHOD_NOT_ALLOWED',405);
   const body=await readJson(req);if(body.expected_version!==row.pricing_version)fail('STALE_PRICING_VERSION',409);
   let input=structuredClone(row.input),result,reason='';
   if(action==='workbook'||action==='find'){
    const at=now(),day=at.slice(0,10),items=importPricingItems(input).items;
    // Prices dated today must not read as future against the day the tender was imported.
    input.as_of=day;input.workbook=workbookOf(input);
    let added=0;
    if(action==='workbook')applyWorkbookEdit(input.workbook,body,{boqIds:new Set(items.map(i=>i.boq_id)),actor:who.userId,at:day});
    else{
     const item=items.find(i=>i.boq_id===body.boq_id);if(!item)fail('INVALID_BOQ_ID');
     const regions=Array.isArray(body.regions)&&body.regions.length?[...new Set(body.regions)]:[...OFFER_REGIONS];
     if(regions.some(r=>!OFFER_REGIONS.includes(r)))fail('INVALID_OFFER_REGION');
     if(typeof webPriceFinder!=='function')fail('PRICING_SOURCES_DISABLED',503);
     const found=await webPriceFinder({item,regions});
     added=addCandidates(input.workbook,item.boq_id,found.candidates,day);
    }
    const next={...row.result,version:'P-'+crypto.randomUUID()};
    await store.append({company:who.companyId,tender,previous:row,input,result:next,actor:who.userId,
     action:action==='find'?'web_search':'workbook_'+body.op,at});
    return json({...payload({input,result:next,revision:row.revision+1}),added});
   }
   if(action==='search'){
    if(typeof searchPricesFactory!=='function')fail('PRICING_SOURCES_DISABLED',503);
    const at=now();
    if(input.market_search_at&&Date.parse(at)-Date.parse(input.market_search_at)<60000)fail('SOURCE_SEARCH_RATE_LIMITED',429);
    const imported=importPricingItems(input);if(imported.items.length>50)fail('SOURCE_SEARCH_TOO_MANY_ITEMS');
    input.market_search_at=at;
    const pending={...row.result,version:'P-'+crypto.randomUUID(),discovery_state:'searching'};
    await store.append({company:who.companyId,tender,previous:row,input,result:pending,actor:who.userId,action:'search_started',at});
    const searchPrices=searchPricesFactory(),results={};
    for(const item of imported.items)results[item.boq_id]=await searchPrices(item);
    input.market_results_by_boq=results;
    result=await compute(input);
    await store.append({company:who.companyId,tender,previous:{revision:row.revision+1,pricing_version:pending.version},
     input,result,actor:who.userId,action:'search_completed',at:now()});
    return json(payload({input,result,revision:row.revision+2}));
   }
   if(action==='select'){
    if(!input.review.part_four.rows.some(x=>x.boq_id===body.boq_id)||!Array.isArray(body.evidence_ids)||body.evidence_ids.length>50)fail('INVALID_EVIDENCE_SELECTION');
    const choices=input.approved_observations_by_boq?.[body.boq_id]??[];
    const ids=new Set(body.evidence_ids);if(ids.size!==body.evidence_ids.length||[...ids].some(id=>!choices.some(o=>o.id===id)))fail('INVALID_EVIDENCE_SELECTION');
    // Preserve all candidates separately, recompute with only selected evidence.
    input.selected_evidence_by_boq={...(input.selected_evidence_by_boq??{}),[body.boq_id]:[...ids]};
    input.reviewed_boq_ids=[...new Set([...(input.reviewed_boq_ids??[]),body.boq_id])];
    const computed=structuredClone(input);
    computed.approved_observations_by_boq=Object.fromEntries(Object.entries(input.approved_observations_by_boq??{}).map(([id,list])=>
     [id,Object.hasOwn(input.selected_evidence_by_boq,id)?list.filter(o=>input.selected_evidence_by_boq[id].includes(o.id)):list]));
    result=await compute(computed);
   }else{
    reason=body.reason;
    result=reviewForInternalUse(row.result,{actor_id:who.userId,role:who.role,server_authorized:true,
     action:body.action,reason,at:now(),expected_version:body.expected_version});
    result={...result,version:'P-'+crypto.randomUUID(),can_submit:false,official_document_allowed:false};
   }
   await store.append({company:who.companyId,tender,previous:row,input,result,actor:who.userId,action:action==='review'?body.action:action,reason,at:now()});
   return json(payload({input,result,revision:row.revision+1}));
  }catch(e){
   if(e instanceof ApiError||e?.status&&e?.code)return json({error:e.code},e.status);
   if(e?.name==='BusinessError'||e?.code&&typeof e.code==='string')return json({error:e.code},400);
   console.warn('PRICING_REQUEST_FAILED');return json({error:'PRICING_STORAGE_OR_COMPUTATION_UNAVAILABLE'},503);
  }
 }};
}
