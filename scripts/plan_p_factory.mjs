// Local CLI only: exact PDF rows -> existing Plan P -> draft document values.
import fs from 'node:fs';
import {buildPlanPInternalPreview} from '../bot/aqsa-core/src/pricing/integration/preview.mjs';
const {facts,config,pricing:p}=JSON.parse(fs.readFileSync(0,'utf8'));
if(config.draft!==true||config.outgoing_start)throw Error('plan_p_draft_only');
if(!config.pricing_as_of)throw Error('pricing_as_of_required');
const rows=facts.items.map((i,n)=>({boq_id:`LMD-${i.no??n+1}`,description:i.name,
  quantity:String(i.qty),unit:i.unit,document_page_ref:p.page_refs?.[i.no]??null,
  source_match_status:'exact_candidate_needs_human_review'}));
const ids=new Set(rows.map(r=>r.boq_id));
for(const key of Object.keys(p.approved_observations_by_boq??{}))if(!ids.has(key))throw Error('unknown_boq_evidence');
const review={kind:'suhail_tender_compiler_evidence_review',schema_version:2,
  tender_id:facts.number.replaceAll('/','-'),status:'draft_requires_human_review',part_four:{rows}};
// Caller cannot override row quantities, specs, classification or preview status.
const preview=await buildPlanPInternalPreview({env:{SUHAIL_PRICE_ENGINE_ENABLED:'1'},review,
  governorate:p.governorate??null,
  metadata_by_boq_id:Object.fromEntries(rows.map(r=>[r.boq_id,{class:'electrical',scope_type:'supply',spec:r.description}])),
  reviewed_boq_ids:p.reviewed_boq_ids??[],approved_observations_by_boq:p.approved_observations_by_boq??{},
  evidence:p.evidence??[],extra_costs:p.extra_costs??[],
  policy:p.policy??{version:'LOCAL-DRAFT-v1',source_id:'LOCAL-DRAFT',categories:[{id:'transport',required:true},{id:'taxes',required:true},{id:'other_obligations',required:true}]},
  margin_assumption:p.margin_assumption??null,as_of:config.pricing_as_of,version:p.version??'LOCAL-DRAFT-v1'});
const lines=preview.financial_result.lines;
const unit_prices=lines.map(l=>l.unit_price_point_iqd===null?null:Number(l.unit_price_point_iqd));
if(unit_prices.some(v=>v!==null&&(!Number.isSafeInteger(v)||v<=0)))throw Error('unsafe_unit_price');
// These are source-derived cost estimates, not sale prices or official offers.
const total=unit_prices.every(v=>v!==null)?unit_prices.reduce((sum,u,i)=>sum+u*Number(rows[i].quantity),0):null;
if(total!==null&&!Number.isSafeInteger(total))throw Error('unsafe_total');
console.log(JSON.stringify({kind:'plan_p_local_factory_draft',unit_prices,total,can_submit:false,
  official_document_allowed:false,price_method:'plan_p_matched_evidence_cost_estimate',preview}));
