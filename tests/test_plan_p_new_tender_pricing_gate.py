"""Regression: real tender documents must not use legacy target-price allocation."""
import sys
import unittest
from pathlib import Path

FACTORY = Path(__file__).resolve().parents[1] / 'bot' / 'laptop' / 'factory'
sys.path.insert(0, str(FACTORY))
import lmd_tender as lmd


class NewTenderPricingGate(unittest.TestCase):
    def setUp(self):
        self.fact = {'number': 'DI/LMD-17/2026',
                     'items': [{'name': 'كف محولة 400 K.V.A.', 'qty': 2700, 'unit':'عدد'}]}
        self.config = {'date': '05/11/2026', 'draft': True,
                       'unit_prices': {'كف محولة': 23000}}

    def test_new_tender_cannot_use_target_allocation_even_with_owner_number(self):
        with self.assertRaisesRegex(ValueError, 'plan_p_required_for_new_tenders'):
            lmd.build(self.fact, self.config, '/missing', '/missing')

    def test_claiming_plan_p_without_real_adapter_is_not_a_bypass(self):
        config = {**self.config, 'pricing_engine': 'plan_p'}
        with self.assertRaisesRegex(ValueError, 'plan_p_build_adapter_not_connected'):
            lmd.build(self.fact, config, '/missing', '/missing')

    def test_synthetic_override_cannot_enable_real_tender(self):
        config = {**self.config, 'legacy_fixture_only': True}
        with self.assertRaisesRegex(ValueError, 'plan_p_required_for_new_tenders'):
            lmd.build(self.fact, config, '/missing', '/missing')

    def test_fixture_flag_does_not_apply_to_real_item_under_test_id(self):
        fact = {**self.fact, 'number': 'TEST-ONLY-17'}
        config = {**self.config, 'legacy_fixture_only': True}
        with self.assertRaisesRegex(ValueError, 'plan_p_required_for_new_tenders'):
            lmd.build(fact, config, '/missing', '/missing')

    def test_fixture_flag_does_not_apply_to_real_tender_under_test_item(self):
        fact = {**self.fact,
                'items': [{'name': 'سلك اختبار أ', 'qty': 10, 'unit': 'عدد'}]}
        config = {**self.config, 'legacy_fixture_only': True}
        with self.assertRaisesRegex(ValueError, 'plan_p_required_for_new_tenders'):
            lmd.build(fact, config, '/missing', '/missing')


if __name__ == '__main__':
    unittest.main()
