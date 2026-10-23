/**
 * Narrow Iraqi-Arabic voice intent detector for LOCAL READ-ONLY status.
 * No voice command may start, cancel, approve, print, submit or dispatch a job.
 */
const normalize=text=>String(text??'').normalize('NFKC')
 .replace(/[ًٌٍَُِّْـ]/g,'').replace(/[إأآ]/g,'ا')
 .replace(/ى/g,'ي').replace(/[.,!?؟،؛]/g,' ').trim().replace(/\s+/g,' ').slice(0,200);
export function voiceReadIntent(spoken){
 const text=normalize(spoken);
 if(!text)return 'unknown';
 // Explicit action phrases MUST NOT be interpreted as harmless status queries.
 if(/(الغ|الغي|وقف|اطبع|ارسل|قدم|وافق|ابدأ|ابدا|نفذ|شغل|احذف|امسح|سعر)/.test(text))
  return 'unsafe';
 if(/(حاله|حالة|وين وصلت|وين وصل|شلون|شصار|شلون المراجعه|جاري|انتهت|كملت)/.test(text))
  return 'status';
 if(/(نتائج|نتيجه|نتيجة|مخرجات|مستندات|الملفات|التقرير)/.test(text))
  return 'results';
 return 'unknown';
}
export function localStatusSentence(jobs){
 if(!Array.isArray(jobs)||!jobs.length)return 'ماكو مراجعات محلية بهالجلسة.';
 const item=jobs[jobs.length-1];
 return ({
  queued:'المراجعة بالدور، بعدها ما بديت.',
  running:'المراجعة قيد المعالجة حالياً.',
  cancelling:'جاري إيقاف المعالجة المحلية.',
  cancelled:'تم إلغاء المراجعة وماكو ملفات للتسليم.',
  refused:'المحرك رفض المراجعة، راجع رسالة الخطأ والتقارير.',
  completed:'اكتملت المعالجة المحلية، والنتيجة تحتاج مراجعتك البشرية.'
 })[item?.state]??'ما كدرت أتحقق من حالة المراجعة.';
}
