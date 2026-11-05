// P5: append-only corrections with optimistic versioning. Storage and authorization are injected,
// never trusted from user input. Integration manager wires tenant-scoped, atomic D1 operations.
import {ensure, isoDate, id, str, plain} from '../../shared.mjs';
import {decimal,roundPlaces,format} from '../../costing/decimal.mjs';

const money = (v,k) => {
  ensure(typeof v==='string','invalid_'+k);
  const n=decimal(v,k);
  ensure(n>0n,'invalid_'+k);
  ensure(roundPlaces(n,0)===n,'noninteger_iqd_'+k);
  return n;
};
function validateCorrection(correction) {
  ensure(plain(correction),'invalid_correction');
  const fields=['low_iqd','point_iqd','high_iqd'];
  ensure(fields.every(x=>correction[x]===null) ||
    fields.every(x=>correction[x]!==null),'partial_price_range_forbidden');
  if(correction.point_iqd!==null) {
    const [a,b,c]=fields.map(x=>money(correction[x],x));
    ensure(a<=b&&b<=c,'invalid_price_range');
  }
  ensure(Array.isArray(correction.supporting_evidence_ids) &&
    correction.supporting_evidence_ids.length>0 &&
    correction.supporting_evidence_ids.every(s=>typeof s==='string'&&s.trim()) &&
    new Set(correction.supporting_evidence_ids).size===correction.supporting_evidence_ids.length,
    'supporting_evidence_required');
}
export function createOwnerCorrectionService({load,appendIfVersion,authorize,verifySupportingEvidence,clock=()=>new Date()}) {
  ensure([load,appendIfVersion,authorize,verifySupportingEvidence,clock].every(x=>typeof x==='function'),
    'secure_review_adapter_required');
  return async function recordOwnerCorrection({
    boq_id,expected_version,event_id,reviewer_id,review_date,reason,correction,
  }) {
    id(boq_id,'boq_id');
    id(event_id,'event_id');
    id(reviewer_id,'reviewer_id');
    isoDate(review_date,'review_date');
    const current=clock();
    ensure(current instanceof Date && !Number.isNaN(+current),'invalid_review_clock');
    ensure(review_date<=current.toISOString().slice(0,10),'future_owner_correction');
    str(reason,'reason',2000);
    ensure(Number.isSafeInteger(expected_version)&&expected_version>=0,'invalid_expected_version');
    validateCorrection(correction);
    ensure(await authorize({actor_id:reviewer_id,boq_id,action:'owner_price_correction'})===true,
      'price_review_permission_denied');
    const record=await load({boq_id});
    ensure(record && plain(record) && Number.isSafeInteger(record.version) &&
      plain(record.decision) && Array.isArray(record.events),'price_decision_not_found');
    ensure(record.version===expected_version,'stale_review_version');
    ensure(!record.events.some(e=>e.event_id===event_id),'duplicate_correction_event');
    const lastDate=record.events.at(-1)?.review_date;
    ensure(!lastDate || lastDate<=review_date,'correction_date_out_of_order');
    ensure(await verifySupportingEvidence({
      boq_id,actor_id:reviewer_id,evidence_ids:correction.supporting_evidence_ids,
    })===true,'correction_evidence_not_verified');
    const next={...structuredClone(record.decision),
      low_iqd:correction.low_iqd,point_iqd:correction.point_iqd,
      high_iqd:correction.high_iqd,
      selected_evidence_ids:[...correction.supporting_evidence_ids],
      confidence_level:correction.point_iqd===null?'missing':'low_confidence',
      review_status:'requires_review',reviewer_id,review_date,
      reason_codes:[...new Set([...(record.decision.reason_codes??[]),'owner_correction_pending_review'])],
    };
    const event={event_id,boq_id,version:record.version+1,previous_version:record.version,
      reviewer_id,review_date,reason,
      before:structuredClone(record.decision),after:structuredClone(next)};
    // Must be atomic compare-and-append in the real repository, not read-then-write.
    const committed=await appendIfVersion({
      boq_id,expected_version,entry:event,next_decision:next,
    });
    ensure(committed===true,'review_version_conflict');
    return {version:event.version,decision:structuredClone(next),event:structuredClone(event),
      release_status:'priced_pending_review'};
  };
}
