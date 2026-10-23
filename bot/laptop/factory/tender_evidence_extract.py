#!/usr/bin/env python3
"""SUHAIL Stage 2: local-only source evidence extraction for tender review.

No API, no OCR, no approval, no printing, no writing to company folders.
Tables are UNVERIFIED CANDIDATES until reconciled with the normalized BOQ.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import sys
import zipfile
from decimal import Decimal, InvalidOperation

REF = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}$")
MAX_FILE = 25 * 1024 * 1024
MAX_ZIP_UNPACKED = 120 * 1024 * 1024
MAX_ROWS = 12000
MAX_CANDIDATES = 1500
ARABIC_NUMBERS = str.maketrans("٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹", "01234567890123456789")
ALIASES = {
    "description": {"المادة", "البيان", "الوصف", "اسم المادة", "المواصفة", "التفاصيل", "description", "item description", "item"},
    "quantity": {"الكمية", "كمية", "العدد", "quantity", "qty"},
    "unit": {"الوحدة", "وحدة القياس", "unit", "uom"},
    "item_code": {"رقم البند", "ت", "التسلسل", "رقم المادة", "item code", "item no", "no"},
}

def normalize(v):
    return re.sub(r"\s+", " ", str(v or "").translate(ARABIC_NUMBERS).strip()).lower()

def number(v):
    if isinstance(v, bool) or v is None:
        return None
    s = normalize(v)
    # Comma decimals/thousands are intentionally NOT guessed.
    if not re.fullmatch(r"\d{1,12}(?:\.\d{1,6})?", s):
        return None
    try:
        d = Decimal(s)
        if d <= 0:
            return None
        return format(d.normalize(), "f")
    except InvalidOperation:
        return None

def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as handle:
        while chunk := handle.read(1024 * 1024):
            h.update(chunk)
    return h.hexdigest()

def ooxml_guard(path):
    with zipfile.ZipFile(path) as z:
        size = sum(info.file_size for info in z.infolist())
        if size > MAX_ZIP_UNPACKED or len(z.infolist()) > 2000:
            raise ValueError("office_archive_too_large")
        if any(info.flag_bits & 1 for info in z.infolist()):
            raise ValueError("encrypted_office_archive")
        if any(info.filename.lower().endswith(("vbaproject.bin", ".exe", ".js", ".vbs")) for info in z.infolist()):
            raise ValueError("unsafe_office_attachment")

def detect_header(row):
    values = [normalize(v) for v in row]
    fields = {}
    for idx, cell in enumerate(values):
        for kind, variants in ALIASES.items():
            if cell in variants and kind not in fields:
                fields[kind] = idx
    return fields if all(k in fields for k in ("description", "quantity", "unit")) else None

def parse_table(rows, ref, loc_prefix, candidates, warnings):
    header = None
    for row_number, row in enumerate(rows, start=1):
        if row_number > MAX_ROWS:
            warnings.append("row_scan_limit_reached")
            break
        fields = detect_header(row)
        if fields:
            header = fields
            continue
        if not header:
            continue
        def at(name):
            col = header.get(name)
            return row[col] if col is not None and col < len(row) else None
        description = str(at("description") or "").strip()
        unit = str(at("unit") or "").strip()
        qty = number(at("quantity"))
        if not description or not unit or not qty:
            if any(v is not None and str(v).strip() for v in row):
                warnings.append("incomplete_table_row_at_" + loc_prefix + ":" + str(row_number))
            continue
        if any(isinstance(v, str) and v.startswith("=") for v in row):
            warnings.append("formula_row_needs_review_at_" + loc_prefix + ":" + str(row_number))
            continue
        if len(description) > 400 or len(unit) > 40:
            warnings.append("overlong_row_at_" + loc_prefix + ":" + str(row_number))
            continue
        item_code = str(at("item_code") or "").strip()
        if len(item_code) > 120 or re.search(r"[\x00-\x1f]", item_code):
            item_code = ""
        if len(candidates) >= MAX_CANDIDATES:
            warnings.append("candidate_limit_reached")
            break
        candidates.append({
            "ref": ref, "locator": loc_prefix + ":row:" + str(row_number),
            "item_code": item_code or None,
            "description": description, "quantity": qty, "unit": unit,
            "method": "structured_table_candidate",
            "review_status": "unverified_extraction",
        })

def extract_xlsx(path, ref, candidates, warnings):
    from openpyxl import load_workbook
    wb = load_workbook(path, read_only=True, data_only=False, keep_links=False)
    try:
        for sheet in wb.worksheets[:30]:
            # Formulas are not evaluated. Embedded external links are never fetched.
            safe_sheet = sheet.title.replace("\n", " ")[:60]
            parse_table(sheet.iter_rows(max_row=MAX_ROWS + 1, max_col=40, values_only=True),
                        ref, "xlsx:sheet:" + safe_sheet, candidates, warnings)
        if len(wb.worksheets) > 30:
            warnings.append("sheet_limit_reached")
    finally:
        wb.close()

def extract_docx(path, ref, candidates, warnings):
    from docx import Document
    doc = Document(path)
    if len(doc.tables) > 100:
        warnings.append("table_limit_reached")
    for i, tbl in enumerate(doc.tables[:100], start=1):
        parse_table(([cell.text for cell in row.cells[:40]] for row in tbl.rows[:MAX_ROWS + 1]),
                    ref, "docx:table:" + str(i), candidates, warnings)

def extract_pdf(path, warnings):
    # No guessed BOQ from visually misaligned PDF text. Page text is for human
    # evidence navigation only; pages with no selectable text require OCR review.
    import fitz
    doc = fitz.open(path)
    pages = []
    try:
        if doc.needs_pass:
            raise ValueError("encrypted_pdf_not_supported")
        for idx in range(min(len(doc), 500)):
            text = doc[idx].get_text("text").strip()
            pages.append({"locator": "pdf:page:" + str(idx + 1),
                          "has_selectable_text": bool(text),
                          "text_excerpt": text[:240]})
            if not text:
                warnings.append("needs_ocr_page_" + str(idx + 1))
        if len(doc) > 500:
            warnings.append("pdf_page_limit_reached")
    finally:
        doc.close()
    return pages

def extract_one(ref, path):
    original = Path(path)
    if original.is_symlink():
        raise ValueError("symlink_document_not_allowed")
    path = original.resolve(strict=True)
    if not path.is_file():
        raise ValueError("not_a_regular_document")
    size = path.stat().st_size
    if not (0 < size <= MAX_FILE):
        raise ValueError("document_size_out_of_range")
    ext = path.suffix.lower()
    if ext not in (".xlsx", ".docx", ".pdf"):
        raise ValueError("unsupported_extension")
    if ext in (".xlsx", ".docx"):
        ooxml_guard(path)
    elif ext == ".pdf":
        with path.open("rb") as f:
            if f.read(5) != b"%PDF-":
                raise ValueError("invalid_pdf_signature")
    candidates, warnings, pages = [], [], []
    if ext == ".xlsx":
        extract_xlsx(path, ref, candidates, warnings)
    elif ext == ".docx":
        extract_docx(path, ref, candidates, warnings)
    else:
        pages = extract_pdf(path, warnings)
        warnings.append("pdf_table_rows_not_auto_extracted")
    warnings = list(dict.fromkeys(warnings))[:100]
    return {
        "ref": ref, "sha256": sha256_file(path), "bytes": size,
        "integrity_checked": True, "authenticity": "not_established",
        "format": ext[1:],
        "boq_candidates": candidates,
        "page_evidence": pages,
        "warnings": warnings,
        "needs_human_review": True,
    }

def main(argv=None):
    ap = argparse.ArgumentParser(description="Extract local candidate tender evidence, no AI")
    ap.add_argument("--document", action="append", required=True, metavar="REF=FILE")
    ap.add_argument("--output", required=True)
    args = ap.parse_args(argv)
    if len(args.document) > 20:
        ap.error("too_many_documents")
    refs, docs = set(), []
    for spec in args.document:
        if "=" not in spec:
            ap.error("invalid_document_argument")
        ref, path = spec.split("=", 1)
        if not REF.fullmatch(ref) or ref in refs:
            ap.error("invalid_or_duplicate_ref")
        refs.add(ref)
        docs.append(extract_one(ref, path))
    manifest = {"schema_version": 2, "kind": "suhail_local_source_evidence",
                "documents": docs, "paid_model_calls": 0, "paid_model_tokens": 0,
                "production_authorization": False}
    dest = Path(args.output)
    # Prevent silent overwrite. No source documents or raw passwords in logging.
    flags = os.O_CREAT | os.O_EXCL | os.O_WRONLY
    fd = os.open(dest, flags, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as out:
        json.dump(manifest, out, ensure_ascii=False, indent=2)
        out.write("\n")
    print(json.dumps({"status": "evidence_extracted_for_review", "documents": len(docs),
                      "candidate_rows": sum(len(d["boq_candidates"]) for d in docs),
                      "output": str(dest)}, ensure_ascii=False))

if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, RuntimeError, ImportError, zipfile.BadZipFile) as err:
        print("Tender extraction refused: " + str(err), file=sys.stderr)
        sys.exit(1)
