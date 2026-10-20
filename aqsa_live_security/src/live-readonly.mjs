// AQSA LIVE deterministic read-only conversation router.
// Server-only adapter boundary. NO microphone, paid AI, printing, or job dispatch.
import { GateError, requireText } from './validation.mjs';
import { suggestIraqiIntent } from './iraqi-intents.mjs';
import { filterTenders, preliminaryTenderCheck } from './tender-rules.mjs';

const ROLES=new Set(['owner','director']);
function validTimestamp(value) {
  return Number.isSafeInteger(value) && value>=0;
}
export function createReadOnlyLive({verifySession,source,sessionStore,clock=()=>
  Math.floor(Date.now()/1000),maximumResults=40}={}) {
  if (typeof verifySession!=='function' || typeof source?.listTenders!=='function' ||
      typeof sessionStore?.load!=='function' || typeof sessionStore?.save!=='function' ||
      !Number.isSafeInteger(maximumResults) || maximumResults<1 || maximumResults>100) {
    throw new GateError('readonly_adapters_required');
  }
  async function respond({context,utterance}) {
    const identity=await verifySession(context);
    if (!identity || identity.verified!==true || !ROLES.has(identity.role)) {
      throw new GateError('authentication_required');
    }
    requireText(identity.userId,'user_id',128);
    if (typeof utterance!=='string' || utterance.length>2000 ||
        /[\u0000-\u0008\u000e-\u001f]/.test(utterance)) throw new GateError('invalid_utterance');
    const now=clock();
    if (!validTimestamp(now)) throw new GateError('invalid_clock');
    // The store is server-controlled. Its key includes verified identity, never supplied by speech.
    const key=`aqsa-live:${identity.userId}`;
    const saved=await sessionStore.load(key);
    if (saved!==null && (typeof saved!=='object' || Array.isArray(saved))) {
      throw new GateError('invalid_session');
    }
    const active=saved && Number.isSafeInteger(saved.updatedAt) &&
      saved.updatedAt<=now && now-saved.updatedAt<=1800 ? saved : {};
    const ids=Array.isArray(active.tenderResults) &&
      active.tenderResults.length<=maximumResults &&
      active.tenderResults.every(id=>typeof id==='string' && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}$/.test(id))
      ? active.tenderResults : [];
    const selected=typeof active.selectedTenderId==='string' &&
      ids.includes(active.selectedTenderId) ? active.selectedTenderId : null;
    const intent=suggestIraqiIntent(utterance, {
      trusted:true,tenderResults:ids,selectedTenderId:selected,
      lastJobId:active.lastJobId,
    });
    if (intent.kind==='clarify') return {kind:'clarify',spoken:intent.prompt,
      code:intent.reason,executable:false};
    const name=intent.intent;
    // Official tasks and unknown free-form conversation never silently become executable.
    if (name==='official_action_request' || name==='document_draft_request') {
      return {kind:'requires_approval_or_draft_integration',intent:name,
        spoken:'هذا الطلب يحتاج ربط نظام الوثائق والموافقة المصادقة. ما نفذت أي إجراء.',
        executable:false};
    }
    if (name==='costing_preview_request') {
      return {kind:'requires_verified_boq',spoken:'أحتاج جدول الكميات وأسعار موثّقة حتى أحسب الكلفة.',
        executable:false,tenderId:intent.parameters.tenderId};
    }
    if (name==='supplier_research' || name==='market_research') {
      return {kind:'requires_verified_source',spoken:'ما عندي مصدر أسعار أو موردين موثّق متصل حالياً.',
        executable:false};
    }
    if (name==='job_status') {
      // No status adapter: refusing to make up a laptop result is preferable.
      if (typeof source.getAuthorizedJobStatus!=='function') {
        return {kind:'status_unavailable',spoken:'حالياً ما أگدر أتأكد من حالة المهمة.',
          executable:false};
      }
      const status=await source.getAuthorizedJobStatus(identity,intent.parameters.jobId);
      if (!status || !['queued','leased','failed','done'].includes(status.state) ||
        status.jobType!=='mock_noop') {
        return {kind:'status_unavailable',spoken:'ما حصلت حالة تنفيذ موثوقة للمهمة.',
          executable:false};
      }
      const spoken={
        queued:'الاختبار مسجل بالطابور، بعده ما بدا.',
        leased:'العامل التجريبي استلم الاختبار، بعده ما مكتمل.',
        done:'اكتمل اختبار الاتصال فقط. ما صار طبع أو إصدار كتاب.',
        failed:'فشل اختبار الاتصال، وما صار طبع أو إصدار كتاب.',
      }[status.state];
      return {kind:'job_status',jobType:'mock_noop',state:status.state,spoken,executable:false};
    }
    if (!['tender_search','select_tender','tender_analysis_request'].includes(name)) {
      return {kind:'conversation_needs_verified_model',spoken:'أگدر أساعد بالمناقصات المتاحة. المحادثة الحرة تحتاج ربط المساعد الحقيقي.',
        executable:false};
    }
    // Read fresh authorized tenders on every action: don't trust IDs from old sessions.
    const snapshot=await source.listTenders(identity);
    if (!snapshot || !Array.isArray(snapshot.records) ||
        !validTimestamp(snapshot.capturedAt) || snapshot.capturedAt>now ||
        typeof snapshot.sourceLabel!=='string' || snapshot.sourceLabel.length>120) {
      throw new GateError('invalid_tender_source');
    }
    const all=filterTenders(snapshot.records);
    const staleness=now-snapshot.capturedAt;
    const provenance={sourceLabel:snapshot.sourceLabel,
      capturedAt:snapshot.capturedAt,
      freshness:staleness>3600?'stored_snapshot_stale':'stored_snapshot_recent',
      liveVerified:false};
    if (name==='tender_search') {
      const matches=filterTenders(snapshot.records,intent.parameters);
      const limited=matches.slice(0,maximumResults);
      const next={tenderResults:limited.map(t=>t.id),selectedTenderId:null,updatedAt:now};
      await sessionStore.save(key,next);
      return {
        kind:'tender_results',total:matches.length,items:limited,
        truncated:matches.length>limited.length,provenance,executable:false,
        spoken:matches.length?`لكيت ${matches.length} مناقصة مطابقة بالبيانات المخزونة.`
          :'ما لكيت مناقصات مطابقة بالبيانات المخزونة.',
      };
    }
    const tenderId=intent.parameters.tenderId;
    // Access must hold against both current authorized results and server-owned previous order.
    const tender=ids.includes(tenderId)?all.find(x=>x.id===tenderId):null;
    if (!tender) return {kind:'clarify',code:'tender_no_longer_authorized',
      spoken:'المناقصة المختارة مو موجودة بقائمة المستخدم الحالية. أعد البحث.',
      executable:false};
    if (name==='select_tender') {
      await sessionStore.save(key,{tenderResults:ids,selectedTenderId:tender.id,updatedAt:now});
      return {kind:'tender_selected',item:tender,provenance,executable:false,
        spoken:`اخترت المناقصة: ${tender.title}.`};
    }
    if (typeof source.getCompanyCapabilities!=='function') {
      return {kind:'analysis_unavailable',
        spoken:'ما عندي بيانات الشركة المعتمدة حتى أسوي فحصاً أولياً.',
        executable:false};
    }
    const company=await source.getCompanyCapabilities(identity);
    const report=preliminaryTenderCheck(tender,company,
      new Date(now*1000).toISOString().slice(0,10));
    return {kind:'preliminary_check',report,provenance,executable:false,
      spoken:'هذا فحص أولي من بيانات محدودة، مو إثبات أهلية أو قرار دخول المناقصة.'};
  }
  return Object.freeze({respond});
}
