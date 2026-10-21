import {ensure} from '../shared.mjs';
// Suggestion ONLY: this is not speech recognition, access control, or authorization.
const PATTERNS=[
  {intent:'print_document',expression:/(اطبع|طلعلي نسخه ورقيه|دز الملف للطابعه|طباعه)/,
   requires_approval:true},
  {intent:'prepare_authorization_draft',expression:/(سويلي تخويل|جهز كتاب تخويل|اريد تخويل للمناقصه|كتاب تخويل)/,
   requires_approval:false},
  {intent:'prepare_extension_draft',expression:/(طلب تمديد|كتاب تمديد|مدد موعد المناقصه)/,
   requires_approval:false},
  {intent:'analyze_tender',expression:/(حلللي|حلل المناقصه|شروطها|تنفعنا)/,requires_approval:false},
  {intent:'estimate_cost',expression:/(احسب الكلفه|احسبلي كلف|شكد نحتاج فلوس|احسب التكاليف)/,
   requires_approval:false},
  {intent:'search_suppliers',expression:/(دورلي مصنع|دور مصنع|شوف مصانع|جيبلي الاسعار والارقام)/,
   requires_approval:false},
  {intent:'search_tenders',expression:/(دورلي مناقصات|ابحث عن مناقصات|شوف المناقصات)/,
   requires_approval:false},
];
export const PHRASE_DATASET=Object.freeze(PATTERNS.map(({intent,requires_approval})=>({intent,requires_approval})));
export function normalizeArabic(text) {
  if(typeof text!=='string'||text.length>2000)return '';
  return text.normalize('NFKC')
    .replace(/[\u064b-\u065f\u0670\u0640]/g,'')
    .replace(/[إأآٱ]/g,'ا').replace(/ى/g,'ي').replace(/ة/g,'ه')
    .replace(/[،؛؟!?.,:«»"']/g,' ')
    .replace(/\s+/g,' ').trim().toLowerCase();
}
export function suggestIntent(utterance,{trusted_session=null}={}) {
  const normalized=normalizeArabic(utterance);
  if(!normalized)return {kind:'clarify',reason:'empty_or_invalid',executable:false};
  const negation=/(^| )(?:ما اريد|ما اريدك|لا |مو |بدون |وقف |الغي |لا تسوي |ما تسوي |لازم ما )/.test(normalized);
  if(negation)return {kind:'clarify',reason:'negated_or_cancellation_command',executable:false};
  const found=PATTERNS.filter(p=>p.expression.test(normalized));
  if(found.length!==1)return {kind:'clarify',reason:found.length?'ambiguous_multiple_intents':'unrecognized_or_freeform',
    requires_llm_or_human:true,executable:false};
  const match=found[0];
  const explicitIds=[...normalized.matchAll(/\bT-\d+\b/gi)].map(m=>m[0].toUpperCase());
  // Session scope supplied by verified backend; utterances cannot grant access.
  let tenderId=null;
  if(explicitIds.length===1 && trusted_session?.authorized_tender_ids?.includes(explicitIds[0]))
    tenderId=explicitIds[0];
  if(!tenderId&&/(هاي المناقصه|للمناقصه|هاي)/.test(normalized) &&
    trusted_session?.trusted===true &&
    trusted_session.authorized_tender_ids?.includes(trusted_session.selected_tender_id))
    tenderId=trusted_session.selected_tender_id;
  return {kind:'intent_suggestion',intent:match.intent,parameters:{tender_id:tenderId},
    requires_approval:match.requires_approval,requires_clarification:explicitIds.length>1 ||
      (explicitIds.length===1&&!tenderId),rule_source:'v1_bundled_suggestion_patterns',
    executable:false};
}
