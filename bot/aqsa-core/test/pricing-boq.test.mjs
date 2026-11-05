import test from 'node:test';
import assert from 'node:assert/strict';
import {importPricingItems,normalizeUnit,normalizeQuantity} from '../src/pricing/boq/index.mjs';
import {areaDepthToVolume,convertPackageQuantity} from '../src/pricing/boq/conversions.mjs';

const review={
  kind:'suhail_tender_compiler_evidence_review',schema_version:2,
  tender_id:'T-TEST',status:'draft_requires_human_review',
  part_four:{rows:[{
    boq_id:'BOQ-1',material_id:'MAT-1',
    description:' تبليط إسفلتي بسمك ٥ سم ',unit:'م²',quantity:'١',
    document_page_ref:'DOC-A#page:4',source_file_sha256:'a'.repeat(64),
    source_match_status:'exact_candidate_needs_human_review',
  }]},
};
const md={'BOQ-1':{class:'construction',scope_type:'execution',size:'5 cm'}};
test('P2 imports H/Stage 2 row without OCR and preserves original, source and review',()=>{
  const r=importPricingItems({review,governorate:'كركوك',metadata_by_boq_id:md});
  assert.equal(r.status,'draft');assert.equal(r.price_data_included,false);
  const item=r.items[0];
  assert.equal(item.original_description,' تبليط إسفلتي بسمك ٥ سم ');
  assert.equal(item.unit,'m2');assert.equal(item.quantity,'1');
  assert.equal(item.evidence_page,4);
  assert.equal(item.source.locator,'DOC-A#page:4');
  assert.equal(item.source.file_sha256,'a'.repeat(64));
  assert.equal(item.scope_type,'execution');
  assert.equal(item.class,'construction');
  assert.equal(item.needs_review,true);
  assert.equal(item.spec,' تبليط إسفلتي بسمك ٥ سم ');
});
test('T03: 1 square metre, 5 centimetres depth = 0.05 cubic metre and no price',()=>{
  const r=areaDepthToVolume({area:'1',area_unit:'م²',depth:'5',depth_unit:'سم'});
  assert.deepEqual(r,{volume_m3:'0.05',unit:'m3',
    purpose:'quantity_reference_only',price_iqd:null});
  assert.equal(areaDepthToVolume({area:'2.5',area_unit:'m2',depth:'0.05',depth_unit:'m'})
    .volume_m3,'0.125');
  assert.throws(()=>areaDepthToVolume({area:'1',area_unit:'kg',depth:'5',depth_unit:'cm'}),/area_must_be_m2/);
});
test('T04: piece vs box requires documented integer factor, no assumption',()=>{
  const input={quantity:'2',from_unit:'علبة',to_unit:'قطعة'};
  assert.throws(()=>convertPackageQuantity(input),/package_factor_evidence_required/);
  const evidence={source_id:'OWNER-QUOTE-1',observed_at:'2026-11-05T00:00:00.000Z'};
  assert.deepEqual(convertPackageQuantity({...input,pieces_per_box:'12',evidence}),
    {quantity:'24',unit:'piece',conversion_factor:'12',evidence});
  assert.equal(convertPackageQuantity({quantity:'24',from_unit:'piece',to_unit:'box',
    pieces_per_box:'12',evidence}).quantity,'2');
  assert.throws(()=>convertPackageQuantity({...input,pieces_per_box:'1.5',evidence}),/noninteger_pieces_per_box/);
});
test('P2 keeps unfamiliar unit raw, emits review reasons; does not hallucinate page',()=>{
  const modified=structuredClone(review);
  modified.part_four.rows[0].unit='دونم';
  modified.part_four.rows[0].document_page_ref='FILE#sheet:Materials/row:12';
  const item=importPricingItems({review:modified}).items[0];
  assert.equal(item.unit,null);
  assert.equal(item.evidence_page,null);
  assert.equal(item.source.raw_unit,'دونم');
  assert.ok(item.review_reasons.includes('unknown_unit'));
  assert.ok(item.review_reasons.includes('page_unconfirmed'));
  assert.ok(item.review_reasons.includes('classification_missing'));
});
test('P2 preserves Stage 1 draft without inventing a provenance locator',()=>{
  const stage1=structuredClone(review);
  stage1.kind='suhail_tender_compiler_review';
  stage1.schema_version=1;
  stage1.part_four.rows[0].document_page_ref=null;
  const item=importPricingItems({review:stage1}).items[0];
  assert.equal(item.evidence_page,null);
  assert.equal(item.source.locator,null);
  assert.equal(item.needs_review,true);
});
test('P2 rejects duplicate BOQ keys, invalid quantities, fabricated class',()=>{
  const dupe=structuredClone(review);
  dupe.part_four.rows.push(structuredClone(dupe.part_four.rows[0]));
  assert.throws(()=>importPricingItems({review:dupe}),/duplicate_boq_id/);
  const negative=structuredClone(review);
  negative.part_four.rows[0].quantity='-1';
  assert.throws(()=>importPricingItems({review:negative}),/invalid_quantity/);
  assert.throws(()=>importPricingItems({review,metadata_by_boq_id:{'BOQ-1':{class:'guessed'}}}),
    /invalid_boq_class/);
});
test('P2 decimal normalization is exact and Arabic-Indic digits supported',()=>{
  assert.equal(normalizeQuantity('۱۲.۵۰۰'),'12.5');
  assert.equal(normalizeUnit('م³').normalized,'m3');
  assert.throws(()=>normalizeQuantity(0.1),/invalid_quantity/);
  assert.throws(()=>normalizeQuantity('0'),/invalid_quantity/);
});

