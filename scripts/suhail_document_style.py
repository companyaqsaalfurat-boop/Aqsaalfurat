#!/usr/bin/env python3
"""Local-only visual typography helper. No model calls or network access.

Never edits its input; returns new DOCX and (if converter available) PDF.
For complex or image PDFs, refuses instead of silently dropping official content.
"""
import argparse
import json
import math
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.shared import Pt, Inches
from docx.oxml import OxmlElement
from docx.oxml.ns import qn

FONTS = {"Arial", "Tahoma", "Traditional Arabic", "Amiri", "Noto Naskh Arabic", "DejaVu Sans"}
COLON_BREAK = re.compile(r"(:-|：-)[ \t]*(?=\S)")
MAX_PDF_PAGES = 15
MAX_FILE = 8 * 1024 * 1024


class StyleError(Exception):
    pass


def validate_settings(settings):
    if not isinstance(settings, dict):
        raise StyleError("INVALID_SETTINGS")
    font = settings.get("font", "Arial")
    size = settings.get("size", 18)
    spacing = settings.get("spacing", 1.35)
    if font not in FONTS or type(size) not in (int, float) or not math.isfinite(size) or not (12 <= size <= 24):
        raise StyleError("INVALID_FONT_OR_SIZE")
    if type(spacing) not in (int, float) or not math.isfinite(spacing) or not (1.1 <= spacing <= 2):
        raise StyleError("INVALID_SPACING")
    heading_mode = settings.get("headings", "preserve")
    if heading_mode not in ("preserve", "structured"):
        raise StyleError("INVALID_HEADINGS_MODE")
    return font, float(size), float(spacing), settings.get("break_colon") is True, heading_mode


def set_run_font(run, font, size, *, force=False):
    if force or run.font.size is None or run.font.size.pt < size:
        run.font.size = Pt(size)
    run.font.name = font
    rpr = run._element.get_or_add_rPr()
    rfonts = rpr.rFonts
    if rfonts is None:
        rfonts = OxmlElement("w:rFonts")
        rpr.insert(0, rfonts)
    for attr in ("ascii", "hAnsi", "cs", "eastAsia"):
        rfonts.set(qn("w:" + attr), font)


def safe_breaks(text):
    # Soft line breaks ONLY. Do not rewrite company statements or punctuation.
    return COLON_BREAK.sub(lambda m: m.group(1) + "\n", text)


def iter_paragraphs(document):
    from docx.oxml.ns import qn
    for p in document.paragraphs:
        yield p
    for table in document.tables:
        for row in table.rows:
            for cell in row.cells:
                for p in cell.paragraphs:
                    yield p
                for subtable in cell.tables:
                    for row2 in subtable.rows:
                        for cell2 in row2.cells:
                            yield from cell2.paragraphs


def apply_rewrite(doc, rewrite):
    """Human-approved exact single-run paragraph replacement. Refuse ambiguous text."""
    if rewrite is None:
        return 0
    if not isinstance(rewrite, dict) or set(rewrite) != {"source", "replacement"}:
        raise StyleError("INVALID_REWRITE")
    source, replacement = rewrite.get("source"), rewrite.get("replacement")
    if (not isinstance(source, str) or not isinstance(replacement, str) or
        not 6 <= len(source) <= 2500 or not 1 <= len(replacement) <= 3000 or
        any(c in source + replacement for c in ("\x00", "\r"))):
        raise StyleError("INVALID_REWRITE")
    # Compare Unicode decimal sequences before changing any document XML.
    import unicodedata
    def numeric_facts(text):
        normalized = "".join(str(unicodedata.decimal(c)) if c.isdecimal() else c for c in text)
        return re.findall(r"[0-9]+", normalized)
    if numeric_facts(source) != numeric_facts(replacement):
        raise StyleError("REWRITE_NUMERIC_FACTS_CHANGED")
    candidates = []
    for p in doc.paragraphs:
        if source in p.text:
            candidates.append(p)
    if len(candidates) != 1 or candidates[0].text.count(source) != 1:
        raise StyleError("REWRITE_SOURCE_NOT_UNIQUE")
    paragraph = candidates[0]
    target_runs = [r for r in paragraph.runs if source in r.text]
    if len(target_runs) != 1:
        raise StyleError("REWRITE_COMPLEX_PARAGRAPH")
    run = target_runs[0]
    # Never overwrite drawing elements, fields, or unknown run children.
    allowed = {"t", "rPr"}
    if any(el.tag.rsplit("}", 1)[-1] not in allowed for el in run._element):
        raise StyleError("REWRITE_COMPLEX_PARAGRAPH")
    run.text = run.text.replace(source, replacement, 1)
    return 1


