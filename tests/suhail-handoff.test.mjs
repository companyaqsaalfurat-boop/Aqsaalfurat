import test from 'node:test';
import assert from 'node:assert/strict';
import {buildTenderHandoff,validateTenderHandoff} from '../bot/cloudflare/suhail-app/src/review-handoff.mjs';

const tender={id:'T-123',title:'مشروع شبكات كركوك',issuer:'جهة',governorate:'كركوك',
 closing_date:'2027-04-30',source_name:'المصدر',source_url:'https://example.org/tender/123'};
test('offline handoff contains only bounded, review-only tender context',()=>{
 const h=buildTenderHandoff(tender,'DEMO_CO_A',new Date('2026-10-23T00:00:00Z'));
 assert.equal(h.schema,'suhail_tender_handoff_v1');
 assert.equal(h.review_only,true);
 assert.equal(h.authority,'unverified_context_only');
 assert.equal(h.tender.id,'T-123');
 assert.equal(h.company_id,'DEMO_CO_A');
 assert.equal(validateTenderHandoff(JSON.parse(JSON.stringify(h))),true);
 assert.equal('credentials' in h,false);
 assert.equal('boq' in h.tender,false);
});
test('handoff rejects unsafe urls, untrusted fields, forged authority and malformed identifiers',()=>{
 const h=buildTenderHandoff(tender,'DEMO_CO_A');
 assert.equal(validateTenderHandoff({...h,authority:'approved'}),false);
 assert.equal(validateTenderHandoff({...h,approved:true}),false);
 assert.equal(validateTenderHandoff({...h,company_id:'../etc'}),false);
 assert.equal(validateTenderHandoff({...h,tender:{...h.tender,source_url:'http://invalid.example/'}}),false);
 assert.equal(validateTenderHandoff({...h,tender:{...h.tender,title:'x'+String.fromCharCode(10)+'spoof'}}),false);
 assert.equal(validateTenderHandoff({...h,tender:{...h.tender,id:'T-999'}}),true); // validation is schema-only; server compares with INPUT.json
 assert.equal(buildTenderHandoff({...tender,source_url:'javascript:alert(1)'},'DEMO_CO_A').tender.source_url,null);
 assert.throws(()=>buildTenderHandoff(tender,'../unsafe'),/INVALID_HANDOFF_CONTEXT/);
});
