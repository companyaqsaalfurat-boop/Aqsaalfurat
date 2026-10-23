#!/usr/bin/env python3
"""SUHAIL: local-only bridge from verified Tender Compiler reviews to the existing AQSA tender factory.

Never writes into the live data root or watched job queues. No AI, no Windows agent,
no official number, no printing, no production deployment.
"""
from __future__ import annotations
import argparse
from decimal import Decimal, InvalidOperation
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
SAFE = re.compile(r"^[\w .:/()\-]{1,180}$",re.UNICODE)
ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}$")
# Entity recipe is a filename STEM, never a path.
RECIPE_ID = re.compile(r"^[\w][\w -]{0,99}$",re.UNICODE)
MAX_DATA_BYTES = 70 * 1024 * 1024

class Unsafe(ValueError):
    pass

def read(path:Path):
    if not path.is_file() or path.stat().st_size > 4*1024*1024:
        raise Unsafe("missing_or_oversize_json")
    return json.loads(path.read_text(encoding="utf-8"))

def write(path:Path, obj):
    with path.open("x",encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, indent=2)
        f.write("\n")

def digest(path:Path)->str:
    h=sha256()
    with path.open("rb") as f:
        for block in iter(lambda:f.read(128*1024),b""):
            h.update(block)
    return h.hexdigest()

def valid_text(v, name:str, length=180):
    if not isinstance(v,str) or not v.strip() or len(v)>length or "\x00" in v or any(c in v for c in "\r\n"):
        raise Unsafe("invalid_"+name)
    return v.strip()

def require_safe_folder(snapshot: Path):
    if not snapshot.is_dir() or snapshot.is_symlink():
        raise Unsafe("factory_snapshot_missing_or_symlink")
    total = 0
    # No links, not even internal ones. Never follow an external data path.
    for p in snapshot.rglob("*"):
        if p.is_symlink():
            raise Unsafe("snapshot_symlink_refused")
        if p.is_file():
            total += p.stat().st_size
            if total > MAX_DATA_BYTES:
                raise Unsafe("snapshot_too_large")
    if not (snapshot/"الشركات.json").is_file() or not (snapshot/"الجهات").is_dir():
        raise Unsafe("snapshot_missing_company_or_recipes")

def prepare(compiled:Path, mapping:dict)->tuple[dict,dict]:
    summary=read(compiled/"SUMMARY_REVIEW_ONLY.json")
    review=read(compiled/"STAGE2_RECONCILED.json")
    audit=read(compiled/"PART4_PRICE_PROPOSAL_AUDIT.json")
    doc=compiled/"PART4_PRICE_PROPOSAL_DRAFT.docx"
    if summary.get("result")!="word_draft_created_requires_human_review":
        raise Unsafe("source_review_incomplete")
    if summary.get("issues") or review.get("source_reconciliation",{}).get("differences"):
        raise Unsafe("source_reconciliation_unresolved")
    if (audit.get("output_sha256")!=digest(doc) or audit.get("approved") is not False
        or audit.get("printed") is not False or audit.get("numbered") is not False):
        raise Unsafe("untrusted_part4_or_modified_file")
    tender_id=review.get("tender_id")
    company_id=review.get("company_id")
    if (mapping.get("tender_id")!=tender_id or mapping.get("company_id")!=company_id or
        summary.get("tender_id")!=tender_id or summary.get("company_id")!=company_id or
        audit.get("missing_proposed_prices")):
        raise Unsafe("identity_or_price_mismatch")
    if mapping.get("reviewed_by_owner") is not True:
        raise Unsafe("requires_manual_company_and_recipe_mapping")
    company=valid_text(mapping.get("company_key"),"company_key",100)
    entity=valid_text(mapping.get("entity_recipe"),"entity_recipe",100)
    if not RECIPE_ID.fullmatch(entity) or entity.strip()!=entity:
        raise Unsafe("unsafe_entity_recipe_name")
    number=valid_text(mapping.get("invitation_number"),"invitation_number",100)
    title=valid_text(review.get("title"),"tender_title",400)
    deadline=valid_text(review.get("deadline"),"closing",30)
    import datetime
    try: datetime.date.fromisoformat(deadline)
    except ValueError as exc: raise Unsafe("invalid_deadline") from exc
    rows=review.get("part_four",{}).get("rows",[])
    audits=audit.get("rows",[])
    if not rows or len(rows)!=len(audits) or len(rows)>400:
        raise Unsafe("audit_rows_mismatch")
    byid={x.get("boq_id"):x for x in audits}
    if len(byid)!=len(rows): raise Unsafe("duplicate_audit_row")
    items=[]
    for row in rows:
        a=byid.get(row.get("boq_id"))
        if not a or a.get("source_sha256")!=row.get("source_file_sha256") or not a.get("source_locator"):
            raise Unsafe("missing_source_evidence")
        raw=a.get("proposed_unit_price_iqd")
        if raw is None: raise Unsafe("unpriced_item")
        try:
            price=Decimal(str(raw))
            qty=Decimal(str(row["quantity"]))
        except (InvalidOperation, KeyError,TypeError) as exc: raise Unsafe("invalid_numeric_field") from exc
        if not qty.is_finite() or qty<=0 or not price.is_finite() or price<0:
            raise Unsafe("invalid_numeric_value")
        line = Decimal(str(a["proposed_line_total_iqd"]))
        if (qty*price).quantize(Decimal(".01")) != line.quantize(Decimal(".01")):
            raise Unsafe("unapproved_price_mismatch")
        items.append({"name":valid_text(row.get("description"),"row_description",400),
                     "unit":valid_text(row.get("unit"),"row_unit",40),
                     "qty":str(qty),"price":str(price),"base":None})
    job={
      "company":company,"entity":entity,"number":number,"title":title,
      "closing":deadline,"part4":"PART4_REVIEW_DRAFT.docx",
      "items":items, "no_undertakings":"لا", "percent":None,
      "notes":"مسودة آلية لغرض المراجعة فقط؛ الأسعار غير معتمدة. ممنوع الطباعة أو التقديم أو الترقيم قبل التفويض."
    }
    status={"schema_version":1,"kind":"suhail_factory_draft_bridge",
        "tender_id":tender_id,"company_id":company_id,"factory_recipe":entity,
        "factory_company":company, "source_word_sha256":audit["output_sha256"],
        "proposed_priced_items":len(items),"operator_prices_unapproved":True,
        "authorization":"review_only","may_submit":False,
        "may_print":False,"may_issue_number":False,
        "needs_before_submission":[
             "verify_document_authenticity","verify_all_issuer_requirements",
             "approve_bid_prices","verify_template_and_brand","authorized_manager_enter",
             "authorized_human_release_and_device_execution"
        ],"ai_calls":0,"ai_tokens":0}
    return job,status

