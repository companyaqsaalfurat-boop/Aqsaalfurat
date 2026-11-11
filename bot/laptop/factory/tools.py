"""أدوات المكتب على اللابتوب: شغل متكرر ينبني بدون Claude (ما يصرف توكنز).

ثلاث أدوات، كل وحدة تاخذ ملف Excel بسيط (نماذجها بمجلد «مصنع المناقصات\\نماذج الطلبات»):
  دراسة كلفة   ← صفحة وحدة بترويسة الشركة: الكلفة والربح والدفعات
  جدول كميات   ← جدول كميات مسعّر: الكلي، المبالغ كتابةً، المقارنة بالتخميني والاستقطاعات
  قسم رابع     ← نموذج «الجزء الرابع / استمارات العطاء» للمقاولات معبّى ببيانات الشركة والأسعار

نوع الطلب بخلية «النوع» بورقة «الطلب». الأوامر:
  tools.py run <طلب.xlsx> [--data مجلد_المصنع] [--out مجلد]   يبني (ويرجّع not_tool إذا الملف مو إلها)
  tools.py init <مجلد_المصنع>                                   يسوي نماذج الطلبات الفارغة (ما يكتب فوك موجود)
النتيجة JSON بسطر واحد: {ok, kind, docx, pdf, summary, warnings} أو {ok:false, errors}.
القواعد: الحساب كمية × سعر بـ Decimal ويتأكد منه، والدولار حسب الطلب (افتراضي 1,520 سعر المنصة).
"""
import argparse
import copy
import datetime as dt
import json
import os
import re
import shutil
import sys
from decimal import Decimal, ROUND_HALF_UP

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

from tafqit import tafqit, money  # noqa: E402

KINDS = {'دراسة كلفة': 'cost', 'جدول كميات': 'boq', 'قسم رابع': 'part4'}
TEMPLATES_DIR = 'نماذج الطلبات'
OUT_DIR = 'مخرجات'
PART4_TEMPLATE = os.path.join('قوالب', 'الجزء الرابع - مقاولات.docx')
USD_DEFAULT = Decimal(1520)

# بيانات الشركة اللي تنكتب بالقسم الرابع (تنبدل من الشركات.json إذا بيه نفس المفاتيح)
COMPANY_DEFAULTS = {
    'الاسم_القانوني': 'شركة أقصى الفرات للمقاولات والتجارة العامة وتجهيز وتنصيب الطاقة المتجددة '
                      'وخدمات التنظيف الموقعي والنقل العام محدودة المسؤولية',
    'المدير': 'حسين حمود عبد',
    'المنصب': 'المدير المفوض',
    'التأسيس': '2026',
    'العنوان_القانوني': 'العراق – بغداد',
    'العنوان': 'كركوك',
    'الهاتف': '07716428069 - 07832220332',
    'الإيميل': 'info@aqsaalfurat.com',
    'الكادر': [
        {'الاسم': 'عمر علي مضلوم', 'المنصب': 'مدير مشروع', 'المؤهل': 'مهندس مدني', 'الخبرة': '10 سنوات'},
        {'الاسم': 'سارة صباح عيدان', 'المنصب': 'معاون مدير المشروع', 'المؤهل': 'مهندسة كهرباء', 'الخبرة': '10 سنوات'},
        {'الاسم': 'علي هادي جاسم', 'المنصب': 'مشاور قانوني', 'المؤهل': 'قانون', 'الخبرة': '10 سنوات'},
    ],
}


class ToolError(Exception):
    pass


# ------------------------------------------------------------------ قراءة الطلب

def num(v, what, default=None):
    if v is None or str(v).strip() == '':
        if default is not None:
            return Decimal(default)
        raise ToolError('ناقص: ' + what)
    s = str(v).strip().replace(',', '').replace('٬', '').replace('%', '')
    s = s.translate(str.maketrans('٠١٢٣٤٥٦٧٨٩', '0123456789'))
    try:
        return Decimal(s)
    except Exception:
        raise ToolError('%s مو رقم: %s' % (what, v))


def nums(v, what):
    """«300+300+400» أو «300، 300، 400» ← قائمة أرقام."""
    if v is None or str(v).strip() == '':
        return []
    parts = re.split(r'[+،,\s/]+', str(v).strip())
    return [num(p, what) for p in parts if p]


def read_request(path):
    from openpyxl import load_workbook
    wb = load_workbook(path, data_only=True)
    if 'الطلب' not in wb.sheetnames:
        return None, None, None
    kv = {}
    for row in wb['الطلب'].iter_rows(values_only=True):
        if row and row[0] is not None and str(row[0]).strip():
            kv[str(row[0]).strip()] = row[1] if len(row) > 1 else None
    kind = KINDS.get(str(kv.get('النوع') or '').strip())
    rows = []
    for name in ('الفقرات', 'كلف إضافية'):
        if name in wb.sheetnames:
            ws = wb[name]
            head = None
            for r in ws.iter_rows(values_only=True):
                if head is None:
                    head = [str(h).strip() if h is not None else '' for h in r]
                    continue
                if not any(c is not None and str(c).strip() for c in r):
                    continue
                rows.append((name, dict(zip(head, r))))
    return kind, kv, rows


