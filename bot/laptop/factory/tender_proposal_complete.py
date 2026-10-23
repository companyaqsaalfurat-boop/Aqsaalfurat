#!/usr/bin/env python3
"""SUHAIL Tender Compiler Stage 4: reviewed-price PROPOSAL and factory handoff draft.
No official issuance, printer, Windows agent, network, LLM, or approval.
Every source review is recomputed from locally hashed files on each CLI run.
"""
from __future__ import annotations
import argparse
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
from typing import Any
from docx import Document
import tender_part4_fill as part4

MAX_JSON_BYTES = 3 * 1024 * 1024
MONEY = re.compile(r"^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$")
ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}$")
DEFAULT_DRAFT = "مسودة داخلية — الأسعار مقترحة وغير معتمدة، ممنوع الإصدار والإرسال والطباعة"

class Refused(ValueError):
    pass

def load_json(path: Path) -> dict:
    if path.is_symlink() or not path.is_file() or path.stat().st_size > MAX_JSON_BYTES:
        raise Refused("invalid_json_file")
    obj = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(obj, dict):
        raise Refused("json_object_required")
    return obj

def money(value: Any) -> Decimal:
    if not isinstance(value, str) or not MONEY.fullmatch(value):
        raise Refused("invalid_price_iqd_decimal")
    try:
        amount = Decimal(value)
    except InvalidOperation as exc:
        raise Refused("invalid_price_iqd") from exc
    if amount <= 0:
        raise Refused("price_must_be_positive")
    return amount

def decimal_str(amount: Decimal) -> str:
    return format(amount.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP), "f")

def verify_price_schedule(review: dict, schedule: dict | None) -> dict:
    """Price amounts are ALWAYS *proposed*, even if submitted by an operator."""
    rows = part4.validate_review(review)
    if schedule is None:
        return {}
    if (schedule.get("kind") != "suhail_proposed_bid_prices" or
        schedule.get("schema_version") != 1 or
        schedule.get("tender_id") != review.get("tender_id") or
        schedule.get("company_id") != review.get("company_id") or
        schedule.get("currency") != "IQD" or
        not isinstance(schedule.get("items"), list) or
        len(schedule["items"]) > 400):
        raise Refused("invalid_or_wrong_tender_price_schedule")
    by_id = {str(r["boq_id"]): r for r in rows}
    proposals = {}
    for item in schedule["items"]:
        if not isinstance(item, dict) or not ID.fullmatch(str(item.get("boq_id", ""))):
            raise Refused("invalid_price_item_id")
        item_id = item["boq_id"]
        if item_id not in by_id or item_id in proposals:
            raise Refused("unrecognized_or_duplicate_price_item")
        if (item.get("basis") != "operator_supplied_for_review" or
            item.get("bid_price_status") != "unapproved" or
            item.get("supplier_cost_is_bid_price") is not False):
            raise Refused("unapproved_proposal_only")
        raw = item.get("unit_price_iqd")
        amount = money(raw)
        quantity = Decimal(by_id[item_id]["quantity"])
        total = quantity * amount
        if total > Decimal("999999999999999.99") or total.as_tuple().exponent < -16:
            raise Refused("proposal_total_out_of_range")
        proposals[item_id] = {
            "unit_price_iqd": decimal_str(amount),
            "line_total_iqd": decimal_str(total),
            "provenance": "manual_price_unverified",
            "evidence_status": "no_verified_bid_price_evidence",
        }
    return proposals

