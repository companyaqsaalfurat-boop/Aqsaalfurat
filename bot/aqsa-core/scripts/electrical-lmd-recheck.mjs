// Reproducible INTERNAL experiment using the synthetic LMD-17 BOQ from test_lmd_tender.py.
// One owner recollection is deliberately NOT submitted as supplier quotation.
// No real-market claim, tender submission or final profit calculation.
import {buildPlanPInternalPreview} from '../src/pricing/integration/preview.mjs';

const rows = [
  {boq_id:'LMD17-1',description:'معدات ربط ألمنيوم - ألمنيوم',quantity:'166000',unit:'عدد'},
  {boq_id:'LMD17-2',description:'المنت فيوز 40 أمبير',quantity:'40000',unit:'سيت'},
  {boq_id:'LMD17-3',description:'ثمبل نهاية نحاسي 150 ملم²',quantity:'156500',unit:'عدد'},
  {boq_id:'LMD17-4',description:'معدات ربط MK',quantity:'24600',unit:'عدد'},
  {boq_id:'LMD17-5',description:'كف محولة 400 K.V.A.',quantity:'2700',unit:'عدد'},
];
const review={
  kind:'suhail_tender_compiler_evidence_review',schema_version:2,
  tender_id:'SYNTH-LMD17',status:'draft_requires_human_review',
  part_four:{rows:rows.map(row=>({
    ...row,document_page_ref:'SYNTHETIC-LMD-17#page:1',
    source_match_status:'exact_candidate_needs_human_review',
  }))},
};
const metadata_by_boq_id=Object.fromEntries(rows.map(row=>[row.boq_id,{
  class:'electrical',scope_type:'supply',spec:row.description,
}]));
const ownerPriceNote={
  id:'OWNER-APPROX-23K',source_id:'OWNER-VERBAL-NOTE',
  version:1,boq_id_or_catalog_id:'LMD17-5',amount:'23000',
  currency:'IQD',price_unit:'piece',price_kind:'owner_note',
  geography:'العراق',spec:'كف محولة 400 K.V.A.',class:'electrical',
  scope_type:'supply',observed_at:'2026-11-05',
  status:'unverified',is_estimate:true,condition_flags:[],
};
const preview=await buildPlanPInternalPreview({
  env:{SUHAIL_PRICE_ENGINE_ENABLED:'1'},
  review,governorate:'كركوك',
  metadata_by_boq_id,
  reviewed_boq_ids:rows.map(row=>row.boq_id),
  approved_observations_by_boq:{'LMD17-5':[ownerPriceNote]},
  evidence:[],
  policy:{version:'SYNTH-POLICY',source_id:'SYNTH-TEST',
    categories:[{id:'test-not-required',required:false}]},
  margin_assumption:null,
  as_of:'2026-11-05',version:'SYNTH-LMD17-v1',
});
const r=preview.financial_result;
const output={
  experiment:'Electrical LMD-17 test fixture - NOT a real tender or market quote',
  entered_owner_price_note_iqd:'23000',owner_note_status:'unverified_approximate',
  tender_sample:{rows:rows.length,items:rows,estimate_stated_iqd:'4419912500',
    estimate_inferred_from_liquidity_iqd:'2441500000',contradictory_estimate:true},
  plan_p_preview:{kind:preview.kind,status:preview.status,
    coverage:r.coverage,known_cost_iqd:r.known_cost_iqd,
    total_point_iqd:r.total_point_iqd,profit_likely_iqd:r.bid_scenarios[1].profit_iqd,
    rejection_reasons:r.risks.map(x=>x.code),
    independent_audits:preview.independent_audits,
    can_submit:r.can_submit,official_document_allowed:r.official_document_allowed},
};
console.log(JSON.stringify(output,null,2));
