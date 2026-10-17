import sys
sys.path.insert(0, '.'); sys.path.insert(0, '/home/user/Aqsaalfurat/bot/laptop/factory')
import docx
from docx.shared import Pt, RGBColor, Cm
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml.ns import qn
from docx.oxml import OxmlElement
import cost as C
from tafqit import tafqit
f = lambda v: format(round(v), ',')
d = docx.Document('قالب.docx')
for p in list(d.paragraphs):
    p._element.getparent().remove(p._element)
FONT = 'Times New Roman'

def run(p, text, size, bold, color=None):
    r = p.add_run(text); r.bold = bold; r.font.size = Pt(size); r.font.name = FONT
    rp = r._element.get_or_add_rPr(); rp.rFonts.set(qn('w:cs'), FONT); rp.append(OxmlElement('w:rtl'))
    sz = OxmlElement('w:szCs'); sz.set(qn('w:val'), str(size * 2)); rp.append(sz)
    if bold: rp.append(OxmlElement('w:bCs'))
    if color: r.font.color.rgb = RGBColor.from_string(color)

def para(text, size=14, bold=True, align='right', color=None, after=4):
    p = d.add_paragraph(); p._p.get_or_add_pPr().append(OxmlElement('w:bidi'))
    p.alignment = {'right': WD_ALIGN_PARAGRAPH.RIGHT, 'center': WD_ALIGN_PARAGRAPH.CENTER}[align]
    p.paragraph_format.space_after = Pt(after); p.paragraph_format.space_before = Pt(0)
    run(p, text, size, bold, color)

def table(rows, widths, totals=(), size=13):
    t = d.add_table(rows=len(rows), cols=len(rows[0])); t.style = 'Table Grid'
    t._tbl.tblPr.append(OxmlElement('w:bidiVisual'))
    for i, row in enumerate(rows):
        for j, val in enumerate(row):
            c = t.cell(i, j); c.width = Cm(widths[j])
            p = c.paragraphs[0]; p._p.get_or_add_pPr().append(OxmlElement('w:bidi'))
            p.alignment = WD_ALIGN_PARAGRAPH.CENTER if j else WD_ALIGN_PARAGRAPH.RIGHT
            p.paragraph_format.space_after = Pt(1)
            head = i == 0
            run(p, str(val), size, head or i in totals, 'FFFFFF' if head else None)
            if head or i in totals:
                s = OxmlElement('w:shd'); s.set(qn('w:val'), 'clear'); s.set(qn('w:fill'), '1F3864' if head else 'FFF2CC')
                c._tc.get_or_add_tcPr().append(s)
    sp = d.add_paragraph(); sp.paragraph_format.space_after = Pt(0)

para('كلفة وأرباح مشروع تجهيز هيدروكسيد الألمنيوم', 17, align='center', color='1F3864', after=2)
para('1000 طن – المشراق – المجهز: Eti Alüminyum A.Ş. (تركيا)', 13, align='center', after=8)

table([
    ['الفقرة', 'الحساب', 'المبلغ (دينار)'],
    ['قيمة العقد', '', f(C.CONTRACT)],
    ['شراء المادة', '1000 طن × 369 دولار × 1,320', f(C.mat)],
    ['النقل والكمرك', '1000 طن × 100 دولار × 1,320', f(C.freight)],
    ['الضريبة', '2.7% من قيمة العقد', f(C.tax)],
    ['كلفة المشروع الكلية', '', f(C.total)],
    ['الربح المتوقع', 'قيمة العقد − الكلفة', f(C.profit)],
    ['نسبة الربح', '', '%.1f%%' % (C.profit / C.CONTRACT * 100)],
], [4.5, 7, 5.5], totals=(5, 6))
para('الربح كتابةً: ' + tafqit(round(C.profit)), 13, after=8)

para('التجهيز على ثلاث دفعات', 15, color='1F3864')
rows = [['الدفعة', 'الكمية (طن)', 'الكلفة', 'المستحق من العقد', 'الربح']]
for i, (tn, c, pay, pr) in enumerate(C.batches, 1):
    rows.append(['الدفعة %s' % ['الأولى', 'الثانية', 'الثالثة'][i - 1], f(tn), f(c), f(pay), f(pr)])
rows.append(['المجموع', f(C.TONS), f(C.total), f(C.CONTRACT), f(C.profit)])
table(rows, [3, 2.5, 3.8, 4.5, 3.2], totals=(4,), size=12)
para('سعر الصرف: 1,320 دينار للدولار (سعر المنصة).', 12, bold=False)
d.save(sys.argv[1])
