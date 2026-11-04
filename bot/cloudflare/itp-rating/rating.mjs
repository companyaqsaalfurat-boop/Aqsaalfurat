const ALLOWED = ['كركوك', 'نينوى', 'صلاح الدين', 'بغداد'];
const normalize = value => String(value ?? '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').toLowerCase();

export function rateTender(t, facts = {}, cfg = {}) {
  const reasons = [];
  const gov = t.gov || '';
  if (gov && !ALLOWED.includes(gov)) reasons.push('المحافظة خارج نطاق الاهتمام');
  const skip = Array.isArray(cfg.skip) ? cfg.skip : [];
  const words = Array.isArray(cfg.skipWords) ? cfg.skipWords : [];
  const subject = normalize([t.title, t.type, t.subject, ...(t.tags || [])].join(' '));
  const interested = ['انشاء','انشائي','بناء','تشييد','تاهيل','اعمار','ترميم','مقاولات','طرق','جسور','مدرسه','بنايه','كهرباء','كهربائي','كيبل','كابل','قابلو','محوله','محطه','شبكه كهرب','اناره','اسلاك','اعمده كهرب'].some(w => subject.includes(normalize(w)));
  const unrelated = ['ادويه','مستلزمات طبيه','اجهزه طبيه','مواد غذائيه','اغذيه','وجبات','ملابس','قرطاسيه','كتب مدرسيه'].some(w => subject.includes(normalize(w)));
  if (cfg.interestOnly && unrelated && !interested) reasons.push('الصنف خارج الإنشائي والكهربائي');
  if (skip.some(id => String(id) === String(t.id)) || words.some(w => w && subject.includes(normalize(w)))) reasons.push('الصنف أو المناقصة خارج الاهتمام');
  const cap = Number(cfg.cap), cost = Number(String(t.cost ?? '').replace(/[,،\s]/g, ''));
  const validCap = Number.isFinite(cap) && cap > 0;
  const validCost = Number.isFinite(cost) && cost > 0;
  const validCurrency = !t.cur || String(t.cur).toUpperCase() === 'IQD';
  if (validCap && validCost && validCurrency && cost > cap) reasons.push('الكلفة فوق سقف الدرجة الخامسة');
  if (reasons.length) return { color: 'red', reasons };
  if (!gov) reasons.push('المحافظة غير معروفة');
  const unclearCategory = cfg.interestOnly && !interested && !unrelated;
  if (unclearCategory) reasons.push('صنف المناقصة غير واضح');
  if (!validCost) reasons.push('الكلفة غير متوفرة');
  if (!validCurrency) reasons.push('عملة الكلفة تحتاج تحويل للدينار');
  if (!validCap) reasons.push('سقف الدرجة الخامسة غير مضبوط');
  if (!reasons.length && !(facts.similar_works || []).some(w => w.status === 'completed')) reasons.push('ماكو عمل مماثل منجز مسجّل');
  return { color: (!validCost || !validCap || !validCurrency || !gov || unclearCategory) ? 'yellow' : 'green', reasons };
}

export function selectRatedAlerts(items, enabled) {
  return enabled ? items.filter(t => t.rating?.color === 'green') : items;
}
