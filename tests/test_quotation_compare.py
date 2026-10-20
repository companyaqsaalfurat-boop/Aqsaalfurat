"""Synthetic supplier quotations only; no real supplier or market data."""
from copy import deepcopy
import importlib
import json
from pathlib import Path
import subprocess
import sys
import unittest

ROOT = Path(__file__).resolve().parents[1]


def payload():
    price = dict(id='p1',material_id='synthetic-material',unit='m',currency='IQD',amount='100',
                 source='SYNTHETIC TEST ONLY',observed_on='2026-10-19',location='fictional location',
                 verification='verified',verified_by='harith')
    quote = dict(id='quote-a',supplier='Synthetic supplier A',reference='SYNTHETIC QUOTE A',kind='supplier_quote',
                 valid_until='2026-11-01',terms=dict(delivery='unknown',tax='excluded'),prices=[price])
    other = deepcopy(quote); other.update(id='quote-b',supplier='Synthetic supplier B',reference='SYNTHETIC QUOTE B')
    other['prices'][0]['amount']='120'
    return dict(schemaVersion=1,as_of='2026-10-20',lines=[dict(id='l1',material_id='synthetic-material',category='materials',unit='m',quantity='2',price_id='p1')],quotes=[quote,other])


class QuotationTests(unittest.TestCase):
    def setUp(self):
        self.assertTrue((ROOT/'bot/laptop/factory/quotation_compare.py').is_file(), 'quotation comparison engine is not implemented')
        self.engine=importlib.import_module('bot.laptop.factory.quotation_compare')
    def bad(self,data,code=None):
        with self.assertRaises(self.engine.QuotationError) as caught: self.engine.compare_quotations(data)
        if code: self.assertEqual(caught.exception.code,code)
        self.assertNotIn('SECRET',str(caught.exception))
    def test_same_quantities_isolated_prices_actual_decimal_results_and_no_winner(self):
        data=payload(); before=deepcopy(data); result=self.engine.compare_quotations(data)
        self.assertEqual(data,before)
        self.assertEqual(result['scope'],'provided_lines_only_not_procurement_recommendation')
        self.assertEqual([q['comparison_total'] for q in result['quotes']],['200','240'])
        self.assertEqual([q['report']['lines'][0]['quantity'] for q in result['quotes']],['2','2'])
        self.assertEqual(result['quotes'][0]['report']['lines'][0]['price']['source'],'SYNTHETIC TEST ONLY')
        self.assertEqual(result['quotes'][0]['terms'],dict(delivery='unknown',tax='excluded'))
        self.assertFalse({'winner','ranking','recommended_supplier'} & result.keys())
        self.assertEqual(result['quotes'][0]['report']['charges'],dict(overhead='0',risk='0',tax='0'))
    def test_currency_conversion_explicit_source_required_and_decimal_rounding(self):
        data=payload(); quote=data['quotes'][0]; quote['prices'][0].update(currency='USD',amount='0.1')
        self.assertIsNone(self.engine.compare_quotations(data)['quotes'][0]['comparison_total'])
        quote['fx_rate']=dict(from_currency='USD',to_currency='IQD',rate='1320',source='SYNTHETIC FX',observed_on='2026-10-19',location='fictional',verification='verified',verified_by='harith')
        self.assertEqual(self.engine.compare_quotations(data)['quotes'][0]['comparison_total'],'264')
        data['lines'][0]['quantity']='0.005'; quote['prices'][0].update(currency='IQD',amount='100')
        self.assertEqual(self.engine.compare_quotations(data)['quotes'][0]['comparison_total'],'1')
    def test_missing_prices_units_unverified_and_historical_are_not_complete(self):
        for change,reason in [({'prices':[]},'missing_price'),({'unit':'kg'},'unit_mismatch'),({'verification':'unverified'},'unverified_price'),({'verification':'historical'},'historical_price'),({'observed_on':'2026-01-01'},'historical_price')]:
            data=payload()
            if 'prices' in change: data['quotes'][0].update(change)
            else: data['quotes'][0]['prices'][0].update(change)
            quote=self.engine.compare_quotations(data)['quotes'][0]
            self.assertIsNone(quote['comparison_total']); self.assertFalse(quote['report']['complete'])
            self.assertEqual(quote['report']['missing'][0]['reason'],reason)
    def test_each_quote_keeps_its_own_prices_and_exchange_evidence(self):
        data=payload()
        for quote in data['quotes']: quote['prices'][0].update(currency='USD',amount='0.1')
        data['quotes'][0]['fx_rate']=dict(from_currency='USD',to_currency='IQD',rate='1320',source='SYNTHETIC FX A',observed_on='2026-10-19',location='fictional',verification='verified',verified_by='harith')
        quotes=self.engine.compare_quotations(data)['quotes']
        self.assertEqual(quotes[0]['comparison_total'],'264')
        self.assertIsNone(quotes[1]['comparison_total'])
        self.assertEqual(quotes[1]['report']['missing'][0]['reason'],'missing_fx_rate')
        data['quotes'][1]['prices']=[]
        quotes=self.engine.compare_quotations(data)['quotes']
        self.assertEqual(quotes[1]['report']['missing'][0]['reason'],'missing_price')
        self.assertEqual(quotes[0]['comparison_total'],'264')
    def test_maximum_valid_quote_and_line_counts_are_supported(self):
        data=payload(); data['quotes']=[{**deepcopy(data['quotes'][0]),'id':str(i)} for i in range(10)]
        data['lines']=[{**deepcopy(data['lines'][0]),'id':str(i)} for i in range(500)]
        result=self.engine.compare_quotations(data)
        self.assertEqual(len(result['quotes']),10)
        self.assertEqual([q['comparison_total'] for q in result['quotes']],['100000']*10)

    def test_expired_and_unknown_validity_never_publish_comparison_total(self):
        for valid_until,validity in [('2026-10-19','expired'),(None,'unknown'),('2026-10-20','current')]:
            data=payload(); data['quotes'][0]['valid_until']=valid_until
            quote=self.engine.compare_quotations(data)['quotes'][0]
            self.assertEqual(quote['validity'],validity); self.assertTrue(quote['report']['complete'])
            self.assertEqual(quote['comparison_total'],'200' if validity=='current' else None)
        data=payload(); data['quotes'][0]['valid_until']='2026-10-18'
        self.bad(data,'invalid_date')
    def test_age_policy_is_bounded_and_never_enables_historical_prices(self):
        data=payload(); data['max_price_age_days']=1; data['quotes'][0]['prices'][0]['observed_on']='2026-10-18'
        self.assertIsNone(self.engine.compare_quotations(data)['quotes'][0]['comparison_total'])
        for value in [0,91,True,1.0,'90']: self.bad({**payload(),'max_price_age_days':value})
        self.bad({**payload(),'allow_historical':True},'invalid_schema')
    def test_exact_schema_kind_terms_and_identifiers(self):
        for change in [dict(schemaVersion=True),dict(schemaVersion=2),dict(extra='SECRET'),dict(as_of='bad'),dict(quotes=[]),dict(lines=[])]: self.bad({**payload(),**change})
        for changes in [dict(kind='market_indicator'),dict(kind='commodity_price'),dict(extra='SECRET'),dict(id=''),dict(supplier=''),dict(reference=''),dict(valid_until=True),dict(valid_until='2026-02-30')]:
            data=payload();data['quotes'][0].update(changes);self.bad(data)
        data=payload();data['quotes'][1]['id']='quote-a';self.bad(data,'duplicate_quote_id')
        for terms in [{},dict(delivery='included',tax='bad'),dict(delivery='included',tax='included',extra='SECRET'),None]:
            data=payload();data['quotes'][0]['terms']=terms;self.bad(data,'invalid_terms')
    def test_existing_costing_validation_cannot_be_bypassed(self):
        for change in [dict(amount=1.0),dict(currency='EUR'),dict(amount='NaN'),dict(amount='-1'),dict(verified_by='other'),dict(observed_on='2026-12-01')]:
            data=payload();data['quotes'][0]['prices'][0].update(change);self.bad(data,'invalid_costing_input')
        data=payload();data['lines'][0]['quantity']=2;self.bad(data,'invalid_costing_input')
        data=payload();data['quotes'][0]['prices'].append(deepcopy(data['quotes'][0]['prices'][0]));self.bad(data,'invalid_costing_input')
    def test_limits_and_invalid_library_serialization(self):
        data=payload();data['quotes']=[{**deepcopy(data['quotes'][0]),'id':str(i)} for i in range(11)];self.bad(data)
        data=payload();data['lines']=[{**deepcopy(data['lines'][0]),'id':str(i)} for i in range(501)];self.bad(data)
        data=payload();data['quotes'][0]['reference']='SECRET'*(400000);self.bad(data,'input_too_large')
        data=payload();data['quotes'][0]['reference']='\ud800';self.bad(data)
        data=payload();data['quotes'][0]['reference']=float('nan');self.bad(data)
    def test_cli_success_duplicate_keys_limits_and_sanitized_errors(self):
        cli=[sys.executable,str(ROOT/'bot/laptop/factory/quotation_compare.py')]
        good=subprocess.run(cli,input=json.dumps(payload()),text=True,capture_output=True)
        self.assertEqual(good.returncode,0,good.stderr);self.assertEqual(json.loads(good.stdout)['quotes'][0]['comparison_total'],'200')
        for raw,code in [('{"schemaVersion":1,"schemaVersion":1,"secret":"SECRET"}','duplicate_field'),('SECRET','invalid_json'),('x'*(2*1024*1024+1),'input_too_large')]:
            result=subprocess.run(cli,input=raw,text=True,capture_output=True)
            self.assertEqual(result.returncode,1);self.assertEqual(json.loads(result.stdout),dict(ok=False,error=code));self.assertEqual(result.stderr,'')
            self.assertNotIn('SECRET',result.stdout)

if __name__=='__main__':unittest.main()
