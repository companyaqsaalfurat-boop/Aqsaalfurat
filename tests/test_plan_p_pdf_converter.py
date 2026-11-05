import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'bot/laptop/factory'))
from pdf_tools import Converter

class PdfProfile(unittest.TestCase):
    def test_each_conversion_has_an_isolated_profile(self):
        converter=Converter.__new__(Converter)
        converter.word=None
        converter.soffice='soffice'
        def run(args,**kwargs):
            self.assertTrue(any(a.startswith('-env:UserInstallation=file:') for a in args))
            Path(args[-1]).with_suffix('.pdf').write_bytes(b'%PDF-test')
        with tempfile.TemporaryDirectory() as temp:
            source=Path(temp)/'source.docx'
            source.write_bytes(b'test')
            target=Path(temp)/'result.pdf'
            with patch('pdf_tools.subprocess.run',side_effect=run):
                converter.to_pdf(str(source),str(target))
            self.assertTrue(target.exists())
