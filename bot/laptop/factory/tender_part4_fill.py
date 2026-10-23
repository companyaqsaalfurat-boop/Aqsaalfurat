#!/usr/bin/env python3
"""Suhail Tender Compiler Stage 3: OFFLINE, UNNUMBERED Word form draft.

The only trusted source for rows is a Stage 2 review freshly recalculated from
Stage 1 inputs and locally rehashed document bytes, not an arbitrary JSON.
This file makes NO external calls, prints nothing and grants NO approval.
"""
from __future__ import annotations

import argparse
from copy import deepcopy
from hashlib import sha256
import json
import os
from pathlib import Path
import re
from decimal import Decimal
import subprocess
import sys
import tempfile
import zipfile
from xml.etree import ElementTree as ET

from docx import Document

MAX_TEMPLATE_BYTES = 15 * 1024 * 1024
MAX_UNPACKED_BYTES = 80 * 1024 * 1024
MAX_ROWS = 400
SHA = re.compile(r"^[a-f0-9]{64}$")
QTY = re.compile(r"^[0-9]{1,12}(?:\.[0-9]{1,12})?$")
ID = re.compile(r"^[A-Za-z0-9][\w.:-]{0,119}$")
DRAFT_MARK = "مسودة مراجعة داخلية فقط — غير معتمدة، بلا رقم صادر، ممنوع الإرسال والطباعة الرسمية"

class Refused(ValueError):
    pass

def digest(path: Path) -> str:
    h = sha256()
    with path.open("rb") as handle:
        for part in iter(lambda: handle.read(1048576), b""):
            h.update(part)
    return h.hexdigest()

def check_docx(path: Path) -> None:
    if path.is_symlink() or not path.is_file() or not 0 < path.stat().st_size <= MAX_TEMPLATE_BYTES:
        raise Refused("invalid_or_oversized_template")
    if path.suffix.lower() != ".docx":
        raise Refused("docx_only")
    try:
        with zipfile.ZipFile(path) as z:
            members = z.infolist()
            if len(members) > 2500 or sum(x.file_size for x in members) > MAX_UNPACKED_BYTES:
                raise Refused("unsafe_docx_archive_size")
            names = {x.filename.lower() for x in members}
            if "[content_types].xml" not in names or "word/document.xml" not in names:
                raise Refused("not_a_word_document")
            for rel in (item for item in members if item.filename.lower().endswith(".rels")):
                contents=z.read(rel)
                if b"<!DOCTYPE" in contents.upper() or b"<!ENTITY" in contents.upper():
                    raise Refused("unsafe_docx_relationship_xml")
                try:
                    root=ET.fromstring(contents)
                except ET.ParseError as err:
                    raise Refused("invalid_docx_relationship_xml") from err
                for element in root.iter():
                    if element.tag.rsplit("}",1)[-1]=="Relationship" and (
                        element.attrib.get("TargetMode","").lower()=="external"):
                        raise Refused("external_docx_relationship")
            # A Word field can request external content without a .rels TargetMode.
            # Inspect both simple fields and fragmented complex-field instruction runs.
            for item in members:
                name = item.filename.lower()
                if name.startswith("word/") and name.endswith(".xml"):
                    content = z.read(item)
                    if b"<!DOCTYPE" in content.upper() or b"<!ENTITY" in content.upper():
                        raise Refused("unsafe_docx_xml_dtd")
                    try:
                        xml_root = ET.fromstring(content)
                    except ET.ParseError as err:
                        raise Refused("invalid_docx_xml") from err
                    instr_parts = []
                    for element in xml_root.iter():
                        local = element.tag.rsplit("}", 1)[-1]
                        if local == "fldSimple":
                            instr_parts.append("".join(
                                value for key, value in element.attrib.items()
                                if key.rsplit("}", 1)[-1] == "instr"))
                        elif local == "instrText":
                            instr_parts.append(element.text or "")
                    instructions = "".join(instr_parts)
                    if re.search(r"(?i)\b(?:DDEAUTO|DDE|INCLUDEPICTURE|INCLUDETEXT|LINK|DATABASE)\b",
                                 instructions):
                        raise Refused("unsafe_docx_field_instruction")
                    if re.search(r"(?i)\bHYPERLINK\b[^\r\n]{0,150}(?:https?://|file:|\\\\)",
                                 instructions):
                        raise Refused("unsafe_docx_field_instruction")
            for item in members:
                name = item.filename.lower()
                if (item.flag_bits & 1 or item.file_size > MAX_UNPACKED_BYTES or
                    item.filename.startswith("/") or ".." in item.filename.split("/") or
                    any(s in name for s in ("vbaproject", "/embeddings/", "/activex/")) or
                    name.endswith((".exe", ".js", ".vbs", ".bat", ".cmd", ".ps1", ".bin"))):
                    raise Refused("unsafe_docx_component")
    except (zipfile.BadZipFile, OSError) as err:
        raise Refused("invalid_docx_archive") from err

