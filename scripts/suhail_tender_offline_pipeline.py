#!/usr/bin/env python3
"""SUHAIL Tender Compiler full local Stage 1→4 pipeline; STOP before API router.

Creates a single immutable review directory. Never invokes factory.py / printer /
Cloudflare / LLM. Only local source files and verified outputs.
"""
from __future__ import annotations
import argparse
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "bot/laptop/factory"))
import tender_evidence_extract as extractor
import tender_proposal_complete as proposal
import tender_requirements_v2 as requirements_v2

REF = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}$")
MAX_PAYLOAD = 3 * 1024 * 1024

class Refused(ValueError):
    pass

def confine_source_dir(input_path: Path, source: dict) -> tuple[str, Path]:
    if not isinstance(source, dict) or not REF.fullmatch(str(source.get("ref",""))):
        raise Refused("invalid_ref")
    relative = source.get("path")
    if (not isinstance(relative, str) or not relative or len(relative) > 255 or
        "\\" in relative or Path(relative).is_absolute() or
        any(part in ("", ".", "..") for part in relative.split("/"))):
        raise Refused("invalid_relative_document_path")
    root = input_path.parent.resolve()
    candidate = root / relative
    if candidate.is_symlink():
        raise Refused("symlink_input_rejected")
    absolute = candidate.resolve(strict=True)
    if not absolute.is_relative_to(root) or not absolute.is_file():
        raise Refused("document_escape_or_not_file")
    if absolute.stat().st_size > 25*1024*1024:
        raise Refused("oversized_document")
    return source["ref"], absolute

def command(args: list[str]) -> None:
    proc = subprocess.run(args, cwd=ROOT, capture_output=True, text=True, timeout=90)
    if proc.returncode != 0:
        # Never echo untrusted full inputs. Preserve only the step name.
        raise Refused("failed_pipeline_step:" + Path(args[1]).name)

def dump(path: Path, obj) -> None:
    path.write_text(json.dumps(obj, ensure_ascii=False, indent=2)+"\n", encoding="utf-8")

