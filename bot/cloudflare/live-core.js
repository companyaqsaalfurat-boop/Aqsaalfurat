// A deliberately narrow read-only grammar. It is not an LLM or an authorization layer.
const normalize = s => String(s || '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/[ًٌٍَُِّْـ]/g, '').replace(/[،؟.!?]/g, ' ').replace(/\s+/g, ' ').trim();
const governors = ['كركوك', 'بغداد', 'نينوى', 'صلاح الدين'];
const ordinal = ['الاولى', 'الثانيه', 'الثالثه', 'الرابعه', 'الخامسه', 'السادسه', 'السابعه', 'الثامنه', 'التاسعه', 'العاشره'].map(normalize);
export function understand(text, previous = {}, items = []) {
  const context = { ids: Array.isArray(previous.ids) ? previous.ids.slice(0, 30) : [], selected: previous.selected || null };
  const result = (kind, message, extra = {}) => ({ kind, message, context, ...extra });
  const t = normalize(text).replace(/^يا اقصي\s*/, '').replace(/^يا اقصى\s*/, '');
  if (/(طبع|اطبع|سوي|سويلي|جهز|حضر|احسب|كلف|عدل|بدل|احذف|ارسل|قدم|وافق|ندخل|شغل|طفي|ملفها)/.test(t)) return result('blocked', 'هالنسخة للبحث والعرض بس. ما سجلت ولا أرسلت أي طلب تنفيذ للحاسبة.');
  if (/^(حاله المهام|وين وصلت المهام|وين وصلت المهمه اللي طلبتها)$/.test(t)) return result('task_status', 'أعرض حالات مهام NEXUS المسجّلة؛ مو إثبات تنفيذ من الحاسبة.');
  if (/^(الحاسبه متصله|اللابتوب متصل|حاله الحاسبه)$/.test(t)) return result('laptop_status', 'أفحص آخر نبضة مسجّلة من الحاسبة.');
  if (/^(السلام عليكم|مرحبا|هلا|شلونك( اليوم)?)$/.test(t)) return result('greeting', 'هلا بيك أستاذ. أگدر أعرض مناقصات كركوك وأفتح تفاصيلها بهالنسخة التجريبية.');
  if (/^(هاي|هذه|تفاصيلها|شوف هاي|شوف تفاصيلها)$/.test(t)) {
    if (!context.selected || !items.some(x => x.id === context.selected)) return result('clarify', 'أي مناقصة تقصد؟ اختارها من النتائج أول.');
    return result('detail', 'هاي المعلومات المتوفرة من المصدر.', { id: context.selected });
  }
  const choice = t.match(/^(?:شوف|افتح|اعرض) (\S+)$/);
  const n = choice ? ordinal.indexOf(choice[1]) : -1;
  if (n >= 0) {
    const id = context.ids[n];
    if (!id || !items.some(x => x.id === id)) return result('clarify', 'هذا الرقم مو موجود بآخر نتائج البحث. حدد المناقصة من القائمة.');
    context.selected = id;
    return result('detail', 'فتحت المناقصة المطلوبة. التفاصيل المعروضة من المصدر، مو حكم أهلية.', { id });
  }
  if (/مناقص|دور|دوّر|ابحث/.test(t)) {
    if (/\bلا\b|لا |مو |ما اريد/.test(t)) return result('clarify', 'حدد شنو تريد أعرض، حتى ما أفهم النفي بالعكس.');
    const matched = governors.filter(g => t.includes(normalize(g)));
    let rest = t;
    for (const g of matched) rest = rest.replace(normalize(g), ' ');
    const electric = /كهرباء|كهربائيه|الكهرباء/.test(rest);
    rest = rest.replace(/الكهرباء|كهربائيه|كهرباء/g, ' ').replace(/المناقصات|مناقصات|دورلي|دور|ابحث|شوفلي|شوف|اعرضلي|اعرض|الجديده|علي|عن/g, ' ').trim();
    // Only the connecting preposition ب is allowed after the recognized words.
    if (matched.length > 1 || rest.replace(/\s/g, '') !== '' && rest.replace(/\s/g, '') !== 'ب') return result('clarify', 'جرّب: مناقصات كركوك، أو دورلي على مناقصات الكهرباء بكركوك. باقي الفلاتر بعد ما مربوطة.');
    const filtered = items.filter(x => (!matched.length || normalize(x.gov) === normalize(matched[0])) && (!electric || /كهرب|محول|اسلاك/.test(normalize(x.title + ' ' + x.subject))));
    context.ids = filtered.slice(0, 30).map(x => x.id);context.selected = null;
    return result('search', filtered.length ? `لقيت ${filtered.length} ضمن البيانات المحمّلة. أعرض أول ${context.ids.length}؛ گلي شوف الثانية أو اختار بطاقة.` : 'ما لقيت ضمن البيانات المحمّلة. هذا مو تأكيد بعدم وجود مناقصات جديدة.', { ids: context.ids });
  }
  return result('unsupported', 'المحادثة الحرة بعد ما مربوطة بهالمعاينة. أگدر أبحث بالمناقصات وأعرض التفاصيل فقط.');
}
