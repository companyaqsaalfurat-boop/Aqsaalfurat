"""كتب الشركة بالتنسيق المعتمد: الائتلاف (شمس الهمام + أقصى الفرات) بالترويسة المشتركة،
أو أقصى الفرات لحالها ("company": "aqsa" بالإعداد).

التنسيق المعتمد (حارث، 2026-11-07):
- الخط Simplified Arabic غامق.
- نص الكتاب 16، والجهة المخاطَبة والموضوع 18، والعدد والتاريخ والتواقيع 14.
- العدد فارغ بدون نقاط، والتاريخ «/ / السنة».
- الكتاب صفحة وحدة؛ إذا النص طويل ينزل حجمه (fs بالكتاب) بدل ما يروح التوقيع لصفحة ثانية.

الاستعمال:
    python joint_letters.py letters.json --out <مجلد>
letters.json: {"year": 2026, "to": "...", "letters": [{"file": "...", "subject": "...",
               "paragraphs": ["..."], "closing": "...", "fs": 16, "sign_extra": 0}]}
اختياري بكل كتاب: number (العدد)، date (مثل 27/12/2026)، compact (كتاب طويل)، وto كقائمة أسطر: الجهة تنكتب يمين مقابل العدد والتاريخ.
الفقرة اللي تبدي بـ "> " تنكتب كبند مزاح لليسار (أ، ب، أولاً، ثانياً).
sign_extra: نقاط زايدة فوك الأسماء حتى تنزل يم الخط الأخضر.
"""
import argparse
import json
import os
import re
from pathlib import Path

import docx
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm, Pt, RGBColor

HERE = Path(__file__).resolve().parent
HEADER = HERE / 'data' / 'letterheads' / 'aqsa_shams_joint.png'
FONT = 'Simplified Arabic'
BODY_PT, TITLE_PT, SMALL_PT = 16, 18, 14
GREEN = '4E8B2F'
BLUE = RGBColor(0x1F, 0x3A, 0x7A)

FOOTER = (
    ('العنوان الأول: صلاح الدين / العلم / العهد الجديد / الطريق الرئيسي',
     'العنوان الثاني: بغداد / المنصور / شارع 14 رمضان',
     'الهاتف: 07701717165 – 07801365103',
     'info@shams-alhumam.com  |  www.shamsalhumam.com'),
    ('العنوان: كركوك / ساحة الاحتفالات / عمارة المدينة المنورة',
     'العنوان الثاني: بغداد / المنصور / شارع 14 رمضان',
     'الهاتف: 07832220332 أو 07700994911',
     'البريد الإلكتروني: info@aqsaalfurat.com'),
)
SIGNATURES = (
    ('شركة شمس الهمام', 'المدير المفوض', 'قيس مالك احمد'),
    ('شركة أقصى الفرات', 'المدير المفوض', 'حسين حمود عبد'),
)
# كتاب أقصى الفرات لحالها: نفس الترتيب بترويسة أقصى وتوقيع واحد
AQSA_HEADER = HERE / 'data' / 'letterheads' / 'aqsa_letterhead.png'
SIGN_DROP_PT = 50   # فراغ للختم والتوقيع بين الختام والأسماء، والأسماء نازلة قرب خط التذييل
# المواد القانونية (المادة/للمادة/بالمادة) تطلع غامق لحالها؛ وأي نص بين **...** بالفقرة يطلع غامق.
BOLD_RE = re.compile(r'\*\*(.+?)\*\*|((?:بال|ال|لل)ماد(?:ة|تين)\s*\([^)]*\)(?:\s*و\s*\([^)]*\))?)')


def _rich(p, text, size):
    """نص عادي، والمقاطع المهمة غامق (المواد، أو اللي بين **)."""
    at = 0
    for m in BOLD_RE.finditer(text):
        if m.start() > at:
            _run(p, text[at:m.start()], size, bold=False)
        _run(p, m.group(1) or m.group(2), size, bold=True)
        at = m.end()
    if at < len(text):
        _run(p, text[at:], size, bold=False)


def _rtl(p):
    p._p.get_or_add_pPr().insert(0, OxmlElement('w:bidi'))


def _run(p, text, size, bold=True, color=None, underline=False, font=FONT):
    r = p.add_run(text)
    r.font.size = Pt(size)
    r.bold = bold
    r.underline = underline
    r.font.name = font
    rPr = r._r.get_or_add_rPr()
    fonts = rPr.find(qn('w:rFonts'))
    if fonts is None:
        fonts = OxmlElement('w:rFonts')
        rPr.insert(0, fonts)
    for a in ('w:ascii', 'w:hAnsi', 'w:cs'):
        fonts.set(qn(a), font)
    rPr.append(OxmlElement('w:rtl'))
    cs = OxmlElement('w:szCs')
    cs.set(qn('w:val'), str(int(size * 2)))
    rPr.append(cs)
    if bold:
        rPr.append(OxmlElement('w:bCs'))
    if color is not None:
        r.font.color.rgb = color
    return r