def norm(value: str) -> str:
    return re.sub(r"\s+", " ", value.replace("ـ", "").replace("أ", "ا").replace("إ", "ا").strip())

# Fixed profiles: the program refuses unknown/ambiguous tables rather than guessing
# the column positions for an official form.
PROFILES = {
    "works_boq": {
        "header_row": 0, "start": 1,
        "columns": {"code": 0, "description": 2, "unit": 3, "quantity": 4},
        "fingerprint": {0: "رقم الفقرة", 1: "رقم الفقرة", 2: "وصف الفقرة", 3: "الوحدة", 4: "الكمية",
                        5: "السعر رقما", 6: "السعر كتابة", 7: "مبلغ الفقرة رقما",
                        8: "مبلغ الفقرة كتابة"},
        "price_columns": {"unit": 5, "total": 7},
    },
    "goods_supply": {
        "header_row": 2, "start": 3,
        "columns": {"code": 6, "description": 5, "qty_unit": 3},
        "fingerprint": {0: "بلد المنشأ", 1: "السعر الإجمالي لكل بند",
                        2: ("وحدة السعرDDP", "وحدة السعرDDP واصل الى المخازن"),
                        3: "الكميات والوحدات", 4: "تاريخ التسليم",
                        5: "وصف السلع", 6: "رقم البند"},
        "price_columns": {"unit": 2, "total": 1},
    },
}

def locate_table(doc: Document, form_type: str):
    profile = PROFILES[form_type]
    matches = []
    for index, table in enumerate(doc.tables):
        if len(table.rows) <= profile["start"]:
            continue
        hdr = table.rows[profile["header_row"]].cells
        if len(hdr) == len(profile["fingerprint"]) and all(
                col < len(hdr) and norm(hdr[col].text) in
                {norm(v) for v in (value if isinstance(value, tuple) else (value,))}
                for col, value in profile["fingerprint"].items()):
            # Every price column must be independent, not a merged cell that
            # aliases a quantity/description/other price cell.
            price_columns=set(profile["price_columns"].values())
            for col in price_columns:
                if any(hdr[col]._tc is hdr[other]._tc for other in range(len(hdr)) if other!=col):
                    raise Refused("unsafe_merged_price_header")
            matches.append((index, table))
    if len(matches) != 1:
        raise Refused(f"template_fingerprint_not_unique:{len(matches)}")
    return matches[0][1], matches[0][0], profile

def empty_slot(value: str) -> bool:
    txt = value.strip()
    return not txt or bool(re.fullmatch(r"\[.*أدخل.*\]", txt, flags=re.S))

def get_slots(table, profile):
    start = profile["start"]
    footer = len(table.rows)
    for index in range(start, len(table.rows)):
        texts = [norm(c.text) for c in table.rows[index].cells]
        if any("المجموع" in txt or "السعر الاجمالي:" in txt or "السعر الإجمالي:" in txt
               for txt in texts):
            footer = index
            break
    if footer <= start or footer == len(table.rows):
        raise Refused("no_safe_total_boundary")
    for row in table.rows[start:footer]:
        cells = row.cells
        if not all(empty_slot(cell.text) for cell in cells):
            raise Refused("form_contains_existing_values_refuse_overwrite")
        # Validate actual BOQ data rows, not only their column headers.
        critical = set(profile["columns"].values()) | set(profile["price_columns"].values())
        for col in critical:
            if col >= len(cells) or any(
                cells[col]._tc is cells[other]._tc
                for other in range(len(cells)) if other != col
            ):
                raise Refused("unsafe_merged_boq_data_cell")
    return start, footer

