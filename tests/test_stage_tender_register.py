import csv
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from stage_tender_register import stage


class StageArchive(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name) / "archive"
        self.root.mkdir()

    def manifest(self, name, *, mode="official", number="17/2026"):
        path = self.root / name / "manifest.json"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps({
            "mode": mode,
            "tender": {"entity": "كهرباء كركوك", "number": number,
                       "title": "مواد", "closing": "2026-11-12"},
            "total": 1234567, "source": {"sha256": "f"*64},
            "reservation": {"source": "counter", "numbers": [241]},
            "manager_decision": "ندخل R17",
        }, ensure_ascii=False), encoding="utf-8")
        return path

    def test_official_manifest_is_review_only_not_submitted_or_won(self):
        self.manifest("pkg")
        result = stage(self.root)
        self.assertEqual(result["status"], "REVIEW_ONLY_NOT_IMPORTED")
        self.assertEqual(len(result["tenders"]), 1)
        tender = result["tenders"][0]
        self.assertEqual(tender["stage"], "built")
        self.assertEqual(tender["offer_iqd"], 1234567)
        self.assertEqual(len(tender["source"]["manifest_sha256"]), 64)
        self.assertTrue(tender["requires_owner_review"])

    def test_official_without_approval_or_reservation_never_imports(self):
        p = self.manifest("unverified")
        doc = json.loads(p.read_text())
        del doc["reservation"]
        p.write_text(json.dumps(doc))
        result = stage(self.root)
        self.assertEqual(result["tenders"], [])
        self.assertEqual(result["issues"][0]["reason"], "OFFICIAL_EVIDENCE_MISSING")

    def test_local_iraqi_date_parses_explicitly(self):
        p = self.manifest("valid")
        doc = json.loads(p.read_text())
        doc["tender"]["closing"] = "4/11/2026"
        p.write_text(json.dumps(doc))
        self.assertEqual(stage(self.root)["tenders"][0]["closing_date"], "2026-11-04")

    def test_draft_is_ignored_and_duplicates_are_reported(self):
        self.manifest("draft", mode="draft")
        self.manifest("official-a")
        self.manifest("official-b")
        result = stage(self.root)
        self.assertEqual(len(result["tenders"]), 1)
        self.assertIn("DUPLICATE_TENDER_REVIEW", [i["reason"] for i in result["issues"]])

    def test_expiry_requires_existing_source_and_rejects_traversal(self):
        proof = self.root / "proof.txt"
        proof.write_text("test evidence")
        csvfile = self.root / "expiries.csv"
        with csvfile.open("w", newline="") as f:
            writer = csv.DictWriter(f, ["ref", "kind", "amount_iqd", "expiry_date", "source_path"])
            writer.writeheader()
            writer.writerow({"ref": "18478", "kind": "guarantee", "amount_iqd": "5100000",
                             "expiry_date": "2027-04-01", "source_path": "proof.txt"})
            writer.writerow({"ref": "bad", "kind": "guarantee", "amount_iqd": "5",
                             "expiry_date": "2026-02-31", "source_path": "../outside.pdf"})
        result = stage(self.root, expiry_csv="expiries.csv")
        self.assertEqual(len(result["expiries"]), 1)
        self.assertEqual(result["expiries"][0]["ref"], "18478")
        self.assertEqual(len(result["issues"]), 1)
        self.assertIn(result["issues"][0]["reason"], ("SOURCE_NOT_IN_ARCHIVE", "INVALID_DATE"))

    def test_cli_does_not_overwrite_existing_review(self):
        out = Path(self.tmp.name) / "staged.json"
        out.write_text("previous data")
        result = subprocess.run([sys.executable, str(ROOT/"scripts/stage_tender_register.py"),
                                 "--archive-root", str(self.root), "--out", str(out)],
                                capture_output=True, text=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(out.read_text(), "previous data")


if __name__ == "__main__":
    unittest.main()
