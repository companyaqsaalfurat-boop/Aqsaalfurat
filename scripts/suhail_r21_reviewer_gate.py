#!/usr/bin/env python3
"""Suhail R21 local reviewer evidence. Never deploys or sends jobs to real printers.
The report is an evidence bundle, NEVER an automated production approval.
Runtime overrides: SUHAIL_NODE_EXE and SUHAIL_PYTHON_EXE (executable paths).
"""
import argparse
import datetime
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import time

EXTERNAL_BLOCKERS = [
 "INDEPENDENT_SECURITY_REVIEW_NOT_PERFORMED",
 "WINDOWS_TWO_LAPTOP_NETWORK_TEST_NOT_PERFORMED",
 "REAL_PRINTER_PERMISSION_AND_PAPER_TEST_NOT_PERFORMED",
 "REMOTE_REVIEW_INTEGRATION_IMPLEMENTED_STAGING_AND_HARDWARE_UNVERIFIED",
 "R2_RETENTION_AND_RECOVERY_POLICY_NOT_APPROVED",
 "CONDITIONAL_DEPLOYMENT_AWAITS_SUCCESSFUL_REQUIRED_CHECKS",
]
OUTPUT_LIMIT = 5000


def get_tree_sha(root):
    """Hash distributable repository files; ignore generated reviewer outputs."""
    files={}
    for file in sorted(root.rglob("*")):
        if not file.is_file() or file.is_symlink():
            continue
        rel=file.relative_to(root).as_posix()
        if any(part in {"node_modules", ".git", "__pycache__", ".pytest_cache", ".venv"} for part in file.relative_to(root).parts):
            continue
        if rel.startswith("REVIEW_R21_OUTPUT/") or rel.endswith((".pyc",".log")):
            continue
        files[rel]=hashlib.sha256(file.read_bytes()).hexdigest()
    return files


def static_preflight(root):
    flags=["SUHAIL_R19_PILOT","SUHAIL_R20_PROCEDURES_PILOT","SUHAIL_REMOTE_REVIEW_PILOT"]
    errors=[]
    def read(relative):
        try:
            return (root/relative).read_text(encoding="utf-8")
        except (OSError, UnicodeError) as exc:
            errors.append(f"STATIC_INPUT_UNREADABLE:{relative}:{type(exc).__name__}")
            return ""
    for name in ("wrangler.jsonc","wrangler.staging.jsonc","wrangler.staging.template.jsonc"):
        config=read(name)
        # Remove JSONC comments while preserving string literals (including URLs).
        token=r'"(?:\\.|[^"\\])*"|\'(?:\\.|[^\'\\])*\'|//[^\n]*|/\*.*?\*/'
        config=re.sub(token, lambda m: "" if m[0].startswith(("//", "/*")) else m[0], config, flags=re.S)
        for flag in flags:
            pattern=r'''["']?'''+re.escape(flag)+r'''["']?\s*[:=]\s*(?:["']\s*(?:1|true|yes|on)\s*["']|(?:1|true)\b)'''
            if re.search(pattern,config,re.I):
                errors.append(f"UNSAFE_PILOT_DEFAULT:{name}:{flag}")
    worker=read("bot/cloudflare/aqsa-integration/worker.mjs")
    r20=read("bot/cloudflare/suhail-r20/procedures.mjs")
    r19=read("bot/laptop/r19_pilot_agent.py")
    if "env.SUHAIL_R20_PROCEDURES_PILOT==='1'" not in worker:
        errors.append("R20_NOT_FEATURE_GATED")
    if "source_status:'owner_declared_not_independently_verified'" not in r20:
        errors.append("R20_FALSE_VERIFICATION_RISK")
    if "PRINTER_STAGED_NOT_PRINTED" not in r19:
        errors.append("R19_PRINTER_STAGING_CONTRACT_CHANGED")
    return errors


def release_status(checks,static_errors,external=EXTERNAL_BLOCKERS):
    if static_errors or any(x["result"]=="FAIL" for x in checks):
        return "NO_GO_LOCAL_CHECKS_FAILED"
    if not checks or any(x["result"]!="PASS" for x in checks):
        return "NO_GO_LOCAL_CHECKS_BLOCKED"
    if external:
        return "NO_GO_AWAITING_INDEPENDENT_REVIEW_AND_HARDWARE_TESTS"
    return "REVIEW_REQUIRED"