def s(v):
    return '' if v is None else str(v).strip()


# ------------------------------------------------------------------ Word بالترويسة

class Letterhead:
    """ورقة بترويسة الشركة: ناخذ كتاب سابق (نموذج_الكتاب) ونفرّغ متنه."""

    def __init__(self, data_dir, company_name):
        import factory
        self.data = factory.Data(data_dir)
        key, comp = self.data.company(company_name or 'أقصى الفرات')
        self.company = dict(COMPANY_DEFAULTS)
        self.company.update({k: v for k, v in comp.items() if v not in (None, '')})
        if not str(self.company['الاسم_القانوني']).startswith('شركة'):
            self.company['الاسم_القانوني'] = 'شركة ' + self.company['الاسم_القانوني']
        path = self.data.resolve(comp.get('مسار_نموذج_الكتاب')) or self.data.resolve(comp.get('نموذج_الكتاب'))
        if not path:
            raise ToolError('ما لكيت نموذج كتاب الشركة (نموذج_الكتاب بالشركات.json)')
        from docx_tools import LetterTemplate
        self.tpl = LetterTemplate(path)

    def new(self):
        doc, anchor = self.tpl.new_document()
        self.tpl.strip_header_block(doc)
        return doc, anchor


def para(proto, text, size=None, bold=True, center=False):
    from docx_tools import make_para, _set_center
    from docx.oxml.ns import qn
    from docx.oxml import OxmlElement
    p = make_para(proto, text, bold=bold, size=size)
    ppr = p.find(qn('w:pPr'))
    sp = ppr.find(qn('w:spacing'))
    if sp is None:
        sp = OxmlElement('w:spacing')
        ppr.append(sp)
    sp.set(qn('w:before'), '0')
    sp.set(qn('w:after'), '80')
    sp.set(qn('w:line'), '276')
    sp.set(qn('w:lineRule'), 'auto')
    return _set_center(p) if center else p


def add(doc, anchor, el):
    from docx_tools import insert_before
    insert_before(doc, anchor, el)


def table(doc, proto, rows, widths_cm, size=12, bold_rows=()):
    from docx_tools import make_table, _shade
    from docx.oxml.ns import qn
    tw = [int(w * 567) for w in widths_cm]
    tbl = make_table(doc, proto, rows, header_fill='1F3864', size=size, widths=tw)
    from docx.oxml import OxmlElement
    # سطور الجدول مفردة (نموذج الكتاب مسافاته واسعة فتطوّل الصفوف)
    for pp in tbl.iter(qn('w:p')):
        ppr = pp.find(qn('w:pPr'))
        sp = ppr.find(qn('w:spacing')) if ppr is not None else None
        if sp is not None:
            sp.set(qn('w:before'), '20')
            sp.set(qn('w:after'), '20')
            sp.set(qn('w:line'), '240')
            sp.set(qn('w:lineRule'), 'auto')
    trs = tbl.findall(qn('w:tr'))
    for i, tr in enumerate(trs):
        for tc in tr.findall(qn('w:tc')):
            if i == 0:
                for rpr in tc.iter(qn('w:rPr')):
                    color = rpr.find(qn('w:color'))
                    if color is None:
                        from docx.oxml import OxmlElement
                        color = OxmlElement('w:color')
                        rpr.append(color)
                    color.set(qn('w:val'), 'FFFFFF')
            elif i in bold_rows:
                from docx.oxml import OxmlElement
                for rpr in tc.iter(qn('w:rPr')):
                    for tag in ('w:b', 'w:bCs'):
                        if rpr.find(qn(tag)) is None:
                            rpr.append(OxmlElement(tag))
                tcPr = tc.find(qn('w:tcPr'))
                shd = OxmlElement('w:shd')
                shd.set(qn('w:val'), 'clear')
                shd.set(qn('w:fill'), 'FFF2CC')
                tcPr.append(shd)
    return tbl


def proto_of(lh):
    return lh.tpl.proto['body']


def words_amount(n):
    return tafqit(int(n))


# ------------------------------------------------------------------ دراسة كلفة

