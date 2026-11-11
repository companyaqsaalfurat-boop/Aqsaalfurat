"""المدقق قبل أي إرسال للمدير (بطاقة G، الخطوة 3).

    python tender_engine.py check <مجلد الحزمة> [--expect توقعات.json] [--data مجلد_المصنع]

يقرا كل ملفات Word بالمجلد (المتن والترويسة والتذييل والمربعات) وملفات PDF إذا PyMuPDF موجود،
والتوقعات من manifest.json اللي يكتبه البناء (أو --expect). أي غلط = ok:false والإرسال يوكف.

الفحوص (code):
  number_*      الأرقام الصادرة متسلسلة، مو «مسودة» بالرسمي، ومحجوزة (manifest + سجل الصادر)
  tafqit        التفقيط يطابق الرقم
  email         الإيميل info@aqsaalfurat.com بس
  validity      نفاذ العطاء مثل ورقة البيانات
  delivery      مدة التجهيز ضمن حد الدعوة
  forbidden     ماكو ذكر لـ«شمس الهمام» ولا مصرفها
  bank          ماكو حساب مصرفي مو إلنا
  part3         كل وثائق الجزء الثالث المطلوبة موجودة
  consistency   التاريخ والجهة ورقم الدعوة نفسهن بكل الكتب
  estimate_deviation  سعر العطاء يبعد عن الكلفة التخمينية 20% أو أكثر (زيادة أو نقص) = استبعاد
                (تعليمات تنفيذ العقود العامة 1/2025، م13/ثالثاً/أ وم20/رابعاً). 15%–20% تنبيه.
"""
from __future__ import annotations
import hashlib
from decimal import Decimal, InvalidOperation
import json
import os
import re
import sys
import zipfile
from pathlib import Path

FACTORY = Path(__file__).resolve().parents[1]
if str(FACTORY) not in sys.path:
    sys.path.insert(0, str(FACTORY))

OFFICIAL_EMAIL = 'info@aqsaalfurat.com'
FORBIDDEN = ('شمس الهمام', 'مصرف اسيا العراق الاسلامي', 'مصرف آسيا العراق الإسلامي')
MAX_FILES = 200
MAX_XML_BYTES = 30 * 1024 * 1024

# مفتاح وثيقة الجزء الثالث ← كلمات باسم الملف (نفس مفاتيح engine.evidence.PART3_DOCS)
PART3_FILES = {
    'similar_work': ('عمل مماثل', 'العمل المماثل', 'عمل_مماثل'),
    'liquidity': ('سيولة', 'السيولة', 'كشف مصرف', 'كشف حساب'),
    'bid_security': ('تأمينات', 'التأمينات', 'تامينات', 'ضمان العطاء', 'خطاب ضمان'),
    'registration': ('تأسيس', 'هوية تصنيف', 'هوية المقاول', 'شهادة تسجيل', 'اجازة ممارسة', 'إجازة ممارسة'),
    'tax': ('ضريب', 'براءة ذمة', 'براءة الذمة'),
    'social_security': ('ضمان اجتماعي', 'الضمان الاجتماعي'),
    'manufacturer_authorization': ('تخويل',),
}
NUMBER_WORD_START = re.compile(
    r'^(?:واحد|اثن|ثلاث|اربع|خمس|ست|سبع|ثمان|تسع|عشر|مائ|مئ|الف|الفان|الفا|مليون|مليار|ملياران|صفر)')


def _norm(t: str) -> str:
    t = t.replace('أ', 'ا').replace('إ', 'ا').replace('آ', 'ا').replace('ٱ', 'ا').replace('ـ', '')
    t = t.replace('ى', 'ي').replace('ة', 'ه').replace('‏', '').replace('‎', '')
    t = t.translate(str.maketrans('٠١٢٣٤٥٦٧٨٩', '0123456789'))
    return re.sub(r'[ \t ]+', ' ', t)


