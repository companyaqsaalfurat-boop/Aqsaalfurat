"""كتاب أقصى الفرات لحالها على الفورمة الرسمية (النموذج المعتمد من حارث، 2026-11-23).

النموذج: `data/letterheads/aqsa_form.docx` (فورم اقصى الفرات: الترويسة العربية/الإنكليزية واللوغو
والعلامة المائية والتذييل، والإيميل info@aqsaalfurat.com). التنسيق مأخوذ من كتاب وزارة العدل (245):
- العدد فوق التاريخ، غامقين 14، يسار، و«العدد» فوق كلمة «التاريخ» بالضبط.
- «الى / ...» يمين 18 عادي، و«م/ ...» بالنص 18 عادي.
- «تحية طيبة...» غامق 16 داخلة شوية من اليمين، والنص 16 عادي مضبوط على الجهتين.
  المهم بس غامق: اكتبه بين **...** (مثل اسم المخوَّل أو الأرقام).
- الختام بالنص، وفراغ للختم، و«المدير المفوض / حسين حمود عبد» يسار وتحت بعض بالضبط.
- الكتاب صفحة وحدة: إذا LibreOffice موجود، يصغّر فراغ الختم والمسافات لحاله لحد ما يصير صفحة وحدة.

الاستعمال:
    python aqsa_letter.py letter.json --out <مجلد> [--pdf]
letter.json:
    {"file": "اسم الملف.docx", "to": "الى / ...", "subject": "م/ ...",
     "paragraphs": ["نص فيه **غامق**", "..."],
     "closing": "مع التقدير والاحترام ...", "number": "", "date": "    /    / 2026",
     "sign": true}   # sign: يحط الختم والتوقيع المعتمدين
أمثلة: examples/aqsa_letter_*.json
"""
import argparse
import json
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

import docx
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml.ns import qn
from docx.shared import Inches, Pt

HERE = Path(__file__).resolve().parent
FORM = HERE / 'data' / 'letterheads' / 'aqsa_form.docx'
FONT = 'Simplified Arabic'
# الفقرات اتجاهها يمين لليسار (bidi)، فبالـ Word: LEFT يطلع يمين وRIGHT يطلع يسار،
# وw:left (left_indent) هو فراغ الجهة اليمنى وw:right هو فراغ الجهة اليسرى.
RIGHT, LEFT = WD_ALIGN_PARAGRAPH.LEFT, WD_ALIGN_PARAGRAPH.RIGHT
CENTER, JUSTIFY = WD_ALIGN_PARAGRAPH.CENTER, WD_ALIGN_PARAGRAPH.JUSTIFY
BOLD_RE = re.compile(r'\*\*(.+?)\*\*')
SIGNER = ('المدير المفوض', 'حسين حمود عبد')
# الختم والتوقيع المعتمدين (حارث، 2026-12-15): بالإعداد "sign": true
SIGNATURE = HERE / 'data' / 'letterheads' / 'aqsa_signature.png'
STAMP = HERE / 'data' / 'letterheads' / 'aqsa_stamp.png'
# من الأوسع للأضيق: (فراغ الختم، فراغ بعد التاريخ، فراغ بعد الجهة/الموضوع، تباعد أسطر النص)
LAYOUTS = ((115, 40, 16, 1.25), (90, 30, 12, 1.2), (60, 24, 8, 1.15), (40, 18, 6, 1.1), (24, 12, 4, 1.0))
DATE_BLOCK_INDENT = 354   # «العدد» و«التاريخ» يبدن من نفس المكان، والتاريخ ينتهي على حافة التوقيع
SIGN_BLOCK_INDENT = 320   # التوقيع بمربع يسار والسطرين بالنص داخله


def _parts(text):
    out, at = [], 0
    for m in BOLD_RE.finditer(text):
        if m.start() > at:
            out.append((text[at:m.start()], False))
        out.append((m.group(1), True))
        at = m.end()
    if at < len(text):
        out.append((text[at:], False))
    return out


def _para(d, parts, size, align, after=0, before=0, spacing=1.15, right_ind=None):
    p = d.add_paragraph()
    p.alignment = align
    pf = p.paragraph_format
    pf.space_after, pf.space_before, pf.line_spacing = Pt(after), Pt(before), spacing
    if right_ind is not None:
        pf.left_indent = Pt(right_ind)
    pPr = p._p.get_or_add_pPr()
    pPr.insert(0, pPr.makeelement(qn('w:bidi'), {}))   # bidi لازم أول عنصر حتى الـ Word يقراه
    for text, bold in parts:
        r = p.add_run(text)
        r.bold = bold
        r.font.size = Pt(size)
        r.font.name = FONT
        rPr = r._r.get_or_add_rPr()
        rf = rPr.find(qn('w:rFonts'))
        for a in ('w:ascii', 'w:hAnsi', 'w:cs'):
            rf.set(qn(a), FONT)
        rPr.append(rPr.makeelement(qn('w:rtl'), {}))
        rPr.append(rPr.makeelement(qn('w:szCs'), {qn('w:val'): str(size * 2)}))
        if bold:
            rPr.append(rPr.makeelement(qn('w:bCs'), {}))
    return p


