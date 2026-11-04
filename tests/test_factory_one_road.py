"""بطاقة G: طريق واحد — مكتبة المحرك (البصمات، فحص المصادر، وثائق الجزء الثالث)."""
import hashlib
import importlib.util
import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]
FACTORY=ROOT/'bot/laptop/factory'
sys.path.insert(0,str(FACTORY))
from engine import evidence
spec=importlib.util.spec_from_file_location('tender_engine',FACTORY/'tender_engine.py')
engine=importlib.util.module_from_spec(spec)
spec.loader.exec_module(engine)


class Evidence(unittest.TestCase):
    def setUp(self):
        self.t=tempfile.TemporaryDirectory()
        self.root=Path(self.t.name)
    def tearDown(self): self.t.cleanup()

    def test_fingerprint_matches_sha256_and_refuses_dirs(self):
        f=self.root/'a.pdf'; f.write_bytes(b'%PDF-1.4 x')
        self.assertEqual(evidence.fingerprint(f),hashlib.sha256(b'%PDF-1.4 x').hexdigest())
        with self.assertRaises(evidence.SourceRefused):
            evidence.fingerprint(self.root)
        with self.assertRaises(evidence.SourceRefused):
            evidence.fingerprint(f,max_bytes=3)

    def test_confine_rejects_escape_and_absolute(self):
        (self.root/'in').mkdir()
        (self.root/'in'/'d.docx').write_bytes(b'x')
        (self.root/'out.txt').write_bytes(b'x')
        self.assertTrue(evidence.confine(self.root/'in','d.docx').is_file())
        for bad in ('../out.txt','/etc/passwd','a\\b','','./d.docx'):
            with self.assertRaises((evidence.SourceRefused,FileNotFoundError)):
                evidence.confine(self.root/'in',bad)

    def test_part3_documents_from_invitation_text(self):
        text=('على مقدم العطاء تقديم عمل مماثل واحد منجز خلال 10 سنوات، وكشف مصرفي مصدق يبين السيولة النقدية، '
              'والتأمينات الأولية بمبلغ، وهوية تصنيف المقاولين، وبراءة ذمة من الهيئة العامة للضرائب.')
        self.assertEqual(evidence.part3_documents(text),
                         ['similar_work','liquidity','bid_security','registration','tax'])
        self.assertEqual(evidence.part3_documents(''),[])

    def test_requirements_command_on_docx(self):
        from docx import Document
        d=Document(); d.add_paragraph('يجب تقديم الاعمال المماثلة والسيولة المالية ونفاذية العطاء 120 يوم')
        p=self.root/'invite.docx'; d.save(p)
        r=engine.requirements([p],'T-1')
        self.assertEqual(r['tender_id'],'T-1')
        self.assertTrue(r['review_only'])
        topics={x['topic'] for x in r['possible_clauses']}
        self.assertIn('similar_work',topics)
        self.assertIn('bid_validity',topics)
        self.assertIn('part3_documents',r)


class Packaging(unittest.TestCase):
    def test_engine_package_is_shipped(self):
        spec=importlib.util.spec_from_file_location('laptop_packaging',ROOT/'bot/laptop/package.py')
        package=importlib.util.module_from_spec(spec);spec.loader.exec_module(package)
        names={str(p.relative_to(ROOT/'bot/laptop')).replace('\\','/') for p in package.factory_files()}
        self.assertIn('factory/engine/evidence.py',names)
        self.assertIn('factory/engine/recipe_store.py',names)


if __name__=='__main__':
    unittest.main()
