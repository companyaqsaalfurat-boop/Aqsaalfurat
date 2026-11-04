#!/usr/bin/env python3
"""R3: deterministic, local-only tender field evidence for human review.

The result follows the proposed `suhail.tender-evidence.v1` handoff to R5.
No OCR, model, network, tender approval, pricing, submission, or printing.
"""
from __future__ import annotations

import argparse
import datetime
import hashlib
import json
import os
from pathlib import Path
import re
import sys
import unicodedata
import zipfile

MAX_BYTES = 25 * 1024 * 1024
MAX_PAGES = 500
MAX_LINES = 300
MAX_LINE_CHARS = 2000
MAX_OFFICE_UNPACKED = 120 * 1024 * 1024
REF = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}$")
DIGITS = str.maketrans("٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹", "01234567890123456789")
DIACRITICS = re.compile(r"[\u064b-\u065f\u0670\u0640]")
DATE = re.compile(
    r"(?<!\d)(?:20\d{2}[/.\-]\d{1,2}[/.\-]\d{1,2}"
    r"|\d{1,2}[/.\-]\d{1,2}[/.\-]20\d{2})(?!\d)"
)
TIME = re.compile(r"(?<!\d)(?:[01]?\d|2[0-3]):[0-5]\d(?!\d)")
AMOUNT = re.compile(r"(?<![\d/])\d{1,15}(?:[.,٬،]\d{1,3})*(?![\d/])")
DURATION = re.compile(r"(?<!\d)\d{1,5}\s*(?:يوم|ايام|شهر|اشهر|سنه|سنوات|day|days|month|months)\b", re.I)
UNITS = re.compile(r"(?:دينار|د\.ع|iqd|usd|دولار|%|٪)", re.I)
CONTROL = re.compile(r"[\uFFFD\u0000-\u0008\u000E-\u001F]")

# All patterns apply to normalized text, never to the quoted original bytes.
# Patterns identify potential clauses, not an independent legal interpretation.
RULES = {
    "entity": (r"(?:الجهه\s+(?:المستفيده|المتعاقده|المعلنه)|اسم\s+الجهه|(?:issuing|contracting)\s+entity)", "text"),
    "tender_number": (r"(?:رقم\s+(?:المناقصه|الدعوه|العطاء)|tender\s+(?:number|no))", "text"),
    "title": (r"(?:اسم\s+(?:المشروع|المناقصه)|عنوان\s+(?:المناقصه|المشروع)|project\s+title)", "text"),
    "closing_date": (r"(?:موعد\s+(?:الغلق|الاغلاق|التقديم)|تاريخ\s+(?:الغلق|الاغلاق|التقديم)|اخر\s+موعد|closing\s+date|submission\s+deadline)", "date"),
    "closing_time": (r"(?:وقت\s+(?:الغلق|الاغلاق|التقديم)|ساعه\s+(?:الغلق|التقديم)|closing\s+time)", "time"),
    "estimated_cost": (r"(?:الكلفه\s+التخمينيه|القيمه\s+التخمينيه|السعر\s+التخميني|estimated\s+(?:cost|value))", "amount"),
    "bid_security": (r"(?:التامينات\s+الاولي[هة]|ضمان\s+العطاء|bid\s+security|bid\s+bond)", "amount"),
    "performance_security": (r"(?:حسن\s+التنفيذ|الضمان\s+النهائي|performance\s+(?:security|bond))", "text"),
    "execution_duration": (r"(?:مده\s+(?:التنفيذ|التجهيز|العقد)|فتره\s+(?:التنفيذ|التوريد)|execution\s+period|delivery\s+period)", "duration"),
    "offer_validity": (r"(?:نفاذ\s+العطاء|سريان\s+العطاء|bid\s+validity|offer\s+validity)", "duration"),
    "payment_terms": (r"(?:شروط\s+الدفع|اليه\s+الدفع|طريقه\s+الدفع|payment\s+terms)", "text"),
    "penalties": (r"(?:غرامات?\s+(?:التاخير|التاخيريه)|الغرامات|liquidated\s+damages|delay\s+penalt)", "text"),
    "similar_work": (r"(?:الاعمال?\s+المماثل[هة]?|خبره\s+مماثل[هة]?|similar\s+(?:work|experience))", "text"),
    "financial_capacity": (r"(?:السيوله\s+الماليه|الملاءه\s+الماليه|القدره\s+الماليه|financial\s+capacity)", "text"),
    "manufacturer_authorization": (r"(?:تخويل\s+(?:المصنع|الشركه\s+المصنعه)|manufacturer\s+authorization)", "text"),
    "technical_spec": (r"(?:المواصفات\s+الفنيه|المتطلبات\s+الفنيه|technical\s+specifications?)", "text"),
}
MATCHERS = {k: (re.compile(pattern, re.I), mode) for k, (pattern, mode) in RULES.items()}