def _float(p, image, width, x, y):
    """صورة عائمة ورا النص (behindDoc)؛ x من يسار العمود وy من أول الفقرة (سالب = فوك)."""
    run = p.add_run()
    run.add_picture(str(image), width=width)
    inline = run._r.find('.//' + qn('wp:inline'))
    cx, cy = inline.find(qn('wp:extent')).get('cx'), inline.find(qn('wp:extent')).get('cy')
    from docx.oxml import parse_xml
    anchor = parse_xml(
        '<wp:anchor xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" '
        'distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="251659264" '
        'behindDoc="1" locked="0" layoutInCell="1" allowOverlap="1">'
        '<wp:simplePos x="0" y="0"/>'
        f'<wp:positionH relativeFrom="column"><wp:posOffset>{int(x)}</wp:posOffset></wp:positionH>'
        f'<wp:positionV relativeFrom="paragraph"><wp:posOffset>{int(y)}</wp:posOffset></wp:positionV>'
        f'<wp:extent cx="{cx}" cy="{cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:wrapNone/>'
        '</wp:anchor>')
    for tag in ('wp:docPr', 'wp:cNvGraphicFramePr'):
        el = inline.find(qn(tag))
        if el is not None:
            anchor.append(el)
    anchor.append(inline.find(qn('a:graphic')))
    inline.getparent().replace(inline, anchor)


def build(cfg, out_path, layout=LAYOUTS[0]):
    stamp, after_date, after_head, spacing = layout
    d = docx.Document(str(FORM))
    body = d.element.body
    for el in list(body):
        if el.tag != qn('w:sectPr'):
            body.remove(el)
    number = cfg.get('number', '')
    date = cfg.get('date', '    /    / 2026')
    # تاريخ مكتوب كامل أطول من «/ / 2026»، فنوسّع المربع حتى ما ينكسر لسطرين
    date_ind = DATE_BLOCK_INDENT - (40 if re.search(r'\d+\s*/\s*\d+\s*/', date) else 0)
    _para(d, [(f'العدد: {number}'.rstrip() if number else 'العدد:', True)], 14, RIGHT,
          spacing=1.0, right_ind=date_ind)
    _para(d, [(f'التاريخ: {date}', True)], 14, RIGHT, after=after_date, spacing=1.0,
          right_ind=date_ind)
    _para(d, _parts(cfg['to']), 18, RIGHT, after=after_head)
    _para(d, _parts(cfg['subject']), 18, CENTER, after=after_head)
    _para(d, [(cfg.get('greeting', 'تحية طيبة...'), True)], 16, RIGHT, right_ind=22)
    for t in cfg['paragraphs']:
        _para(d, _parts(t), 16, JUSTIFY, after=6, spacing=spacing)
    signed = cfg.get('sign', False)
    _para(d, _parts(cfg.get('closing', 'مع التقدير والاحترام ...')), 16, CENTER, before=12, after=stamp)
    for i, t in enumerate(cfg.get('signer', SIGNER)):
        p = _para(d, [(t, False)], 16, CENTER, spacing=1.0, right_ind=SIGN_BLOCK_INDENT)
        if signed and i == 0:
            # عائمين ورا النص حتى ما ياخذون مكان: التوقيع فوك الاسم، والختم يمينه لازگ بيه شوية
            _float(p, SIGNATURE, Inches(1.35), x=Inches(0.45), y=-Inches(0.40))
            _float(p, STAMP, Inches(1.05), x=Inches(1.95), y=-Inches(0.45))
    out_path = Path(out_path)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    d.save(str(out_path))
    return out_path


def _pages(docx_path):
    """عدد صفحات الكتاب بنفس معاينة preview_pdf.py (None إذا LibreOffice ما موجود)."""
    if not (shutil.which('soffice') or shutil.which('libreoffice')):
        return None
    sys.path.insert(0, str(HERE))
    from preview_pdf import preview
    with tempfile.TemporaryDirectory() as tmp:
        try:
            pdf = preview(docx_path, tmp)
            info = subprocess.run(['pdfinfo', str(pdf)], capture_output=True, text=True).stdout
        except (SystemExit, OSError, subprocess.SubprocessError):
            return None
        m = re.search(r'Pages:\s+(\d+)', info)
        return int(m.group(1)) if m else None


def build_fit(cfg, out_path):
    """يبني الكتاب بأوسع تنسيق يطلع صفحة وحدة."""
    for layout in LAYOUTS:
        build(cfg, out_path, layout)
        n = _pages(out_path)
        if n is None or n == 1:
            return out_path, n
    print('⚠ الكتاب أطول من صفحة حتى بأضيق تنسيق؛ قصّر النص.', file=sys.stderr)
    return out_path, n


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('config')
    ap.add_argument('--out', required=True)
    ap.add_argument('--pdf', action='store_true', help='معاينة PDF بـ preview_pdf.py')
    a = ap.parse_args()
    cfg = json.loads(Path(a.config).read_text(encoding='utf-8'))
    out = Path(a.out) / cfg['file']
    path, pages = build_fit(cfg, out)
    print(path, f'(صفحات: {pages})' if pages else '')
    if a.pdf:
        subprocess.run([sys.executable, str(HERE / 'preview_pdf.py'), str(path)], check=False)


if __name__ == '__main__':
    main()