def apply_format(doc, settings):
    font, size, spacing, colon, heading_mode = validate_settings(settings)
    body_style = doc.styles["Normal"]
    body_style.font.name = font
    body_style.font.size = Pt(size)
    body_style.paragraph_format.line_spacing = spacing
    warnings = []
    paragraphs_changed = 0
    breaks_added = 0
    for paragraph in iter_paragraphs(doc):
        if not paragraph.text.strip():
            continue
        paragraphs_changed += 1
        # A readable official letter is typically RTL; do not change English-only passages.
        arabic = bool(re.search(r"[\u0600-\u06ff]", paragraph.text))
        if arabic:
            if paragraph.alignment is None or paragraph.alignment == WD_ALIGN_PARAGRAPH.LEFT:
                paragraph.alignment = WD_ALIGN_PARAGRAPH.RIGHT
            pp = paragraph._p.get_or_add_pPr()
            bidi = pp.find(qn("w:bidi"))
            if bidi is None:
                bidi = OxmlElement("w:bidi")
                pp.append(bidi)
            bidi.set(qn("w:val"), "1")
        paragraph.paragraph_format.line_spacing = spacing
        if heading_mode == "structured":
            style_name = str(paragraph.style.name or "").lower()
            has_heading_style = ("heading" in style_name or style_name in {"title", "subtitle"} or
                                 "عنوان" in style_name)
            is_label = bool(re.match(r"^\s*(?:م\s*/|الموضوع\s*[:：]|subject\s*:)", paragraph.text, re.I))
            if has_heading_style or (is_label and len(paragraph.text) <= 130):
                paragraph.paragraph_format.keep_with_next = True
                paragraph.paragraph_format.space_after = Pt(8)
                paragraph.paragraph_format.space_before = Pt(9)
                for run in paragraph.runs:
                    if run.text.strip():
                        run.bold = True
                        set_run_font(run, font, min(28, size * 1.2))
            elif paragraph.paragraph_format.space_after is None:
                paragraph.paragraph_format.space_after = Pt(6)
        for run in paragraph.runs:
            if not run.text:
                continue
            # Keep pre-existing larger heading text sizes and bold/italics.
            set_run_font(run, font, size)
            if colon:
                changed = safe_breaks(run.text)
                if changed != run.text:
                    # run.text assignment replaces XML children, so refuse complex runs
                    # that contain drawings, fields or other non-text OOXML elements.
                    plain_children = {"t", "tab", "br", "cr", "rPr"}
                    if any(node.tag.rsplit("}", 1)[-1] not in plain_children for node in run._element):
                        warnings.append("COMPLEX_RUN_COLON_SKIPPED")
                    else:
                        breaks_added += changed.count("\n") - run.text.count("\n")
                        run.text = changed
        if colon and COLON_BREAK.search(paragraph.text):
            # e.g. punctuation split across style runs cannot be normalized safely.
            warnings.append("SPLIT_STYLE_RUN_COLON_SKIPPED")
    return {
        "paragraphs_formatted": paragraphs_changed,
        "line_breaks_added": breaks_added,
        "warnings": sorted(set(warnings)),
    }


def pdf_enlarge_layout(pdf_path, output_dir):
    """Content-aware page magnification while preserving glyphs, images, coordinates.

    This does NOT change text, fonts, or paragraph breaks inside a PDF.
    """
    try:
        import fitz
    except ImportError as exc:
        raise StyleError("PYMUPDF_REQUIRED") from exc
    source = fitz.open(pdf_path)
    if source.is_encrypted or source.page_count == 0 or source.page_count > 40:
        raise StyleError("PDF_ENCRYPTED_OR_TOO_MANY_PAGES")
    dest = fitz.open()
    warnings = ["PDF_VISUAL_ENLARGEMENT_ONLY_FONTS_UNCHANGED"]
    ratios = []
    if source.embfile_count() > 0:
        raise StyleError("PDF_WITH_ATTACHMENTS_UNSUPPORTED")
    for page_number, page in enumerate(source):
        if page.first_annot or page.first_widget or page.get_links():
            raise StyleError("PDF_INTERACTIVE_ANNOTATED_UNSUPPORTED")
        page_bounds = page.rect
        # A bounded content rectangle, including raster images and vector drawings.
        boxes = []
        for block in page.get_text("blocks"):
            if len(block) >= 7 and block[6] in (0, 1):
                box = fitz.Rect(block[:4]) & page_bounds
                if not box.is_empty and not box.is_infinite:
                    boxes.append(box)
        # Stroke bounds can have zero area (signature rules) or omit stroke
        # thickness. Preserve the entire page whenever vector content exists.
        if page.get_drawings():
            boxes = [page_bounds]
            warnings.append("PDF_VECTOR_CONTENT_FULL_PAGE_PRESERVED")
        if boxes:
            content = boxes[0]
            for bbox in boxes[1:]:
                content |= bbox
            pad = 14
            crop = fitz.Rect(content.x0-pad,content.y0-pad,content.x1+pad,content.y1+pad) & page_bounds
        else:
            crop = page_bounds
        # A4 with a printer-friendly 16mm margin.
        dst_page = dest.new_page(width=595.28, height=841.89)
        target = fitz.Rect(45,45,550.28,796.89)
        ratio = min(target.width/crop.width,target.height/crop.height)
        old_ratio = min(target.width/page_bounds.width,target.height/page_bounds.height)
        ratios.append(round(ratio/old_ratio,2))
        dst_page.show_pdf_page(target, source, page_number, clip=crop, keep_proportion=True)
    if max(ratios) < 1.12:
        warnings.append("PDF_ALREADY_FILLS_PAGE")
    output = output_dir / "SUHAIL_ENLARGED_LAYOUT.pdf"
    dest.save(output,garbage=3,deflate=True)
    return output, warnings, ratios