def docx_text(path: Path) -> str:
    """نص كل أجزاء الوثيقة (متن، ترويسة، تذييل، مربعات نص)؛ كل فقرة بسطر."""
    out = []
    total = 0
    with zipfile.ZipFile(path) as z:
        for info in z.infolist():
            name = info.filename
            if not (name.startswith('word/') and name.endswith('.xml')):
                continue
            if not re.match(r'word/(document|header\d*|footer\d*|footnotes|endnotes)\.xml$', name):
                continue
            total += info.file_size
            if total > MAX_XML_BYTES:
                raise ValueError('docx_too_large')
            x = z.read(name).decode('utf-8', 'replace')
            x = re.sub(r'<w:tab/>|<w:br/>', ' ', x)
            x = re.sub(r'</w:p>', '\n', x)
            x = re.sub(r'<[^>]+>', '', x)
            for a, b in (('&amp;', '&'), ('&lt;', '<'), ('&gt;', '>'), ('&quot;', '"'), ('&apos;', "'")):
                x = x.replace(a, b)
            out.append(x)
    return '\n'.join(out)


def pdf_text(path: Path):
    try:
        import fitz
    except ImportError:
        return None
    with fitz.open(path) as d:
        if d.needs_pass:
            return None
        return '\n'.join(p.get_text('text') for p in d)


EXCLUSION_PCT = Decimal(20)   # م13/ثالثاً/أ: العطاء اللي يبعد 20% أو أكثر يُستبعد
WARNING_PCT = Decimal(15)     # هامش أمان قبل حد الاستبعاد


def estimate_deviation(estimate, bid):
    """نسبة بُعد سعر العطاء عن الكلفة التخمينية المعلنة (موجبة = أعلى)، أو None إذا أحدهما مو رقم موجب."""
    try:
        e, b = Decimal(str(estimate).replace(',', '')), Decimal(str(bid).replace(',', ''))
    except (InvalidOperation, TypeError, ValueError):
        return None
    if not e.is_finite() or not b.is_finite() or e <= 0 or b <= 0:
        return None
    return (b - e) / e * 100


def _issue(code, file, detail):
    return {'code': code, 'file': file, 'detail': detail}


def _numbers(text):
    """قيم «العدد: …» بالكتاب (رقم أو مسودة)."""
    return re.findall(r'العدد\s*:\s*([0-9]{1,6}|مسوده|مسودة)', _norm(text))


def _words_norm(t):
    t = _norm(t)
    for w in ('دينار عراقي', 'دينار', 'لا غير', 'لاغير', 'لا غيرها', 'فقط', 'عراقي'):
        t = t.replace(_norm(w), ' ')
    t = re.sub(r'[\u064b-\u0652]', '', t)
    t = re.sub(r'[^\u0600-\u06ff ]', ' ', t)
    return re.sub(r'\s+', ' ', t).strip()


def tafqit_issues(text):
    """كل رقم مفصول بفوارز (1,234) وراه كتابة عربية لازم الكتابة تطابقه."""
    from tafqit import number_words, tafqit
    issues = []
    t = _norm(text)
    for m in re.finditer(r'(?<![\d,.])(\d{1,3}(?:,\d{3})+)(?![\d,]|\.\d)', t):
        n = int(m.group(1).replace(',', ''))
        tail = t[m.end():m.end() + 400]
        tail = re.sub(r'^[\s\)\]\(\[:،,\-–]*(?:دينار عراقي|دينار)?[\s\)\]\(\[:،,\-–]*(?:فقط)?[\s\(\[]*', '', tail)
        if not NUMBER_WORD_START.match(tail):
            continue
        words = re.split(r'لا غير|[\)\]\n؛;.]', tail, maxsplit=1)[0]
        got = _words_norm(words)
        wants = {_words_norm(number_words(n)), _words_norm(tafqit(n)), _words_norm(tafqit(n, 'دينار'))}
        if got not in wants:
            issues.append(f'({m.group(1)}) مكتوب «{words.strip()[:80]}» والصحيح «{number_words(n)}»')
    return issues


def _emails(text):
    return set(e.lower().rstrip('.') for e in re.findall(r'[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}', text))


def _accounts(text):
    t = _norm(text)
    found = set(re.findall(r'\bIQ\d{2}\s?[A-Z]{4}(?:\s?\d){6,}', t.upper()))
    for m in re.finditer(r'(?:رقم الحساب|حساب رقم|رقم حساب|IBAN|ايبان)\s*[:：]?\s*([A-Z0-9][A-Z0-9 \-]{5,40})', t, re.I):
        v = re.sub(r'[\s\-]', '', m.group(1)).upper()
        if sum(c.isdigit() for c in v) >= 6:
            found.add(v)
    return {re.sub(r'\s', '', x) for x in found}


