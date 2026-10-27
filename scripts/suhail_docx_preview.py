#!/usr/bin/env python3
"""Render exactly the uploaded DOCX as a preview PDF (without reformatting it)."""
import json
import shutil
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

def render(src,destination):
    binary=shutil.which("soffice") or shutil.which("libreoffice")
    if not binary:raise RuntimeError("PDF_CONVERTER_UNAVAILABLE")
    src=Path(src).resolve()
    destination=Path(destination).resolve()
    with TemporaryDirectory(prefix="suhail-lo-profile-") as userdir:
        cmd=[binary,"-env:UserInstallation="+Path(userdir).as_uri(),
            "--headless","--convert-to","pdf:writer_pdf_Export","--outdir",str(destination),str(src)]
        result=subprocess.run(cmd,capture_output=True,timeout=35,check=False)
    pdf=destination/(src.stem+".pdf")
    if result.returncode!=0 or not pdf.is_file() or pdf.stat().st_size<100:
        raise RuntimeError("PDF_CONVERSION_FAILED")
    try:
        import fitz
        with fitz.open(pdf) as f:
            if f.is_encrypted or f.page_count<1 or f.page_count>150:
                raise RuntimeError("PDF_INVALID_PAGES")
            pages=f.page_count
    except ImportError:
        raise RuntimeError("PYMUPDF_REQUIRED_FOR_PDF_VALIDATION")
    return {"success":True,"pages":pages}

if __name__=="__main__":
    try:print(json.dumps(render(sys.argv[1],sys.argv[2])))
    except Exception as ex:
        print(json.dumps({"success":False,"error":str(ex)}))
        sys.exit(2)