def sanitize_snapshot(source:Path,dest:Path,company_key:str,entity_recipe:str):
    """Make a bounded, offline-only snapshot; never trust external archive paths."""
    require_safe_folder(source)
    companies=read(source/"الشركات.json")
    if company_key not in companies:
        raise Unsafe("company_key_not_exact")
    if not isinstance(entity_recipe,str) or not RECIPE_ID.fullmatch(entity_recipe) or entity_recipe.strip()!=entity_recipe:
        raise Unsafe("unsafe_entity_recipe_name")
    recipes_root=(source/"الجهات").resolve(strict=True)
    recipe=(recipes_root/(entity_recipe+".json")).resolve()
    if (not recipe.is_relative_to(recipes_root) or recipe.is_symlink()
        or not recipe.is_file()):
        raise Unsafe("entity_recipe_not_exact")
    destination_recipe=(dest/"الجهات"/(entity_recipe+".json")).resolve()
    if not destination_recipe.is_relative_to((dest/"الجهات").resolve()):
        raise Unsafe("unsafe_entity_recipe_destination")
    dest.mkdir()
    (dest/"الجهات").mkdir()
    config=json.loads(json.dumps(companies[company_key], ensure_ascii=False))
    for fld in ("مسار_نموذج_الكتاب",):
        config[fld]=""
    letter=config.get("نموذج_الكتاب","")
    # Company letterhead must be a local filename, not an external or absolute path.
    if not isinstance(letter,str) or Path(letter).name!=letter or not letter.lower().endswith(".docx"):
        raise Unsafe("unsafe_company_letterhead")
    src_letter=source/letter
    if not src_letter.is_file():
        raise Unsafe("local_letterhead_missing")
    shutil.copyfile(src_letter,dest/letter)
    profile=read(recipe)
    # Never let profile copy attachments or extra files outside the isolated snapshot.
    for key in ("ملفات_ثابتة",):
        refs=profile.get(key) or []
        if not isinstance(refs,list) or len(refs)>25:
            raise Unsafe("unsafe_recipe_files")
        for name in refs:
            if not isinstance(name,str) or Path(name).name!=name or not (source/name).is_file():
                raise Unsafe("unavailable_recipe_fixed_file")
            shutil.copyfile(source/name,dest/name)
    write(dest/"الشركات.json",{company_key:config})
    write(dest/"الجهات"/(entity_recipe+".json"),profile)
    write(dest/"الإعدادات.json",{"مجلد_الأرشيف":str(dest/"empty_archive")})
    (dest/"empty_archive").mkdir()
    # No internal documents are automatically copied. Their absence remains in missing list.