def build_cost(kv, rows, lh):
    usd = num(kv.get('سعر الدولار'), 'سعر الدولار', USD_DEFAULT)
    qty = num(kv.get('الكمية'), 'الكمية')
    unit = s(kv.get('الوحدة')) or 'طن'
    price = num(kv.get('سعر الوحدة بالدولار'), 'سعر الوحدة بالدولار')
    freight = num(kv.get('النقل والكمرك بالدولار للوحدة'), 'النقل والكمرك', 0)
    tax_pct = num(kv.get('الضريبة %'), 'الضريبة', '2.7')
    contract = num(kv.get('قيمة العقد'), 'قيمة العقد')
    batches = nums(kv.get('الدفعات'), 'الدفعات') or [qty]
    pays = nums(kv.get('نسب الدفع %'), 'نسب الدفع')
    if sum(batches) != qty:
        raise ToolError('مجموع الدفعات (%s) لا يساوي الكمية (%s)' % (money(sum(batches)), money(qty)))
    if pays and (len(pays) != len(batches) or sum(pays) != 100):
        raise ToolError('نسب الدفع لازم بعدد الدفعات ومجموعها 100')
    if not pays:
        pays = [b * 100 / qty for b in batches]

    mat = qty * price * usd
    fr = qty * freight * usd
    tax = (contract * tax_pct / 100).quantize(Decimal(1), ROUND_HALF_UP)
    extras = [(s(r.get('البند')), num(r.get('المبلغ بالدينار'), 'مبلغ ' + s(r.get('البند'))))
              for name, r in rows if name == 'كلف إضافية' and s(r.get('البند'))]
    total = mat + fr + tax + sum(v for _, v in extras)
    profit = contract - total
    per_unit = (price + freight) * usd

    doc, anchor = lh.new()
    P = proto_of(lh)
    title = s(kv.get('العنوان')) or 'دراسة كلفة وأرباح مشروع'
    add(doc, anchor, para(P, title, 17, center=True))
    sub = ' – '.join(x for x in [money(qty) + ' ' + unit, s(kv.get('الجهة')), ('المجهز: ' + s(kv.get('المجهز'))) if s(kv.get('المجهز')) else ''] if x)
    add(doc, anchor, para(P, sub, 13, center=True))
    rows_t = [['الفقرة', 'الحساب', 'المبلغ (دينار)'], ['قيمة العقد', '', money(contract)],
              ['شراء المادة', '%s %s × %s دولار × %s' % (money(qty), unit, money(price), money(usd)), money(mat)]]
    if freight:
        rows_t.append(['النقل والكمرك', '%s %s × %s دولار × %s' % (money(qty), unit, money(freight), money(usd)), money(fr)])
    rows_t.append(['الضريبة', '%s%% من قيمة العقد' % money(tax_pct), money(tax)])
    for n, v in extras:
        rows_t.append([n, '', money(v)])
    i_total = len(rows_t)
    rows_t += [['كلفة المشروع الكلية', '', money(total)], ['الربح المتوقع', 'قيمة العقد − الكلفة', money(profit)],
               ['نسبة الربح', '', '%.1f%%' % (profit / contract * 100)]]
    add(doc, anchor, table(doc, P, rows_t, [4.5, 7, 5.5], 13, bold_rows=(i_total, i_total + 1)))
    add(doc, anchor, para(P, 'الربح كتابةً: ' + words_amount(profit), 13))
    if len(batches) > 1:
        add(doc, anchor, para(P, 'التجهيز على %d دفعات' % len(batches), 15))
        names = ['الأولى', 'الثانية', 'الثالثة', 'الرابعة', 'الخامسة', 'السادسة']
        tr = [['الدفعة', 'الكمية', 'الكلفة', 'المستحق من العقد', 'الربح']]
        extra_sum = sum(v for _, v in extras)
        cs = []
        for i, (b, pc) in enumerate(zip(batches, pays)):
            pay = contract * pc / 100
            c = b * per_unit + pay * tax_pct / 100 + extra_sum * b / qty
            cs.append(c)
            tr.append(['الدفعة ' + (names[i] if i < len(names) else str(i + 1)), money(b), money(c.quantize(1)),
                       money(pay.quantize(1)), money((pay - c).quantize(1))])
        assert abs(sum(cs) - total) < 1, 'حساب الدفعات ما يطابق الكلفة'
        tr.append(['المجموع', money(qty), money(total.quantize(1)), money(contract), money(profit.quantize(1))])
        add(doc, anchor, table(doc, P, tr, [3, 2.5, 3.8, 4.5, 3.2], 12, bold_rows=(len(tr) - 1,)))
    add(doc, anchor, para(P, 'سعر الصرف: %s دينار للدولار.' % money(usd), 12, bold=False))
    summary = '💰 %s\nالكلفة: %s\nالعقد: %s\nالربح: %s (%.1f%%)' % (
        title, money(total.quantize(1)), money(contract), money(profit.quantize(1)), profit / contract * 100)
    return doc, title, summary, []


# ------------------------------------------------------------------ جدول كميات

