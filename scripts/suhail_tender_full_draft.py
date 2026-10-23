#!/usr/bin/env python3
"""ONE command SUHAIL offline tender draft, optional isolated legacy factory + safe AI review plan.

No direct server route, cloud deploy, real print queue, Telegram, PIN, or owner approval action.
"""
from __future__ import annotations
import argparse
import json
import os
from pathlib import Path
import shutil
import sys
import tempfile

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/"scripts"))
import suhail_tender_offline_pipeline as offline
import suhail_tender_prepare_factory as factory
import suhail_tender_ai_router as router

BLOCKED_DIR_NAMES = {"طلبات","للطباعة","PRINT_QUEUE","print_queue","outgoing","صادر"}

class Refused(ValueError): pass
def run(args):
    out=Path(args.output_dir).resolve()
    if out.exists() or not out.parent.is_dir():
        raise Refused("output_must_be_new")
    if BLOCKED_DIR_NAMES.intersection(out.parts):
        raise Refused("watched_or_official_queue_output_refused")
    src=Path(args.input).resolve(strict=True)
    template=Path(args.template).resolve(strict=True)
    mapping=factory.read(Path(args.mapping)) if args.mapping else None
    snapshot=Path(args.factory_snapshot).resolve() if args.factory_snapshot else None
    if snapshot and not mapping:
        raise Refused("snapshot_requires_explicit_mapping")
    with tempfile.TemporaryDirectory(prefix="suhail-offline-run-",dir=out.parent) as td:
        td=Path(td)
        compiled=td/"COMPILED"
        summary=offline.perform(src,template,args.form_type,compiled,
                                  Path(args.pricing).resolve(strict=True) if args.pricing else None)
        factory_result={"factory_rendered":False,"not_attempted":"missing_price_or_mapping"}
        if mapping and summary["result"]=="word_draft_created_requires_human_review":
            try:
                factory_result=factory.execute(compiled,mapping,td/"FACTORY",
                                               snapshot)
            except factory.Unsafe as ex:
                factory_result={"factory_rendered":False,"refusal":str(ex)}
        if args.config and args.triage:
            config=router.read(Path(args.config))
            triage=router.read(Path(args.triage))
            ai=router.route(config,triage,
                     Path(args.budget_ledger) if args.budget_ledger else None,
                     bool(args.execute_paid_review))
        elif args.execute_paid_review:
            raise Refused("paid_review_requires_config_and_manual_triage")
        else:
            ai={"mode":"disabled","paid_model_calls":0,"paid_model_tokens":0}
        deliver={
          "kind":"suhail_tender_full_draft_not_official","result":summary["result"],
          "tender_id":summary["tender_id"],"company_id":summary["company_id"],
          "factory":factory_result, "ai_review":ai,
          "printed":False,"numbered":False,"submitted":False,
          "human_checks_required":True,
          "deployment":"none","company_live_files_modified":False
        }
        out.mkdir(mode=0o700)
        try:
            shutil.copytree(compiled,out/"COMPILER_REVIEW")
            if (td/"FACTORY").is_dir():
                shutil.copytree(td/"FACTORY",out/"FACTORY_DRAFT_REVIEW")
            (out/"FINAL_RUN_REPORT.json").write_text(json.dumps(deliver,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
        except Exception:
            shutil.rmtree(out)
            raise
    return deliver

def main():
    ap=argparse.ArgumentParser(description="Safe tender package draft (local, no paid AI by default)")
    ap.add_argument("--input",required=True)
    ap.add_argument("--template",required=True)
    ap.add_argument("--form-type",required=True,choices=["works_boq","goods_supply"])
    ap.add_argument("--pricing",help="Operator-created proposed price file, unapproved")
    ap.add_argument("--mapping",help="Owner-confirmed exact company/issuer recipe mapping")
    ap.add_argument("--factory-snapshot",help="Isolated factory data copy; NOT real watched data")
    ap.add_argument("--config",help="Explicit AI models/rates/budgets JSON")
    ap.add_argument("--triage",help="Manually reviewed, bounded AI excerpts")
    ap.add_argument("--budget-ledger",help="SQLite ledger if paid AI explicitly enabled")
    ap.add_argument("--execute-paid-review",action="store_true")
    ap.add_argument("--output-dir",required=True)
    a=ap.parse_args()
    print(json.dumps(run(a),ensure_ascii=False))
if __name__=="__main__":
    try:main()
    except (Refused,offline.Refused,factory.Unsafe,router.Refused,OSError,ValueError) as e:
        print("Refused: "+str(e),file=sys.stderr)
        sys.exit(1)
