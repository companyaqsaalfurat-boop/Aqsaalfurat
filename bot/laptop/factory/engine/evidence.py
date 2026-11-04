"""مكتبة المحرك: البصمات، فحص المصادر، وبنود الوثيقة (بطاقة G، الخطوة 1).

هذي الأجزاء المفيدة من سكربتات scripts/suhail_tender_* صارت مكتبة يناديها tender_engine.py
(المدخل الوحيد). ما بيها ذكاء ولا شبكة ولا طباعة؛ كلها قراءة محلية للملفات.

    fingerprint(path)           بصمة sha256 لملف عادي (يرفض الروابط والمجلدات والحجم الكبير)
    confine(root, relative)     مسار نسبي داخل مجلد المصدر بس (مثل confine_source_dir بالسكربت القديم)
    requirements(paths, ...)    بنود الوثيقة المحتملة (tender_requirements_v2.build) من نفس البصمات
    part3_documents(text)       الوثائق المطلوبة بالجزء الثالث (معايير التأهيل) من نص الدعوة
"""
from __future__ import annotations
import hashlib
import re
import sys
from pathlib import Path

FACTORY = Path(__file__).resolve().parents[1]
if str(FACTORY) not in sys.path:
    sys.path.insert(0, str(FACTORY))

MAX_SOURCE_BYTES = 150 * 1024 * 1024
REF = re.compile(r'^[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}$')


class SourceRefused(ValueError):
    """مصدر مرفوض (رابط، مسار يطلع برّا، حجم، تغيّر أثناء القراءة)."""


def fingerprint(path, max_bytes=MAX_SOURCE_BYTES) -> str:
    p = Path(path)
    if p.is_symlink() or not p.is_file():
        raise SourceRefused('source_not_regular_file')
    if p.stat().st_size > max_bytes:
        raise SourceRefused('source_too_large')
    h = hashlib.sha256()
    with p.open('rb') as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b''):
            h.update(chunk)
    return h.hexdigest()


def confine(root, relative) -> Path:
    """يرجّع المسار الحقيقي إذا داخل root وملف عادي، وإلا يرفض."""
    if (not isinstance(relative, str) or not relative or len(relative) > 255 or '\\' in relative
            or Path(relative).is_absolute() or any(x in ('', '.', '..') for x in relative.split('/'))):
        raise SourceRefused('invalid_relative_document_path')
    base = Path(root).resolve()
    candidate = base / relative
    if candidate.is_symlink():
        raise SourceRefused('symlink_input_rejected')
    absolute = candidate.resolve(strict=True)
    if not absolute.is_relative_to(base) or not absolute.is_file():
        raise SourceRefused('document_escape_or_not_file')
    return absolute


def requirements(paths, tender_id='tender', company_id='aqsa'):
    """بنود محتملة من الوثائق (مراجعة بشرية، مو حكم أهلية). البصمة تنحسب مرة وتنفحص وقت القراءة."""
    import tender_requirements_v2 as rv2
    docs = []
    for i, p in enumerate(paths, 1):
        p = Path(p)
        docs.append((f'doc-{i}', p, fingerprint(p, 25 * 1024 * 1024)))
    try:
        return rv2.build(docs, tender_id, company_id)
    except ValueError as exc:
        raise SourceRefused(str(exc)) from exc


# وثائق الجزء الثالث الشايعة (المرمر، غاز الشمال، كهرباء كركوك). المفتاح يطابق ملفات الحزمة.
PART3_DOCS = {
    'similar_work': (r'عمل\s*مماثل|الاعمال\s*المماثل', 'كتاب العمل المماثل'),
    'liquidity': (r'السيول[ةه]|كشف\s*(?:حساب\s*)?مصرف', 'كشف السيولة المصرفي'),
    'bid_security': (r'التأمينات\s*الاولي[ةه]|التامينات\s*الاولي[ةه]|ضمان\s*العطاء', 'التأمينات الأولية'),
    'registration': (r'شهاد[ةه]\s*(?:التأسيس|التسجيل)|اجاز[ةه]\s*ممارس[ةه]|هوي[ةه]\s*(?:تصنيف|المقاول)', 'شهادة التأسيس/هوية التصنيف'),
    'tax': (r'براء[ةه]\s*ذم[ةه]|الهيئ[ةه]\s*العام[ةه]\s*للضرائب|كتاب\s*عدم\s*ممانع[ةه]', 'براءة الذمة الضريبية'),
    'social_security': (r'الضمان\s*الاجتماعي', 'كتاب الضمان الاجتماعي'),
    'manufacturer_authorization': (r'تخويل\s*(?:المصنع|الشرك[ةه]\s*المصنع[ةه])', 'تخويل الجهة المصنعة'),
}


def _norm(t):
    t = t.replace('أ', 'ا').replace('إ', 'ا').replace('آ', 'ا').replace('ـ', '')
    return re.sub(r'\s+', ' ', t.replace('ى', 'ي'))


def part3_documents(text):
    """يرجّع مفاتيح وثائق الجزء الثالث اللي الدعوة تذكرها (قائمة مرتبة)."""
    n = _norm(text or '')
    return [k for k, (pat, _) in PART3_DOCS.items() if re.search(pat, n)]
