import importlib.util
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
FACTORY = ROOT / 'bot/laptop/factory'
sys.path.insert(0, str(FACTORY))
from engine import recipe_store as rs  # noqa: E402

spec = importlib.util.spec_from_file_location('tender_engine', FACTORY / 'tender_engine.py')
engine = importlib.util.module_from_spec(spec)
spec.loader.exec_module(engine)

CASES = json.loads((ROOT / 'tests/fixtures/recipe_cases.json').read_text(encoding='utf-8'))
GOOD = next(c['recipe'] for c in CASES if c['name'] == 'good')
DOC = """شركة غاز الشمال
دعوة لتقديم عطاء: كنس وتنظيف المواقع
رقم المناقصة: 8/2026
آخر موعد لتقديم العطاءات 05/11/2026
مدة نفاذ العطاء 120 يوم
"""
DOC_NO_VALIDITY = DOC.replace('مدة نفاذ العطاء 120 يوم\n', '')


class SchemaMatchesJavaScript(unittest.TestCase):
    def test_shared_cases(self):
        for case in CASES:
            with self.subTest(case['name']):
                if case['valid']:
                    rs.validate_recipe(case['recipe'])
                else:
                    with self.assertRaises(rs.RecipeError):
                        rs.validate_recipe(case['recipe'])


class Lifecycle(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.dir = Path(self.temp.name)

    def tearDown(self):
        self.temp.cleanup()

    def test_proposal_does_not_run_until_harith_approves(self):
        rs.propose(GOOD, self.dir)
        self.assertEqual(rs.load_approved(self.dir), {})
        self.assertIsNone(rs.identify(DOC, directory=self.dir))
        self.assertIn('gas-north-clean', rs.load_proposed(self.dir))
        rs.approve('gas-north-clean', 'حارث', self.dir)
        self.assertEqual(rs.load_proposed(self.dir), {})
        self.assertEqual(rs.identify(DOC, directory=self.dir)['recipe_id'], 'gas-north-clean')

    def test_approval_needs_a_name_and_an_existing_proposal(self):
        rs.propose(GOOD, self.dir)
        with self.assertRaises(rs.RecipeError):
            rs.approve('gas-north-clean', ' ', self.dir)
        with self.assertRaises(rs.RecipeError):
            rs.approve('does-not-exist', 'حارث', self.dir)
        with self.assertRaises(rs.RecipeError):
            rs.approve('../evil', 'حارث', self.dir)

    def test_approved_recipe_is_never_replaced_silently(self):
        rs.propose(GOOD, self.dir)
        rs.approve('gas-north-clean', 'حارث', self.dir)
        with self.assertRaises(rs.RecipeError):
            rs.propose(GOOD, self.dir)

    def test_file_without_approval_mark_or_with_wrong_name_is_ignored(self):
        (self.dir / 'gas-north-clean.json').write_text(json.dumps(GOOD, ensure_ascii=False), encoding='utf-8')
        self.assertEqual(rs.load_approved(self.dir), {})
        stored = {**GOOD, 'approved': {'by': 'حارث', 'at': ''}}
        (self.dir / 'other-name.json').write_text(json.dumps(stored, ensure_ascii=False), encoding='utf-8')
        self.assertEqual(rs.load_approved(self.dir), {})

    def test_ambiguous_match_is_not_guessed(self):
        rs.propose(GOOD, self.dir)
        rs.approve('gas-north-clean', 'حارث', self.dir)
        twin = {**GOOD, 'recipe_id': 'gas-north-twin'}
        rs.propose(twin, self.dir)
        rs.approve('gas-north-twin', 'حارث', self.dir)
        self.assertIsNone(rs.identify(DOC, directory=self.dir))


class RulesStudy(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.dir = Path(self.temp.name)
        rs.propose(GOOD, self.dir)
        rs.approve('gas-north-clean', 'حارث', self.dir)
        self.pdf = self.dir / 'tender.pdf'
        self.pdf.write_bytes(b'%PDF-1.4\nsynthetic')

    def tearDown(self):
        self.temp.cleanup()

    def study(self, text):
        with patch.dict(os.environ, {'AQSA_RECIPES_DIR': str(self.dir)}), \
                patch.object(engine.lmd, 'read_text', return_value=text):
            return engine.study(self.pdf)

    def test_known_entity_costs_nothing_and_keeps_the_fixed_shape(self):
        result = self.study(DOC)
        self.assertEqual(result['recipe_id'], 'gas-north-clean')
        self.assertEqual(result['tender']['number'], '8/2026')
        self.assertEqual(result['tender']['closing'], '05/11/2026')
        self.assertEqual(result['tender']['validity_days'], '120')
        self.assertEqual(result['fields_missing'], [])
        self.assertEqual(result['cost'], {'tier': 'rules', 'estimated_cost_micros': 0})
        self.assertEqual(result['status'], 'human_review_required')
        self.assertTrue(result['manager_decision_required'])
        self.assertFalse(result['authorized_to_build'])
        self.assertEqual(len(result['source']['sha256']), 64)

    def test_missing_optional_field_is_reported_but_not_required(self):
        self.assertEqual(self.study(DOC_NO_VALIDITY)['fields_missing'], [])
        no_number = self.study(DOC.replace('رقم المناقصة: 8/2026\n', ''))
        self.assertEqual(no_number['fields_missing'], ['number'])
        self.assertTrue(any('رقم المناقصة' in m for m in no_number['missing_information']))

    def test_unknown_entity_still_fails_closed_and_points_to_document_lane(self):
        result = self.study('مستند جهة أخرى')
        self.assertEqual(result['status'], 'unsupported_or_unreadable')
        self.assertEqual(result['next_step'], 'document_lane')
        self.assertFalse(result['authorized_to_build'])

    def test_recipes_command_lists_builtin_learned_and_proposed(self):
        proposed = {**GOOD, 'recipe_id': 'kirkuk-power-1', 'name': 'x'}
        rs.propose(proposed, self.dir)
        with patch.dict(os.environ, {'AQSA_RECIPES_DIR': str(self.dir)}):
            listing = engine.recipes()
        self.assertEqual(listing['lmd']['source'], 'builtin')
        self.assertEqual(listing['gas-north-clean']['source'], 'learned')
        self.assertEqual(listing['kirkuk-power-1']['source'], 'proposed')


if __name__ == '__main__':
    unittest.main()