test('P2 uses existing H Stage 2 reconciliation output directly (no new parser)',async()=>{
  const {reconcileTenderEvidence}=await import('../src/tenders/source-evidence.mjs');
  const sha='b'.repeat(64);
  const stage1={
    kind:'suhail_tender_compiler_review',schema_version:1,
    tender_id:'T-TEST',status:'draft_requires_human_review',
    verified_file_digests:[{ref:'DOC1',sha256:sha,bytes:10,integrity:'sha256_verified_locally'}],
    missing_inputs:['boq_page_level_evidence'],
    part_four:{rows:[{boq_id:'BOQ-1',material_id:'MAT-1',description:'تبليط',
      unit:'م2',quantity:'1',source_record:'owner_docs',document_page_ref:null}]},
    factory_handoff:{status:'not_authorized',numbered:false,printed:false},
  };
  const evidence={kind:'suhail_local_source_evidence',schema_version:2,
    documents:[{ref:'DOC1',sha256:sha,bytes:10,integrity_checked:true,
      format:'pdf',warnings:[],boq_candidates:[{
        ref:'DOC1',method:'structured_table_candidate',
        review_status:'unverified_extraction',locator:'page:2',
        description:'تبليط',unit:'م2',quantity:'1',item_code:'BOQ-1',
      }]}]};
  const reconciled=reconcileTenderEvidence({review:stage1,evidence});
  assert.equal(reconciled.source_reconciliation.matched_rows,1);
  const imported=importPricingItems({review:reconciled,governorate:'كركوك',
    scope_type:'execution',metadata_by_boq_id:{'BOQ-1':{class:'construction'}}});
  assert.equal(imported.items[0].evidence_page,2);
  assert.equal(imported.items[0].source.locator,'DOC1#page:2');
  assert.equal(imported.items[0].needs_review,true);
});

test('T04: disallow fractional package quantities without an explicit handling rule',()=>{
  assert.throws(()=>convertPackageQuantity({
    quantity:'1',from_unit:'piece',to_unit:'box',pieces_per_box:'12',
    evidence:{source_id:'Q-1',observed_at:'2026-11-05T00:00:00.000Z'},
  }),/non_whole_package_quantity/);
});

test('Electrical LMD unit سيت is a set, not an unknown unit',()=>{
  assert.equal(normalizeUnit('سيت').normalized,'set');
  assert.equal(normalizeUnit('عدد').normalized,'piece');
});