def boq_items(rows, blank_prices=False):
    """blank_prices: الأسعار تنكتب بالإيد (مثل المرمر)؛ كل الأسعار لازم فارغة، ما ينخلط."""
    items = []
    for name, r in rows:
        if name != 'الفقرات':
            continue
        desc = s(r.get('الوصف'))
        if not desc:
            continue
        q = num(r.get('الكمية'), 'كمية: ' + desc[:30])
        if blank_prices:
            if s(r.get('سعر المفرد')):
                raise ToolError('الأسعار فارغة بالطلب بس الفقرة بيها سعر: ' + desc[:30])
            p = a = None
        else:
            p = num(r.get('سعر المفرد'), 'سعر المفرد: ' + desc[:30])
            a = q * p
        items.append({'group': s(r.get('الجدول')) or 'جدول الكميات', 'no': s(r.get('ت')) or str(len(items) + 1),
                      'desc': desc, 'unit': s(r.get('الوحدة')), 'qty': q, 'price': p, 'amount': a})
    if not items:
        raise ToolError('ورقة «الفقرات» فارغة')
    return items


def estimate_warnings(total, est):
    """م13/ثالثاً/أ من تعليمات 1/2025: البعد 20% أو أكثر عن التخميني (زيادة أو نقص) = استبعاد العطاء.
    ما نغيّر الأسعار لحالنا؛ بس ننبّه بوضوح."""
    if not est:
        return []
    pct = (total - est) / est * 100
    if abs(pct) >= 20:
        return ['⛔ المجموع %s من التخميني بـ %.1f%%: العطاء يُستبعد (الحد 20%%، م13). راجع الأسعار قبل الإرسال.'
                % ('أعلى' if pct > 0 else 'أقل', abs(pct))]
    if abs(pct) >= 15:
        return ['المجموع يبعد %.1f%% عن التخميني؛ قريب من حد الاستبعاد 20%%' % abs(pct)]
    if pct > 0:
        return ['المجموع أعلى من التخميني بـ %.0f%%' % pct]
    return []


def build_boq(kv, rows, lh):
    items = boq_items(rows)
    est = num(kv.get('السعر التخميني'), 'التخميني', 0)
    tax_pct = num(kv.get('الضريبة %'), 'الضريبة', '2.7')
    doc, anchor = lh.new()
    P = proto_of(lh)
    title = s(kv.get('العنوان')) or 'جدول الكميات المسعّر'
    add(doc, anchor, para(P, title, 16, center=True))
    head = ' – '.join(x for x in [s(kv.get('الجهة')), ('رقم المناقصة ' + s(kv.get('رقم المناقصة'))) if s(kv.get('رقم المناقصة')) else ''] if x)
    if head:
        add(doc, anchor, para(P, head, 13, center=True))
    groups = list(dict.fromkeys(i['group'] for i in items))
    sums = []
    for g in groups:
        gi = [i for i in items if i['group'] == g]
        if len(groups) > 1:
            add(doc, anchor, para(P, g, 14))
        t = [['ت', 'وصف الفقرة', 'الوحدة', 'الكمية', 'سعر المفرد', 'سعر المفرد كتابة', 'المبلغ']]
        for i in gi:
            t.append([i['no'], i['desc'], i['unit'], money(i['qty']), money(i['price']),
                      tafqit(i['price'], 'دينار').replace(' لا غير', ''), money(i['amount'])])
        sm = sum(i['amount'] for i in gi)
        sums.append((g, sm))
        t.append(['', 'المجموع', '', '', '', '', money(sm)])
        add(doc, anchor, table(doc, P, t, [0.8, 6.2, 1.3, 1.7, 2, 3.2, 2.6], 10, bold_rows=(len(t) - 1,)))
    total = sum(v for _, v in sums)
    t = [['البيان', 'المبلغ (دينار)']]
    if len(sums) > 1:
        t += [[g, money(v)] for g, v in sums]
    t.append(['المجموع الكلي', money(total)])
    bold = (len(t) - 1,)
    if est:
        diff = total - est
        t += [['السعر التخميني', money(est)],
              ['الفرق عن التخميني', '%s (%s%.1f%%)' % (money(diff), '+' if diff > 0 else '', diff / est * 100)]]
    tax = (total * tax_pct / 100).quantize(Decimal(1), ROUND_HALF_UP)
    t.append(['الضريبة %s%%' % money(tax_pct), money(tax)])
    add(doc, anchor, para(P, 'الخلاصة', 14))
    add(doc, anchor, table(doc, P, t, [8, 6], 12, bold_rows=bold))
    add(doc, anchor, para(P, 'المجموع الكلي كتابةً: ' + tafqit(total), 13))
    warn = estimate_warnings(total, est)
    summary = '📋 %s\nالمجموع: %s دينار%s' % (title, money(total), ('\nالتخميني: ' + money(est)) if est else '')
    return doc, title, summary, warn


# ------------------------------------------------------------------ القسم الرابع (مقاولات)

def _set_par(p, text):
    runs = p.runs
    if not runs:
        p.add_run(text)
        return
    runs[0].text = text
    for r in runs[1:]:
        r.text = ''


def _set_cell(cell, text):
    ps = cell.paragraphs
    _set_par(ps[0], text)
    for p in ps[1:]:
        _set_par(p, '')


def _find(doc, start):
    for p in doc.paragraphs:
        if p.text.strip().startswith(start):
            return p
    return None


