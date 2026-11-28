"""Aqsa Al-Furat English letter on the official form (LTR mirror of aqsa_letter.py)."""
import json, sys
from pathlib import Path
import docx
from docx.enum.text import WD_ALIGN_PARAGRAPH as A
from docx.oxml.ns import qn
from docx.shared import Pt
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'bot/laptop/factory'))
from aqsa_letter import FORM, _parts
FONT = 'Times New Roman'

def para(d, parts, size, align, after=0, before=0, spacing=1.15, left=None):
    p = d.add_paragraph(); p.alignment = align
    pf = p.paragraph_format; pf.space_after, pf.space_before, pf.line_spacing = Pt(after), Pt(before), spacing
    if left is not None: pf.left_indent = Pt(left)
    for t, b in parts:
        r = p.add_run(t); r.bold = b; r.font.size = Pt(size); r.font.name = FONT
        rf = r._r.get_or_add_rPr().find(qn('w:rFonts'))
        for a in ('w:ascii', 'w:hAnsi', 'w:cs'): rf.set(qn(a), FONT)

cfg = json.loads(Path(sys.argv[1]).read_text(encoding='utf-8'))
d = docx.Document(str(FORM)); body = d.element.body
for el in list(body):
    if el.tag != qn('w:sectPr'): body.remove(el)
para(d, [(f"No.: {cfg['number']}", True)], 13, A.LEFT, spacing=1.0)
para(d, [(f"Date: {cfg['date']}", True)], 13, A.LEFT, after=24, spacing=1.0)
para(d, _parts(cfg['to']), 15, A.LEFT, after=12)
para(d, _parts(cfg['subject']), 15, A.CENTER, after=12)
para(d, [(cfg.get('greeting', 'Dear Sirs,'), True)], 14, A.LEFT)
for t in cfg['paragraphs']:
    para(d, _parts(t), 14, A.JUSTIFY, after=6, spacing=1.3)
para(d, _parts(cfg.get('closing', 'With best regards,')), 14, A.CENTER, before=12, after=90)
for t in cfg['signer']:
    para(d, [(t, False)], 14, A.CENTER, spacing=1.0, left=300)
out = Path(sys.argv[2]) / cfg['file']; d.save(str(out)); print(out)
