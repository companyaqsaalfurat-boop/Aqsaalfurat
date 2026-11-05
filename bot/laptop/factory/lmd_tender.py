"""دعوات كهرباء الوسط (LMD) بالكود، بدون ذكاء: يقرا «وثائق العطاء القياسية»، يدرسها، ويبني الحزمة.

    python lmd_tender.py study  وثائق.pdf                      دراسة + حكم (نص) والبيانات JSON
    python lmd_tender.py build  وثائق.pdf --config cfg.json --templates قوالب --out مجلد

القوالب: كتب حزمة سابقة لنفس الشركة (1_عرض_فني ... 7_القسم_الرابع.docx) بترويستها.
إذا الوثيقة مو بنفس النموذج، أو بيها تناقض بالكلفة، الكود يوكف ويگول بدل ما يخمّن.
"""
import argparse
import copy
import json
import math
import re
import sys
import unicodedata
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from tafqit import tafqit  # noqa: E402

FACTS = HERE / 'data' / 'aqsa_facts.json'
REF_PRICES = HERE / 'data' / 'lmd_reference_prices.json'
BIDI = dict.fromkeys(map(ord, '‎‏‪‫‬‭‮⁦⁧⁨⁩'))
DRAFT_NUMBER = 'مسودة'
# Plan P safety gate: proportional legacy bid allocation is not market evidence.
LEGACY_PRICING_STATUS = 'legacy_not_verified'


class LegacyDistributedPrices(list):
    """Backward-compatible list: values are target-derived, never Iraqi market quotes."""

    pricing_status = LEGACY_PRICING_STATUS
    market_price_eligible = False
    price_method = 'proportional_bid_total_allocation'

NUMBERED = ['1_عرض_فني', '2_جدول_مطابقة_المواصفات', '3_تعهد', '4_تعهد_هوية_الشركة', '5_معلومات_الشركة',
            '6_عرض_تجاري', '8_العمل_المماثل']


class NotLmd(Exception):
    """الوثيقة مو نموذج كهرباء الوسط القياسي."""


# ------------------------------------------------------------------ القراءة
def read_text(pdf):
    from pypdf import PdfReader
    pages = [p.extract_text() or '' for p in PdfReader(str(pdf)).pages]
    return unicodedata.normalize('NFKC', '\n'.join(pages)).translate(BIDI)


def num(s):
    return int(s.replace(',', '').replace('٬', ''))


def _first(pat, text, flags=0):
    m = re.search(pat, text, flags)
    return m.groups() if m else None


def _date(d, m, y):
    return f'{int(d)}/{int(m)}/{y}'


SPELL = [('المنيوم', 'ألمنيوم'), ('امبير', 'أمبير'), ('اوربي', 'أوربي'), ('اسيوي', 'آسيوي'), (' او ', ' أو ')]


def spell(t):
    for a, b in SPELL:
        t = t.replace(a, b)
    return t


def clean_item(desc):
    """«سلك المنيوم120 /20) ملم2» ← «سلك المنيوم 120/20 ملم²»."""
    d = desc.replace('ملم2', 'ملم²')
    d = re.sub(r'(?<=[\u0621-\u064a])(?=[\dA-Za-z])', ' ', d)   # حرف عربي لاصق برقم أو لاتيني
    d = re.sub(r'ة(?=[\u0621-\u064a])', 'ة ', d)               # التاء المربوطة آخر الكلمة دائماً
    d = re.sub(r'(?<=\d)\s*/\s*(?=\d)', '/', d)
    d = d.replace('(', ' ').replace(')', ' ')
    d = re.sub(r'\s*-\s*', ' - ', d)
    return spell(re.sub(r'\s+', ' ', d).strip())


