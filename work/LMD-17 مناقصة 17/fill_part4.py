"""يعبّي نموذج القسم الرابع مال كهرباء الوسط (LMD-17/2026) لشركة أقصى الفرات.

النموذج نفسه بنصه وترتيبه: نبدّل الأقواس [..] بالقيم، نعبّي جدول الأسعار ونشيل صفوفه الفارغة،
ونشيل صورة ختم الجهة من الهيدر. التاريخ يبقى فارغ (يكتبه حارث) والسنة 2026 مطبوعة.
"""
import copy
import re
import sys

import docx
from docx.oxml.ns import qn

sys.path.insert(0, '/home/user/Aqsaalfurat/bot/laptop/factory')
sys.path.insert(0, __import__('os').path.dirname(__import__('os').path.abspath(__file__)))
from tafqit import tafqit, money  # noqa: E402
from prices import rows, ESTIMATE, MARKUP  # noqa: E402

SRC, OUT = sys.argv[1], sys.argv[2]

LEGAL = ('شركة أقصى الفرات للمقاولات والتجارة العامة وتجهيز وتنصيب الطاقة المتجددة '
         'وخدمات التنظيف الموقعي والنقل العام محدودة المسؤولية')
MANAGER = 'حسين حمود عبد'
NUMBER = 'DI/LMD-17/2026'
BUYER = 'وزارة الكهرباء / الشركة العامة لتوزيع كهرباء الوسط / قسم الشؤون التجارية – بغداد / المنصور'
DATE = '  /  /2026'
PLACE = 'المخازن المركزية في قضاء الفلوجة'
DELIVERY = 'خلال (60) يوماً من تاريخ توقيع العقد'
SECURITY = 132_597_375
GOODS = ('تجهيز معدات ربط المنيوم-المنيوم والمنيوم-نحاس، وثمبل نهاية نحاسي 150 و95 ملم²، '
         'ومعدات ربط MK، وكف محولة 400KVA، والمنت فيوز 40 و20 و15 امبير، بالكميات المحددة '
         'بجدول المتطلبات، واصلة إلى ' + PLACE + ' ' + DELIVERY)

ITEMS, TOTAL = rows()


def set_text(par, text):
    """يحط النص بأول run (يحافظ على تنسيقه) ويفرّغ الباقي."""
    runs = par.runs
    if not runs:
        par.add_run(text)
        return
    runs[0].text = text
    for r in runs[1:]:
        r.text = ''


def loose(old):
    """نمط يتجاهل المسافات ويقبل «،» أو «,» (نسخ النموذج تختلف بالمسافات)."""
    out = []
    for ch in old:
        if ch.isspace():
            continue
        if ch in ',،':
            out.append('[,،]')
        elif ch in 'اأإ':
            out.append('[اأإ]')
        else:
            out.append(re.escape(ch))
    return r'\s*'.join(out)


def replace_in(par, pairs):
    full = par.text
    new = full
    for old, val in pairs:
        new = re.sub(loose(old), lambda m: val, new)
    if new != full:
        set_text(par, new)
        return True
    return False


def all_pars(d):
    for p in d.paragraphs:
        yield p
    for t in d.tables:
        for row in t.rows:
            for c in row.cells:
                for p in c.paragraphs:
                    yield p


d = docx.Document(SRC)

# 1) صورة ختم الجهة من الهيدرات
for s in d.sections:
    for h in (s.header, s.first_page_header, s.even_page_header):
        for drawing in h._element.xpath('.//w:drawing | .//w:pict'):
            drawing.getparent().remove(drawing)