def execute(compiled:Path, mapping:dict, target:Path, snapshot:Path|None=None):
    if target.exists() or not target.parent.is_dir() or target.is_symlink():
        raise Unsafe("output_must_be_new")
    # Reject any overlap/relative target within a real factory root or source.
    if compiled.resolve().is_relative_to(target.resolve()) or target.resolve().is_relative_to(compiled.resolve()):
        raise Unsafe("output_overlap")
    if snapshot and (target.resolve().is_relative_to(snapshot.resolve()) or
                     snapshot.resolve().is_relative_to(target.resolve())):
        raise Unsafe("snapshot_output_overlap")
    job,status=prepare(compiled,mapping)
    with tempfile.TemporaryDirectory(prefix="suhail-factory-isolated-") as workspace:
        tmp=Path(workspace)
        if snapshot is not None:
            safe=tmp/"sandbox"
            sanitize_snapshot(snapshot,safe,job["company"],job["entity"])
            shutil.copyfile(compiled/"PART4_PRICE_PROPOSAL_DRAFT.docx",safe/"PART4_REVIEW_DRAFT.docx")
        else:
            safe=None
        intermediate=tmp/"job.json"
        write(intermediate,job)
        render=None
        if safe:
            env={**os.environ,"TEMP":str(tmp/"factory-tmp"),"TMP":str(tmp/"factory-tmp"),
                 "AQSA_FACTORY_DATA":str(safe)}
            (tmp/"factory-tmp").mkdir()
            result=subprocess.run([sys.executable,str(ROOT/"bot/laptop/factory/factory.py"),
                "build",str(intermediate),"--data",str(safe),"--draft"],
                env=env,cwd=tmp,capture_output=True,text=True,timeout=180)
            if result.returncode:
                raise Unsafe("factory_draft_build_failed")
            output_lines=[l for l in result.stdout.splitlines() if l.startswith("{")]
            if not output_lines:
                raise Unsafe("factory_missing_result")
            metadata=json.loads(output_lines[-1])
            if not metadata.get("ok") or metadata.get("numbered") or not metadata.get("draft"):
                raise Unsafe("factory_draft_refused")
            render=Path(metadata["folder"])
            if not render.is_relative_to(safe):
                raise Unsafe("factory_output_escaped_snapshot")
            status["factory_rendered"]=True
            status["factory_warnings"]=metadata.get("warnings",[])
            status["factory_missing_documents"]=metadata.get("remaining",[])
            status["pages"]=metadata.get("pages")
        else:
            status["factory_rendered"]=False
            status["needs_before_render"]=["isolated_factory_snapshot_with_real_approved_letterhead_and_entity_recipe"]
        target.mkdir(mode=0o700)
        try:
            shutil.copyfile(intermediate,target/"FACTORY_JOB_REVIEW_ONLY.json")
            shutil.copyfile(compiled/"PART4_PRICE_PROPOSAL_DRAFT.docx",target/"PART4_REVIEW_DRAFT.docx")
            if render:
                shutil.copytree(render,target/"COMPLETE_PACKAGE_DRAFT_REVIEW_ONLY")
            write(target/"FACTORY_BRIDGE_AUDIT.json",status)
        except Exception:
            shutil.rmtree(target)
            raise
    return status

def main():
    parser=argparse.ArgumentParser(description="Create full tender package draft in a sandbox; no live data mutations.")
    parser.add_argument("--compiled-dir",required=True)
    parser.add_argument("--mapping",required=True,help="Owner-confirmed exact company/recipe identifiers")
    parser.add_argument("--output-dir",required=True)
    parser.add_argument("--factory-snapshot",help="Offline copy, never live factory data root")
    args=parser.parse_args()
    result=execute(Path(args.compiled_dir).resolve(),read(Path(args.mapping)),
                   Path(args.output_dir).resolve(),Path(args.factory_snapshot).resolve() if args.factory_snapshot else None)
    print(json.dumps(result,ensure_ascii=False))
if __name__=="__main__":
    try: main()
    except (Unsafe,OSError,ValueError,subprocess.TimeoutExpired) as ex:
        print("Refused: "+str(ex),file=sys.stderr)
        sys.exit(1)
