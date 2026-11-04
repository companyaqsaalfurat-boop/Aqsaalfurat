"""Coordinator gates for R3/R5 safety and factory entrypoint: synthetic-only."""
from __future__ import annotations

import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
FACTORY = ROOT / "bot/laptop/factory"
sys.path.insert(0, str(FACTORY))
from r3_tender_evidence import build as r3_build
from engine.part4 import Part4Refused, _r5_source_pages, _r5_validate_evidence


class MergeGateTests(unittest.TestCase):
    def test_r5_entrypoint_refuses_without_explicit_flag(self):
        with tempfile.TemporaryDirectory() as tmp:
            cmd = [sys.executable, str(FACTORY / "tender_engine.py"), "r5-draft",
                "--config", str(Path(tmp) / "not-present.json"),
                "--evidence", str(Path(tmp) / "none.json"),
                "--source", str(Path(tmp) / "synthetic_case.txt"),
                "--out", str(Path(tmp) / "draft")]
            env = dict(os.environ)
            env.pop("SUHAIL_R5_DRAFT_PILOT", None)
            result = subprocess.run(cmd, cwd=ROOT, env=env, capture_output=True, text=True, timeout=30)
            self.assertEqual(result.returncode, 2, result.stderr)
            body = json.loads(result.stdout)
            self.assertEqual(body["status"], "failed")
            self.assertEqual(body["error"], "r5_pilot_disabled")
            self.assertFalse((Path(tmp) / "draft").exists())

    def test_r3_candidate_cannot_be_silently_promoted_into_r5_approved_draft(self):
        with tempfile.TemporaryDirectory() as tmp:
            source = Path(tmp) / "synthetic_offer.txt"
            source.write_text("رقم المناقصة: 21/2026\\nاسم الجهة: الاختبار\\n", encoding="utf-8")
            evidence = r3_build(source, "synthetic-r3", source.name)
            fields = {x["key"] for x in evidence["fields"]}
            self.assertNotIn("items", fields)
            self.assertFalse(evidence["approved"])
            self.assertFalse(evidence["may_submit"])
            cfg = {
                "tender_number": "21/2026", "entity": "الاختبار", "project": "غير موثق",
                "date": "1/1/2026", "validity_days": 90,
                "validity_source": "ورقة البيانات",
                "items": [{"desc": "غير موثق", "qty": 1}]
            }
            with self.assertRaisesRegex(Part4Refused, "r5_evidence_missing_or_conflicting"):
                _r5_validate_evidence(cfg, evidence, source, _r5_source_pages(source))


if __name__ == "__main__":
    unittest.main()