def extract(text):
    if 'وثائق العطاء' not in text or 'الشركة العامة لتوزيع كهرباء الوسط' not in text:
        raise NotLmd('مو وثائق كهرباء الوسط القياسية')
    f = {'entity': 'الشركة العامة لتوزيع كهرباء الوسط'}
    m = _first(r'DI/LMD-\s*(\d+)\s*/\s*(\d{4})', text)
    if not m:
        raise NotLmd('ما لكيت رقم الدعوة DI/LMD')
    f['seq'], f['year'] = int(m[0]), m[1]
    f['number'] = f'DI/LMD-{f["seq"]}/{f["year"]}'
    m = _first(r'المشروع\s*:\s*([^\n]+)', text)
    title = re.sub(r'\s+', ' ', m[0]).strip() if m else ''
    f['title'] = title[:-1].rstrip() if title.endswith('.') and not re.search(r'[A-Z]\.$', title) else title
    m = _first(r'صادرة في\s*:\s*(\d+)\s*/\s*(\d+)\s*/\s*(\d{4})', text)
    f['issued'] = _date(*m) if m else ''
    m = _first(r'لغلق\s*الدعوة المباشرة\s*هو\s*:?\s*(\d{1,2})\s*/\s*(\d{1,2})\s*/\s*(\d{4})', text)
    f['closing'] = _date(*m) if m else ''
    m = _first(r'لغلق\s*الدعوة المباشرة\s*هو[^\n]*\n\s*الوقت\s*:?\s*(\d{1,2}:\d{2})', text)
    f['closing_time'] = m[0] if m else ''
    m = _first(r'سيولة مالية[^\n]*?بنسبة\s*(\d+)\s*%[\s\S]{0,120}?\(\s*([\d,]{7,})\s*\)', text)
    f['liquidity_pct'], f['liquidity'] = (int(m[0]), num(m[1])) if m else (None, None)
    m = _first(r'عمل مماثل واحد منجز[\s\S]{0,60}?(\d+)\s*سنوات[\s\S]{0,120}?يعادل\s*(\d+)\s*%', text)
    f['similar_years'], f['similar_pct'] = (int(m[0]), int(m[1])) if m else (10, 30)
    m = _first(r'الكلفة التخمينية\s*\n?\s*الإجمالية\s*\n?\s*\(\s*([\d,]{7,})\s*\)', text)
    f['estimate_stated'] = num(m[0]) if m else None
    f['estimate_from_liquidity'] = (round(f['liquidity'] * 100 / f['liquidity_pct'])
                                    if f['liquidity'] and f['liquidity_pct'] else None)
    m = _first(r'تجهيزها تتجاوز\s*\(?\s*(\d+)\s*يوم', text)
    f['max_days'] = int(m[0]) if m else None
    m = _first(r'مدة نفاذ العطاء\s*\[?\s*\]?\s*(\d+)', text)
    f['validity_days'] = int(m[0]) if m else 120
    m = _first(r'التأمينات الأولية المطلوبة[^\n]*?(\d+)\s*%[\s\S]{0,80}?\((غير مطلوبة|مطلوبة)\)', text)
    f['bid_security_pct'], f['bid_security_required'] = (int(m[0]), m[1] == 'مطلوبة') if m else (None, None)
    m = _first(r'قيمة ضمان حسن الأداء تكون\s*\(\s*\)\s*(\d+)\s*%', text) or \
        _first(r'ضمان حسن الأداء[^\n]{0,40}?(\d+)\s*%', text)
    f['performance_pct'] = int(m[0]) if m else 5
    m = _first(r'الحد الأعلى لمبلغ الغرامات التأخيرية\s*\[?\s*(\d+)\s*%', text)
    f['penalty_cap_pct'] = int(m[0]) if m else None
    m = (_first(r'(اوربي او تركي او اسيوي[^\n]{0,30}?رصين)', text)
         or _first(r'(اوربي او تركي او اسيوي[^\n]{0,20})', text))
    f['origins_allowed'] = spell(re.sub(r'\s+', ' ', m[0]).strip()) if m else ''
    f['manufacturer_auth'] = bool(re.search(r'تخويل الجهة المصنعة[^\n]{0,30}\(مطلوبة\)', text))
    f['payment'] = ('97.5% بعد كل وجبة وإدخالها مخزنياً و2.5% بعد براءة الذمة الضريبية'
                    if re.search(r'97[,.]5', text) else '')
    f['budget_liquidity_risk'] = 'حسب توفر السيولة' in text
    f['items'] = extract_items(text)
    if not f['items']:
        raise NotLmd('ما لكيت جدول قائمة السلع')
    return f


def extract_items(text):
    # الجدول الثاني اللي عنوانه «قائمة السلع وجدول التسليم» (الأول بالفهرس)
    starts = [m.end() for m in re.finditer(r'قائمة السلع وجدول التسليم', text)]
    for s in reversed(starts):
        block = text[s:s + 4000]
        end = block.find('قائمة الخدمات المتصلة')
        block = block[:end if end > 0 else None]
        items = []
        for m in re.finditer(r'^\s*(\d{1,2})\s+(.+?)\s+([\d,]{2,})\s+(\S+(?:\s+طول)?)\s+(المخازن[^\n]*?)\s*$',
                             block, re.M):
            items.append({'no': int(m[1]), 'name': clean_item(m[2]), 'qty': num(m[3]),
                          'unit': m[4].strip(), 'place': m[5].strip()})
        if items:
            return items
    return []


# ------------------------------------------------------------------ الدراسة
def load_facts():
    return json.loads(FACTS.read_text(encoding='utf-8'))