def build_part4(kv, rows, data_dir, company):
    from docx import Document
    no_prices = s(kv.get('أسعار فارغة')) in ('نعم', '1', 'true')
    items = boq_items(rows, no_prices)
    tpl = s(kv.get('ملف النموذج')) or os.path.join(data_dir, PART4_TEMPLATE)
    if not os.path.exists(tpl):
        raise ToolError('نموذج الجزء الرابع مو موجود: ' + tpl)
    doc = Document(tpl)
    c = company
    number = s(kv.get('رقم المناقصة'))
    to = s(kv.get('صاحب العمل'))
    project = s(kv.get('اسم المشروع'))
    total = None if no_prices else sum(i['amount'] for i in items)
    DOTS = '(...........................)'
    m_total = DOTS if no_prices else money(total)
    w_total = DOTS if no_prices else tafqit(total)
    wd_total = DOTS if no_prices else tafqit(total, 'دينار').replace(' لا غير', '')
    date = s(kv.get('التاريخ')) or '    /    /2026'
    fill = {
        'التاريخ :': 'التاريخ : ' + date,
        'رقم المناقصة :': 'رقم المناقصة : ' + number,
        'رقم كتاب الدعوة :': 'رقم كتاب الدعوة : ' + (s(kv.get('رقم كتاب الدعوة')) or number),
        'مؤرخ في:': 'مؤرخ في: ' + date,
        'التوقيع :': 'التوقيع :',
    }
    for start, text in fill.items():
        p = _find(doc, start)
        if p is not None:
            _set_par(p, text)
    p = _find(doc, 'الى :')
    if p is None:
        p = next((x for x in doc.paragraphs if 'الى : (اسم وعنوان صاحب العمل' in x.text), None)
    if p is not None:
        _set_par(p, 'الى : ' + to)
    p = next((x for x in doc.paragraphs if x.text.strip().startswith('نتقدم بعرضنا هذا')), None)
    if p is not None:
        _set_par(p, 'نتقدم بعرضنا هذا لتنفيذ الاشغال المبينة لاحقا وبموجب ما هو محدد في وثائق المناقصة وهي (%s) '
                    'وفق جدول الكميات المسعّر المرفق.' % project)
    p = next((x for x in doc.paragraphs if x.text.strip().startswith('ج- السعر الكلي')), None)
    if p is not None:
        _set_par(p, 'ج- السعر الكلي لعطائنا بعد استثناء أي من الحسومات الواردة في عطائنا والمبينة في الفقرة (د) '
                    'أدناه يبلغ (%s) دينار عراقي، فقط %s.' % (m_total, w_total))
    p = next((x for x in doc.paragraphs if 'د- الحسومات' in x.text), None)
    if p is not None:
        _set_par(p, 'د- الحسومات الواردة في عطائنا وطريقة تطبيقها هي: لا توجد حسومات.')
    p = next((x for x in doc.paragraphs if 'يكون عطاؤنا نافذا لمدة' in x.text), None)
    validity = s(kv.get('نفاذ العطاء (يوم)'))
    until = s(kv.get('نفاذ لغاية'))
    if p is not None and validity:
        _set_par(p, 'هـ- يكون عطاؤنا نافذا لمدة (%s) يوم من التاريخ النهائي المحدد لتسليم العطاء في وثائق المناقصة%s '
                    'ويبقى ملزما لنا ومقبولاً منا الى حين انتهاء فترة نفاذه .' % (validity, (' ولغاية ' + until) if until else ''))
    p = next((x for x in doc.paragraphs if x.text.strip().startswith('ك- نؤكد بأننا لسنا')), None)
    if p is not None:
        _set_par(p, 'ك- نؤكد بأننا لسنا جهة حكومية .')
    p = next((x for x in doc.paragraphs if x.text.strip().startswith('أسم مقدم العطاء')), None)
    if p is not None:
        _set_par(p, 'أسم مقدم العطاء : %s      المنصب: %s' % (c['الاسم_القانوني'], c['المنصب']))
    p = next((x for x in doc.paragraphs if x.text.strip().startswith('أسم المخول لتوقيع')), None)
    if p is not None:
        _set_par(p, 'أسم المخول لتوقيع العطاء نيابة عن : ' + c['المدير'])
    p = next((x for x in doc.paragraphs if x.text.strip().startswith('جدول رقم (')), None)
    if p is not None:
        _set_par(p, 'جدول رقم ( 1 )')
    p = next((x for x in doc.paragraphs if x.text.strip().startswith('اسم العقد:')), None)
    if p is not None:
        _set_par(p, 'اسم العقد: ' + project)
    p = next((x for x in doc.paragraphs if x.text.strip().startswith('رقم العقد:')), None)
    if p is not None:
        _set_par(p, 'رقم العقد: ' + number)

    t = doc.tables
    if len(t) < 9:
        raise ToolError('النموذج مو نفس «الجزء الرابع» القياسي (عدد الجداول %d)' % len(t))
    # جدول الكميات: الصف 0 عناوين، الصفوف الفارغة للفقرات، والأخير المجموع
    boq = t[0]
    blank = boq.rows[1]
    last = boq.rows[-1]
    groups = len(set(i['group'] for i in items)) > 1
    lines = []
    for g in dict.fromkeys(i['group'] for i in items):
        if groups:
            lines.append(('group', g))
        lines += [('item', i) for i in items if i['group'] == g]
    for r in list(boq.rows[1:-1]):
        r._tr.getparent().remove(r._tr)
    for kind, v in lines:
        tr = copy.deepcopy(blank._tr)
        last._tr.addprevious(tr)
    rows_now = boq.rows[1:-1]
    for row, (kind, v) in zip(rows_now, lines):
        cells = row.cells
        if kind == 'group':
            _set_cell(cells[2], v)
            continue
        if no_prices:
            vals = [v['no'], '', v['desc'], v['unit'], money(v['qty']), '', '', '', '']
        else:
            vals = [v['no'], '', v['desc'], v['unit'], money(v['qty']), money(v['price']),
                    tafqit(v['price'], 'دينار').replace(' لا غير', ''), money(v['amount']),
                    tafqit(v['amount'], 'دينار').replace(' لا غير', '')]
        done = []  # نحتفظ بالعناصر نفسها: id() لعنصر lxml مؤقت ممكن يتكرر فتنطفر خلايا الأسعار
        for cell, val in zip(cells, vals):
            if any(cell._tc is x for x in done):  # أول عمودين خلية وحدة مدموجة (رقم الفقرة)
                continue
            done.append(cell._tc)
            _set_cell(cell, val)
    # عرض الأعمدة: النموذج عمود الوصف بيه ضيق، فنوسعه حتى الجدول ما يطلع عشرين صفحة
    from docx_tools import _fixed_grid, _cell_width
    sec = doc.sections[0]
    avail = int((sec.page_width - sec.left_margin - sec.right_margin) / 635)
    weights = [450, 100, 2800, 600, 900, 900, 1250, 1350, 1450]
    widths = [int(avail * w / sum(weights)) for w in weights]
    _fixed_grid(boq._tbl, widths)
    for row in boq.rows:
        tcs = row._tr.findall('{http://schemas.openxmlformats.org/wordprocessingml/2006/main}tc')
        ws = widths if len(tcs) == len(widths) else [widths[0] + widths[1]] + widths[2:]
        if len(tcs) == len(ws):
            for tc, w in zip(tcs, ws):
                _cell_width(tc, w)
    lc = boq.rows[-1].cells
    _set_cell(lc[1], 'المجموع للجدول رقم (1) – ينقل الى الخلاصة')
    _set_cell(lc[-2], '' if no_prices else money(total))
    _set_cell(lc[-1], '' if no_prices else wd_total)
    # الفقرات الاحتياطية: لا يوجد
    res = t[1]
    for r in list(res.rows[2:-1]):
        r._tr.getparent().remove(r._tr)
    _set_cell(res.rows[1].cells[0], '—')
    _set_cell(res.rows[1].cells[2], 'لا توجد فقرات احتياطية')
    _set_cell(res.rows[-1].cells[-1], 'صفر')
    # الخلاصة: جدول (1) والمجاميع
    sm = t[2]
    _set_cell(sm.rows[1].cells[2], '' if no_prices else money(total))
    for r in list(sm.rows[2:5]):
        r._tr.getparent().remove(r._tr)
    _set_cell(sm.rows[2].cells[2], '' if no_prices else money(total))
    _set_cell(sm.rows[3].cells[2], 'صفر')
    _set_cell(sm.rows[4].cells[2], '' if no_prices else '%s (%s)' % (money(total), tafqit(total)))
    liquidity = s(kv.get('السيولة المطلوبة'))
    if liquidity:
        p = next((x for x in doc.paragraphs if 'السيولة النقدية المطلوبة' in x.text), None)
        if p is not None:
            _set_par(p, 'يرفق كشف مصدق من مصرف معتمد يبين حركة التدفق المالي لمدة سنة قبل تاريخ الغلق '
                        'وبمبلغ لا يقل عن (%s) دينار عراقي، وخاضع لصحة الصدور.' % money(num(liquidity, 'السيولة')))
    # الكادر: الخلية بيها 4 سطور (الاسم، المنصب، المؤهل، الخبرة)
    staff = c.get('الكادر') or []
    for row, m in zip(t[3].rows, staff):
        texts = ['الاسم: ' + m['الاسم'], 'المنصب: ' + m['المنصب'],
                 'المؤهل العلمي: ' + m['المؤهل'], 'الخبرة: ' + m['الخبرة']]
        ps = row.cells[1].paragraphs
        for p, tx in zip(ps, texts):
            _set_par(p, tx)
        if len(ps) < len(texts):
            _set_par(ps[-1], ps[-1].text + '  ' + '  '.join(texts[len(ps):]))
    # استمارة خبرة الكادر: نسخة من الجدول لكل شخص، وحدة ورا الثانية
    from docx.table import Table
    exp = t[4]
    copies = [exp]
    for _ in staff[1:]:
        el = copy.deepcopy(exp._tbl)
        gap = copy.deepcopy(doc.paragraphs[0]._p)
        for r in list(gap):
            if r.tag.endswith('}r'):
                gap.remove(r)
        copies[-1]._tbl.addnext(gap)
        gap.addnext(el)
        copies.append(Table(el, exp._parent))
    for tobj, m in zip(copies, staff):
        r = tobj.rows
        _set_cell(r[0].cells[1], c['الاسم_القانوني'])
        _set_cell(r[1].cells[1], m['المنصب'])
        _set_cell(r[2].cells[1], 'الاسم: ' + m['الاسم'])
        _set_cell(r[3].cells[1], 'الخبرة المهنية: %s – %s' % (m['الخبرة'], m['المؤهل']))
        _set_cell(r[4].cells[1], 'اسم رب العمل : ' + c['الاسم_القانوني'])
        _set_cell(r[8].cells[1], 'العنوان الوظيفي : ' + m['المنصب'])
    # معلومات الشركة والمشروع المشترك
    info = t[7]
    _set_cell(info.rows[1].cells[0], c['الاسم_القانوني'])
    _set_cell(info.rows[2].cells[0], c['التأسيس'])
    _set_cell(info.rows[3].cells[0], c['العنوان_القانوني'])
    _set_cell(info.rows[4].cells[0], 'الاسم: %s / العنوان: %s / الهاتف: %s / الفاكس: لا يوجد / البريد الإلكتروني: %s'
              % (c['المدير'], c['العنوان'], c['الهاتف'], c['الإيميل']))
    jv = t[8]
    for r in jv.rows[1:6]:
        _set_cell(r.cells[0], 'لا يوجد – شركة منفردة')
    title = 'القسم الرابع %s' % number
    summary = '📄 القسم الرابع %s معبّى\nالمشروع: %s\nالمجموع: %s' % (number, project, 'يتعبى بالإيد' if no_prices else money(total) + ' دينار')
    warn = ['المعدات والخبرة المماثلة%s تبقى فارغة تتعبى بالإيد' % ('' if liquidity else ' والسيولة')]
    if no_prices:
        warn.append('الأسعار والمجاميع فارغة تتعبى بالإيد')
    if not validity:
        warn.append('نفاذ العطاء ما انكتب (ماكو قيمة بالطلب)')
    return doc, title, summary, warn


