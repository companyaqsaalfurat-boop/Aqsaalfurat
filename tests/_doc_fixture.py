"""كتاب عيّنة بنفس شكل كتب الشركة: ترويسة بصورة، تذييل بمربع الإيميل، متن بـ runs مقسومة، جدول كميات ومجموع.

بيانات صناعية. مو من ملفات الشركة (ملفاتها بيها الحساب المصرفي).
"""
import io
import sys
from pathlib import Path

from docx import Document
from docx.shared import Pt
from lxml import etree
from PIL import Image

FACTORY = Path(__file__).resolve().parents[1] / 'bot' / 'laptop' / 'factory'
sys.path.insert(0, str(FACTORY))
from tafqit import money, tafqit  # noqa: E402

EMAIL = 'info@aqsaalfurat.com'
ITEMS = [('معدات ربط المنيوم', 1000, 1500), ('المنت فيوز 40 امبير', 200, 12500), ('ثمبل نهاية نحاسي', 50, 31000)]
TOTAL = sum(q * u for _, q, u in ITEMS)

_FRAGMENT = (
    '<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" '
    'xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape" '
    'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" '
    'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" '
    'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">'
    '<mc:Choice Requires="wps"><w:drawing><wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0" '
    'relativeHeight="1" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1">'
    '<wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="page"><wp:posOffset>720000</wp:posOffset></wp:positionH>'
    '<wp:positionV relativeFrom="page"><wp:posOffset>10000000</wp:posOffset></wp:positionV>'
    '<wp:extent cx="1560000" cy="260000"/><wp:wrapNone/><wp:docPr id="7" name="email"/><wp:cNvGraphicFramePr/>'
    '<a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape">'
    '<wps:wsp><wps:cNvSpPr txBox="1"/><wps:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1560000" cy="260000"/></a:xfrm>'
    '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></wps:spPr>'
    '<wps:txbx><w:txbxContent><w:p><w:pPr><w:jc w:val="right"/></w:pPr><w:r><w:t>' + EMAIL + '</w:t></w:r></w:p>'
    '</w:txbxContent></wps:txbx><wps:bodyPr/></wps:wsp></a:graphicData></a:graphic></wp:anchor></w:drawing>'
    '</mc:Choice></mc:AlternateContent>')


def _png():
    buf = io.BytesIO()
    Image.new('RGB', (600, 90), (16, 37, 58)).save(buf, 'PNG')
    buf.seek(0)
    return buf


def _para(doc, text, bold=False):
    p = doc.add_paragraph()
    p.paragraph_format.alignment = 3
    run = p.add_run(text)
    run.bold = bold
    run.font.size = Pt(13)
    return p


def _split_runs(p, text, cut):
    """نفس النص لكن مقسوم على runs (مثل ما يسويه Word)."""
    for r in list(p.runs):
        r._r.getparent().remove(r._r)
    a = p.add_run(text[:cut])
    b = p.add_run(text[cut:])
    b.bold = True
    return a, b


def build(path, items=ITEMS, date='25/10/2026'):
    doc = Document()
    sec = doc.sections[0]
    hp = sec.header.paragraphs[0]
    hp.add_run().add_picture(_png(), width=Pt(300))
    hp.add_run('  شركة أقصى الفرات للمقاولات العامة')
    fp = sec.footer.paragraphs[0]
    fp.add_run('كركوك - العراق   07716428069')
    fp._p.append(etree.fromstring(
        '<w:r xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"/>'))
    fp._p[-1].append(etree.fromstring(_FRAGMENT))
    total = sum(q * u for _, q, u in items)
    _para(doc, 'العدد: 233')
    _para(doc, 'التاريخ: %s' % date)
    _para(doc, 'الى / الشركة العامة لتوزيع كهرباء الوسط')
    _para(doc, 'م / عرض تجاري للدعوة المباشرة DI/LMD-17/2026')
    p = _para(doc, 'نحن شركة أقصى الفرات نقدم لكم عرضنا لتجهيز المواد المذكورة ادناه وبالسعر المبين.')
    _split_runs(p, 'نحن شركة أقصى الفرات نقدم لكم عرضنا لتجهيز المواد المذكورة ادناه وبالسعر المبين.', 22)
    t = doc.add_table(rows=len(items) + 2, cols=4)
    t.style = 'Table Grid'
    for c, h in zip(t.rows[0].cells, ('المادة', 'الكمية والوحدة', 'سعر المفرد (دينار)', 'المبلغ (دينار)')):
        c.text = h
    for r, (name, q, u) in zip(t.rows[1:], items):
        for c, v in zip(r.cells, (name, '%s عدد' % money(q), money(u), money(q * u))):
            c.text = v
    last = t.rows[-1].cells
    last[0].text = 'المجموع الكلي'
    last[3].text = money(total)
    _para(doc, 'مجموع العطاء (فقط %s). السعر بالدينار العراقي، واصل إلى المخازن المركزية.' % tafqit(total))
    _para(doc, 'مدة التجهيز 70 يوماً من تاريخ توقيع العقد، والعرض نافذ لغاية %s.' % '30/12/2026')
    _para(doc, 'المدير المفوض / حسين حمود عبد')
    doc.save(path)
    return total


if __name__ == '__main__':
    # node tests build the sample with: python3 tests/_doc_fixture.py out.docx
    print(build(sys.argv[1]))