def checks(f, estimate=None):
    """يرجّع (التناقضات، ملاحظات الأهلية)."""
    contradictions, notes = [], []
    es, el = f['estimate_stated'], f['estimate_from_liquidity']
    if es and el and abs(es - el) > 0.01 * es:
        contradictions.append(
            f'الكلفة التخمينية المكتوبة {es:,} بس السيولة {f["liquidity"]:,} = {f["liquidity_pct"]}% '
            f'من {el:,}. لازم تختار وحدة (estimate: "stated" أو "liquidity").')
    if f['bid_security_pct'] and f['bid_security_required'] is False:
        notes.append(f'التأمينات الأولية {f["bid_security_pct"]}% مكتوبة «غير مطلوبة».')
    est = estimate or es or el
    if est:
        need = est * f['similar_pct'] // 100
        facts = load_facts()
        best = max(facts.get('similar_works', []), key=lambda w: w['value'], default=None)
        if best:
            notes.append(f'العمل المماثل المطلوب ≥ {need:,} ({f["similar_pct"]}%). أكبر عقد عندنا: '
                         f'{best["title"]} {best["value"]:,}؛ المقارنة المالية وحدها لا تثبت الأهلية'
                         + (f'؛ {best["note"]}' if best.get('note') else '') + '.')
        else:
            notes.append('ماكو عمل مماثل موثق بالسجل؛ يحتاج تحقق.')
    if f['liquidity']:
        notes.append(f'السيولة المطلوبة {f["liquidity"]:,} بكشف مصرفي باسم الشركة.')
    return contradictions, notes


def study(f):
    contradictions, notes = checks(f)
    est = f['estimate_stated'] or f['estimate_from_liquidity']
    lines = [f'📋 دراسة {f["number"]} – {f["entity"]}', f'المشروع: {f["title"]}',
             f'الصادرة {f["issued"]}، الغلق {f["closing"]} {f.get("closing_time", "")}'.rstrip() + '.', '']
    lines.append('البنود:')
    lines += [f'  {i["no"]}- {i["name"]}: {i["qty"]:,} {i["unit"]}' for i in f['items']]
    lines += ['', '💰 الفلوس:', f'  التخمينية: {est:,}' if est else '  التخمينية: غير واضحة']
    if est:
        lines.append(f'  ضريبة 2.7% ≈ {round(est * 0.027):,}، حسن تنفيذ {f["performance_pct"]}% ≈ '
                     f'{est * f["performance_pct"] // 100:,}.')
    if f['payment']:
        lines.append(f'  الدفع: {f["payment"]}' + (' (حسب توفر السيولة)' if f['budget_liquidity_risk'] else '') + '.')
    lines += ['', '✅ الأهلية والشروط:']
    lines += [f'  - {n}' for n in notes]
    if f['max_days']:
        lines.append(f'  - مدة التجهيز لا تتجاوز {f["max_days"]} يوم (فوقها استبعاد).')
    if f['manufacturer_auth']:
        lines.append('  - تخويل الجهة المصنعة مطلوب.')
    if f['penalty_cap_pct']:
        lines.append(f'  - سقف الغرامات {f["penalty_cap_pct"]}%.')
    if contradictions:
        lines += ['', '⚠️ تناقضات:'] + [f'  - {c}' for c in contradictions]
    verdict = ('🟡 يحتاج تحقق من العمل المماثل وإنجازه وحصة الشركة والسيولة وبقية الشروط؛ '
               'القرار للمدير بعد مراجعة الأدلة.'
               + (' ويحتاج قرار على التناقض قبل التسعير.' if contradictions else ''))
    lines += ['', 'الحكم: ' + verdict]
    return '\n'.join(lines)


