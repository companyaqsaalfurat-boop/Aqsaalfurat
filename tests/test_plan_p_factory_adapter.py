import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'bot/laptop/factory'))
import plan_p_factory as adapter


class PlanPAdapter(unittest.TestCase):
    def setUp(self):
        self.f={'number':'DI/LMD-17/2026','items':[{'no':1,'name':'سلك اختبار','qty':10,'unit':'عدد'}]}
        self.cfg={'pricing_engine':'plan_p','draft':True,'pricing_as_of':'2026-11-05'}

    def test_missing_prices_survive_as_unknown(self):
        r=adapter.compute(self.f,self.cfg)
        self.assertEqual(r['unit_prices'],[None])
        self.assertIsNone(r['total'])
        self.assertFalse(r['can_submit'])

    def test_official_numbers_cannot_be_smuggled_through_preview(self):
        with self.assertRaisesRegex(ValueError,'draft_only'):
            adapter.compute(self.f,{**self.cfg,'outgoing_start':100})

    def test_non_draft_is_rejected(self):
        with self.assertRaisesRegex(ValueError,'draft_only'):
            adapter.compute(self.f,{**self.cfg,'draft':False})

    def test_delivery_beyond_document_limit_is_rejected(self):
        with self.assertRaisesRegex(ValueError,'delivery_exceeds'):
            adapter.compute({**self.f,'max_days':60},{**self.cfg,'delivery_days':70})

    def test_unknown_evidence_row_is_rejected(self):
        with self.assertRaisesRegex(ValueError,'unknown_boq_evidence'):
            adapter.compute(self.f,{**self.cfg,'pricing_input':{'approved_observations_by_boq':{'OTHER':[]}}})

    def test_legacy_prices_are_not_used(self):
        r=adapter.compute(self.f,{**self.cfg,'unit_prices':{'سلك اختبار':99999},'markup_pct':900})
        self.assertEqual(r['unit_prices'],[None])

    def test_documented_prices_reach_renderer_without_target_distribution(self):
        observations=[]
        for n,amount in enumerate(['100','120'],1):
            observations.append({'id':f'E{n}','source_id':f'S{n}','version':1,
                'boq_id_or_catalog_id':'LMD-1','amount':amount,'currency':'IQD','price_unit':'piece',
                'price_kind':'supplier_quote','geography':'كركوك','spec':'سلك اختبار',
                'class':'electrical','scope_type':'supply','observed_at':'2026-11-01',
                'reviewed_at':'2026-11-03','status':'verified','is_estimate':False,'condition_flags':[]})
        cfg={**self.cfg,'pricing_input':{'governorate':'كركوك','page_refs':{'1':'test.pdf#page:1'},'reviewed_boq_ids':['LMD-1'],
            'approved_observations_by_boq':{'LMD-1':observations},
            'evidence':[{'id':o['id'],'source_id':o['source_id'],'observed_at':o['observed_at'],'status':'verified'} for o in observations]}}
        r=adapter.compute(self.f,cfg)
        self.assertEqual(r['unit_prices'],[110])
        self.assertEqual(r['total'],1100)
        self.assertFalse(r['can_submit'])
        # Nine-line plumbing with deliberately synthetic quotes, never market claims.
        from copy import deepcopy
        f={**self.f,'items':[{'no':i,'name':'سلك اختبار','qty':i,'unit':'عدد'} for i in range(1,10)]}
        p=deepcopy(cfg['pricing_input'])
        p['reviewed_boq_ids']=[f'LMD-{i}' for i in range(1,10)]
        p['page_refs']={str(i):'test.pdf#page:1' for i in range(1,10)}
        p['evidence']=[]
        p['approved_observations_by_boq']={}
        for i in range(1,10):
            obs=deepcopy(observations)
            for o in obs:
                o['id']+=f'-{i}'
                o['boq_id_or_catalog_id']=f'LMD-{i}'
                p['evidence'].append({'id':o['id'],'source_id':o['source_id'],
                    'observed_at':o['observed_at'],'status':'verified'})
            p['approved_observations_by_boq'][f'LMD-{i}']=obs
        full=adapter.compute(f,{**self.cfg,'pricing_input':p})
        self.assertEqual(full['unit_prices'],[110]*9)
        self.assertEqual(full['total'],4950)

if __name__=='__main__':unittest.main()