def preflight_docx(source):
    # Refuse suspicious compressed archives before invoking python-docx.
    try:
        with zipfile.ZipFile(source) as archive:
            infos = archive.infolist()
            if len(infos) > 2000 or sum(x.file_size for x in infos) > 110 * 1024 * 1024:
                raise StyleError("DOCX_ARCHIVE_TOO_LARGE")
            if "word/document.xml" not in {i.filename for i in infos}:
                raise StyleError("INVALID_DOCX")
    except zipfile.BadZipFile as exc:
        raise StyleError("INVALID_DOCX") from exc



def convert_pdf(docx_path, output_dir):
    soffice = shutil.which("libreoffice") or shutil.which("soffice")
    if not soffice:
        return None, ["LIBREOFFICE_NOT_INSTALLED_PDF_UNAVAILABLE"]
    with tempfile.TemporaryDirectory(prefix="suhail-office-profile-") as profile:
        try:
            cp = subprocess.run(
                [soffice, "-env:UserInstallation=" + Path(profile).as_uri(),
                 "--headless", "--convert-to", "pdf", "--outdir", str(output_dir), str(docx_path)],
                text=True, capture_output=True, timeout=65, check=False,
            )
        except (OSError, subprocess.TimeoutExpired):
            return None, ["PDF_CONVERSION_FAILED"]
    out = output_dir / (docx_path.stem + ".pdf")
    if cp.returncode != 0 or not out.exists() or out.stat().st_size == 0:
        return None, ["PDF_CONVERSION_FAILED"]
    return out, []


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", required=True)
    parser.add_argument("--output-dir", required=True)
    parser.add_argument("--settings", required=True)
    parser.add_argument("--rewrite", default=None)
    args = parser.parse_args()
    try:
        source = Path(args.input).resolve(strict=True)
        if not source.is_file() or source.stat().st_size > MAX_FILE:
            raise StyleError("FILE_TOO_LARGE")
        settings = json.loads(args.settings)
        validate_settings(settings)
        out_dir = Path(args.output_dir)
        out_dir.mkdir(parents=True, exist_ok=True)
        ext = source.suffix.lower()
        if ext == ".pdf":
            pdf_output, warnings, ratios = pdf_enlarge_layout(source, out_dir)
            print(json.dumps({
                "success": True, "docx": None, "pdf": pdf_output.name,
                "counts": {"pages_enlarged": len(ratios), "scale_factors": ratios},
                "warnings": warnings, "ai_calls": 0
            }, ensure_ascii=False))
            return
        if ext != ".docx":
            raise StyleError("UNSUPPORTED_EXTENSION")
        preflight_docx(source)
        try:
            doc = Document(str(source))
        except Exception as exc:
            raise StyleError("INVALID_DOCX") from exc
        applied = apply_rewrite(doc, json.loads(args.rewrite) if args.rewrite else None)
        outcome = apply_format(doc, settings)
        outcome["approved_rewrites_applied"] = applied
        output_docx = out_dir / "SUHAIL_FORMATTED_EDITABLE.docx"
        doc.save(str(output_docx))
        output_pdf, pdf_warnings = convert_pdf(output_docx, out_dir)
        warnings = outcome["warnings"] + pdf_warnings
        print(json.dumps({
            "success": True,
            "docx": output_docx.name,
            "pdf": output_pdf.name if output_pdf else None,
            "counts": {k: v for k, v in outcome.items() if k != "warnings"},
            "warnings": sorted(set(warnings)),
            "ai_calls": 0
        }, ensure_ascii=False))
    except StyleError as exc:
        print(json.dumps({"success": False, "error": str(exc)}, ensure_ascii=False))
        sys.exit(2)
    except Exception:
        print(json.dumps({"success": False, "error": "DOCUMENT_FORMAT_FAILED"}, ensure_ascii=False))
        sys.exit(3)


if __name__ == "__main__":
    main()