def build_price_proposal(template: Path, review: dict, form_type: str,
                         price_schedule: dict | None, output: Path) -> dict:
    """Creates Word with prices only when operator explicitly submitted them as proposals."""
    proposals = verify_price_schedule(review, price_schedule)
    audit = part4.make_draft(template, review, form_type, output)
    doc = Document(output)
    table, table_idx, profile = part4.locate_table(doc, form_type)
    if table_idx != audit["table_index"]:
        raise Refused("table_position_changed")
    start = profile["start"]
    line_audit = []
    grand = Decimal("0")
    missing = []
    for i, row in enumerate(review["part_four"]["rows"]):
        bid = proposals.get(row["boq_id"])
        cells = table.rows[start + i].cells
        for money_col in profile["price_columns"].values():
            if money_col >= len(cells) or any(
                cells[money_col]._tc is cells[j]._tc
                for j in range(len(cells)) if j != money_col
            ):
                raise Refused("unsafe_merged_money_cells")
        # Normalize only visual decimals. Source review and SHA-bound audits retain exact values.
        display_qty = format(Decimal(row["quantity"]).normalize(), "f")
        if form_type == "works_boq":
            part4.put(cells[profile["columns"]["quantity"]], display_qty)
        else:
            part4.put(cells[profile["columns"]["qty_unit"]], display_qty + " " + row["unit"])
        if bid:
            unit_col = profile["price_columns"]["unit"]
            total_col = profile["price_columns"]["total"]
            for col in (unit_col, total_col):
                if not part4.empty_slot(cells[col].text):
                    raise Refused("nonblank_price_cell_refused")
            part4.put(cells[unit_col], bid["unit_price_iqd"])
            part4.put(cells[total_col], bid["line_total_iqd"])
            grand += Decimal(bid["line_total_iqd"])
        else:
            missing.append(row["boq_id"])
        line_audit.append({
            "boq_id": row["boq_id"],
            "source_locator": row["document_page_ref"],
            "source_sha256": row["source_file_sha256"],
            "proposed_unit_price_iqd": bid["unit_price_iqd"] if bid else None,
            "proposed_line_total_iqd": bid["line_total_iqd"] if bid else None,
            "status": "unapproved_proposal_only" if bid else "price_missing",
        })
    part4.mark_all_pages(doc,DEFAULT_DRAFT)
    doc.core_properties.title = "مسودة القسم الرابع — مقترح أسعار — ليست وثيقة تقديم"
    doc.save(output)
    part4.check_docx(output)
    check = Document(output)
    ctable = check.tables[table_idx]
    for i, row in enumerate(line_audit):
        cells = ctable.rows[start + i].cells
        if cells[profile["columns"]["code"]].text.strip() != row["boq_id"]:
            raise Refused("postsave_row_mismatch")
        if row["proposed_unit_price_iqd"] is not None:
            col = profile["price_columns"]["unit"]
            if cells[col].text.strip() != row["proposed_unit_price_iqd"]:
                raise Refused("postsave_price_mismatch")
    audit.update({
        "schema_version": 4, "kind": "suhail_part_four_price_proposal_audit",
        "output_sha256": part4.digest(output),
        "rows": line_audit, "proposed_priced_rows": len(proposals),
        "missing_proposed_prices": missing,
        "total_proposal_value_iqd_if_complete": decimal_str(grand) if not missing else None,
        "sum_of_supplied_proposals_iqd_not_bid_total": decimal_str(grand),
        "pricing_status": "all_unapproved_operator_proposals" if proposals else "prices_unprovided",
        "approved": False, "printed": False, "numbered": False,
        "supplier_prices_never_treated_as_bid_prices": True,
        "grand_total_in_official_template_filled": False,
        "paid_model_calls": 0, "paid_model_tokens": 0,
    })
    return audit

def factory_request_draft(review: dict, word_path: str, audit: dict) -> dict:
    """Interface shape for human review; never writes into factory watched folders."""
    return {
        "schema_version": 1, "kind": "suhail_factory_handoff_review_only",
        "tender_id": review["tender_id"], "company_id": review["company_id"],
        "source_draft_sha256": audit["output_sha256"],
        "part_four_draft_file": word_path,
        "company_recipe_mapping": None, "entity_recipe_mapping": None,
        "factory_command": None,
        "items": [
            {"boq_id": r["boq_id"], "description": r["description"],
             "unit": r["unit"], "quantity": r["quantity"],
             "proposed_unit_price_iqd_unapproved": next((p["proposed_unit_price_iqd"] for p in audit["rows"]
                            if p["boq_id"] == r["boq_id"]), None)}
            for r in review["part_four"]["rows"]
        ],
        "unmet_requirements": [
            "verify_source_authenticity", "manager_review_of_analysis",
            "verify_bid_prices", "map_company_and_entity_recipe",
            "obtain_server_side_execution_authorization",
        ],
        "state": "review_only_not_submitted",
        "may_submit_to_factory": False, "may_print": False,
        "may_issue_number": False, "may_submit_tender": False,
        "paid_model_tokens": 0,
    }

