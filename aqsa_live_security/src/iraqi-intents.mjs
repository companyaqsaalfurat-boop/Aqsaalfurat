// Lightweight Iraqi-Arabic deterministic *intent suggestions*.
// Not speech recognition, not an LLM, not an authorization decision.
// Feed only a server-owned conversation selection; never accept IDs from the browser as proof.
const GOVERNORATES = [
  ['كركوك','Kirkuk'], ['بغداد','Baghdad'], ['البصرة','Basra'], ['نينوى','Nineveh'],
  ['الموصل','Nineveh'], ['اربيل','Erbil'], ['الانبار','Anbar'], ['ديالى','Diyala'],
  ['صلاح الدين','Saladin'], ['النجف','Najaf'], ['كربلاء','Karbala'],
  ['ذي قار','Dhi Qar'], ['الناصريه','Dhi Qar'], ['ميسان','Maysan'],
  ['واسط','Wasit'], ['بابل','Babil'], ['الحله','Babil'],
  ['القادسيه','Qadisiyah'], ['الديوانيه','Qadisiyah'], ['المثنى','Muthanna'],
  ['السليمانيه','Sulaymaniyah'], ['دهوك','Duhok']
];

function normalize(input) {
  if (typeof input !== 'string' || input.length > 2000) return '';
  return input
    .replace(/[\u064b-\u065f\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g,'ي').replace(/ة/g,'ه')
    .replace(/[.,!?،؟؛:«»"']/g,' ')
    .replace(/\s+/g, ' ').trim().toLowerCase();
}
const has = (text, pattern) => pattern.test(text);
const any = (t, list) => list.some(word => t.includes(word));

function contextId(session, selection) {
  // IDs are only hints from trusted server-side session storage.
  if (!session || session.trusted !== true) return null;
  const items = Array.isArray(session.tenderResults) ? session.tenderResults : [];
  if (selection === 'second') return typeof items[1] === 'string' ? items[1] : null;
  if (selection === 'first') return typeof items[0] === 'string' ? items[0] : null;
  if (selection === 'third') return typeof items[2] === 'string' ? items[2] : null;
  if (selection === 'last') return typeof items.at(-1) === 'string' ? items.at(-1) : null;
  return typeof session.selectedTenderId === 'string' ? session.selectedTenderId : null;
}

const missing = (reason, prompt) => ({
  kind: 'clarify', reason, prompt, executable: false
});
const hint = (intent, parameters) => ({
  kind: 'intent_suggestion', intent, parameters, executable: false,
  source: 'local_deterministic_rule'
});

export function suggestIraqiIntent(text, serverSession = null) {
  const t = normalize(text);
  if (!t) return missing('empty_or_invalid','ما سمعت الطلب بوضوح. ممكن تعيده؟');
  // Negation takes precedence, and no negative utterance becomes a tool command.
  if (has(t, /(?:^| )(?:ما اريد|ما اريدك|لا اريد|لا اريدك|لا |ما |مو |بدون |لازم ما |وقف |الغ |لا تسوي |لا تخلي ).{0,120}(?:تطبع|اطبع|طباعة|طباعه|ترسل|ارسال|تنفذ|تجهز|تسوي|تحجز)/) ||
      has(t, /(?:^| )لات(?:طبع|رسل|سوي|جهز)/)) {
    return hint('negative_or_cancel_request', {requiresClarification:true});
  }
  const selection = any(t,['الثانيه','الثاني','ثاني وحده']) ? 'second' :
    any(t,['الاولى','الاول','اول وحده']) ? 'first' :
    any(t,['الثالثه','الثالث']) ? 'third' :
    any(t,['الاخيره','الاخير','اخر وحده']) ? 'last' : null;
  const target = contextId(serverSession, selection);
  const hasTenderWord = any(t,['مناقص','عطاء','عطا','المناقصة','المناقصه']);
  const explicitSearch = any(t,['دور','شوفلي','جبلي','جيبلي','ابحث','فتش','عرض','اعرض','طلّع','طلع']);
  const province = GOVERNORATES.find(([phrase]) => t.includes(normalize(phrase)))?.[1] ?? null;

  if (has(t,/^(يا اقصي )?(شلونك|هلا|السلام عليكم|صباح الخير|مساء الخير)/)) {
    return hint('conversation', {requiresModelForFreeform:true});
  }
  if (any(t,['اطبع','طباعه','تطبع']) && !has(t,/لا تطبع|مو تطبع/)) {
    return hint('official_action_request', {action:'print_document',
      requiresAuthenticatedApproval:true, documentRef:null});
  }
  if (any(t,['ارسل الكتاب','ارسل الملف','راسل المورد'])) {
    return hint('official_action_request',{action:'send_communication',
      requiresAuthenticatedApproval:true});
  }
  if (any(t,['جهزلي ملف','سويلي ملف','جهز ملف','جهزلي كتاب','كتاب تخويل','طلب تمديد'])) {
    if (!target && any(t,['هاي المناقصه','ملفها','الاخيره','الثانيه'])) {
      return missing('no_selected_tender','أي مناقصة تقصد حتى أجهز مسودتها؟');
    }
    return hint('document_draft_request',{tenderId:target, officialNumber:false,
      requiresTemplateAndCompanyValidation:true});
  }
  if (any(t,['احسب كلف','احسبلي كلف','شكد نحتاج فلوس','حساب الكلفه'])) {
    if (!target) return missing('no_selected_tender','حدد المناقصة حتى نراجع جدول كمياتها وأسعارها.');
    return hint('costing_preview_request',{tenderId:target,requiresVerifiedInputs:true});
  }
  if (any(t,['وين وصلت المهمه','شصار بالمهمه','حاله المهمه','وين وصلت الشغله'])) {
    const jobId = serverSession?.trusted === true ? serverSession.lastJobId : null;
    if (typeof jobId !== 'string' || !jobId) return missing('no_job_ref','تقصد أي مهمة؟');
    return hint('job_status',{jobId});
  }
  if (any(t,['اسعار الحديد','اسعار النحاس','سعر الحديد','سعر النحاس','جيبلي اسعار'])) {
    return hint('market_research',{requiresVerifiedCurrentSource:true,noFabricatedPrices:true});
  }
  if (any(t,['دورلي مصنع','دور مصنع','جيبلي مصنع','المصانع المناسبه'])) {
    return hint('supplier_research',{requiresSourceVerification:true,noInventedContacts:true});
  }
  if (any(t,['تنفعنا','تنفع للشركه','شروطها','حلللي','حلل المناقصه'])) {
    if (!target) return missing('no_selected_tender','أي مناقصة تريد نحللها؟');
    return hint('tender_analysis_request',{tenderId:target,
      requiresDocumentsAndHumanReview:true});
  }
  if (hasTenderWord && province && (explicitSearch || any(t,['مناقصات','مناقصه']))) {
    const sector = any(t,['الكهرباء','كهرباء','الطاقه']) ? 'electricity' : null;
    return hint('tender_search',{governorate:province,sector});
  }
  if (hasTenderWord && explicitSearch && !province) {
    return hint('tender_search',{governorate:null,sector:null});
  }
  if (selection && any(t,['شوف','افتح','اختار','خلينا نشوف'])) {
    if (!target) return missing('selection_out_of_range','ما عندي قائمة حديثة أوضح بيها ترتيب المناقصات.');
    return hint('select_tender',{tenderId:target});
  }
  return hint('conversation',{requiresModelForFreeform:true,requiresPermissionCheckForTools:true});
}
