"""Synthetic costing fixtures only; no live company price or document writes."""
from copy import deepcopy
from decimal import Inexact, localcontext
import json
from pathlib import Path
import subprocess
import unittest

from bot.laptop.factory.costing import CostingError, estimate

ROOT=Path(__file__).resolve().parents[1]

def price(**changes):
    return {**dict(id='fixture-price',material_id='fixture-material',unit='m',currency='IQD',amount='100',
                source='synthetic-test-only',observed_on='2026-10-19',location='fixture-location',
                verification='verified',verified_by='harith'),**changes}

def request():
    return dict(schemaVersion=1,currency='IQD',as_of='2026-10-20',
                lines=[dict(id='line-1',material_id='fixture-material',category='materials',unit='m',quantity='1',price_id='fixture-price')],
                prices=[price()])

class CostingTests(unittest.TestCase):
    def test_exact_source_backed_arithmetic_explains_rounded_lines(self):
        data=request();data['lines'][0]['quantity']='3'
        report=estimate(data)
        self.assertTrue(report['complete']);self.assertEqual(report['estimate_total'],'300')
        self.assertEqual(report['lines'][0]['amount'],'300')
        self.assertEqual(report['lines'][0]['price']['source'],'synthetic-test-only')
        self.assertEqual(report['lines'][0]['price']['observed_on'],'2026-10-19')
        self.assertEqual(report['as_of'],'2026-10-20')
        self.assertEqual(report['scope'],'provided_lines_and_explicit_charges_only')
        self.assertEqual(report['charges']['overhead'],'0')
    def test_per_line_rounding_and_shown_sum_stay_consistent(self):
        data=request();data['prices'][0]['amount']='0.5'
        data['lines'].append({**data['lines'][0],'id':'line-2'})
        report=estimate(data)
        self.assertEqual([line['amount'] for line in report['lines']],['1','1'])
        self.assertEqual(report['known_subtotal'],'2')
    def test_verified_explicit_exchange_rate_uses_decimal_not_binary_float(self):
        data=request();data['lines'][0]['quantity']='3';data['prices'][0].update(currency='USD',amount='0.1')
        data['fx_rate']=dict(from_currency='USD',to_currency='IQD',rate='1320',source='synthetic-rate-only',
                             observed_on='2026-10-19',location='fixture-location',verification='verified',verified_by='harith')
        self.assertEqual(estimate(data)['estimate_total'],'396')
        data.pop('fx_rate');report=estimate(data)
        self.assertFalse(report['complete']);self.assertIsNone(report['estimate_total'])
        self.assertEqual(report['missing'][0]['reason'],'missing_fx_rate')
    def test_overhead_risk_markup_and_margin_have_explicit_different_bases(self):
        data=request();data['options']=dict(overhead_pct='10',risk_pct='10',profit_pct='20',profit_mode='markup')
        report=estimate(data)
        self.assertEqual(report['charges'],dict(overhead='10',risk='11',tax='0'))
        self.assertEqual(report['estimate_total'],'121');self.assertEqual(report['target_price'],'145')
        data['options']['profit_mode']='margin'
        self.assertEqual(estimate(data)['target_price'],'151')
    def test_tax_is_only_an_explicit_percentage_of_a_provided_contract(self):
        data=request();data['options']=dict(contract_value='1000',tax_pct='2.7')
        report=estimate(data)
        self.assertEqual(report['charges']['tax'],'27');self.assertEqual(report['estimate_total'],'127')
        self.assertEqual(report['contract_profit'],'873')
        self.assertEqual(report['policy']['contract_value'],'1000')
        del data['options']['contract_value']
        with self.assertRaises(CostingError):estimate(data)
    def test_missing_price_does_not_become_zero_or_a_complete_bid(self):
        data=request();data['lines'].append({**data['lines'][0],'id':'line-2','price_id':'not-found'})
        report=estimate(data)
        self.assertEqual(report['known_subtotal'],'100');self.assertFalse(report['complete'])
        self.assertIsNone(report['estimate_total']);self.assertIsNone(report['target_price'])
        self.assertEqual(report['missing'][0]['reason'],'missing_price')
    def test_material_unit_mismatch_never_silently_converts_or_uses_the_price(self):
        for key,value,reason in [('unit','kg','unit_mismatch'),('material_id','other','material_mismatch')]:
            data=request();data['prices'][0][key]=value
            report=estimate(data)
            self.assertEqual(report['missing'][0]['reason'],reason);self.assertIsNone(report['estimate_total'])
    def test_unverified_prices_are_excluded_even_when_historical_prices_allowed(self):
        data=request();data['prices'][0]['verification']='unverified';data['options']={'allow_historical':True}
        report=estimate(data)
        self.assertFalse(report['complete']);self.assertEqual(report['missing'][0]['reason'],'unverified_price')
    def test_old_prices_require_explicit_historical_mode_and_remain_labelled(self):
        data=request();data['prices'][0]['observed_on']='2025-10-19'
        self.assertEqual(estimate(data)['missing'][0]['reason'],'historical_price')
        data['options']={'allow_historical':True}
        report=estimate(data)
        self.assertTrue(report['complete']);self.assertIn('historical_price:fixture-price',report['warnings'])
        self.assertTrue(report['lines'][0]['historical'])
    def test_historical_or_unverified_exchange_rate_never_claims_current_pricing(self):
        data=request();data['prices'][0]['currency']='USD'
        data['fx_rate']=dict(from_currency='USD',to_currency='IQD',rate='1320',source='synthetic-rate-only',
                             observed_on='2025-10-19',location='fixture-location',verification='verified',verified_by='harith')
        self.assertEqual(estimate(data)['missing'][0]['reason'],'historical_fx_rate')
        data['options']={'allow_historical':True};self.assertTrue(estimate(data)['complete'])
        self.assertTrue(estimate(data)['lines'][0]['historical'])
        data['fx_rate']['verification']='unverified';self.assertFalse(estimate(data)['complete'])
    def test_invalid_numeric_dates_schema_duplicates_and_unknown_fields_fail_closed(self):
        cases=[]
        for value in ['NaN','Infinity','-1','0','1e300',0.1,True,'1,000','9'*60]:
            data=request();data['lines'][0]['quantity']=value;cases.append(data)
        for value in ['2026-10-21','2026-02-30']:
            data=request();data['prices'][0]['observed_on']=value;cases.append(data)
        for change in [dict(currency='EUR'),dict(schemaVersion=2),dict(secret='not-allowed')]:
            data=request();data.update(change);cases.append(data)
        data=request();data['prices'].append(deepcopy(data['prices'][0]));cases.append(data)
        data=request();data['options']={'profit_mode':'margin','profit_pct':'100'};cases.append(data)
        data=request();data['prices'][0]['verified_by']='somebody-else';cases.append(data)
        for value in [[],{},True,None,100]:
            data=request();data['lines'][0]['category']=value;cases.append(data)
        for data in cases:
            with self.subTest(data=data),self.assertRaises(CostingError):estimate(data)
    def test_input_is_unchanged_and_repeating_it_returns_the_same_report(self):
        data=request();copy=deepcopy(data)
        self.assertEqual(estimate(data),estimate(data));self.assertEqual(data,copy)
    def test_calculation_is_independent_of_callers_decimal_traps_and_exponent_limits(self):
        data=request();data['options']={'profit_mode':'margin','profit_pct':'30'}
        expected=estimate(data)
        with localcontext() as context:
            context.traps[Inexact]=True
            context.Emax=2
            context.Emin=-2
            self.assertEqual(estimate(data),expected)
            self.assertTrue(context.traps[Inexact])
            self.assertEqual(context.Emax,2)
    def test_cli_is_a_bounded_stdin_json_calculator_and_never_echoes_bad_input(self):
        cli=ROOT/'bot/laptop/factory/costing.py'
        result=subprocess.run(['python3',str(cli)],input=json.dumps(request()),capture_output=True,text=True,cwd=ROOT)
        self.assertEqual(result.returncode,0);self.assertEqual(json.loads(result.stdout)['estimate_total'],'100')
        result=subprocess.run(['python3',str(cli)],input='{"private-note":"DO-NOT-LOG"}',capture_output=True,text=True,cwd=ROOT)
        self.assertNotEqual(result.returncode,0);self.assertNotIn('DO-NOT-LOG',result.stdout+result.stderr)
    def test_category_totals_reconcile_and_no_cost_is_added_implicitly(self):
        data=request();data['lines'].extend([{**data['lines'][0],'id':'line-2','category':'labor'},
                                            {**data['lines'][0],'id':'line-3','category':'transport'}])
        report=estimate(data)
        self.assertEqual(report['categories'],{'materials':'100','labor':'100','transport':'100'})
        self.assertEqual(report['estimate_total'],'300')
    def test_cli_rejects_duplicate_fields_oversized_input_and_malformed_types_without_a_traceback(self):
        cli=ROOT/'bot/laptop/factory/costing.py'
        data=request();data['lines'][0]['category']={}
        for raw in ['{"schemaVersion":1,"schemaVersion":1}', 'x'*(2*1024*1024+1), json.dumps(data), '{', 'NaN']:
            result=subprocess.run(['python3',str(cli)],input=raw,capture_output=True,text=True,cwd=ROOT)
            self.assertEqual(result.returncode,1);self.assertEqual(json.loads(result.stdout)['ok'],False)
            self.assertNotIn('Traceback',result.stderr)
    def test_price_observation_age_boundary_and_declared_historical_status_are_explicit(self):
        data=request();data['as_of']='2026-10-20';data['prices'][0]['observed_on']='2026-07-22'
        self.assertTrue(estimate(data)['complete'])
        data['prices'][0]['observed_on']='2026-07-21'
        self.assertFalse(estimate(data)['complete'])
        data['prices'][0].update(observed_on='2026-10-19',verification='historical')
        self.assertFalse(estimate(data)['complete'])
    def test_configurable_age_can_be_stricter_but_cannot_hide_historical_prices(self):
        data=request();data['prices'][0]['observed_on']='2025-10-19'
        data['options']={'max_price_age_days':3650}
        with self.assertRaises(CostingError):estimate(data)
        data['options']={'max_price_age_days':1};data['prices'][0]['observed_on']='2026-10-18'
        self.assertFalse(estimate(data)['complete'])

if __name__=='__main__':unittest.main()
