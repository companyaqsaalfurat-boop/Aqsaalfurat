#!/usr/bin/env python3
"""Structural DOCX safety gate for Suhail R17. No macros, shell, network or revisions to source."""
import os
import sys
import zipfile
import xml.etree.ElementTree as ET
from pathlib import Path
from docx import Document
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'bot/laptop/factory'))
from tender_part4_fill import check_docx

def validate(path):
    p=Path(path)
    if not p.is_file() or not 100 <= p.stat().st_size <= 8*1024*1024:
        raise ValueError("DOCX_SIZE")
    with zipfile.ZipFile(p) as z:
        entries=z.infolist()
        if len(entries)>1800:raise ValueError("DOCX_ENTRY_COUNT")
        names=set()
        total=0
        for m in entries:
            name=m.filename
            if name in names or name.startswith("/") or "\\" in name or ".." in name.split("/"):
                raise ValueError("DOCX_UNSAFE_MEMBER")
            names.add(name)
            if m.flag_bits & 1:raise ValueError("DOCX_ENCRYPTED")
            if (m.external_attr >> 16) & 0o170000 == 0o120000:
                raise ValueError("DOCX_ZIP_SYMLINK")
            if m.file_size > 32*1024*1024:raise ValueError("DOCX_MEMBER_SIZE")
            if m.file_size>1*1024*1024 and m.file_size>max(m.compress_size,1)*300:
                raise ValueError("DOCX_ZIP_BOMB")
            total+=m.file_size
            if total>75*1024*1024:raise ValueError("DOCX_EXPANDED_TOO_LARGE")
            if name.lower().endswith(("vbaproject.bin","vbadata.xml")) or name.lower().startswith("word/activeX/".lower()):
                raise ValueError("DOCX_ACTIVE_CONTENT")
        for required in ("[Content_Types].xml","_rels/.rels","word/document.xml"):
            if required not in names:raise ValueError("DOCX_MISSING_CORE")
        if z.testzip() is not None:raise ValueError("DOCX_CRC")
        # Linked images/templates can cause Office conversion to access network resources.
        # Refuse external relationships; the local pilot must never fetch remote content.
        ns="{http://schemas.openxmlformats.org/package/2006/relationships}"
        for name in names:
            if name.endswith(".rels"):
                rels=ET.fromstring(z.read(name))
                for rel in rels.findall(ns+"Relationship"):
                    if rel.get("TargetMode","").lower()=="external":
                        raise ValueError("DOCX_EXTERNAL_RELATIONSHIP_BLOCKED")
    check_docx(p)
    doc=Document(p)
    if not doc.sections:raise ValueError("DOCX_SECTIONS")
    return len(doc.paragraphs),len(doc.tables)

if __name__=="__main__":
    try:
        paragraphs,tables=validate(sys.argv[1])
        print(f"VALID {paragraphs} {tables}")
    except Exception as error:
        print("INVALID_DOCX:"+str(error),file=sys.stderr)
        sys.exit(2)