def plan_checks(root, full=False):
    """Expand the package check into shell-free, portable commands with real tests."""
    env=os.environ.copy()
    node=env.get("SUHAIL_NODE_EXE") or shutil.which("node") or "node"
    python=env.get("SUHAIL_PYTHON_EXE") or sys.executable
    env["SUHAIL_NODE_EXE"]=node
    env["SUHAIL_PYTHON_EXE"]=python
    env["PYTHONIOENCODING"]="utf-8"
    env["PYTHONUTF8"]="1"
    env["PATH"]=os.pathsep.join([str(Path(node).parent),str(Path(python).parent),env.get("PATH","")])
    def node_tests(files):
        return [node,"--test","--test-reporter=tap",*files]
    checks=[
        ("python_dependencies",[python,"-c","import sys; assert sys.version_info >= (3,10); import docx, openpyxl, fitz"],"dependency"),
        ("node_runtime",[node,"--input-type=module","-e","const [a,b]=process.versions.node.split('.').map(Number); if(a<22||(a===22&&b<16))process.exit(2); await import('node:sqlite');"],"dependency"),
        ("r19_r20_unit",node_tests(["tests/suhail-r19-two-laptop.test.mjs","tests/suhail-r19-d1.test.mjs","tests/suhail-r20-procedures.test.mjs"]),"node"),
        ("remote_review_unit",node_tests(["tests/suhail-review-workflow.test.mjs","tests/suhail-review-files.test.mjs"]),"node"),
        ("docx_gate_python",[python,"-m","unittest","discover","-s","tests","-p","test_suhail_docx_gate.py","-v"],"python"),
        ("revision_integrity_python",[python,"-m","unittest","discover","-s","tests","-p","test_suhail_revision_integrity.py","-v"],"python"),
        ("r18_python",[python,"-m","unittest","discover","-s","tests","-p","test_suhail_r18_requirements.py","-v"],"python"),
        ("r21_python",[python,"-m","unittest","discover","-s","tests","-p","test_suhail_r21_gate.py","-v"],"python"),
        ("credential_scan",[python,"scripts/safety_scan.py"],None),
        ("worker_build",[node,"scripts/python_tasks.mjs","build"],None),
    ]
    if full:
        checks.append(("r16_r19_http_integrated",node_tests([
            "tests/suhail-r16-command-engine.test.mjs", "tests/suhail-r17-document-vault.test.mjs",
            "tests/suhail-r18-tender-review.test.mjs", "tests/suhail-r19-http-agent.test.mjs",
            "tests/suhail-review-http-agent.test.mjs"]),"node"))
        for relative in ("bot/single/worker.js", "bot/local-studio/server.mjs", "bot/local-studio/studio.js"):
            checks.append(("full_ci_syntax:"+relative,[node,"--check",relative],None))
        patterns=["tests/*.test.mjs","bot/aqsa-core/test/*.test.mjs","bot/cloudflare/aqsa-executor/test/*.test.mjs",
                  "bot/cloudflare/aqsa-live/test/*.test.mjs","bot/cloudflare/suhail-memory/test/*.test.mjs",
                  "bot/cloudflare/suhail-app/test/*.test.mjs","bot/cloudflare/suhail-brain/test/*.test.mjs",
                  "bot/cloudflare/suhail-notifications/test/*.test.mjs"]
        files=[file.relative_to(root).as_posix() for pattern in patterns for file in sorted(root.glob(pattern))]
        checks.extend([
            ("full_ci_node",node_tests(files),"node"),
            ("full_ci_studio",node_tests(["tests/suhail-local-studio.studio.mjs"]),"node"),
            ("full_ci_python",[python,"-m","unittest","discover","-s","tests","-p","test_*.py","-v"],"python"),
            ("full_ci_python_tasks",[node,"scripts/python_tasks.mjs","check"],None),
        ])
    return checks,env