# 2) الأقواس العامة (التاريخ، رقم العطاء، الأسماء)
words_total = tafqit(TOTAL)
common = [
    ('[أدخل تاريخ تسليم العطاء (اليوم/ الشهر/ السنة)]', DATE),
    ('[أدخل تاريخ تسليم العطاء (اليوم/ الشهر/ السنة]', DATE),
    ('[أدخل رقم العطاء]', NUMBER),
    ('صفحة ________ من _________ صفحة', 'صفحة 1 من 1 صفحة'),
    ('[أدخل رقم الدعوة]', 'المناقصة العامة المرقمة ' + NUMBER),
    ('[أدخل رقم التعريف إذا كان هذا عطاءً بديلاً]', 'لا يوجد – ليس عطاءً بديلاً'),
    ('[أدخل اسم المشتري الكامل]', 'الشركة العامة لتوزيع كهرباء الوسط'),
    ('[أدخل رقم وتاريخ إصدار كل ملحق]', 'لا توجد ملاحق'),
    ('[أدخل وصفاً ملخصاً للسلع والخدمات ذات العلاقة]', GOODS),
    ('[أدخل السعر الإجمالي بالأحرف والأرقام]', money(TOTAL) + ' (' + words_total + ')'),
    ('[حدد بالتفصيل كل حسم مقدم وعلى أي بند سيطبق بالتحديد من البنود الواردة في جدول الطلبات]',
     'لا توجد حسومات'),
    ('[حدد بالتفصيل المنهجية التي ستستخدم في تطبيق الحسومات]', 'لا يوجد'),
    ('(ادخل جنسية مقدم العطاء و كذلك جنسية جميع الاطراف الداخلين في العرض، إذا كان مقدم العطاء مشروعاً مشتركاً)',
     '(عراقية – شركة منفردة ولا يوجد مقاولون ثانويون)'),
    ('[أدخل الأسماء الكاملة لكل مستلم، عنوانه الكامل، وسبب الصرف والمبلغ والعملة]', 'لا يوجد'),
    ('[أدخل توقيع وصفة الشخص المذكور]', MANAGER),
    ('[أدخل الصفة الرسمية للموقع على نموذج التسليم]', 'المدير المفوض'),
    ('[أدخل الاسم الكامل للشخص الذي سيوقع على نموذج تسليم العطاء]', MANAGER),
    ('[أدخل اسم مقدم العطاء كاملا]', LEGAL),
    ('[توقيع الشخص الذي يوقع على العطاء]', MANAGER + ' – المدير المفوض'),
    ('[أدخل التاريخ]', DATE),
    ('[أدخل تاريخ التوقيع]', ''),
    # ضمان العطاء: المصرف يعبّي اسمه ورقمه وتوقيعه
    ('[أدخل اسم وعنوان المشتري]', BUYER),
    ('[أدخل اسم مقدم العطاء]', LEGAL),
    ('[أدخل اسم العقد]', 'المناقصة العامة ' + NUMBER + ' تجهيز معدات ربط + ثمبل نهاية نحاسي + المنت فيوز + كف محولة 400KVA'),
    ('[أدخل المبلغ بالأرقام]', money(SECURITY)),
    ('[أدخل المبلغ بالكلمات]', '(' + tafqit(SECURITY) + ')'),
]
for p in all_pars(d):
    replace_in(p, common)