def normalized(text: str) -> str:
    value = DIACRITICS.sub("", unicodedata.normalize("NFKC", text))
    value = value.translate(DIGITS)
    for before, after in (("أ", "ا"), ("إ", "ا"), ("آ", "ا"), ("ٱ", "ا"),
                          ("ى", "ي"), ("ة", "ه")):
        value = value.replace(before, after)
    return re.sub(r"\s+", " ", value).strip().casefold()


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def guard_source(path: Path) -> tuple[Path, str]:
    if path.is_symlink() or not path.is_file():
        raise ValueError("source_not_regular_file")
    resolved = path.resolve(strict=True)
    size = resolved.stat().st_size
    if not 0 < size <= MAX_BYTES:
        raise ValueError("source_size_out_of_range")
    if resolved.suffix.lower() not in (".pdf", ".docx", ".xlsx", ".txt"):
        raise ValueError("unsupported_source_format")
    if resolved.suffix.lower() == ".pdf":
        with resolved.open("rb") as stream:
            if stream.read(5) != b"%PDF-":
                raise ValueError("invalid_pdf_signature")
    if resolved.suffix.lower() in (".docx", ".xlsx"):
        try:
            with zipfile.ZipFile(resolved) as archive:
                entries = archive.infolist()
                if len(entries) > 2000 or sum(e.file_size for e in entries) > MAX_OFFICE_UNPACKED:
                    raise ValueError("office_archive_limits_exceeded")
                if any(e.flag_bits & 1 for e in entries):
                    raise ValueError("encrypted_office_file")
                if any(e.filename.lower().endswith(("vbaproject.bin", ".exe", ".js", ".vbs"))
                       for e in entries):
                    raise ValueError("unsafe_office_attachment")
        except zipfile.BadZipFile as exc:
            raise ValueError("invalid_office_archive") from exc
    return resolved, sha256_file(resolved)