# ------------------------------------------------------------------ التسعير
def distribute(items, total, prices):
    """أسعار مفردة صحيحة مجموعها = total بالضبط، بنسب الأسعار المرجعية."""
    base = []
    for it in items:
        p = next((v for k, v in prices.items() if k in it['name']), None)
        if p is None:
            raise ValueError(f'ماكو سعر مرجعي للبند: {it["name"]} (ضيفه بـ unit_prices)')
        base.append(p)
    raw = sum(i['qty'] * p for i, p in zip(items, base))
    unit = [max(1, round(p * total / raw)) for p in base]
    rest = total - sum(i['qty'] * u for i, u in zip(items, unit))
    if rest:
        # أكبر بند بالمبلغ ياخذ الباقي، ونصلّح الكسر بزوج بنود
        k = max(range(len(items)), key=lambda j: items[j]['qty'] * unit[j])
        unit[k] += rest // items[k]['qty']
        rest = total - sum(i['qty'] * u for i, u in zip(items, unit))
        qs = [i['qty'] for i in items]
        done = rest == 0
        for a_i in range(len(qs)):
            for b_i in range(len(qs)):
                if done or a_i == b_i:
                    continue
                for a in range(-60, 61):
                    r = rest - a * qs[a_i]
                    if r % qs[b_i] == 0 and abs(r // qs[b_i]) <= 200:
                        unit[a_i] += a
                        unit[b_i] += r // qs[b_i]
                        done = True
                        break
        if not done:
            raise ValueError(f'ما ينضبط المجموع بأسعار صحيحة (باقي {rest})')
    assert sum(i['qty'] * u for i, u in zip(items, unit)) == total
    return LegacyDistributedPrices(unit)


# ------------------------------------------------------------------ البناء
def _set_text(p, text):
    if not p.runs:
        p.add_run(text)
        return
    p.runs[0].text = text
    for r in p.runs[1:]:
        r.text = ''


def _clone_after(p, text):
    from docx.text.paragraph import Paragraph
    new = copy.deepcopy(p._p)
    p._p.addnext(new)
    np_ = Paragraph(new, p._parent)
    _set_text(np_, text)
    return np_


def _set_cell(cell, text):
    _set_text(cell.paragraphs[0], text)
    for extra in cell.paragraphs[1:]:
        extra._p.getparent().remove(extra._p)


def _fit_rows(table, n, first=1, tail=0):
    body = lambda: list(table.rows)[first:len(table.rows) - tail]  # noqa: E731
    while len(body()) < n:
        body()[-1]._tr.addnext(copy.deepcopy(body()[-1]._tr))
    while len(body()) > n:
        body()[-1]._tr.getparent().remove(body()[-1]._tr)
    return body()


def _para(d, start):
    for p in d.paragraphs:
        if p.text.strip().startswith(start):
            return p
    raise KeyError(start)


def _drop(d, start):
    try:
        p = _para(d, start)
    except KeyError:
        return
    p._p.getparent().remove(p._p)


def _replace_all(d, pairs):
    def fix(ps):
        for p in ps:
            t = n = p.text
            for a, b in pairs:
                n = n.replace(a, b)
            if n != t:
                _set_text(p, n)
    fix(d.paragraphs)
    for t in d.tables:
        for r in t.rows:
            for c in r.cells:
                fix(c.paragraphs)


def _old_number(d):
    """رقم الدعوة القديم بالقالب (مثل DI/LMD-16/2026)."""
    for p in d.paragraphs:
        m = re.search(r'DI/LMD-\d+/\d{4}', p.text)
        if m:
            return m.group(0)
    return None


def _require_plan_p_for_new_tender(f, cfg):
    """Fail closed: legacy target allocation must never generate a new priced tender.

    Existing Plan P currently has only an internal synthetic preview. Until a
    production-authorized Plan P export is integrated and validated, refuse
    document generation instead of silently back-solving unit prices.
    Only a named synthetic fixture can exercise legacy document layouts.
    """
    is_fixture = (
        cfg.get('legacy_fixture_only') is True
        and cfg.get('draft') is True
        and str(f.get('number', '')).startswith('TEST-ONLY-')
        and bool(f.get('items'))
        and all('اختبار' in str(item.get('name', '')) for item in f['items'])
    )
    if is_fixture:
        return
    if cfg.get('pricing_engine') == 'plan_p':
        raise ValueError(
            'plan_p_build_adapter_not_connected: Plan P is an internal preview only; '
            'cannot use it to generate a priced tender until reviewed pricing '
            'and server authorization are integrated.'
        )
    raise ValueError(
        'plan_p_required_for_new_tenders: legacy proportional allocation '
        'is not a market price and may not generate priced tender documents.'
    )


def build(f, cfg, templates, out):
    plan_p = None
    if cfg.get('pricing_engine') == 'plan_p':
        from plan_p_factory import compute
        plan_p = compute(f, cfg)
    else:
        _require_plan_p_for_new_tender(f, cfg)
    import docx
    templates, out = Path(templates), Path(out)
    facts = load_facts()
    co = facts['company']

    est_mode = cfg.get('estimate', 'stated')
    contradictions, _ = checks(f)
    if contradictions and 'estimate' not in cfg and plan_p is None:
        raise ValueError('تناقض بالكلفة: حدد "estimate" بالإعدادات.\n' + '\n'.join(contradictions))
    out.mkdir(parents=True, exist_ok=True)
    est = (cfg['estimate'] if isinstance(est_mode, int) else
           f['estimate_from_liquidity'] if est_mode == 'liquidity' else f['estimate_stated'])
    items = f['items']
    if plan_p is not None:
        unit, total = plan_p['unit_prices'], plan_p['total']
        exact = total
    else:
        exact = round(est * (100 + cfg.get('markup_pct', 0)) / 100)
        g = math.gcd(*[i['qty'] for i in items])
        total = round(exact / g) * g
        prices = json.loads(REF_PRICES.read_text(encoding='utf-8')) if REF_PRICES.exists() else {}
        prices.update(cfg.get('unit_prices', {}))
        unit = distribute(items, total, prices)
    amount = lambda value: 'غير مسعّر' if value is None else f'{value:,}'
    line_total = lambda it, value: None if value is None else it['qty'] * value
    words = 'المجموع غير محتسب بسبب نقص الأسعار' if total is None else tafqit(total)
    pricing_notice = ('مسودة Plan P داخلية للتجربة والمراجعة — القيم تقديرات كلفة من الأدلة المتاحة وليست عرض بيع معتمداً. '
                      'الأسعار الناقصة غير مسعّرة، وشروط المطابقة والتخويل تحتاج إثباتاً مستقلاً.' if plan_p is not None else
                      'legacy_not_verified — أسعار موزعة من مجموع مستهدف وليست أسعار سوق موثقة.')

    no, no4, date = f['number'], f['number'].replace('/', '\\'), cfg['date']
    days = cfg.get('delivery_days', f['max_days'] or 60)
    delivery = f'خلال ({days}) يوماً من تاريخ توقيع العقد'
    origin = cfg.get('origin', 'أسواق محلية – منشأ آسيوي')
    title = f['title']
    legal = co['legal_name']

    sample = docx.Document(templates / '1_عرض_فني.docx')
    old_no = _old_number(sample) or 'DI/LMD-16/2026'
    old_no4 = old_no.replace('/', '\\')
    common = [(old_no, no), (old_no4, no4)]
    xml_common = common + [(a, b) for a, b in cfg.get('xml_replace', [])] + \
        [('companyaqsaalfurat@gmail.com', co['email'])]

    # 1) العرض الفني
    d = docx.Document(templates / '1_عرض_فني.docx')
    _set_text(_para(d, 'نحن شركة/'),
              f'نحن شركة/ {legal}، وبعد اطلاعنا على وثائق الدعوة المباشرة {no} ({title}) الصادرة في '
              f'{f["issued"]}، نعرض عليكم تجهيز المواد المبينة أدناه وفق قائمة السلع وجدول التسليم:')
    olds = [p for p in d.paragraphs if re.match(r'\s*\d+-\s', p.text)]
    for x in olds[1:]:
        x._p.getparent().remove(x._p)
    last = olds[0]
    _set_text(last, f'1- {items[0]["name"]}، بكمية ({items[0]["qty"]:,}) {items[0]["unit"]}.')
    for i, it in enumerate(items[1:], 2):
        last = _clone_after(last, f'{i}- {it["name"]}، بكمية ({it["qty"]:,}) {it["unit"]}.')
    after = [p for p in d.paragraphs if p.text.strip() and not re.match(r'\s*\d+-\s', p.text)]
    body = [p for p in after if not p.text.strip().startswith(('الى /', 'م/', 'نحن شركة', 'وتقبلوا'))]
    texts = [f'المواد جديدة وغير مستعملة، ومنشؤها ({origin}) من ضمن المناشئ المقبولة في الدعوة'
             + (f' ({f["origins_allowed"]})' if f['origins_allowed'] else '') +
             '، ومطابقة للمواصفات الفنية المطلوبة، مع تخويل الجهة المصنعة وخدمات ما بعد البيع.'
             + (' ونقدم شهادة المنشأ باسم شركتنا حصراً.' if cfg.get('origin_certificate') else ''),
             f'يتم التجهيز إلى المخازن المركزية للشركة {delivery}، والمدة تشمل المصادقة على المواصفات '
             'الفنية. والضمان التشغيلي (365) يوماً بعد تسليم آخر وجبة.',
             ('ونقدم شهادات الفحوصات الروتينية لكامل الكمية مصادقاً عليها من طرف ثالث، والفحوصات النوعية '
              'من مختبر معتمد. ' if cfg.get('tests') else '') +
             'وجدول مطابقة المواصفات' + (' وكتاب العمل المماثل مرفقان' if cfg.get('similar_work') else
                                          ' مرفق') + ' بهذا العرض.']
    for p, t in zip(body, texts):
        _set_text(p, t)
    for p in body[len(texts):]:
        p._p.getparent().remove(p._p)
    d.save(out / '1_عرض_فني.docx')

    # 2) جدول المطابقة
    d = docx.Document(templates / '2_جدول_مطابقة_المواصفات.docx')
    _set_text(_para(d, 'ملحق العرض الفني'),
              f'ملحق العرض الفني للدعوة المباشرة {no} - مطابقة المواد المعروضة لمتطلبات الدعوة:')
    _drop(d, 'تنبيه:')
    rows = [('منشأ المواد', f['origins_allowed'] or 'حسب الدعوة', f'مطابق – {origin}')]
    rows += [(it['name'], f'الكمية ({it["qty"]:,}) {it["unit"]} – وفق المواصفات الفنية للدعوة', 'مطابق')
             for it in items]
    max_days = f['max_days'] or 60
    over = days > max_days
    rows += [('فترة التجهيز', f'{max_days} يوماً من توقيع العقد',
              f'{days} يوماً من تاريخ توقيع العقد' if over else 'مطابق'),
             ('الضمان التشغيلي', '365 يوماً بعد تسليم آخر وجبة', 'مطابق')]
    if cfg.get('tests'):
        rows.append(('الفحوصات', 'روتينية من طرف ثالث + نوعية من مختبر معتمد', 'مطابق'))
    if cfg.get('origin_certificate'):
        rows.append(('شهادة المنشأ', 'باسم الشركة المتعاقدة مصدقة', 'مطابق'))
    rows.append(('الانحرافات', '-', f'مدة التجهيز ({days}) يوماً' if over else 'لا يوجد'))
    t = d.tables[0]
    _set_cell(t.rows[0].cells[1], 'المطلوب في الدعوة')
    for r, vals in zip(_fit_rows(t, len(rows)), rows):
        for c, v in zip(r.cells, vals):
            _set_cell(c, v)
    _compact(d, 10)
    d.save(out / '2_جدول_مطابقة_المواصفات.docx')

    # 3، 4، 5
    for name in ('3_تعهد.docx', '4_تعهد_هوية_الشركة.docx', '5_معلومات_الشركة.docx'):
        d = docx.Document(templates / name)
        _replace_all(d, common)
        if name == '3_تعهد.docx' and not cfg.get('origin_certificate'):
            _drop(d, '4- تقديم شهادة المنشأ')
        d.save(out / name)

    # 6) العرض التجاري
    d = docx.Document(templates / '6_عرض_تجاري.docx')
    _set_text(_para(d, 'نحن شركة/'),
              f'نحن شركة/ {legal} نبين لكم في الجدول أدناه أسعارنا للدعوة المباشرة {no} ({title})، '
              'والتسليم في المخازن المركزية للشركة:')
    t = d.tables[0]
    _set_cell(t.rows[0].cells[1], 'الكمية والوحدة')
    _set_cell(t.rows[0].cells[2], 'سعر المفرد (دينار)')
    for r, it, u in zip(_fit_rows(t, len(items), tail=1), items, unit):
        for c, v in zip(r.cells, (it['name'], f'{it["qty"]:,} {it["unit"]}', amount(u), amount(line_total(it,u)))):
            _set_cell(c, v)
    _set_cell(t.rows[-1].cells[-1], amount(total))
    _set_text(_para(d, 'مجموع العطاء'),
              f'مجموع العطاء (فقط {words}). السعر بالدينار العراقي ولا يقبل التعديل، واصل إلى المخازن المركزية '
              f'(DDP)، ويغطي النقل والتأمين والتحميل والتفريغ. منشأ المواد: {origin}.')
    d.add_paragraph(pricing_notice)
    _compact(d, 11)
    d.save(out / '6_عرض_تجاري.docx')

    # 7) القسم الرابع
    d = docx.Document(templates / '7_القسم_الرابع.docx')
    _replace_all(d, common)
    _set_text(_para(d, 'ب- نحن نعرض'),
              'ب- نحن نعرض أن نزود السلع والخدمات المتصلة بها التالية بما يتوافق مع وثائق العطاء وجدول '
              f'التسليم المحدد في قائمة المتطلبات [{title} – ({len(items)}) بنود حسب جدول الكميات]؛')
    _set_text(_para(d, 'ج- السعر الإجمالي'),
              f'ج- السعر الإجمالي لعطائنا، باستثناء الحسومات المقدمة في الفقرة (د) أدناه هو: [{amount(total)} {words}]؛')
    dd, mm, yy = date.split('/')
    for p in d.paragraphs:
        s = p.text.strip()
        if s.startswith('تم التوقيع في اليوم'):
            _set_text(p, f'تم التوقيع في اليوم [{int(dd)}] من الشهر [{int(mm)}] من السنة [{yy}]')
        elif re.search(r'التاريخ\s*[:(]\s*\[?\s*\d+/\d+/\d{4}', s):
            _set_text(p, re.sub(r'\d+/\d+/\d{4}', date, p.text))
    t = [x for x in d.tables if x.rows[0].cells[0].text.strip() == 'رقم البند'][0]
    for r, (i, it), u in zip(_fit_rows(t, len(items), tail=1), enumerate(items, 1), unit):
        value = line_total(it,u)
        vals = (str(i), it['name'], delivery, f'{it["qty"]:,} {it["unit"]}', amount(u),
                amount(value) + (' ' + tafqit(value) if value is not None else ''), origin)
        for c, v in zip(r.cells, vals):
            _set_cell(c, v)
    for c in t.rows[-1].cells[4:7]:
        _set_cell(c, f'{amount(total)} {words}')
    _replace_all(d, [(x, y) for x, y in cfg.get('section4_replace', [])])
    d.add_paragraph(pricing_notice)
    d.save(out / '7_القسم_الرابع.docx')

    # 8) العمل المماثل (من ثوابت الشركة)
    sw = cfg.get('similar_work')
    if sw:
        w = next(x for x in facts['similar_works'] if x['key'] == sw)
        d = docx.Document(templates / '3_تعهد.docx')
        _replace_all(d, common)
        _set_text(_para(d, 'م/'), 'م/ العمل المماثل')
        _set_text(_para(d, 'بمناسبة اشتراكنا'),
                  f'بمناسبة اشتراكنا في الدعوة المباشرة المرقمة {no} ({title})، وعملاً بشرط تقديم عمل مماثل واحد '
                  f'خلال مدة لا تتجاوز ({f["similar_years"]}) سنوات قبل الموعد النهائي لتقديم العطاء، نبين لكم '
                  'أدناه العمل المماثل لشركتنا:')
        pts = [p for p in d.paragraphs if p.text.strip()[:2] in ('1-', '2-', '3-', '4-')]
        for p, line in zip(pts, w['lines']):
            _set_text(p, line)
        _set_text(_para(d, 'وهذا تعهد'), 'ونتحمل كامل المسؤولية القانونية عن صحة هذه المعلومات.')
        d.save(out / '8_العمل_المماثل.docx')

    # المربعات والترويسات + أرقام الصادر
    n0 = cfg.get('outgoing_start')
    order = NUMBERED
    nums = {}
    if n0:
        k = n0
        for name in order:
            if name.startswith('2_'):
                nums[name] = nums['1_عرض_فني']
                continue
            nums[name] = k
            k += 1
    elif cfg.get('draft'):
        # مسودة: رقم القالب القديم ما يبقى، و«مسودة» مكانه لحد ما ينحجز رقم رسمي
        nums = dict.fromkeys(order, DRAFT_NUMBER)
    xml_common += [('[07716428069]', f'[{co["rep_phones"]}]')]
    for p in sorted(out.glob('*.docx')):
        if plan_p is not None:
            draft_doc = docx.Document(p)
            stamp = draft_doc.paragraphs[0].insert_paragraph_before('مسودة Plan P للتجربة والمراجعة فقط')
            stamp.alignment = 1
            stamp.runs[0].bold = True
            if not any(pricing_notice in para.text for para in draft_doc.paragraphs):
                draft_doc.add_paragraph(pricing_notice)
            draft_doc.save(p)
        _xml_numbers(p, xml_common, nums.get(p.stem))
    if plan_p is not None:
        (out / 'plan_p_snapshot.json').write_text(json.dumps(plan_p,ensure_ascii=False,indent=2),encoding='utf-8')
        return {'total':total,'unit_prices':unit,'delivery_days':days,'over_max_days':over,
                'pricing_status':'plan_p_internal_draft','can_submit':False,
                'official_document_allowed':False,'price_method':plan_p['price_method'],
                'outgoing':nums,'snapshot':'plan_p_snapshot.json'}
    return {'total': total, 'total_before_rounding': exact, 'words': words, 'unit_prices': unit, 'estimate': est,
            'outgoing': nums, 'delivery_days': days, 'over_max_days': over,
            'pricing_status': LEGACY_PRICING_STATUS, 'market_price_eligible': False,
            'price_method': 'proportional_bid_total_allocation',
            'requires_independent_price_review': True,
            'unit_price_observations': [
                {'item_name': it['name'], 'amount_iqd': str(price), 'price_unit': it.get('unit'),
                 'pricing_status': LEGACY_PRICING_STATUS, 'market_price_eligible': False}
                for it, price in zip(items, unit)]}


def _footer_email(x):
    """مربع الإيميل بتذييل الترويسة: الإيميل الجديد أقصر، فنضيّق المربع شوية (حتى ما يغطي «الالكتروني»
    ويبقى غاطي الإيميل القديم المطبوع بصورة الترويسة) ونخلي الإيميل يمين يم العنوان."""
    def fix(m):
        a = m.group(0).replace('cx="1690370"', 'cx="1560000"')
        return re.sub(r'(<w:txbxContent><w:p [^>]*><w:pPr>)', r'\1<w:jc w:val="right"/>', a, count=1)
    return re.sub(r'<wp:anchor (?:(?!</wp:anchor>).)*?cx="1690370"(?:(?!</wp:anchor>).)*?@aqsaalfurat\.com'
                  r'(?:(?!</wp:anchor>).)*?</wp:anchor>', fix, x, flags=re.S)


def _xml_numbers(path, pairs, number):
    tmp = path.with_suffix('.tmp')
    with zipfile.ZipFile(path) as zin, zipfile.ZipFile(tmp, 'w', zipfile.ZIP_DEFLATED) as zout:
        for item in zin.infolist():
            data = zin.read(item.filename)
            if item.filename.endswith('.xml'):
                x = data.decode('utf-8')
                for a, b in pairs:
                    x = x.replace(a, b)
                if number:
                    x = re.sub(r'العدد: ?\d{3}', f'العدد: {number}', x)
                if item.filename.startswith('word/footer'):
                    x = _footer_email(x)
                data = x.encode('utf-8')
            zout.writestr(item, data)
    tmp.replace(path)


def _compact(d, size):
    """الصفحة وحدة: نشيل الأسطر الفارغة الزايدة ونصغّر خط الجدول."""
    from docx.shared import Pt
    for p in d.paragraphs[5:]:
        if not p.text.strip() and not p._p.xpath('.//w:drawing|.//w:pict'):
            p._p.getparent().remove(p._p)
    for t in d.tables:
        for r in t.rows:
            for c in r.cells:
                for p in c.paragraphs:
                    p.paragraph_format.space_after = Pt(0)
                    p.paragraph_format.space_before = Pt(0)
                    for run in p.runs:
                        run.font.size = Pt(size)


def to_pdf(out):
    """كل الكتب ← PDF وملف واحد بترتيب الحزمة (بدون ترقيم صفحات)."""
    from pdf_tools import Converter, merge
    out = Path(out)
    order = ['1_عرض_فني', '2_جدول_مطابقة_المواصفات', '8_العمل_المماثل', '3_تعهد', '4_تعهد_هوية_الشركة',
             '5_معلومات_الشركة', '6_عرض_تجاري', '7_القسم_الرابع']
    pdfs = []
    conv = Converter()
    try:
        for name in order:
            src = out / f'{name}.docx'
            if src.exists():
                dst = out / 'pdf' / f'{name}.pdf'
                dst.parent.mkdir(exist_ok=True)
                conv.to_pdf(str(src), str(dst))
                pdfs.append(str(dst))
    finally:
        conv.close()
    full = out / 'الحزمة كاملة.pdf'
    merge(pdfs, str(full), number_from=10 ** 6)
    return full


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('cmd', choices=['study', 'build'])
    ap.add_argument('pdf')
    ap.add_argument('--config')
    ap.add_argument('--templates')
    ap.add_argument('--out')
    ap.add_argument('--json')
    ap.add_argument('--pdf-out', action='store_true', help='يحوّل للـ PDF ويدمج')
    ap.add_argument('--data', help='مجلد aqsa_facts.json وlmd_reference_prices.json (الافتراضي data جنب الكود)')
    a = ap.parse_args(argv)
    if a.data:
        global FACTS, REF_PRICES
        FACTS, REF_PRICES = Path(a.data) / FACTS.name, Path(a.data) / REF_PRICES.name
    try:
        f = extract(read_text(a.pdf))
    except NotLmd as e:
        print(f'⛔ {e}: هاي الدعوة مو بنموذج كهرباء الوسط، تحتاج الذكاء أو Claude.')
        return 2
    if a.json:
        Path(a.json).write_text(json.dumps(f, ensure_ascii=False, indent=1), encoding='utf-8')
    if a.cmd == 'study':
        print(study(f))
        return 0
    cfg = json.loads(Path(a.config).read_text(encoding='utf-8'))
    res = build(f, cfg, a.templates, a.out)
    if a.pdf_out:
        res['pdf'] = str(to_pdf(a.out))
    print(json.dumps(res, ensure_ascii=False, indent=1))
    return 0


if __name__ == '__main__':
    sys.exit(main())