# نموذج معلومات مقدم العطاء والمشروع المشترك (جدولين بعمود واحد)
info = [
    ('[أدخل اسم المقدم]', LEGAL),
    ('[أدخل الاسم القانوني لكل شريك في المشروع المشترك]', 'لا يوجد شريك – شركة منفردة'),
    ('[أدخل اسم الدولة]', 'العراق – بغداد'),
    ('[أدخل سنة التسجيل]', '2026'),
    ('[أدخل العنوان]', 'العراق – بغداد'),
    ('[أدخل أسم الممثل المخول]', MANAGER),
    ('[أدخل عنوان الممثل المخول]', 'كركوك'),
    ('[أدخل رقم هاتف وفاكس الممثل المخول]', '07716428069'),
    ('[أدخل البريد الإلكتروني للممثل المخول]', 'companyaqsaalfurat@gmail.com'),
    ('[ضع إشارة بجانب الوثائق الأصلية المرفقة]', 'مرفق: شهادة تأسيس وعقد تأسيس الشركة'),
]
jv = [
    ('[أدخل اسم المقدم]', 'لا يوجد – شركة منفردة'),
    ('[أدخل الاسم القانوني لكل شريك في المشروع]', 'لا يوجد مشروع مشترك'),
    ('[أدخل اسم الدولة]', 'لا يوجد'),
    ('[أدخل سنة التسجيل]', 'لا يوجد'),
    ('[أدخل العنوان]', 'لا يوجد'),
    ('[أدخل اسم الممثل المخول للمشروع المشترك]', 'لا يوجد'),
    ('[أدخل عنوان الممثل المخول للمشروع المشترك]', 'لا يوجد'),
    ('[أدخل رقم هاتف وفاكس الممثل المخول للمشروع المشترك]', 'لا يوجد'),
    ('[أدخل البريد الإلكتروني للممثل المخول للمشروع المشترك]', 'لا يوجد'),
    ('[ضع إشارة بجانب الوثائق الأصلية المرفقة]', 'لا ينطبق'),
]
for t, pairs in ((d.tables[0], info), (d.tables[1], jv)):
    for row in t.rows:
        for c in row.cells:
            for p in c.paragraphs:
                replace_in(p, pairs)

# جدول الرسوم والعمولات: «لا يوجد» بأول صف فارغ، ونشيل الباقي
fees = d.tables[2]
first = fees.rows[1]
for c in first.cells:
    if not c.text.strip():
        set_text(c.paragraphs[0], 'لا يوجد')
for row in list(fees.rows[2:]):
    row._tr.getparent().remove(row._tr)


def fill_cell(cell, text):
    set_text(cell.paragraphs[0], text)
    for p in cell.paragraphs[1:]:
        set_text(p, '')


def unique_cells(row):
    seen, out = set(), []
    for c in row.cells:
        if id(c._tc) not in seen:
            seen.add(id(c._tc))
            out.append(c)
    return out


# 3) جدول الأسعار: الأعمدة مخزنة من اليسار: 0 بلد المنشأ، 1 الإجمالي، 2 سعر الوحدة، 3 الكمية، 4 التسليم، 5 الوصف، 6 الرقم
price = d.tables[3]
for c in unique_cells(price.rows[0]):
    for p in c.paragraphs:
        replace_in(p, [('التاريخ: _______________', 'التاريخ: ' + DATE),
                       ('رقم العطاء التنافسي: __________', 'رقم العطاء التنافسي: ' + NUMBER),
                       ('الرقم البديل: _________________', 'الرقم البديل: لا يوجد'),
                       ('رقم الصفحة ________ من _________', 'رقم الصفحة 1 من 1')])
body = price.rows[3:11]          # صف الأقواس + الصفوف الفارغة (8 صفوف)
total_row = price.rows[11]
template = copy.deepcopy(body[-1]._tr)
while len(body) < len(ITEMS):    # نحتاج 9 صفوف
    new = copy.deepcopy(template)
    total_row._tr.addprevious(new)
    body = price.rows[3:3 + len(body) + 1]
    total_row = price.rows[-1]
for row, it in zip(body, ITEMS):
    cells = row.cells
    fill_cell(cells[0], '.........')
    fill_cell(cells[1], money(it['total']))
    fill_cell(cells[2], money(it['price']))
    fill_cell(cells[3], money(it['qty']) + ' ' + it['unit'])
    fill_cell(cells[4], '60 يوماً')
    fill_cell(cells[5], it['name'])
    fill_cell(cells[6], str(it['no']))
for row in list(price.rows[3 + len(ITEMS):-1]):
    row._tr.getparent().remove(row._tr)
tot = unique_cells(price.rows[-1])
fill_cell(tot[0], money(TOTAL))
for c in tot[1:]:
    if 'السعر الإجمالي' in c.text:
        fill_cell(c, 'السعر الإجمالي: السلع (فقط ' + words_total + ')')