def own_accounts(data=None):
    """حساباتنا: AQSA_OWN_ACCOUNTS (فوارز) أو «حساباتنا.json» بمجلد المصنع. ما تنكتب بالمستودع."""
    vals = set()
    env = os.environ.get('AQSA_OWN_ACCOUNTS', '')
    vals |= {re.sub(r'[\s\-]', '', x).upper() for x in env.split(',') if x.strip()}
    if data:
        p = Path(data) / 'حساباتنا.json'
        if p.is_file():
            try:
                vals |= {re.sub(r'[\s\-]', '', str(x)).upper() for x in json.loads(p.read_text(encoding='utf-8'))}
            except (OSError, ValueError):
                pass
    return vals


def _reserved_in_log(data):
    """أرقام سجل الصادر.xlsx (عمود «الرقم»)."""
    p = Path(data) / 'سجل الصادر.xlsx'
    if not p.is_file():
        return None
    from openpyxl import load_workbook
    wb = load_workbook(p, read_only=True, data_only=True)
    try:
        ws = wb.worksheets[0]
        rows = ws.iter_rows(values_only=True)
        head = [str(h or '').strip() for h in next(rows, [])]
        if 'الرقم' not in head:
            return None
        i = head.index('الرقم')
        out = set()
        for r in rows:
            try:
                out.add(int(r[i]))
            except (TypeError, ValueError, IndexError):
                continue
        return out
    finally:
        wb.close()


def _dates(text):
    out = []
    for m in re.finditer(r'التاريخ\s*:?\s*(\d{1,2})\s*/\s*(\d{1,2})\s*/\s*(\d{4})', _norm(text)):
        out.append(f'{int(m[1])}/{int(m[2])}/{m[3]}')
    return out


def _norm_date(d):
    m = re.match(r'\s*(\d{1,2})\s*/\s*(\d{1,2})\s*/\s*(\d{4})', _norm(str(d)))
    return f'{int(m[1])}/{int(m[2])}/{m[3]}' if m else None


def _tender_variants(no):
    no = _norm(str(no)).strip()
    return {no, no.replace('/', '\\'), no.replace('\\', '/')}


def load_expect(folder: Path, expect=None):
    exp, mode, reservation = {}, None, None
    man = folder / 'manifest.json'
    if man.is_file():
        m = json.loads(man.read_text(encoding='utf-8'))
        exp.update(m.get('expect') or {})
        mode = m.get('mode')
        reservation = m.get('reservation')
        if not exp.get('outgoing') and m.get('outgoing'):
            exp['outgoing'] = m['outgoing']
    if expect:
        exp.update(json.loads(Path(expect).read_text(encoding='utf-8')) if isinstance(expect, (str, Path)) else expect)
    return exp, 'official' if mode == 'official' else (exp.get('mode') or mode or 'draft'), reservation


