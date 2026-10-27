from pathlib import Path
import importlib.util
import json
import os
import sys
import tempfile
import unittest
from unittest.mock import patch

MODULE=Path(__file__).resolve().parents[1]/"scripts"/"suhail_r21_reviewer_gate.py"
spec=importlib.util.spec_from_file_location("reviewer_gate",MODULE)
gate=importlib.util.module_from_spec(spec)
spec.loader.exec_module(gate)

class ReviewerGateTests(unittest.TestCase):
    def test_local_pass_stays_no_go_until_external_review(self):
        self.assertEqual(gate.release_status([{"result":"PASS"}],[]), "NO_GO_AWAITING_INDEPENDENT_REVIEW_AND_HARDWARE_TESTS")
        self.assertEqual(gate.release_status([{"result":"FAIL"}],[]), "NO_GO_LOCAL_CHECKS_FAILED")

    def test_hash_inventory_excludes_generated_reviewer_output(self):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d)
            (root/"keep.txt").write_text("safe")
            (root/"REVIEW_R21_OUTPUT").mkdir()
            (root/"REVIEW_R21_OUTPUT"/"evidence.json").write_text("output")
            hashes=gate.get_tree_sha(root)
            self.assertEqual(list(hashes), ["keep.txt"])
            self.assertEqual(len(hashes["keep.txt"]), 64)

    def test_stage_configs_leave_pilots_off(self):
        self.assertEqual(gate.static_preflight(MODULE.parents[1]), [])

    def test_enabled_pilot_values_are_rejected(self):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d)
            for relative in ("wrangler.jsonc", "wrangler.staging.jsonc", "wrangler.staging.template.jsonc",
                             "bot/cloudflare/aqsa-integration/worker.mjs", "bot/cloudflare/suhail-r20/procedures.mjs", "bot/laptop/r19_pilot_agent.py"):
                target=root/relative
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_text((MODULE.parents[1]/relative).read_text(encoding="utf-8"), encoding="utf-8")
            for value in ('"1"', '1', 'true', '"true"', "'on'"):
                with self.subTest(value=value):
                    (root/"wrangler.jsonc").write_text('{"vars":{"SUHAIL_R19_PILOT": '+value+'}}')
                    self.assertIn("UNSAFE_PILOT_DEFAULT:wrangler.jsonc:SUHAIL_R19_PILOT", gate.static_preflight(root))

    def test_remote_review_pilot_enabled_by_default_is_rejected(self):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d)
            for relative in ("wrangler.jsonc", "wrangler.staging.jsonc", "wrangler.staging.template.jsonc",
                             "bot/cloudflare/aqsa-integration/worker.mjs", "bot/cloudflare/suhail-r20/procedures.mjs", "bot/laptop/r19_pilot_agent.py"):
                target=root/relative
                target.parent.mkdir(parents=True,exist_ok=True)
                target.write_text((MODULE.parents[1]/relative).read_text(encoding="utf-8"),encoding="utf-8")
            for config in ("wrangler.jsonc", "wrangler.staging.jsonc", "wrangler.staging.template.jsonc"):
                with self.subTest(config=config):
                    target=root/config
                    original=target.read_text(encoding="utf-8")
                    target.write_text('{"vars":{"SUHAIL_REMOTE_REVIEW_PILOT":"1"}}',encoding="utf-8")
                    self.assertIn("UNSAFE_PILOT_DEFAULT:"+config+":SUHAIL_REMOTE_REVIEW_PILOT",gate.static_preflight(root))
                    target.write_text(original,encoding="utf-8")

    def test_new_remote_workflow_and_integrity_suites_are_in_gate(self):
        default,_=gate.plan_checks(MODULE.parents[1],full=False)
        full,_=gate.plan_checks(MODULE.parents[1],full=True)
        default_args=[arg for _,command,_ in default for arg in command]
        full_args=[arg for _,command,_ in full for arg in command]
        for test_file in ("tests/suhail-review-workflow.test.mjs","tests/suhail-review-files.test.mjs",
                          "test_suhail_docx_gate.py","test_suhail_revision_integrity.py"):
            with self.subTest(test_file=test_file):
                self.assertIn(test_file,default_args)
        self.assertIn("tests/suhail-review-http-agent.test.mjs",full_args)

    def test_cli_evidence_is_a_complete_json_document(self):
        with tempfile.TemporaryDirectory() as d:
            out=Path(d)/"evidence.json"
            evidence={"tests":[], "release_status":"NO_GO_LOCAL_CHECKS_FAILED"}
            with patch.object(sys, "argv", [str(MODULE), "--out", str(out)]), patch.object(gate, "run", return_value=evidence):
                self.assertEqual(gate.main(), 1)
            self.assertEqual(json.loads(out.read_text(encoding="utf-8")), evidence)
            self.assertTrue(out.read_bytes().endswith(b"\n"))

    def test_missing_runtime_is_blocked_and_failure_stays_failure(self):
        with tempfile.TemporaryDirectory() as d:
            unavailable=gate.execute_check("missing", [str(Path(d)/"absent.exe")], Path(d), os.environ.copy(), 2)
            failed=gate.execute_check("failure", [sys.executable,"-c","raise SystemExit(3)"], Path(d), os.environ.copy(), 2)
            self.assertEqual(unavailable["result"], "BLOCKED")
            self.assertEqual(failed["result"], "FAIL")
            self.assertEqual(failed["exit_code"], 3)
            self.assertEqual(gate.release_status([unavailable], []), "NO_GO_LOCAL_CHECKS_BLOCKED")

    def test_skipped_or_empty_node_tests_cannot_pass(self):
        with tempfile.TemporaryDirectory() as d:
            for summary in ("# tests 1\n# pass 0\n# fail 0\n# skipped 1", "# tests 0\n# pass 0\n# fail 0\n# skipped 0"):
                with self.subTest(summary=summary):
                    result=gate.execute_check("node_tests", [sys.executable,"-c",f"print({summary!r})"], Path(d), os.environ.copy(), 2, test_kind="node")
                    self.assertNotEqual(result["result"], "PASS")

    def test_dependency_error_cannot_hide_other_test_failures(self):
        with tempfile.TemporaryDirectory() as d:
            result=gate.execute_check("mixed_suite",[sys.executable,"-c","print('ModuleNotFoundError: optional_dependency'); print('AssertionError: broken invariant'); raise SystemExit(1)"],Path(d),os.environ.copy(),2,test_kind="python")
            self.assertEqual(result["result"],"FAIL")
            dependency=gate.execute_check("dependencies",[sys.executable,"-c","import unavailable_r21_dependency"],Path(d),os.environ.copy(),2,test_kind="dependency")
            self.assertEqual(dependency["result"],"BLOCKED")

    def test_failure_excerpt_survives_output_tail_truncation(self):
        with tempfile.TemporaryDirectory() as d:
            result=gate.execute_check("large_suite",[sys.executable,"-c","print('not ok 1 - original failure'); print('error: broken invariant'); print('x'*12000); raise SystemExit(1)"],Path(d),os.environ.copy(),2,test_kind="node")
            self.assertIn("original failure",result["failure_excerpt"])
            self.assertIn("broken invariant",result["failure_excerpt"])
            self.assertLessEqual(len(result["failure_excerpt"]),5000)

    def test_timeout_is_blocked_with_bounded_output(self):
        with tempfile.TemporaryDirectory() as d:
            result=gate.execute_check("timeout", [sys.executable,"-u","-c","print('x'*12000); import time; time.sleep(5)"], Path(d), os.environ.copy(), 0.1)
            self.assertEqual(result["result"], "BLOCKED")
            self.assertIn("TIMEOUT", result["reason"])
            self.assertLessEqual(len(result["output_tail"]), 5000)

    def test_source_changes_during_checks_invalidate_evidence(self):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d)
            (root/"source.txt").write_text("before")
            command=[sys.executable,"-c","from pathlib import Path; Path('source.txt').write_text('after')"]
            with patch.object(gate,"plan_checks",return_value=([("mutating_check",command,None)],os.environ.copy())), patch.object(gate,"static_preflight",return_value=[]):
                evidence=gate.run(root,full=True,timeout=2)
            self.assertIn("SOURCE_CHANGED_DURING_CHECKS",evidence["static_errors"])
            self.assertEqual(evidence["release_status"],"NO_GO_LOCAL_CHECKS_FAILED")

    def test_runtime_overrides_reach_child_checks(self):
        with patch.dict(os.environ, {"SUHAIL_NODE_EXE":"custom-node", "SUHAIL_PYTHON_EXE":sys.executable}, clear=False):
            checks, env=gate.plan_checks(MODULE.parents[1], full=True)
            self.assertEqual(env["SUHAIL_PYTHON_EXE"], sys.executable)
            self.assertTrue(any(command[0]=="custom-node" for _, command, _ in checks))
            integrated=next(command for name,command,_ in checks if name=="r16_r19_http_integrated")
            self.assertIn("tests/suhail-r16-command-engine.test.mjs", integrated)
            self.assertIn("tests/suhail-r17-document-vault.test.mjs", integrated)
            self.assertFalse(any(command[0]=="npm" for _,command,_ in checks))

if __name__=="__main__": unittest.main()