def execute_check(name, command, root, env, timeout, test_kind=None):
    """Retain a bounded UTF-8 tail; unavailable dependencies/timeouts never pass."""
    start=time.monotonic()
    code=None
    state="BLOCKED"
    reason=""
    with tempfile.TemporaryFile() as output:
        try:
            child=subprocess.Popen(command,cwd=root,env=env,stdout=output,stderr=subprocess.STDOUT,
                                   **({"creationflags":subprocess.CREATE_NEW_PROCESS_GROUP} if os.name=="nt" else {"start_new_session":True}))
            try:
                code=child.wait(timeout=timeout)
            except subprocess.TimeoutExpired:
                reason=f"TIMEOUT_AFTER_{timeout}_SECONDS"
                try:
                    if os.name=="nt":
                        subprocess.run(["taskkill","/PID",str(child.pid),"/T","/F"],stdout=subprocess.DEVNULL,
                                       stderr=subprocess.DEVNULL,timeout=10,check=False)
                    else:
                        os.killpg(child.pid,signal.SIGKILL)
                except (OSError,subprocess.TimeoutExpired):
                    reason+=";PROCESS_TREE_CLEANUP_UNCONFIRMED"
                try:
                    if child.poll() is None:
                        child.kill()
                    child.wait(timeout=10)
                except (OSError,subprocess.TimeoutExpired):
                    reason+=";PROCESS_CLEANUP_UNCONFIRMED"
            else:
                state="PASS" if code==0 else "FAIL"
        except OSError as exc:
            reason=f"EXECUTION_UNAVAILABLE:{type(exc).__name__}:{exc}"
        output.seek(0,os.SEEK_END)
        size=output.tell()
        output.seek(max(0,size-OUTPUT_LIMIT))
        tail=output.read().decode("utf-8",errors="replace")[-OUTPUT_LIMIT:]
        output.seek(0)
        failure_excerpt=""
        remaining_lines=0
        while len(failure_excerpt)<OUTPUT_LIMIT:
            raw=output.readline(8192)
            if not raw:
                break
            line=raw.decode("utf-8",errors="replace")
            if re.match(r"(?:not ok \d+|FAIL: |ERROR: |Traceback \()",line):
                remaining_lines=14
            if remaining_lines:
                failure_excerpt+=line[:OUTPUT_LIMIT-len(failure_excerpt)]
                remaining_lines-=1
    if state=="FAIL" and test_kind=="dependency":
        state="BLOCKED"
        reason="RUNTIME_OR_DEPENDENCY_UNAVAILABLE"
    if state=="PASS" and test_kind=="node":
        counts={key:int(value) for key,value in re.findall(r"^# (tests|pass|fail|cancelled|skipped|todo) (\d+)\s*$",tail,re.M)}
        if not counts.get("tests") or "pass" not in counts or "fail" not in counts:
            state,reason="FAIL","NO_COMPLETE_NODE_TEST_SUMMARY"
        elif counts.get("fail") or counts.get("cancelled"):
            state,reason="FAIL","NODE_TEST_FAILURE_OR_CANCELLATION"
        elif counts.get("skipped") or counts.get("todo"):
            state,reason="BLOCKED","NODE_TESTS_SKIPPED_OR_TODO"
    if state=="PASS" and test_kind=="python":
        summary=re.search(r"Ran (\d+) tests? in ",tail)
        if not summary or int(summary[1])==0 or not re.search(r"^OK(?:\s|$)",tail,re.M):
            state,reason="FAIL","NO_COMPLETE_PYTHON_TEST_SUMMARY"
        elif re.search(r"\bskipped=\d+",tail):
            state,reason="BLOCKED","PYTHON_TESTS_SKIPPED"
    return {"name":name,"result":state,"exit_code":code,"reason":reason,
            "elapsed_seconds":round(time.monotonic()-start,2),"command":command,
            "output_tail":tail,"failure_excerpt":failure_excerpt,"output_truncated":size>OUTPUT_LIMIT}


def run(root,full=False,timeout=300):
    initial_hashes=get_tree_sha(root)
    checks,env=plan_checks(root,full)
    results=[]
    for name,command,test_kind in checks:
        print(f"Check started: {name}",flush=True)
        result=execute_check(name,command,root,env,timeout,test_kind)
        results.append(result)
        print(f"Check completed: {name}: {result['result']}",flush=True)
    if not full:
        results.append({"name":"full_integrated_checks","result":"BLOCKED","exit_code":None,
                        "reason":"FULL_INTEGRATED_CHECKS_NOT_RUN_USE_--full","command":[],"output_tail":""})
    errs=static_preflight(root)
    final_hashes=get_tree_sha(root)
    if initial_hashes!=final_hashes:
        errs.append("SOURCE_CHANGED_DURING_CHECKS")
    return {"schema":"suhail_r21_reviewer_gate_v2",
            "generated_utc":datetime.datetime.now(datetime.timezone.utc).isoformat(),
            "stage":"R21_REVIEW_CANDIDATE_NOT_PRODUCTION","full_checks_requested":full,
            "tests":results,"static_errors":errs,"external_blockers":list(EXTERNAL_BLOCKERS),
            "release_status":release_status(results,errs),"source_sha256":final_hashes}


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--full",action="store_true",help="include R16/R17 HTTP integration and all package CI checks")
    parser.add_argument("--timeout",type=float,default=300,help="seconds per check (0 < seconds <= 1800)")
    parser.add_argument("--out",default="REVIEW_R21_OUTPUT/reviewer_evidence.json")
    args=parser.parse_args()
    if not 0 < args.timeout <= 1800:
        parser.error("--timeout must be greater than zero and no more than 1800 seconds")
    root=Path(__file__).resolve().parents[1]
    out=Path(args.out)
    if not out.is_absolute():out=root/out
    out=out.resolve()
    if out.is_relative_to(root) and not out.is_relative_to(root/"REVIEW_R21_OUTPUT"):
        parser.error("Output within repository must be in REVIEW_R21_OUTPUT")
    evidence=run(root,full=args.full,timeout=args.timeout)
    out.parent.mkdir(parents=True,exist_ok=True)
    out.write_text(json.dumps(evidence,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
    print("Evidence:",out)
    print("Checks:",", ".join(x["name"]+":"+x["result"] for x in evidence["tests"]))
    print("Release decision:",evidence["release_status"])
    return 1 if evidence["release_status"] in {"NO_GO_LOCAL_CHECKS_FAILED","NO_GO_LOCAL_CHECKS_BLOCKED"} else 0

if __name__=="__main__":raise SystemExit(main())