# ------------------------------------------------------------------ التشغيل

def safe(name):
    return re.sub(r'[\\/:*?"<>|]', '-', name).strip()[:90] or 'ملف'


def run(path, data_dir, out_root=None):
    kind, kv, rows = read_request(path)
    if not kind:
        return {'ok': False, 'not_tool': True}
    company_name = s(kv.get('الشركة')) or 'أقصى الفرات'
    if kind == 'part4':
        import factory
        d = factory.Data(data_dir)
        _, comp = d.company(company_name)
        company = dict(COMPANY_DEFAULTS)
        company.update({k: v for k, v in comp.items() if v not in (None, '')})
        if not str(company['الاسم_القانوني']).startswith('شركة'):
            company['الاسم_القانوني'] = 'شركة ' + company['الاسم_القانوني']
        doc, title, summary, warn = build_part4(kv, rows, data_dir, company)
    else:
        lh = Letterhead(data_dir, company_name)
        doc, title, summary, warn = (build_cost if kind == 'cost' else build_boq)(kv, rows, lh)
    out_root = out_root or os.path.join(data_dir, OUT_DIR)
    out = os.path.join(out_root, dt.datetime.now().strftime('%Y-%m-%d %H%M ') + safe(title))
    os.makedirs(out, exist_ok=True)
    docx_path = os.path.join(out, safe(title) + ' - ' + company_name + '.docx')
    doc.save(docx_path)
    pdf_path = os.path.splitext(docx_path)[0] + '.pdf'
    try:
        from pdf_tools import Converter
        conv = Converter()
        try:
            conv.to_pdf(docx_path, pdf_path)
        finally:
            conv.close()
    except Exception as e:  # الوورد يبقى حتى لو PDF فشل
        warn.append('ما تحوّل PDF: %s' % e)
        pdf_path = ''
    return {'ok': True, 'kind': kind, 'title': title, 'docx': docx_path, 'pdf': pdf_path,
            'folder': out, 'summary': summary, 'warnings': warn}


