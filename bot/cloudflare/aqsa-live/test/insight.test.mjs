import test from 'node:test';
import assert from 'node:assert/strict';
import {insightModel,jobResultModel,label} from '../src/insight.mjs';
test('analysis view never shows an eligibility verdict and lists the study gaps',()=>{
 const m=insightModel({kind:'analyze_tender',details:{company_id:'aqsa-alfurat',eligibility_verdict:'not_decidable_from_announcement',
  flags:[{code:'missing_boq',severity:'review'}],study_checklist:[{code:'liquidity',status:'not_in_announcement'}]}});
 assert.match(m.title,/مو حكم أهلية/);assert.ok(m.rows.some(([k,v])=>k==='الحكم'&&/ما ينحسم/.test(v)));
 assert.deepEqual(m.lists.map(l=>l.title),['نواقص وتنبيهات','قائمة الدراسة']);assert.match(m.lists[1].items[0],/السيولة: مو بالإعلان/);
});
test('incomplete cost shows references and gaps, never a total',()=>{
 const m=insightModel({kind:'estimate_cost',result:{completeness:'incomplete',estimated_bid_total:null,missing_inputs:['boq'],
  deductions:{estimated_cost:'500000000',currency:'IQD',lines:[{percent:'2.7',amount:'13500000'}],unknown:['stamps_rate_not_documented']},
  reference_prices:[{spec:'كيبل نحاس',unit_price:'24000',currency:'IQD',unit:'م',context:'شبكات',observation_date:'2026-10-17'}]}});
 assert.match(m.title,/ماكو مجموع نهائي/);assert.ok(!m.rows.some(([k])=>k==='المجموع الحسابي'));
 assert.ok(m.rows.some(([k,v])=>k==='ضريبة 2.7%'&&v==='13,500,000 دينار'));
 assert.ok(m.lists[0].items.includes('جدول الكميات'));assert.match(m.lists[1].title,/مو عرض سعر/);
});
test('decision, draft spec and blocked package say plainly what is not done',()=>{
 assert.match(insightModel({kind:'draft_spec',spec:{document_type:'authorization_letter',missing_fields:['signatory_name'],warnings:[]}}).title,/ما انسوى ملف/);
 assert.equal(insightModel({kind:'voice_approval_rejected'}).title,'القرار للمدير بس');
 const b=insightModel({kind:'package_blocked',authorization:{authorized:false,reason:'tender_changed_since_decision'},requirements:{checklist:[]}});
 assert.ok(b.rows.some(([,v])=>v==='المناقصة تغيّرت بعد القرار'));assert.ok(b.notes.some(n=>/غير معروفة/.test(n)));
 assert.equal(insightModel({kind:'tender_list'}),null);assert.equal(insightModel(null),null);
});
test('device job results render only confirmed, known shapes',()=>{
 assert.equal(jobResultModel({state:'running',type:'device_status',result:{}}),null);
 const d=jobResultModel({state:'completed',type:'draft_tender_request',result:{file:'مسودة.xlsx',folder:'مسودات',numbered:false,printed:false,missing:['items']}});
 assert.ok(d.rows.some(([k,v])=>k==='مرقّمة'&&v==='لا'));assert.ok(d.rows.some(([k,v])=>k==='الناقص'&&v==='المواد والكميات'));
 assert.equal(jobResultModel({state:'completed',type:'unknown',result:{a:1}}),null);
 assert.equal(label('<script>'),'<script>','labels are text; rendering uses textContent');
});