# صف الأقواس الأصلي كان غامق؛ كل صفوف البنود بنفس الشكل
for row in body:
    for c in row.cells:
        for p in c.paragraphs:
            for r in p.runs:
                r.bold = False
                rpr = r._r.rPr
                if rpr is not None:
                    for tag in ('w:sz', 'w:szCs', 'w:b', 'w:bCs'):
                        for el in rpr.findall(qn(tag)):
                            rpr.remove(el)

# 4) جدول الخدمات: صف واحد «لا توجد خدمات منفصلة»
serv = d.tables[4]
for c in unique_cells(serv.rows[0]):
    for p in c.paragraphs:
        replace_in(p, [('التاريخ: _______________', 'التاريخ: ' + DATE),
                       ('رقم العطاء التنافسي الوطني: __________', 'رقم العطاء التنافسي الوطني: ' + NUMBER),
                       ('الرقم البديل: _________________', 'الرقم البديل: لا يوجد'),
                       ('رقم الصفحة ________ من _________', 'رقم الصفحة 1 من 1')])
r = serv.rows[3].cells
for i, txt in enumerate(['لا يوجد', 'لا يوجد', 'لا يوجد', PLACE, '—',
                         'لا توجد خدمات مسعرة منفصلة – أسعار السلع شاملة النقل والتفريغ في ' + PLACE, '1']):
    fill_cell(r[i], txt)
for row in list(serv.rows[4:-1]):
    row._tr.getparent().remove(row._tr)
st = unique_cells(serv.rows[-1])
for c in st:
    if 'السعر الإجمالي' in c.text:
        fill_cell(c, 'السعر الإجمالي: الخدمات المرافقة – لا يوجد')
        break

# 5) تخويل الجهة المصنعة: نعبّي جهتنا، وحقول المصنع تبقى له
manuf = [
    ('(ادخل التاريخ يوم، شهر، سنة لمعد تقديم العطاء)', '( ' + DATE + ' )'),
    ('(ادخل رقم المناقصة)', '( ' + NUMBER + ' )'),
    ('(ادخل رقم الدعوة المباشرة)', '( ' + NUMBER + ' )'),
    ('(ادخل رقم التعريف إذا كان هذا العطاء لشخص بديل)', '( لا يوجد )'),
    ('(ادخل اسم المشتري)', '( ' + BUYER + ' )'),
    ('(ادخل اسم المصنع بالكامل)', '( اسم المصنع – يملأ من قبل الجهة المصنعة )'),
    ('(ادخل نوع المادة المصنعة)', '(معدات الربط والثمبل والمنت فيوز وملحقات المحولات)'),
    ('(ادخل العنوان الكامل لمعامل الجهة المصنعة)', '( عنوان المصنع – يملأ من قبل الجهة المصنعة )'),
    ('(ادخل اسم مقدم العطاء الكامل)', '( ' + LEGAL + ' )'),
    ('(ادخل اسم السلعة مع وصف مختصر لها)', '( معدات ربط المنيوم-المنيوم والمنيوم-نحاس وMK، وثمبل نهاية نحاسي 150 و95 ملم²، '
                                              'وكف محولة 400KVA، والمنت فيوز 40 و20 و15 امبير )'),
    ('(ادخل توقيع الاشخاص المخولين الممثلين للجهة المصنعة)', '( توقيع المخول عن الجهة المصنعة )'),
    ('(اسماء المخولين الممثلين للجهة المصنعة)', '( اسم المخول عن الجهة المصنعة )'),
    ('(ادخل المنصب)', '( المدير العام للجهة المصنعة )'),
    ('(ادخل الاسم الكامل لمقدم العقد)', '( ' + LEGAL + ' )'),
    ('(ادخل التوقيع)', '( ' + MANAGER + ' – المدير المفوض )'),
    ('(اليوم، الشهر، السنة)', '( ' + DATE + ' )'),
]
for p in all_pars(d):
    replace_in(p, manuf)

