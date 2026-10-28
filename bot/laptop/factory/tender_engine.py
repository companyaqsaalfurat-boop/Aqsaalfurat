#!/usr/bin/env python3
"""Review-only tender study for known, machine-readable LMD documents."""
from __future__ import annotations
import argparse
import hashlib
import json
import re
import sys
from pathlib import Path

FACTORY=Path(__file__).resolve().parent
if str(FACTORY) not in sys.path:
    sys.path.insert(0,str(FACTORY))
import lmd_tender as lmd

MAX_BYTES=150*1024*1024

def _source_hash(path: Path) -> str:
    h=hashlib.sha256()
    with path.open('rb') as f:
        if f.read(5)!=b'%PDF-':
            raise ValueError('invalid_pdf')
        f.seek(0)
        for chunk in iter(lambda:f.read(1024*1024),b''):
            h.update(chunk)
    return h.hexdigest()

def study(source, expected_sha256=None):
    path=Path(source)
    if path.is_symlink() or not path.is_file():
        raise ValueError('source_not_regular_file')
    if path.stat().st_size>MAX_BYTES:
        raise ValueError('source_too_large')
    digest=_source_hash(path)
    if expected_sha256 is not None:
        if not isinstance(expected_sha256,str) or not re.fullmatch(r'[a-f0-9]{64}',expected_sha256):
            raise ValueError('invalid_expected_digest')
        if digest!=expected_sha256:
            raise ValueError('source_digest_mismatch')
    try:
        text=lmd.read_text(path)
    except Exception as exc:
        raise ValueError('pdf_read_failed') from exc
    if _source_hash(path)!=digest:
        raise ValueError('source_changed_during_read')
    common={'schema_version':1,'source':{'name':path.name,'sha256':digest},
            'manager_decision_required':True,'authorized_to_build':False}
    try:
        facts=lmd.extract(text)
    except lmd.NotLmd:
        return {**common,'status':'unsupported_or_unreadable','recipe_id':None,
                'missing_information':['نموذج غير معروف أو نص PDF غير مقروء؛ يحتاج مراجعة بشرية.']}
    contradictions,notes=lmd.checks(facts)
    return {**common,'status':'human_review_required','recipe_id':'lmd','tender':facts,
            'contradictions':contradictions,'eligibility_notes':notes,
            'study_text':lmd.study(facts),
            'missing_information':['تحقق من المستند الأصلي والقيم الافتراضية والأهلية والسيولة والعمل المماثل قبل قرار المدير.']}

def main(argv=None):
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action',choices=['study'])
    parser.add_argument('source')
    parser.add_argument('--sha256')
    args=parser.parse_args(argv)
    try:
        result=study(args.source,expected_sha256=args.sha256)
    except (OSError,ValueError) as exc:
        print(json.dumps({'status':'failed','error':str(exc)},ensure_ascii=False))
        return 2
    print(json.dumps(result,ensure_ascii=False))
    return 0

if __name__=='__main__':
    sys.exit(main())
