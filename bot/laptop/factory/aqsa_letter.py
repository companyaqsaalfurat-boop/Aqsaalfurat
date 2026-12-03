"""كتاب أقصى الفرات لحالها على الفورمة الرسمية (النموذج المعتمد من حارث، 2026-11-23).

النموذج: `data/letterheads/aqsa_form.docx` (فورم اقصى الفرات: الترويسة العربية/الإنكليزية واللوغو
والعلامة المائية والتذييل، والإيميل info@aqsaalfurat.com).
الخط المعتمد (حارث، 2026-12-03، من كتاب «عدم ممانعة» للهيئة العامة للضرائب؛ يغلب تنسيق 2026-11-23):
- العدد فوق التاريخ: Times New Roman غامق 14، يسار، و«العدد» فوق كلمة «التاريخ» بالضبط.
- «الى / ...» يمين، و«م/ ...» بالنص، و«تحية طيبة :» يمين: كلها PT Bold Heading 14.
- النص: Arial غامق 16، مضبوط على الجهتين (كله غامق مثل الكتاب المعتمد).
- الختام بالنص PT Bold Heading 14، وفراغ للختم، و«المدير المفوض / حسين حمود عبد» يسار
  PT Bold Heading 14 وتحت بعض بالضبط.
- الكتاب صفحة وحدة: إذا LibreOffice موجود، يصغّر فراغ الختم والمسافات لحاله لحد ما يصير صفحة وحدة.

الاستعمال:
    python aqsa_letter.py letter.json --out <مجلد> [--pdf]
letter.json:
    {"file": "اسم الملف.docx", "to": "الى / ...", "subject": "م/ ...",
     "paragraphs": ["نص فيه **غامق**", "..."],
     "closing": "مع التقدير والاحترام ...", "number": "", "date": "    /    / 2026"}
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
from docx.shared import Pt

HERE = Path(__file__).resolve().parent
FORM = HERE / 'data' / 'letterheads' / 'aqsa_form.docx'
FONT_NUM = 'Times New Roman'     # العدد والتاريخ
FONT_HEAD = 'PT Bold Heading'    # الى، م/، التحية، الختام، التوقيع
FONT_BODY = 'Arial'              # النص (غامق)
# الفقرات اتجاهها يمين لليسار (bidi)، فبالـ Word: LEFT يطلع يمين وRIGHT يطلع يسار،
# وw:left (left_indent) هو فراغ الجهة اليمنى وw:right هو فراغ الجهة اليسرى.
RIGHT, LEFT = WD_ALIGN_PARAGRAPH.LEFT, WD_ALIGN_PARAGRAPH.RIGHT
CENTER, JUSTIFY = WD_ALIGN_PARAGRAPH.CENTER, WD_ALIGN_PARAGRAPH.JUSTIFY
BOLD_RE = re.compile(r'\*\*(.+?)\*\*')
SIGNER = ('المدير المفوض', 'حسين حمود عبد')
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


def _para(d, parts, size, align, after=0, before=0, spacing=1.15, right_ind=None, font=FONT_BODY,
          all_bold=False):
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
        bold = bold or all_bold
        r.bold = bold
        r.font.size = Pt(size)
        r.font.name = font
        rPr = r._r.get_or_add_rPr()
        rf = rPr.find(qn('w:rFonts'))
        for a in ('w:ascii', 'w:hAnsi', 'w:cs'):
            rf.set(qn(a), font)
        rPr.append(rPr.makeelement(qn('w:rtl'), {}))
        rPr.append(rPr.makeelement(qn('w:szCs'), {qn('w:val'): str(size * 2)}))
        if bold:
            rPr.append(rPr.makeelement(qn('w:bCs'), {}))
    return p


def build(cfg, out_path, layout=LAYOUTS[0]):
    stamp, after_date, after_head, spacing = layout
    d = docx.Document(str(FORM))
    body = d.element.body
    for el in list(body):
        if el.tag != qn('w:sectPr'):
            body.remove(el)
    number = cfg.get('number', '')
    date = cfg.get('date', '    /    / 2026')
    _para(d, [(f'العدد: {number}'.rstrip() if number else 'العدد:', True)], 14, RIGHT,
          spacing=1.0, right_ind=DATE_BLOCK_INDENT, font=FONT_NUM)
    _para(d, [(f'التاريخ: {date}', True)], 14, RIGHT, after=after_date, spacing=1.0,
          right_ind=DATE_BLOCK_INDENT, font=FONT_NUM)
    head = dict(font=FONT_HEAD, all_bold=True)
    _para(d, _parts(cfg['to']), 14, RIGHT, after=after_head, **head)
    _para(d, _parts(cfg['subject']), 14, CENTER, after=after_head, **head)
    _para(d, [(cfg.get('greeting', 'تحية طيبة :'), True)], 14, RIGHT, **head)
    for t in cfg['paragraphs']:
        _para(d, _parts(t), 16, JUSTIFY, after=6, spacing=spacing, font=FONT_BODY, all_bold=True)
    _para(d, _parts(cfg.get('closing', 'مع فائق الاحترام والتقدير ...')), 14, CENTER, before=12, after=stamp,
          **head)
    for t in cfg.get('signer', SIGNER):
        _para(d, [(t, True)], 14, CENTER, spacing=1.0, right_ind=SIGN_BLOCK_INDENT, **head)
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