def api_router_boundary(review: dict, audit: dict) -> dict:
    """Minimal typed unresolved issues for FUTURE router. NEVER sends data/models."""
    outstanding = []
    for candidate in review.get("ai_escalation_candidates", [])[:30]:
        if not isinstance(candidate, dict):
            continue
        code = str(candidate.get("reason", "manual_interpretation"))
        if not re.fullmatch(r"[a-z0-9_-]{1,100}", code):
            code = "human_interpretation_required"
        outstanding.append({
            "reason_code": code,
            "source_locator": str(candidate.get("source", ""))[:200],
            "state": "needs_human_triage_before_any_ai",
        })
    for item in review.get("source_reconciliation", {}).get("differences", [])[:100]:
        outstanding.append({
            "reason_code": str(item.get("reason", "source_mismatch"))[:100],
            "boq_id": str(item.get("boq_id", ""))[:120],
            "state": "requires_source_correction_not_ai_guess",
        })
    return {
        "schema_version": 1, "kind": "suhail_api_router_boundary_not_enabled",
        "tender_id": review["tender_id"], "company_id": review["company_id"],
        "workflow": "tender_compiler", "request_calls": [],
        "unresolved_for_future_triage": outstanding,
        "unverified_bid_prices": audit["missing_proposed_prices"],
        "routing_policy": "local_first_llm_disabled_pending_separate_approval",
        "prohibited_actions": ["enter_tender", "number", "print", "submit", "file_write_to_watched_queue"],
        "paid_model_calls": 0, "paid_model_tokens": 0,
        "enabled": False,
    }

def run_cli():
    ap = argparse.ArgumentParser(description="Create unnumbered tender price proposal. No AI.")
    for key in ("input", "stage1", "evidence", "template", "output-dir"):
        ap.add_argument("--" + key, required=True)
    ap.add_argument("--pricing", help="Separate operator-proposed price schedule; NOT approved prices")
    ap.add_argument("--form-type", choices=sorted(part4.PROFILES), required=True)
    args = ap.parse_args()
    outdir = Path(args.output_dir).resolve()
    if outdir.exists() or not outdir.parent.is_dir():
        raise Refused("output_directory_must_not_exist")
    paths = [Path(getattr(args, key)).resolve() for key in ("input","stage1","evidence","template")]
    if args.pricing:
        paths.append(Path(args.pricing).resolve())
    if outdir in paths or any(outdir in p.parents for p in paths):
        raise Refused("output_overlap")
    repo = Path(__file__).resolve().parents[3]
    with tempfile.TemporaryDirectory(prefix="suhail-proposal-") as temp:
        tmp = Path(temp)
        verified = tmp / "stage2_verified.json"
        cmd = ["node", str(repo/"scripts/suhail_tender_bind_evidence.mjs"),
               "--input", str(paths[0]), "--review", str(paths[1]),
               "--evidence", str(paths[2]), "--output", str(verified)]
        check = subprocess.run(cmd, cwd=repo, capture_output=True, timeout=90)
        if check.returncode:
            raise Refused("local_document_reverification_failed")
        review = load_json(verified)
        pricing = load_json(Path(args.pricing)) if args.pricing else None
        docx = tmp / "PART4_PRICE_PROPOSAL_DRAFT.docx"
        audit = build_price_proposal(paths[3], review, args.form_type, pricing, docx)
        factory = factory_request_draft(review, docx.name, audit)
        boundary = api_router_boundary(review, audit)
        (tmp / "PART4_PRICE_PROPOSAL_AUDIT.json").write_text(
            json.dumps(audit, ensure_ascii=False, indent=2)+"\n", encoding="utf-8")
        (tmp / "FACTORY_HANDOFF_REVIEW_ONLY.json").write_text(
            json.dumps(factory, ensure_ascii=False, indent=2)+"\n", encoding="utf-8")
        (tmp / "API_ROUTER_BOUNDARY_DISABLED.json").write_text(
            json.dumps(boundary, ensure_ascii=False, indent=2)+"\n", encoding="utf-8")
        # Publish outputs as a group. Do not touch existing paths.
        outdir.mkdir(mode=0o700)
        try:
            for child in tmp.iterdir():
                os.replace(child, outdir / child.name)
        except Exception:
            for child in outdir.iterdir():
                child.unlink()
            outdir.rmdir()
            raise
    print(json.dumps({"status":"draft_requires_human_review",
                      "output_dir":str(outdir),"prices_proposed":audit["proposed_priced_rows"],
                      "tokens":0},ensure_ascii=False))

if __name__ == "__main__":
    try:
        run_cli()
    except (Refused, part4.Refused, OSError, ValueError, KeyError, subprocess.TimeoutExpired) as exc:
        print("Tender proposal refused: " + str(exc), file=sys.stderr)
        sys.exit(1)
