"""R18 locally verified clause provenance and independent review checks."""
import io
import json
import sys
import tempfile
import unittest
from hashlib import sha256
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'bot/laptop/factory'))
import tender_requirements_v2 as r18
from docx import Document
from openpyxl import Workbook
import fitz

class RequirementsTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory(prefix='suhail-r18-')
        self.root=Path(self.tmp.name)
    def tearDown(self): self.tmp.cleanup()
    def source(self, file):
        return ('DOC01',file,sha256(file.read_bytes()).hexdigest())
    def test_docx_clauses_are_quoted_and_hashed_not_claimed_as_compliant(self):
        d=Document()
        d.add_paragraph('يجب تقديم ضمان العطاء مع شروط الدفع.')
        d.add_paragraph('خبرة مماثلة في المشاريع.')
        f=self.root/'terms.docx';d.save(f)
        out=r18.build([self.source(f)],'T1','CO1')
        self.assertIn('bid_security',out['coverage']['counts'])
        self.assertGreater(out['coverage']['counts']['bid_security'],0)
        c=next(c for c in out['possible_clauses'] if c['topic']=='bid_security')
        self.assertEqual(c['locator'],'docx:paragraph:1')
        self.assertIn('ضمان العطاء',c['quote'])
        self.assertEqual(c['source_sha256'],sha256(f.read_bytes()).hexdigest())
        self.assertFalse(out['compliance_determined'])
        self.assertFalse(out['may_submit'])
        self.assertEqual(out['coverage']['company_compliance'],'not_assessed')
    def test_pdf_scans_mark_ocr_and_quote_page(self):
        p=fitz.open()
        pg=p.new_page();pg.insert_text((50,60),'Bid security required. Payment terms apply.')
        p.new_page()
        f=self.root/'requirements.pdf';p.save(f);p.close()
        out=r18.build([self.source(f)],'T1','CO1')
        self.assertTrue(any(c['locator'].startswith('pdf:page:1') for c in out['possible_clauses']))
        self.assertIn({'source_ref':'DOC01','warning':'pdf_page_needs_ocr:2'},out['warnings'])
        self.assertFalse(out['ocr_performed'])
    def test_excel_source_locator(self):
        wb=Workbook();wb.active['A1']='Manufacturer authorization required'
        f=self.root/'terms.xlsx';wb.save(f)
        out=r18.build([self.source(f)],'T1','CO1')
        c=next(c for c in out['possible_clauses'] if c['topic']=='manufacturer_authorization')
        self.assertIn('row:1:col:1',c['locator'])
    def test_modified_source_fails_closed(self):
        d=Document();d.add_paragraph('Payment terms')
        f=self.root/'terms.docx';d.save(f)
        src=self.source(f);f.write_bytes(f.read_bytes()+b'evil')
        with self.assertRaisesRegex(ValueError,'source_changed_during_review'):
            r18.build([src],'T1','CO1')
    def test_independent_audit_catches_bad_boq_link_and_hash(self):
        source={'ref':'DOC01','sha256':'a'*64,'boq_candidates':[
            {'locator':'xlsx:sheet:Sheet:row:2','description':'Test product','unit':'kg','quantity':'5'}]}
        req={'tender_id':'T1','company_id':'CO1','documents':[{'ref':'DOC01','sha256':'a'*64}],
             'coverage':{'topics_not_observed_in_readable_text':[]},'warnings':[]}
        row={'boq_id':'B-1','document_page_ref':'DOC01#xlsx:sheet:Sheet:row:2',
             'source_file_sha256':'a'*64, 'description':'Test product','unit':'kg','quantity':'5'}
        review={'tender_id':'T1','company_id':'CO1','part_four':{'rows':[row]},
                'source_reconciliation':{'differences':[]}}
        inp={'tender':{'id':'T1'},'source_files':[{'ref':'DOC01'}]}
        ok=r18.independent_audit(inp,{'documents':[source]},review,req)
        self.assertEqual(ok['status'],'human_review_required')
        self.assertTrue(any(i['code']=='ELIGIBILITY_REQUIRES_HUMAN_DECISION' for i in ok['issues']))
        row['source_file_sha256']='b'*64
        bad=r18.independent_audit(inp,{'documents':[source]},review,req)
        self.assertEqual(bad['status'],'source_link_review_required')
        self.assertTrue(any(i['code']=='BOQ_SOURCE_LINK_UNVERIFIED' for i in bad['issues']))
        self.assertFalse(bad['may_submit'])
        row['source_file_sha256']='a'*64
        row['description']='Different fabricated product'
        content_changed=r18.independent_audit(inp,{'documents':[source]},review,req)
        self.assertEqual(content_changed['status'],'source_link_review_required')
        self.assertTrue(any(x['code']=='BOQ_CANDIDATE_CONTENT_DIFFERS' for x in content_changed['issues']))
    def test_empty_documents_never_imply_no_requirements(self):
        out=r18.build([],'T1','CO1')
        self.assertIn('no_source_documents',[w['warning'] for w in out['warnings']])
        self.assertEqual(set(out['coverage']['topics_not_observed_in_readable_text']),set(r18.TOPICS))
        self.assertFalse(out['compliance_determined'])
if __name__=='__main__': unittest.main()