def check(folder, expect=None, data=None):
    folder = Path(folder)
    if folder.is_symlink() or not folder.is_dir():
        raise ValueError('package_folder_not_found')
    exp, mode, reservation = load_expect(folder, expect)
    errors, warnings = [], []
    files = [p for p in sorted(folder.rglob('*')) if p.is_file() and not p.is_symlink()
             and not p.name.startswith(('~$', '.'))]
    if len(files) > MAX_FILES:
        raise ValueError('too_many_files')
    texts = {}
    for p in files:
        rel = str(p.relative_to(folder))
        try:
            if p.suffix.lower() == '.docx':
                texts[rel] = ('docx', docx_text(p))
            elif p.suffix.lower() == '.pdf':
                t = pdf_text(p)
                if t is None:
                    # A production package cannot be marked verified when any attached
                    # PDF has not been inspected (secrets, amounts and signatures may be in it).
                    target = errors if mode == 'official' else warnings
                    target.append(_issue('pdf_unread', rel, 'PDF ما انقرا؛ لازم ينفحص قبل إرسال الحزمة الرسمية'))
                else:
                    texts[rel] = ('pdf', t)
        except (zipfile.BadZipFile, ValueError, OSError) as exc:
            errors.append(_issue('unreadable', rel, f'الملف ما ينقرا: {exc}'))
    docx_files = {k: v[1] for k, v in texts.items() if v[0] == 'docx'}
    if not docx_files:
        errors.append(_issue('empty', '', 'ماكو ملفات Word بالحزمة'))

    # ممنوعات وإيميل وحسابات: كل الملفات (Word وPDF)
    ours = own_accounts(data)
    email_seen = False
    for rel, (_, t) in texts.items():
        nt = _norm(t)
        for w in FORBIDDEN:
            if _norm(w) in nt:
                errors.append(_issue('forbidden', rel, f'ذكر «{w}» ممنوع بأي حزمة'))
        for e in _emails(t):
            if e == OFFICIAL_EMAIL:
                email_seen = True
            else:
                errors.append(_issue('email', rel, f'إيميل غلط «{e}»؛ الرسمي {OFFICIAL_EMAIL}'))
        for acc in _accounts(t):
            if acc not in ours:
                errors.append(_issue('bank', rel, f'حساب مصرفي مو بقائمة حساباتنا: …{acc[-4:]}'))
    if docx_files and not email_seen:
        errors.append(_issue('email', '', f'الإيميل الرسمي {OFFICIAL_EMAIL} مو مكتوب بأي ملف'))

    # التفقيط
    for rel, t in docx_files.items():
        for d in tafqit_issues(t):
            errors.append(_issue('tafqit', rel, d))

    # نفاذ العطاء
    vd = exp.get('validity_days')
    found_validity = False
    for rel, t in docx_files.items():
        nt = _norm(t)
        for m in re.finditer(r'(?:نافذ[اًا]*\s*(?:لمده|لمدة)|مده نفاذ العطاء|نفاذيه العطاء|نفاذ العطاء)[^0-9\n]{0,25}\(?\s*(\d{1,3})\s*\)?\s*يوم', nt):
            found_validity = True
            if vd is not None and int(m.group(1)) != int(vd):
                errors.append(_issue('validity', rel, f'نفاذ العطاء {m.group(1)} يوم وورقة البيانات تگول {vd}'))
    if vd is not None and not found_validity:
        errors.append(_issue('validity', '', f'نفاذ العطاء ({vd} يوم) مو مكتوب بأي ملف'))

    # مدة التجهيز
    maxd = exp.get('max_delivery_days')
    if maxd:
        for rel, t in docx_files.items():
            for m in re.finditer(r'\(?\s*(\d{1,4})\s*\)?\s*يوم[اًا]*\s*(?:من\s*(?:تاريخ\s*)?توقيع العقد|من تاريخ المباشره)', _norm(t)):
                if int(m.group(1)) > int(maxd):
                    errors.append(_issue('delivery', rel, f'مدة التجهيز {m.group(1)} يوم أكثر من حد الدعوة {maxd}'))

    # حد الـ 20% عن التخميني (الاستبعاد مو قرار سعر؛ ما نعدّل السعر، بس نوكف ونگول ليش)
    if exp.get('bid_total') is not None:
        dev = estimate_deviation(exp.get('estimate'), exp.get('bid_total'))
        if dev is None:
            warnings.append(_issue('estimate_unknown', '',
                                   'الكلفة التخمينية المعلنة مو معروفة؛ تأكد يدوياً إن السعر ما يبعد عنها 20% (م13)'))
        elif abs(dev) >= EXCLUSION_PCT:
            side = 'أعلى' if dev > 0 else 'أقل'
            errors.append(_issue('estimate_deviation', '',
                                 f'سعر العطاء {side} من التخميني بـ {abs(dev):.1f}% (الحد 20%): يُستبعد حسب م13/ثالثاً/أ'))
        elif abs(dev) >= WARNING_PCT:
            warnings.append(_issue('estimate_deviation', '',
                                   f'سعر العطاء يبعد {abs(dev):.1f}% عن التخميني؛ قريب من حد الاستبعاد 20%'))

    # Refuse to validate an official package without verifiable booking metadata.
    # The outgoing map alone is self-reported and is not evidence of reservation.
    if mode == 'official':
        valid_reservation = (isinstance(reservation, dict) and
                             reservation.get('source') in ('counter', 'file') and
                             isinstance(reservation.get('numbers'), list) and
                             bool(reservation['numbers']) and
                             all(isinstance(n, int) and not isinstance(n, bool) and n > 0
                                 for n in reservation['numbers']))
        if not valid_reservation:
            errors.append(_issue('number_unreserved', '', 'الحزمة الرسمية بلا سجل حجز أرقام صادر موثّق'))
        if not (folder / 'manifest.json').is_file():
            errors.append(_issue('manifest', '', 'الحزمة الرسمية بلا manifest.json'))

    # الأرقام الصادرة
    letters = {}
    for rel, t in docx_files.items():
        vals = _numbers(t)
        if vals:
            letters[rel] = vals
        elif mode == 'official' and re.search(r'العدد\s*[:：]', _norm(t)):
            errors.append(_issue('number_missing', rel, 'حقل العدد موجود بلا رقم صادر صحيح'))
    nums = {}
    for rel, vals in letters.items():
        if any(v in ('مسوده', 'مسودة') for v in vals):
            if mode == 'official':
                errors.append(_issue('number_draft', rel, 'الكتاب بعده «مسودة» بالبناء الرسمي'))
            continue
        uniq = sorted({int(v) for v in vals})
        if len(uniq) > 1:
            errors.append(_issue('number_mixed', rel, f'أكثر من رقم صادر بنفس الكتاب: {uniq}'))
        nums[rel] = uniq[0]
    if nums:
        distinct = sorted(set(nums.values()))
        if distinct != list(range(distinct[0], distinct[0] + len(distinct))):
            errors.append(_issue('number_sequence', '', f'الأرقام الصادرة مو متسلسلة: {distinct}'))
        shared = {n for n in distinct if list(nums.values()).count(n) > 1}
        allowed_shared = set()
        out_map = exp.get('outgoing') or {}
        for n in shared:
            owners = [Path(k).stem for k, v in nums.items() if v == n]
            if sum(1 for o in owners if out_map.get(o) == n) < len(owners):
                errors.append(_issue('number_duplicate', '', f'الرقم {n} مكرر بـ {owners}'))
            else:
                allowed_shared.add(n)
        for rel, n in nums.items():
            stem = Path(rel).stem
            if out_map and stem in out_map and out_map[stem] != n:
                errors.append(_issue('number_manifest', rel, f'الرقم {n} والمحجوز بالبناء {out_map[stem]}'))
        reserved = set((reservation or {}).get('numbers') or [])
        if not reserved and out_map:
            reserved = {v for v in out_map.values() if isinstance(v, int)}
        log = _reserved_in_log(data) if data else None
        for rel, n in nums.items():
            if reserved and n not in reserved:
                errors.append(_issue('number_unreserved', rel, f'الرقم {n} مو من الأرقام المحجوزة {sorted(reserved)}'))
            elif not reserved:
                errors.append(_issue('number_unreserved', rel, f'الرقم {n} ماله حجز (لا manifest ولا عداد)'))
            if log is not None and n not in log:
                errors.append(_issue('number_unreserved', rel, f'الرقم {n} مو بسجل الصادر'))
        if data and log is None:
            warnings.append(_issue('number_log', '', 'سجل الصادر.xlsx ما انقرا؛ الحجز انفحص من manifest بس'))
    elif mode == 'official':
        errors.append(_issue('number_draft', '', 'الحزمة رسمية بس ماكو ولا رقم صادر'))

    # الاتساق: رقم الدعوة والجهة والتاريخ بكل كتاب
    tno, entity, date = exp.get('tender_number'), exp.get('entity'), _norm_date(exp.get('date') or '')
    for rel in letters:
        nt = _norm(docx_files[rel])
        if tno and not any(v in nt for v in _tender_variants(tno)):
            errors.append(_issue('consistency', rel, f'رقم الدعوة «{tno}» مو مكتوب'))
        if tno:
            for m in re.findall(r'DI[/\\]LMD-\s*\d+\s*[/\\]\s*\d{4}', nt):
                if re.sub(r'\s', '', m).replace('\\', '/') != re.sub(r'\s', '', _norm(tno)).replace('\\', '/'):
                    errors.append(_issue('consistency', rel, f'رقم دعوة ثاني «{m}» (والمطلوب {tno})'))
        if entity and _norm(entity) not in nt:
            errors.append(_issue('consistency', rel, f'الجهة «{entity}» مو مكتوبة'))
    for rel, t in docx_files.items():
        for d in _dates(t):
            if date and d != date:
                errors.append(_issue('consistency', rel, f'التاريخ {d} والمطلوب {date}'))
    if not date:
        all_dates = {d for t in (docx_files[r] for r in letters) for d in _dates(t)}
        if len(all_dates) > 1:
            errors.append(_issue('consistency', '', f'تواريخ مختلفة بين الكتب: {sorted(all_dates)}'))

    # وثائق الجزء الثالث
    names = [_norm(str(p.relative_to(folder))).replace('_', ' ') for p in files]
    for key in exp.get('part3_required') or []:
        words = PART3_FILES.get(key)
        if not words:
            warnings.append(_issue('part3', '', f'مفتاح وثيقة مو معروف: {key}'))
            continue
        if not any(_norm(w).replace('_', ' ') in n for n in names for w in words):
            errors.append(_issue('part3', '', f'وثيقة الجزء الثالث ناقصة: {key} ({words[0]})'))

    # R5 opt-in drafts are intentionally NOT eligible for delivery.
    # Integrity is checked independently of the generator's self-reported audit.
    manifest_path = folder / 'manifest.json'
    if manifest_path.is_file():
        try:
            package_manifest = json.loads(manifest_path.read_text(encoding='utf-8'))
        except (ValueError, OSError):
            errors.append(_issue('r5_manifest', 'manifest.json', 'الـ manifest غير قابل للقراءة'))
            package_manifest = {}
        review = package_manifest.get('r5_review') if isinstance(package_manifest, dict) else None
        if review is None and any('مسودة اختبار R5' in t for t in docx_files.values()):
            errors.append(_issue('r5_manifest', 'manifest.json', 'مسودة R5 فقدت بيانات التدقيق'))
            errors.append(_issue('r5_approval', '', 'مسودة اختبار R5 ممنوع إرسالها أو طباعتها'))
        if review is not None:
            if (not isinstance(review, dict) or review.get('version') != 1
                    or review.get('status') != 'draft_only'
                    or review.get('transmission_allowed') is not False
                    or review.get('synthetic_fixture') is not True or mode != 'draft'):
                errors.append(_issue('r5_manifest', 'manifest.json', 'حزمة R5 لازم تكون مسودة اختبار محجوبة'))
            else:
                for k in ('source', 'evidence', 'document'):
                    desc = review.get(k)
                    rel = desc.get('path') if isinstance(desc, dict) else None
                    expected_digest = desc.get('sha256') if isinstance(desc, dict) else None
                    if (not isinstance(rel, str) or not rel
                            or not isinstance(expected_digest, str)
                            or not re.fullmatch(r'[0-9a-f]{64}', expected_digest)):
                        errors.append(_issue('r5_integrity', 'manifest.json', f'بصمة أو مسار {k} ناقص'))
                        continue
                    target = folder / rel
                    try:
                        if (target.is_symlink() or not target.is_file() or not target.resolve().is_relative_to(folder.resolve())
                                or target.stat().st_size > 10 * 1024 * 1024):
                            raise ValueError('unsafe_path')
                        digest = hashlib.sha256(target.read_bytes()).hexdigest()
                        if digest != expected_digest:
                            raise ValueError('sha256_mismatch')
                    except (OSError, ValueError):
                        errors.append(_issue('r5_integrity', rel, f'ملف R5 {k} ناقص أو تغيّر بعد التوليد'))
                if not isinstance(review.get('blockers'), list) or not review['blockers']:
                    errors.append(_issue('r5_manifest', 'manifest.json', 'أسباب الحجب غير موثقة'))
                else:
                    for code in review['blockers']:
                        if not isinstance(code, str) or not code.startswith('r5_'):
                            errors.append(_issue('r5_manifest', 'manifest.json', 'رمز سبب حجب غير صالح'))
                            continue
                        errors.append(_issue(code, '', 'مسودة R5 تحتاج تحقق وموافقة بشرية؛ محجوبة عن التسليم'))
            errors.append(_issue('r5_approval', '', 'مسودة اختبار R5 غير معتمدة؛ ممنوع إرسالها أو طباعتها أو تقديمها'))

    return {'ok': not errors, 'mode': mode, 'checked_files': len(texts), 'errors': errors,
            'warnings': warnings, 'expect': {k: v for k, v in exp.items() if k != 'outgoing'}}


def summary_ar(result):
    if result['ok']:
        return f'✅ المدقق: الحزمة سليمة ({result["checked_files"]} ملف).'
    lines = [f'⛔ المدقق وكّف الإرسال: {len(result["errors"])} غلط']
    for e in result['errors'][:15]:
        lines.append(f'- [{e["code"]}] {e["file"] or "الحزمة"}: {e["detail"]}')
    return '\n'.join(lines)