def validate_review(review: dict) -> list[dict]:
    if (not isinstance(review, dict) or
        review.get("kind") != "suhail_tender_compiler_evidence_review" or
        review.get("schema_version") != 2 or
        review.get("status") != "draft_requires_human_review" or
        not isinstance(review.get("part_four"), dict) or
        not isinstance(review["part_four"].get("rows"), list)):
        raise Refused("stage2_review_required")
    reconciliation=review.get("source_reconciliation")
    if reconciliation is not None:
        if (not isinstance(reconciliation,dict) or reconciliation.get("differences") or
            reconciliation.get("extra_rows",0) or reconciliation.get("missing_rows",0) or
            reconciliation.get("source_rows",len(review["part_four"]["rows"])) !=
            reconciliation.get("mapped_rows",len(review["part_four"]["rows"]))):
            raise Refused("unresolved_source_reconciliation")
    rows = review["part_four"]["rows"]
    if not 0 < len(rows) <= MAX_ROWS:
        raise Refused("row_count_out_of_range")
    sources = {f["ref"]: f for f in review.get("source_evidence", [])}
    if len(sources) != len(review.get("source_evidence", [])):
        raise Refused("duplicate_source_refs")
    used_ids, locations = set(), set()
    for row in rows:
        if not isinstance(row, dict) or not ID.fullmatch(str(row.get("boq_id", ""))):
            raise Refused("invalid_boq_row")
        row_id = row["boq_id"]
        if row_id in used_ids:
            raise Refused("duplicate_boq_id")
        used_ids.add(row_id)
        for field, maximum in (("description", 400), ("unit", 40)):
            value = row.get(field)
            if not isinstance(value, str) or not 0 < len(value.strip()) <= maximum or \
               any(ord(c) < 32 for c in value):
                raise Refused("invalid_boq_text")
        if not QTY.fullmatch(str(row.get("quantity", ""))) or Decimal(row["quantity"]) <= 0:
            raise Refused("invalid_boq_quantity")
        if row.get("source_match_status") != "exact_candidate_needs_human_review":
            raise Refused("unmatched_source_row:" + row_id)
        ref = row.get("document_page_ref")
        if not isinstance(ref, str) or "#" not in ref:
            raise Refused("missing_source_locator")
        doc_ref, locator = ref.split("#", 1)
        proof = sources.get(doc_ref)
        if (not proof or proof.get("sha256") != row.get("source_file_sha256") or
            not SHA.fullmatch(proof["sha256"]) or not locator or len(locator) > 200):
            raise Refused("source_evidence_inconsistent")
        if (doc_ref, locator) in locations:
            raise Refused("same_source_used_for_multiple_boq_rows")
        locations.add((doc_ref, locator))
    if review.get("factory_handoff", {}).get("status") != "not_authorized":
        raise Refused("unexpected_factory_authorization")
    return rows

def put(cell, text: str) -> None:
    # Cell properties, widths, grid, borders and row shape stay intact. Existing
    # paragraph/run styling is retained where possible.
    p = cell.paragraphs[0]
    if p.runs:
        p.runs[0].text = text
        for run in p.runs[1:]:
            run.text = ""
    else:
        p.add_run(text)
    for extra in cell.paragraphs[1:]:
        for run in extra.runs:
            run.text = ""

def mark_all_pages(doc, text: str):
    # Headers repeat on all pages, including special first/even page layouts.
    for index,section in enumerate(doc.sections):
        for kind in ("header", "first_page_header", "even_page_header",
                     "footer", "first_page_footer", "even_page_footer"):
            obj=getattr(section,kind)
            if obj.is_linked_to_previous:
                if index:
                    continue
                obj.is_linked_to_previous=False
            # Preserve letterheads, existing header/footer copy and page numbering.
            if not any(text in paragraph.text for paragraph in obj.paragraphs):
                if obj.paragraphs and not obj.paragraphs[0].text.strip():
                    obj.paragraphs[0].text=text
                else:
                    obj.add_paragraph(text)


