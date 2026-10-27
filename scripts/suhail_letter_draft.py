#!/usr/bin/env python3
"""Local-only R16 DOCX draft writer. No AI, no outbound actions, no official letterhead."""
import argparse
import json
from pathlib import Path

from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.enum.table import WD_CELL_VERTICAL_ALIGNMENT
from docx.shared import Cm, Pt, RGBColor
from docx.oxml import OxmlElement
from docx.oxml.ns import qn

def require_string(value, minimum, maximum):
    if not isinstance(value, str) or not (minimum <= len(value.strip()) <= maximum):
        raise ValueError("INVALID_LETTER_FIELD")
    if any(ord(ch) < 32 and ch not in "\n\r\t" for ch in value):
        raise ValueError("INVALID_LETTER_CONTROL")
    return value.strip()

def set_rtl(paragraph):
    ppr = paragraph._p.get_or_add_pPr()
    bidi = OxmlElement("w:bidi")
    bidi.set(qn("w:val"), "1")
    ppr.append(bidi)

def write_line(doc, text, *, bold=False, font_size=16):
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.RIGHT
    p.paragraph_format.space_after = Pt(12)
    p.paragraph_format.line_spacing = 1.3
    set_rtl(p)
    run = p.add_run(text)
    run.bold = bold
    run.font.name = "Arial"
    run.font.size = Pt(font_size)
    run.font.color.rgb = RGBColor(31, 47, 64)
    rpr = run._element.get_or_add_rPr()
    rtl = OxmlElement("w:rtl")
    rtl.set(qn("w:val"), "1")
    rpr.append(rtl)
    return p

def create_draft(request, output):
    if request.get("schema") != "suhail_letter_request_v1":
        raise ValueError("INVALID_LETTER_SCHEMA")
    recipient = require_string(request.get("recipient"), 3, 160)
    subject = require_string(request.get("subject"), 4, 180)
    body = require_string(request.get("body"), 10, 3000)
    doc = Document()
    section = doc.sections[0]
    section.page_height = Cm(29.7)
    section.page_width = Cm(21)
    section.top_margin = Cm(2.4)
    section.bottom_margin = Cm(2.3)
    section.left_margin = Cm(2.4)
    section.right_margin = Cm(2.4)
    write_line(doc, "مسودة كتاب رسمي — للمراجعة فقط", bold=True, font_size=18)
    write_line(doc, f"إلى / {recipient}", bold=True)
    write_line(doc, f"م / {subject}", bold=True)
    for line in body.splitlines():
        # Preserve the exact content supplied by the user; no added factual claims.
        write_line(doc, line) if line.strip() else doc.add_paragraph()
    write_line(doc, "رقم الكتاب: [يُستكمل بعد الاعتماد]", font_size=12)
    write_line(doc, "التاريخ: [يُستكمل بعد الاعتماد]", font_size=12)
    write_line(doc, "الاسم والتوقيع والختم: [يُستكمل بعد الموافقة]", font_size=12)
    footer = section.footer.paragraphs[0]
    footer.text = "مسودة غير معتمدة — غير مخصصة للإرسال أو الطباعة الرسمية"
    footer.alignment = WD_ALIGN_PARAGRAPH.CENTER
    doc.core_properties.title = "Suhail review-only letter draft"
    doc.save(output)

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", required=True)
    parser.add_argument("--output", required=True)
    args = parser.parse_args()
    data = json.loads(Path(args.input).read_text(encoding="utf-8"))
    target = Path(args.output)
    if target.exists():
        raise ValueError("OUTPUT_ALREADY_EXISTS")
    create_draft(data, target)

if __name__ == "__main__":
    main()