def _para(container, align, before=0, after=0, line=None):
    p = container.add_paragraph()
    _rtl(p)
    p.alignment = align
    pf = p.paragraph_format
    pf.space_before, pf.space_after = Pt(before), Pt(after)
    if line is not None:
        pf.line_spacing = line
    return p


def _cell_para(cell, align):
    p = cell.paragraphs[0]
    _rtl(p)
    p.alignment = align
    p.paragraph_format.space_before = p.paragraph_format.space_after = Pt(0)
    return p


def _table(container, cols, widths, width=None):
    t = container.add_table(1, cols, width) if width is not None else container.add_table(1, cols)
    tblPr = t._tbl.tblPr
    tblPr.append(OxmlElement('w:bidiVisual'))
    borders = OxmlElement('w:tblBorders')
    for e in ('top', 'left', 'bottom', 'right', 'insideH', 'insideV'):
        x = OxmlElement('w:' + e)
        x.set(qn('w:val'), 'nil')
        borders.append(x)
    tblPr.append(borders)
    layout = OxmlElement('w:tblLayout')
    layout.set(qn('w:type'), 'fixed')
    tblPr.append(layout)
    for gc, w in zip(t._tbl.tblGrid.findall(qn('w:gridCol')), widths):
        gc.set(qn('w:w'), str(int(w / 635)))
    for c, w in zip(t.rows[0].cells, widths):
        c.width = w
    t.alignment = WD_TABLE_ALIGNMENT.CENTER
    return t


def _letterhead(doc, company='joint'):
    s = doc.sections[0]
    s.page_width, s.page_height = Cm(21), Cm(29.7)
    s.top_margin, s.bottom_margin = Cm(3.1), Cm(2.7)
    s.left_margin = s.right_margin = Cm(1.8)
    s.header_distance, s.footer_distance = Cm(0.6), Cm(0.5)
    p = s.header.paragraphs[0]
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p.paragraph_format.space_after = Pt(0)
    p.add_run().add_picture(str(AQSA_HEADER if company == 'aqsa' else HEADER), width=Cm(17.6))
    f = s.footer
    p = f.paragraphs[0]
    p.paragraph_format.space_after = Pt(0)
    bdr = OxmlElement('w:pBdr')
    top = OxmlElement('w:top')
    for k, v in (('w:val', 'single'), ('w:sz', '12'), ('w:space', '1'), ('w:color', GREEN)):
        top.set(qn(k), v)
    bdr.append(top)
    p._p.get_or_add_pPr().append(bdr)
    footer = FOOTER[1:] if company == 'aqsa' else FOOTER
    t = _table(f, len(footer), (Cm(17.4),) if company == 'aqsa' else (Cm(8.7), Cm(8.7)), Cm(17.4))
    for c, lines in zip(t.rows[0].cells, footer):
        for i, line in enumerate(lines):
            q = _cell_para(c, WD_ALIGN_PARAGRAPH.CENTER) if i == 0 else _para(c, WD_ALIGN_PARAGRAPH.CENTER, line=1.0)
            _run(q, line, 8.5, True, BLUE)


def _fix_bidi_alignment(doc):
    """في فقرة RTL، Word يقلب right/left؛ نقلبها حتى تطلع الكتابة من اليمين."""
    roots = [doc.element.body] + [x._element for sec in doc.sections for x in (sec.header, sec.footer)]
    swap = {'right': 'left', 'left': 'right'}
    for root in roots:
        for p in root.iter(qn('w:p')):
            pPr = p.find(qn('w:pPr'))
            if pPr is None or pPr.find(qn('w:bidi')) is None:
                continue
            jc = pPr.find(qn('w:jc'))
            if jc is not None and jc.get(qn('w:val')) in swap:
                jc.set(qn('w:val'), swap[jc.get(qn('w:val'))])