def make_draft(template: Path, review: dict, form_type: str, dest: Path) -> dict:
    check_docx(template)
    rows = validate_review(review)
    doc = Document(template)
    table, table_idx, profile = locate_table(doc, form_type)
    start, footer = get_slots(table, profile)
    available = footer - start
    # Clone a demonstrably empty template row before totals; never replace totals.
    while available < len(rows):
        blank = deepcopy(table.rows[footer - 1]._tr)
        table.rows[footer]._tr.addprevious(blank)
        footer += 1
        available += 1
    columns = profile["columns"]
    for offset, row in enumerate(rows):
        cells = table.rows[start + offset].cells
        put(cells[columns["code"]], row["boq_id"])
        put(cells[columns["description"]], row["description"])
        if "qty_unit" in columns:
            put(cells[columns["qty_unit"]], row["quantity"] + " " + row["unit"])
        else:
            put(cells[columns["quantity"]], row["quantity"])
            put(cells[columns["unit"]], row["unit"])
    # Explicit draft warning. No official numbering, prices, totals or signatures.
    mark_all_pages(doc,DRAFT_MARK)
    doc.core_properties.title = "مسودة تعبئة القسم الرابع — سُهيل — للمراجعة فقط"
    doc.core_properties.subject = "Draft, non-official, human review required"
    doc.save(dest)
    check_docx(dest)
    # Open the written artifact and check row count and exact placement.
    saved = Document(dest)
    built = saved.tables[table_idx]
    for offset, row in enumerate(rows):
        cells = built.rows[start + offset].cells
        if cells[columns["code"]].text.strip() != row["boq_id"] or \
           cells[columns["description"]].text.strip() != row["description"]:
            raise Refused("draft_roundtrip_validation_failed")
        if "qty_unit" in columns:
            if cells[columns["qty_unit"]].text.strip() != row["quantity"] + " " + row["unit"]:
                raise Refused("draft_roundtrip_quantity_unit_mismatch")
        elif (cells[columns["quantity"]].text.strip() != row["quantity"] or
              cells[columns["unit"]].text.strip() != row["unit"]):
            raise Refused("draft_roundtrip_quantity_unit_mismatch")
    return {
        "schema_version": 3,
        "kind": "suhail_part_four_draft_audit",
        "status": "draft_requires_human_review",
        "form_type": form_type,
        "tender_id": review.get("tender_id"),
        "company_id": review.get("company_id"),
        "template_sha256": digest(template),
        "output_sha256": digest(dest),
        "table_index": table_idx,
        "rows_filled": len(rows),
        "rows_unmatched": 0,
        "rows": [{"boq_id": row["boq_id"],
                  "source_locator": row["document_page_ref"],
                  "source_sha256": row["source_file_sha256"],
                  "written_fields": ["boq_id", "description", "quantity", "unit"],
                  "unit_price_written": False,
                  "line_total_written": False}
                 for row in rows],
        "unfilled_fields": ["bid_unit_prices", "bid_line_totals", "grand_total",
                            "signatures", "formal_dates", "official_issue_number"],
        "source_authenticity": "not_established",
        "printed": False, "numbered": False, "approved": False,
        "paid_model_calls": 0, "paid_model_tokens": 0,
    }

def run_cli():
    parser = argparse.ArgumentParser(description="Draft Section Four Word with verified offline tender rows")
    for opt in ("input", "stage1", "evidence", "template", "output", "audit"):
        parser.add_argument("--" + opt, required=True)
    parser.add_argument("--form-type", required=True, choices=sorted(PROFILES))
    opts = parser.parse_args()
    paths = {key: Path(getattr(opts, key)).resolve() for key in
             ("input", "stage1", "evidence", "template", "output", "audit")}
    if len({str(p) for p in paths.values()}) != len(paths):
        raise Refused("input_output_paths_overlap")
    if any(paths[k].exists() for k in ("output", "audit")):
        raise Refused("outputs_must_not_exist")
    if not paths["output"].parent.is_dir() or not paths["audit"].parent.is_dir():
        raise Refused("output_directory_must_exist")
    root = Path(__file__).resolve().parents[3]
    with tempfile.TemporaryDirectory(prefix="suhail-stage3-") as tmp:
        recomputed = Path(tmp) / "verified_stage2.json"
        # Re-verify ALL locally hashed documents and original Stage 1 output
        # through the Stage 2 binder before drafting anything.
        proc = subprocess.run(
            ["node", str(root / "scripts/suhail_tender_bind_evidence.mjs"),
             "--input", str(paths["input"]), "--review", str(paths["stage1"]),
             "--evidence", str(paths["evidence"]), "--output", str(recomputed)],
            cwd=root, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            timeout=90, check=False)
        if proc.returncode:
            raise Refused("stage2_source_reverification_failed")
        review = json.loads(recomputed.read_text(encoding="utf-8"))
        tmp_docx = Path(tmp) / "draft.docx"
        audit = make_draft(paths["template"], review, opts.form_type, tmp_docx)
        # Exclusive create: no pre-existing output can be overwritten.
        fd1 = os.open(paths["output"], os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        try:
            with os.fdopen(fd1, "wb") as out, tmp_docx.open("rb") as src:
                while True:
                    data = src.read(1048576)
                    if not data:
                        break
                    out.write(data)
            fd2 = os.open(paths["audit"], os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            try:
                with os.fdopen(fd2, "w", encoding="utf-8") as out:
                    json.dump(audit, out, ensure_ascii=False, indent=2)
                    out.write("\n")
            except Exception:
                paths["audit"].unlink(missing_ok=True)
                raise
        except Exception:
            paths["output"].unlink(missing_ok=True)
            raise
    print(json.dumps({"status": "draft_requires_human_review",
                      "rows_filled": audit["rows_filled"], "paid_model_tokens": 0},
                     ensure_ascii=False))

if __name__ == "__main__":
    try:
        run_cli()
    except (Refused, OSError, ValueError, subprocess.TimeoutExpired, KeyError) as err:
        print("Section Four draft refused: " + str(err), file=sys.stderr)
        raise SystemExit(1)