# الفقرات الفارغة المتتالية (تدفع الجداول لصفحة جديدة): نخلي وحدة بس، ونشيل الفارغة قبل فاصل القسم
def is_empty(p):
    pPr = p._p.pPr
    if pPr is not None and pPr.find(qn('w:sectPr')) is not None:
        return False
    if p._p.xpath('.//w:drawing | .//w:pict | .//w:br[@w:type="page"]'):
        return False
    return not p.text.strip()


def has_sect(p):
    return p._p.pPr is not None and p._p.pPr.find(qn('w:sectPr')) is not None


pars = d.paragraphs
for i, p in enumerate(pars):
    nxt = pars[i + 1] if i + 1 < len(pars) else None
    prev = pars[i - 1] if i > 0 else None
    if is_empty(p) and ((prev is not None and is_empty(prev) and prev._p.getparent() is not None)
                        or (nxt is not None and has_sect(nxt))):
        p._p.getparent().remove(p._p)

# الجداول العائمة (tblpPr) تخربط الصفحات لما تطول: نخليها جداول عادية بمكانها
for t in d.tables:
    pp = t._tbl.tblPr.find(qn('w:tblpPr'))
    if pp is not None:
        t._tbl.tblPr.remove(pp)

# جداول الأسعار بالنموذج أعرض من الصفحة (22 سم): هوامش 1.5 سم ونصغّر الجدولين على عرض النص
from docx.shared import Cm  # noqa: E402
for sec in d.sections:
    sec.left_margin = sec.right_margin = Cm(1.5)
TEXT_W = int((d.sections[0].page_width - Cm(3)) / 635)   # twips
for ti, t in ((3, d.tables[3]), (4, d.tables[4])):
    tbl = t._tbl
    w = tbl.tblPr.find(qn('w:tblW'))
    k = TEXT_W / int(w.get(qn('w:w')))
    w.set(qn('w:w'), str(TEXT_W))
    for g in tbl.tblGrid.findall(qn('w:gridCol')):
        g.set(qn('w:w'), str(int(int(g.get(qn('w:w'))) * k)))
    for tcw in tbl.iter(qn('w:tcW')):
        if tcw.get(qn('w:type')) == 'dxa':
            tcw.set(qn('w:w'), str(int(int(tcw.get(qn('w:w'))) * k)))
    if ti == 3:
        # عمود الإجمالي يحتاج مكان لـ 1,099,332,000؛ ناخذه من الوصف
        cols = tbl.tblGrid.findall(qn('w:gridCol'))
        new = [1000, 2000, 1400, 1650, 1000, 0, 750]
        new[5] = TEXT_W - sum(new)
        for g, v in zip(cols, new):
            g.set(qn('w:w'), str(v))
        for tr in tbl.findall(qn('w:tr')):
            i = 0
            for tc in tr.findall(qn('w:tc')):
                pr = tc.tcPr
                span = pr.find(qn('w:gridSpan')) if pr is not None else None
                n = int(span.get(qn('w:val'))) if span is not None else 1
                tcw = pr.find(qn('w:tcW')) if pr is not None else None
                if tcw is not None:
                    tcw.set(qn('w:w'), str(sum(new[i:i + n])))
                    tcw.set(qn('w:type'), 'dxa')
                i += n
    ind = tbl.tblPr.find(qn('w:tblInd'))
    if ind is not None:
        tbl.tblPr.remove(ind)

d.save(OUT)

# فحص: ماكو أقواس «أدخل» باقية إلا اللي للمصرف
left = [p.text for p in all_pars(docx.Document(OUT)) if 'أدخل' in p.text or 'ادخل' in p.text]
print('باقي (للمصرف/المصنع):')
for t in left:
    print('  •', t[:110])
print('المجموع', money(TOTAL), '(+%.2f%% على التخميني)' % ((TOTAL / ESTIMATE - 1) * 100))