def perform(input_path: Path, template: Path, form: str,
            output_dir: Path, pricing: Path | None):
    if output_dir.exists() or not output_dir.parent.is_dir():
        raise Refused("output_directory_must_not_exist")
    if input_path.stat().st_size > MAX_PAYLOAD:
        raise Refused("input_too_large")
    payload = proposal.load_json(input_path)
    sources = payload.get("source_files", [])
    if not isinstance(sources, list) or len(sources) > 20:
        raise Refused("source_file_limit_20")
    docs, refs, source_paths = [], set(), []
    for item in sources:
        ref, path = confine_source_dir(input_path, item)
        if ref in refs:
            raise Refused("duplicate_document_ref")
        refs.add(ref)
        result = extractor.extract_one(ref, path)
        expected = item.get("expected_sha256")
        if expected is not None and (not isinstance(expected, str) or
                                     expected.lower()!=result["sha256"]):
            raise Refused("document_changed_vs_expected_digest")
        docs.append(result)
        source_paths.append((ref,path,result["sha256"]))
    with tempfile.TemporaryDirectory(prefix=".suhail-tender-", dir=output_dir.parent) as temp:
        staging = Path(temp)
        stage1 = staging / "STAGE1_REVIEW.json"
        evidence = staging / "STAGE2_EVIDENCE.json"
        stage2 = staging / "STAGE2_RECONCILED.json"
        command(["node", str(ROOT / "scripts/suhail_tender_compile.mjs"),
                 "--input", str(input_path), "--output", str(stage1)])
        dump(evidence, {
            "schema_version":2, "kind":"suhail_local_source_evidence",
            "documents":docs, "paid_model_calls":0,"paid_model_tokens":0,
            "production_authorization":False})
        command(["node", str(ROOT / "scripts/suhail_tender_bind_evidence.mjs"),
                 "--input", str(input_path), "--review", str(stage1),
                 "--evidence", str(evidence), "--output", str(stage2)])
        review = proposal.load_json(stage2)
        # R18: conservative pre-draft clause review from SAME verified source bytes.
        # It never grants permission to enter a tender or emit an official letter.
        reqs=requirements_v2.build(
            source_paths, review["tender_id"], review["company_id"])
        dump(staging/"TENDER_REQUIREMENTS_REVIEW_ONLY.json", reqs)
        unmatched = review["source_reconciliation"]["differences"]
        missing = review.get("missing_inputs", [])
        caution = [w for doc in docs for w in doc.get("warnings", [])]
        problems = [{"type":"unmatched_or_conflicting_boq","details":unmatched}] if unmatched else []
        if not review["part_four"]["rows"]:
            problems.append({"type":"missing_boq", "details":[]})
        if len(review["part_four"]["rows"]) > 400:
            problems.append({"type":"stage3_row_limit_400","details":[]})
        if caution:
            problems.append({"type":"source_extraction_warnings","details":caution})
        summary = {
            "kind":"suhail_tender_offline_pipeline_summary",
            "schema_version":1,
            "tender_id":review["tender_id"],"company_id":review["company_id"],
            "source_documents":len(docs), "matched_boq_rows":review["source_reconciliation"]["matched_rows"],
            "total_boq_rows":review["source_reconciliation"]["total_rows"],
            "missing_inputs":missing,
            "issues":problems,
            "model_router_activated":False, "external_calls":0, "paid_model_tokens":0,
            "approved":False,"official_number":None,"printed":False,
            "factory_submitted":False
        }
        # Operator can later create a SEPARATE, explicitly unapproved bid-price sheet;
        # known supplier costs are never copied into these bid-price placeholders.
        dump(staging/"PROPOSED_PRICING_TEMPLATE_UNAPPROVED.json",{
            "schema_version":1, "kind":"suhail_proposed_bid_prices",
            "tender_id":review["tender_id"], "company_id":review["company_id"],
            "currency":"IQD",
            "items":[{
                "boq_id":r["boq_id"], "unit_price_iqd":None,
                "basis":"operator_supplied_for_review",
                "bid_price_status":"unapproved", "supplier_cost_is_bid_price":False
            } for r in review["part_four"]["rows"]]
        })
        if problems and (unmatched or not review["part_four"]["rows"] or len(review["part_four"]["rows"])>400):
            summary["result"]="needs_source_review_no_word_created"
            dump(staging/"API_ROUTER_BOUNDARY_DISABLED.json",
                 proposal.api_router_boundary(review,{
                     "missing_proposed_prices":[r["boq_id"] for r in review["part_four"]["rows"]]}))
            dump(staging / "SUMMARY_REVIEW_ONLY.json", summary)
        else:
            prices = proposal.load_json(pricing) if pricing else None
            draft = staging / "PART4_PRICE_PROPOSAL_DRAFT.docx"
            audit = proposal.build_price_proposal(template, review, form, prices, draft)
            handoff = proposal.factory_request_draft(review, draft.name, audit)
            boundary = proposal.api_router_boundary(review, audit)
            dump(staging/"PART4_PRICE_PROPOSAL_AUDIT.json", audit)
            dump(staging/"FACTORY_HANDOFF_REVIEW_ONLY.json", handoff)
            dump(staging/"API_ROUTER_BOUNDARY_DISABLED.json", boundary)
            summary["result"]="word_draft_created_requires_human_review"
            summary["prices_unprovided"]=audit["missing_proposed_prices"]
            dump(staging / "SUMMARY_REVIEW_ONLY.json", summary)
        # R18 independent cross-check; conclusions stay review-only even if
        # zero blocking integrity issues. Run before exposing any artifacts.
        word_file=staging/"PART4_PRICE_PROPOSAL_DRAFT.docx"
        draft_audit=(proposal.load_json(staging/"PART4_PRICE_PROPOSAL_AUDIT.json")
                     if word_file.exists() else None)
        independent=requirements_v2.independent_audit(
            payload, {"documents":docs}, review, reqs,
            word_file if word_file.exists() else None,draft_audit)
        dump(staging/"TENDER_INDEPENDENT_AUDIT_REVIEW_ONLY.json", independent)
        summary["requirements_review"]={
            "possible_clauses":reqs["coverage"]["possible_clauses_found"],
            "topics_not_observed":len(reqs["coverage"]["topics_not_observed_in_readable_text"]),
            "source_warnings":len(reqs["warnings"]),
            "independent_status":independent["status"],
            "blocking_links":sum(i["severity"]=="blocking_review" for i in independent["issues"]),
            "human_entry_decision_required":True,
            "ai_calls":0
        }
        # Re-write summary with review metadata included.
        dump(staging/"SUMMARY_REVIEW_ONLY.json", summary)
        output_dir.mkdir(mode=0o700)
        try:
            for p in staging.iterdir():
                os.replace(p, output_dir / p.name)
        except Exception:
            for p in output_dir.iterdir():
                p.unlink()
            output_dir.rmdir()
            raise
    return summary

def main():
    p = argparse.ArgumentParser(description="Suhail tender processing offline, zero API tokens")
    p.add_argument("--input", required=True)
    p.add_argument("--template", required=True)
    p.add_argument("--form-type", choices=sorted(proposal.part4.PROFILES), required=True)
    p.add_argument("--output-dir", required=True)
    p.add_argument("--pricing", help="Separate UNAPPROVED operator proposed prices")
    a = p.parse_args()
    inp = Path(a.input).resolve(strict=True)
    template = Path(a.template).resolve(strict=True)
    out = Path(a.output_dir).resolve()
    prices = Path(a.pricing).resolve(strict=True) if a.pricing else None
    if out in [inp,template,prices] or any(out in x.parents for x in [inp,template,prices] if x):
        raise Refused("output_overlaps_input")
    result = perform(inp,template,a.form_type,out,prices)
    print(json.dumps({"result":result["result"],"output":str(out),"tokens":0},ensure_ascii=False))

if __name__ == "__main__":
    try:
        main()
    except (Refused, proposal.Refused, proposal.part4.Refused,
            ValueError, OSError, KeyError, subprocess.TimeoutExpired) as error:
        print("Offline pipeline refused: "+str(error),file=sys.stderr)
        raise SystemExit(1)