def _reliability(text: str) -> bool:
    text = text.strip()
    return len(normalized(text)) >= 20 and len(CONTROL.findall(text)) <= max(1, len(text) // 100)


def read_segments(path: Path):
    """Produce (page|None, exact raw line, locator) and conservative warnings."""
    segments, warnings, unreadable = [], [], set()
    fmt = path.suffix.lower()
    pages = None
    if fmt == ".pdf":
        try:
            import fitz
        except ImportError as exc:
            raise ValueError("pymupdf_required") from exc
        try:
            doc = fitz.open(str(path))
        except (RuntimeError, ValueError) as exc:
            raise ValueError("invalid_pdf_structure") from exc
        try:
            if doc.needs_pass:
                raise ValueError("encrypted_pdf_not_supported")
            pages = len(doc)
            if not 0 < pages <= MAX_PAGES:
                raise ValueError("pdf_page_limit_or_empty")
            fingerprints = {}
            for page_no, page in enumerate(doc, 1):
                try:
                    raw = page.get_text("text", sort=True)
                except Exception as exc:
                    raise ValueError(f"pdf_page_read_failed_{page_no}") from exc
                if not _reliability(raw):
                    unreadable.add(page_no)
                    warnings.append(f"needs_ocr_or_manual_review_page_{page_no}")
                    continue
                n = normalized(raw)
                fp = hashlib.sha256(n.encode("utf-8")).hexdigest()
                if fp in fingerprints:
                    warnings.append(f"repeated_text_page_{page_no}_matches_{fingerprints[fp]}")
                else:
                    fingerprints[fp] = page_no
                lines = raw.splitlines()
                if len(lines) > MAX_LINES:
                    warnings.append(f"line_limit_page_{page_no}")
                    unreadable.add(page_no)
                for idx, line in enumerate(lines[:MAX_LINES], 1):
                    line = " ".join(line.strip().split())
                    if line:
                        if len(line) > MAX_LINE_CHARS:
                            warnings.append(f"overlong_line_page_{page_no}_line_{idx}")
                            unreadable.add(page_no)
                            continue
                        segments.append((page_no, line, f"pdf:page:{page_no}:line:{idx}"))
        finally:
            doc.close()
    elif fmt == ".txt":  # Synthetic fixtures and operator-provided plain text; no page claim.
        raw = path.read_text(encoding="utf-8")
        lines = raw.splitlines()
        if len(lines) > 5000:
            warnings.append("text_line_limit")
            unreadable.add(0)
        if not _reliability(raw):
            warnings.append("unreliable_plain_text")
            unreadable.add(0)
        for idx, line in enumerate(lines[:5000], 1):
            line = " ".join(line.strip().split())
            if line and len(line) <= MAX_LINE_CHARS:
                segments.append((None, line, f"txt:line:{idx}"))
            elif line:
                warnings.append(f"overlong_txt_line_{idx}")
                unreadable.add(0)
    elif fmt == ".docx":
        from docx import Document
        document = Document(str(path))
        if len(document.paragraphs) > 3000 or len(document.tables) > 100:
            warnings.append("docx_scan_limit")
            unreadable.add(0)
        for idx, paragraph in enumerate(document.paragraphs[:3000], 1):
            line = " ".join(paragraph.text.split())
            if line and len(line) <= MAX_LINE_CHARS:
                segments.append((None, line, f"docx:paragraph:{idx}"))
            elif line:
                warnings.append(f"overlong_docx_paragraph_{idx}")
                unreadable.add(0)
        for table_no, table in enumerate(document.tables[:100], 1):
            if len(table.rows) > 400:
                warnings.append(f"docx_table_limit_{table_no}")
                unreadable.add(0)
            for row_no, row in enumerate(table.rows[:400], 1):
                line = " | ".join(c.text.strip()[:300] for c in row.cells[:20])
                if line.strip(" |"):
                    if len(line) > MAX_LINE_CHARS:
                        warnings.append(f"overlong_docx_table_row_{table_no}_{row_no}")
                        unreadable.add(0)
                    else:
                        segments.append((None, line, f"docx:table:{table_no}:row:{row_no}"))
    else:  # .xlsx
        from openpyxl import load_workbook
        book = load_workbook(str(path), read_only=True, data_only=False, keep_links=False)
        try:
            if len(book.worksheets) > 20:
                warnings.append("xlsx_sheet_limit")
                unreadable.add(0)
            for sheet in book.worksheets[:20]:
                if sheet.max_row > 2500 or sheet.max_column > 30:
                    warnings.append("xlsx_cell_limit")
                    unreadable.add(0)
                for row_no, row in enumerate(sheet.iter_rows(max_row=2500, max_col=30, values_only=True), 1):
                    safe = [str(value)[:300] for value in row if
                            value is not None and not (isinstance(value, str) and value.startswith("="))]
                    if safe:
                        line = " | ".join(safe)
                        if len(line) > MAX_LINE_CHARS:
                            warnings.append(f"overlong_xlsx_row_{row_no}")
                            unreadable.add(0)
                        else:
                            segments.append((None, line,
                                             f"xlsx:sheet:{sheet.title[:60]}:row:{row_no}"))
        finally:
            book.close()
    if fmt != ".pdf":
        warnings.append("non_pdf_page_numbers_unavailable")
    else:
        warnings.append("pdf_visual_layout_not_verified")
    return segments, list(dict.fromkeys(warnings)), sorted(unreadable), pages


def _candidate(raw: str, mode: str, label_end: int) -> str | None:
    """Only literal substrings of the source clause. No numerical interpretation."""
    text = raw.translate(DIGITS)
    rest = text.split(":", 1)[1].strip() if ":" in text else text
    original_rest = raw.split(":", 1)[1].strip() if ":" in raw else raw
    if not rest or len(rest) > MAX_LINE_CHARS:
        return None
    if mode == "date":
        matches = list(DATE.finditer(rest))
        if len({m.group(0) for m in matches}) != 1 or not matches:
            return None
        date_str = matches[0].group(0)
        numbers = [int(x) for x in re.split(r"[/.-]", date_str)]
        year, month, day = (numbers if numbers[0] > 1900 else numbers[::-1])
        try:
            datetime.date(year, month, day)
        except ValueError:
            return None
        m = matches[0]
        return original_rest[m.start():m.end()]
    if mode == "time":
        matches = list(TIME.finditer(rest))
        return original_rest[matches[0].start():matches[0].end()] if (
            matches and len({m.group(0) for m in matches}) == 1) else None
    if mode == "duration":
        matches = list(DURATION.finditer(rest))
        return original_rest[matches[0].start():matches[0].end()] if (
            matches and len({m.group(0) for m in matches}) == 1) else None
    if mode == "amount":
        # Preserve the full literal clause instead of guessing which number is the amount.
        amounts = AMOUNT.findall(rest)
        if len(amounts) != 1 or not UNITS.search(rest):
            return None
        return raw.strip()[:450]
    # Avoid treating bare labels as values. Never fill with adjacent line by inference.
    if ":" in raw:
        if len(rest) < 2:
            return None
        return raw.split(":", 1)[1].strip()[:450]
    if len(normalized(raw)) > len(normalized(raw[:label_end])) + 3:
        return raw.strip()[:450]
    return None


def build(path: Path, tender_ref: str, file_ref: str) -> dict:
    if not REF.fullmatch(tender_ref) or not REF.fullmatch(file_ref):
        raise ValueError("invalid_tender_or_file_ref")
    source, before_sha = guard_source(Path(path))
    segments, warnings, unreadable, pages = read_segments(source)
    if sha256_file(source) != before_sha:
        raise ValueError("source_changed_while_reading")
    matches = {key: [] for key in MATCHERS}
    for page, line, locator in segments:
        if CONTROL.search(line):
            warnings.append(f"unreliable_line_{locator}")
            if page is not None and page not in unreadable:
                unreadable.append(page)
            continue
        norm = normalized(line)
        for key, (rx, mode) in MATCHERS.items():
            found = rx.search(norm)
            if not found:
                continue
            value = _candidate(line, mode, found.end())
            evidence = {"page": page, "quote": line, "source_ref": file_ref,
                        "locator": locator}
            matches[key].append((value, evidence))
    warnings = list(dict.fromkeys(warnings))
    uncertain_source = bool(unreadable)
    if uncertain_source:
        warnings.append("incomplete_source_coverage")
    fields = []
    for key, entries in matches.items():
        values = {v for v, _ in entries if v is not None}
        evidence = [e for _, e in entries[:8]]
        if not entries:
            status, value = ("needs_review", None) if uncertain_source else ("missing", None)
        elif len(values) == 1 and all(v is not None for v, _ in entries):
            status, value = "extracted", next(iter(values))
        else:
            status, value = "needs_review", None
            if len(values) > 1:
                warnings.append("conflicting_values_for_" + key)
            elif any(v is None for v, _ in entries):
                warnings.append("label_without_verifiable_value_for_" + key)
        fields.append({"key": key, "value": value, "status": status, "evidence": evidence})
    if not segments:
        warnings.append("no_readable_source_segments")
    warnings = list(dict.fromkeys(warnings))
    return {
        "schema_version": "suhail.tender-evidence.v1",
        "tender_ref": tender_ref,
        "source": {"file_ref": file_ref, "sha256": before_sha,
                   "format": source.suffix.lower()[1:], "pages": pages},
        "fields": fields,
        "warnings": warnings,
        "pages_needing_ocr_or_manual_review": sorted(p for p in set(unreadable) if p > 0),
        "review_required": True,
        "source_authenticity_verified": False,
        "ocr_performed": False,
        "ai_calls": 0,
        "approved": False,
        "may_submit": False,
    }


def main(argv=None):
    parser = argparse.ArgumentParser(description="Local-only R3 tender field evidence")
    parser.add_argument("source")
    parser.add_argument("--tender-ref", required=True)
    parser.add_argument("--file-ref", required=True)
    parser.add_argument("--out", required=True)
    opts = parser.parse_args(argv)
    try:
        source = Path(opts.source)
        output = Path(opts.out)
        if output.resolve() == source.resolve() or output.is_symlink():
            raise ValueError("output_collides_with_source")
        payload = build(source, opts.tender_ref, opts.file_ref)
        # Refuse overwrite; owner-only permissions on local evidence.
        fd = os.open(output, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as stream:
            json.dump(payload, stream, ensure_ascii=False, indent=2)
            stream.write("\n")
        print(json.dumps({"status": "review_required", "fields": len(payload["fields"]),
                          "extracted": sum(x["status"] == "extracted" for x in payload["fields"]),
                          "warnings": len(payload["warnings"])}, ensure_ascii=False))
        return 0
    except (OSError, ValueError, RuntimeError, ImportError, zipfile.BadZipFile) as exc:
        # Errors use bounded reason codes, not document text.
        print("r3_evidence_refused: " + str(exc)[:160], file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