# ------------------------------------------------------------------ نماذج الطلبات

def _template(path, kv, sheets):
    from openpyxl import Workbook
    from openpyxl.styles import Font, PatternFill
    wb = Workbook()
    ws = wb.active
    ws.title = 'الطلب'
    ws.sheet_view.rightToLeft = True
    ws.append(['الحقل', 'القيمة', 'شرح'])
    for row in kv:
        ws.append(list(row))
    for c in ws[1]:
        c.font = Font(bold=True, color='FFFFFF')
        c.fill = PatternFill('solid', fgColor='1F3864')
    ws.column_dimensions['A'].width = 30
    ws.column_dimensions['B'].width = 40
    ws.column_dimensions['C'].width = 60
    for name, head, example in sheets:
        w = wb.create_sheet(name)
        w.sheet_view.rightToLeft = True
        w.append(head)
        for r in example:
            w.append(r)
        for c in w[1]:
            c.font = Font(bold=True)
        w.column_dimensions['C' if name == 'الفقرات' else 'A'].width = 60
    wb.save(path)


def init(data_dir):
    d = os.path.join(data_dir, TEMPLATES_DIR)
    os.makedirs(d, exist_ok=True)
    os.makedirs(os.path.join(data_dir, 'قوالب'), exist_ok=True)
    made = []
    items_head = ['الجدول', 'ت', 'الوصف', 'الوحدة', 'الكمية', 'سعر المفرد']
    specs = {
        'طلب دراسة كلفة.xlsx': ([
            ('النوع', 'دراسة كلفة', 'لا تغيّره'),
            ('الشركة', 'أقصى الفرات', 'مثل اسمها بالشركات.json'),
            ('العنوان', 'كلفة وأرباح مشروع ...', 'عنوان الصفحة'),
            ('الجهة', '', 'اختياري'), ('المجهز', '', 'اختياري (المصنع أو المورد)'),
            ('الكمية', '', 'مثل 1000'), ('الوحدة', 'طن', ''),
            ('سعر الوحدة بالدولار', '', 'مثل 369'), ('النقل والكمرك بالدولار للوحدة', '', 'مثل 100'),
            ('سعر الدولار', 1520, 'السعر الرسمي'), ('الضريبة %', 2.7, ''),
            ('قيمة العقد', '', 'بالدينار'), ('الدفعات', '', 'مثل 300+300+400 (فارغ = دفعة وحدة)'),
            ('نسب الدفع %', '', 'مثل 30+30+40 (فارغ = حسب الكمية)'),
        ], [('كلف إضافية', ['البند', 'المبلغ بالدينار'], [])]),
        'طلب جدول كميات.xlsx': ([
            ('النوع', 'جدول كميات', 'لا تغيّره'), ('الشركة', 'أقصى الفرات', ''),
            ('العنوان', 'جدول الكميات المسعّر', ''), ('الجهة', '', ''), ('رقم المناقصة', '', ''),
            ('السعر التخميني', '', 'للمقارنة (اختياري)'), ('الضريبة %', 2.7, ''),
        ], [('الفقرات', items_head, [['جدول 1', 1, 'وصف الفقرة كما بالوثيقة', 'متر', 100, 5000]])]),
        'طلب القسم الرابع.xlsx': ([
            ('النوع', 'قسم رابع', 'لا تغيّره'), ('الشركة', 'أقصى الفرات', ''),
            ('رقم المناقصة', '', 'مثل 1/2026'), ('رقم كتاب الدعوة', '', 'فارغ = نفس رقم المناقصة'),
            ('صاحب العمل', '', 'اسم وعنوان الجهة'), ('اسم المشروع', '', 'كما بالإعلان'),
            ('نفاذ العطاء (يوم)', '', 'من ورقة البيانات'), ('التاريخ', '', 'فارغ = يتكتب باليد'),
            ('ملف النموذج', '', 'فارغ = قوالب\\الجزء الرابع - مقاولات.docx'),
        ], [('الفقرات', items_head, [['جدول 1', 1, 'وصف الفقرة كما بالوثيقة', 'متر', 100, 5000]])]),
    }
    for name, (kv, sheets) in specs.items():
        p = os.path.join(d, name)
        if not os.path.exists(p):
            _template(p, kv, sheets)
            made.append(p)
    return {'ok': True, 'created': made, 'dir': d}


def main(argv=None):
    ap = argparse.ArgumentParser(description='أدوات مكتب أقصى الفرات')
    sub = ap.add_subparsers(dest='cmd', required=True)
    p = sub.add_parser('run')
    p.add_argument('job')
    p.add_argument('--data', default=os.environ.get('AQSA_FACTORY_DATA', ''))
    p.add_argument('--out', default='')
    p = sub.add_parser('init')
    p.add_argument('dir')
    a = ap.parse_args(argv)
    try:
        res = run(a.job, a.data, a.out or None) if a.cmd == 'run' else init(a.dir)
    except ToolError as e:
        res = {'ok': False, 'errors': [str(e)]}
    except Exception as e:
        import traceback
        traceback.print_exc()
        res = {'ok': False, 'errors': ['%s: %s' % (type(e).__name__, e)]}
    print(json.dumps(res, ensure_ascii=False, default=str))
    return 0 if res.get('ok') or res.get('not_tool') else 1


if __name__ == '__main__':
    sys.exit(main())