def build_letter(path, to, subject, paragraphs, closing='مع الشكر والتقدير ...', year=2026, fs=BODY_PT,
                 company='joint', sign_extra=0, number='', date='', compact=False):
    # compact: كتاب طويل؛ عناوين أصغر ومسافات أضيق حتى يبقى صفحة وحدة
    title_pt, greet_pt, small_pt, gap = (15, 12, 12, 2) if compact else (TITLE_PT, BODY_PT, SMALL_PT, 6)
    head_line = Pt(21) if compact else None
    # sign_extra (نقاط): فراغ زايد فوك الأسماء حتى تنزل يم الخط الأخضر بنفس المسافة مهما چان طول النص
    # «المرفقات» (آخر فقرة) تنكتب تحت «مع الشكر والتقدير» وبخط أصغر
    paragraphs = list(paragraphs)
    attachments = paragraphs.pop() if paragraphs and paragraphs[-1].strip().startswith('المرفقات') else None
    doc = docx.Document()
    doc.styles['Normal'].font.name = FONT
    _letterhead(doc, company)
    t = _table(doc, 2, (Cm(11.4), Cm(6)))
    c = t.rows[0].cells[1]
    _run(_cell_para(c, WD_ALIGN_PARAGRAPH.RIGHT), f'العدد: {number}'.strip(), small_pt)
    _run(_para(c, WD_ALIGN_PARAGRAPH.RIGHT, line=head_line), f'التاريخ: {date}' if date else f'التاريخ:   /   / {year}', small_pt)
    if isinstance(to, str):
        _run(_para(doc, WD_ALIGN_PARAGRAPH.CENTER, before=2), to, title_pt)
    else:
        side = t.rows[0].cells[0]
        for i, text in enumerate(to):
            q = _cell_para(side, WD_ALIGN_PARAGRAPH.RIGHT) if i == 0 else _para(side, WD_ALIGN_PARAGRAPH.RIGHT, line=head_line)
            _run(q, text, title_pt if i == 0 else small_pt)
    _run(_para(doc, WD_ALIGN_PARAGRAPH.CENTER, before=4, after=2, line=head_line), 'م / ' + subject, title_pt, underline=True)
    _run(_para(doc, WD_ALIGN_PARAGRAPH.RIGHT, line=head_line), 'تحية طيبة ...', greet_pt)
    if compact:
        for cell in t.rows[0].cells:
            cell.paragraphs[0].paragraph_format.line_spacing = head_line
    line = Pt(fs * (1.65 if fs >= 16 else 1.36 if compact else 1.5))
    for text in paragraphs:
        # مضبوط على الجهتين ويه مسافة أول السطر، مثل كتب الدوائر الرسمية
        q = _para(doc, WD_ALIGN_PARAGRAPH.JUSTIFY, after=gap, line=line)
        if text.startswith('> '):
            text = text[2:]
            q.paragraph_format.left_indent = Cm(1)   # بالفقرة العربية left = جهة البداية (اليمين)
            q.paragraph_format.space_after = Pt(min(3, gap))
        else:
            q.paragraph_format.first_line_indent = Cm(1)
        _rich(q, text, fs)
    _run(_para(doc, WD_ALIGN_PARAGRAPH.CENTER, before=0, after=2 if attachments else SIGN_DROP_PT + sign_extra, line=head_line), closing, greet_pt)
    if attachments:
        _run(_para(doc, WD_ALIGN_PARAGRAPH.RIGHT, after=SIGN_DROP_PT + sign_extra, line=Pt(15) if compact else None), attachments.strip(), min(SMALL_PT, fs) - 2, bold=False)
    # أقصى لحالها: التوقيع يسار الصفحة (مكانه بكتب الائتلاف)، واليمين فارغ
    signers = (None, SIGNATURES[1]) if company == 'aqsa' else SIGNATURES
    t = _table(doc, 2, (Cm(8.5), Cm(8.5)))
    # الشركة ثم المنصب ثم الاسم
    for c, signer in zip(t.rows[0].cells, signers):
        if signer is None:
            continue
        name_co, title, person = signer
        for i, text in enumerate((name_co, title, person)):
            q = _cell_para(c, WD_ALIGN_PARAGRAPH.CENTER) if i == 0 else _para(c, WD_ALIGN_PARAGRAPH.CENTER)
            q.paragraph_format.line_spacing = Pt(21)
            _run(q, text, SMALL_PT)
    if compact:   # Word يحتاج سطر بعد آخر جدول؛ نخليه نقطة وحدة حتى ما يفتح صفحة ثانية
        _para(doc, WD_ALIGN_PARAGRAPH.RIGHT, line=Pt(1))
    _fix_bidi_alignment(doc)
    doc.save(path)
    return path


def build_all(cfg, out):
    os.makedirs(out, exist_ok=True)
    made = []
    for L in cfg['letters']:
        made.append(build_letter(os.path.join(out, L['file']), L.get('to', cfg['to']), L['subject'],
                                 L['paragraphs'], L.get('closing', 'مع الشكر والتقدير ...'),
                                 cfg.get('year', 2026), L.get('fs', BODY_PT),
                                 L.get('company', cfg.get('company', 'joint')), L.get('sign_extra', 0),
                                 L.get('number', ''), L.get('date', ''), L.get('compact', False)))
    return made


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument('config')
    ap.add_argument('--out', required=True)
    a = ap.parse_args()
    with open(a.config, encoding='utf-8') as fh:
        cfg = json.load(fh)
    for p in build_all(cfg, a.out):
        print(p)


if __name__ == '__main__':
    main()
