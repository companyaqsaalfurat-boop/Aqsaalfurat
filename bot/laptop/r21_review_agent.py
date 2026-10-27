#!/usr/bin/env python3
"""Private remote tender review. Downloads verified inputs; never prints or submits."""
import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import sys
import tempfile
import time
import zipfile
import xml.etree.ElementTree as ET
from r19_pilot_agent import R19Client, save_new, validated_id

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
from suhail_docx_validate import validate as validate_word

def sha(data):
    return hashlib.sha256(data).hexdigest()

def protected_facts(path):
    with zipfile.ZipFile(path) as z:
        texts=[];tables=[]
        for name in sorted(z.namelist()):
            if name.startswith('word/') and name.endswith('.xml'):
                root=ET.fromstring(z.read(name))
                texts.extend((el.text or '') for el in root.iter() if el.tag.rsplit('}',1)[-1]=='t')
                for table in root.iter('{http://schemas.openxmlformats.org/wordprocessingml/2006/main}tbl'):
                    tables.append([el.text or '' for el in table.iter() if el.tag.rsplit('}',1)[-1]=='t'])
        numbers=re.findall(r'\d+', '\n'.join(texts))
        media=sorted((n,sha(z.read(n))) for n in z.namelist() if n.startswith('word/media/'))
    return tables,numbers,media

def check_source(path):
    if path.suffix == '.docx':
        validate_word(path)
    elif path.suffix == '.xlsx':
        with zipfile.ZipFile(path) as z:
            seen = set()
            total = 0
            for entry in z.infolist():
                name = entry.filename
                total += entry.file_size
                if name in seen or name.startswith('/') or '\\' in name or '..' in name.split('/') or entry.flag_bits & 1:
                    raise ValueError('UNSAFE_SPREADSHEET')
                seen.add(name)
                if total > 75*1024*1024 or len(seen) > 1800 or entry.file_size > 32*1024*1024:
                    raise ValueError('SPREADSHEET_LIMIT')
                if 'vbaproject' in name.lower() or 'externallinks' in name.lower() or 'activex' in name.lower():
                    raise ValueError('SPREADSHEET_ACTIVE_CONTENT')
                if entry.file_size > 1024*1024 and entry.file_size > max(entry.compress_size, 1)*300:
                    raise ValueError('SPREADSHEET_ZIP_BOMB')
                if name.endswith('.rels') and b'TargetMode="External"' in z.read(name):
                    raise ValueError('SPREADSHEET_EXTERNAL_LINK')
            if z.testzip() is not None:
                raise ValueError('SPREADSHEET_CRC')
    elif path.suffix == '.pdf':
        import fitz
        with fitz.open(path) as document:
            if document.is_encrypted or not 1 <= document.page_count <= 500:
                raise ValueError('PDF_UNREADABLE')

def downloaded(client, job, file, version=None):
    if not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_.-]{0,119}', file['name']):
        raise ValueError('INVALID_NAME')
    request={'job_id':job['id'], 'lease_token':job['lease_token'], 'name':file['name']}
    if version is not None:request['version']=version
    content, digest = client.post('review-input', request)
    if digest != file['sha256'] or sha(content) != digest or len(content) != file['size']:
        raise ValueError('INPUT_CONTENT_CHANGED')
    return content

def run_once(client, role, output):
    job = client.post('review-claim', {}).get('job')
    if not job:
        return 'NO_JOBS'
    if not validated_id(job.get('id')) or not validated_id(job.get('lease_token')):
        raise ValueError('INVALID_REMOTE_JOB')
    if role == 'printer':
        latest = job['versions'][-1]
        word = next(f for f in latest['files'] if f['name'].endswith('.docx'))
        if word['sha256'] != job['handoff']['sha256']:
            raise ValueError('UNAPPROVED_VERSION')
        data = downloaded(client, job, word)
        dest = output / 'review_handoff' / (job['id']+'-'+word['sha256']+'.docx')
        with tempfile.TemporaryDirectory(prefix='handoff-preflight-',dir=output) as validation:
            candidate=Path(validation)/'candidate.docx';save_new(candidate,data);validate_word(candidate)
        save_new(dest, data)
        result = client.post('review-staged', {'job_id':job['id'], 'lease_token':job['lease_token'], 'sha256':sha(data)})
        if result.get('state') != 'printer_staged':
            raise ValueError('STAGING_UNCONFIRMED')
        return 'STAGED_NOT_PRINTED:'+job['id']
    with tempfile.TemporaryDirectory(prefix='suhail-review-', dir=output) as directory:
        work = Path(directory)
        sources = sorted(f['sha256'] for f in job['inputs'])
        files = []
        if job['task'] == 'revision':
            latest = job['versions'][-1]
            word_entry = next(f for f in latest['files'] if f['name'].endswith('.docx'))
            word = work / 'DOCUMENT.docx'
            save_new(word, downloaded(client, job, word_entry))
            validate_word(word)
            if not latest.get('sourceGate',{}).get('passed'):
                raise ValueError('SOURCE_REVIEW_REQUIRED')
            original_entry=next(f for f in job['versions'][0]['files'] if f['name'].endswith('.docx'))
            original=work/'ORIGINAL.docx';save_new(original,downloaded(client,job,original_entry,0));validate_word(original)
            passed=protected_facts(original)==protected_facts(word)
            blocking=0 if passed else 1
            report = work / 'REVISION_VALIDATION_REVIEW_ONLY.json'
            report.write_text(json.dumps({'schema':'suhail_revision_validation_v1','sha256':sha(word.read_bytes()),'structural_validation':True,'semantic_review_required':True,'printed':False})+'\n', encoding='utf-8')
            files = [word, report]
        else:
            for file in job['inputs']:
                dest = work / file['name']
                save_new(dest, downloaded(client, job, file))
                if file['role'] != 'input':
                    check_source(dest)
            original = next(f for f in job['inputs'] if f['role'] == 'input')
            template = next(f for f in job['inputs'] if f['role'] == 'template')
            payload = json.loads((work / original['name']).read_text(encoding='utf-8'))
            if payload.get('tender',{}).get('company_id') != job['companyId']:
                raise ValueError('COMPANY_MISMATCH')
            declared = payload.get('source_files', [])
            source_files = [f for f in job['inputs'] if f['role'] == 'source']
            if len({s.get('path') for s in declared}) != len(declared) or len(declared) != len(source_files) or any(not any(f['name']==s.get('path') and f['sha256']==s.get('expected_sha256') for f in source_files) for s in declared):
                raise ValueError('SOURCE_MANIFEST_MISMATCH')
            from suhail_tender_offline_pipeline import perform
            result_dir = work / 'result'
            if job.get('formType') not in ('works_boq', 'goods_supply'):
                raise ValueError('INVALID_FORM_TYPE')
            perform(work / original['name'], work / template['name'], job['formType'], result_dir, None)
            audit = json.loads((result_dir / 'TENDER_INDEPENDENT_AUDIT_REVIEW_ONLY.json').read_text(encoding='utf-8'))
            blocking = sum(i.get('severity') == 'blocking_review' for i in audit.get('issues', []))
            word = result_dir / 'PART4_PRICE_PROPOSAL_DRAFT.docx'
            passed = audit.get('status') == 'human_review_required' and blocking == 0 and word.is_file()
            allowed = ['SUMMARY_REVIEW_ONLY.json','TENDER_REQUIREMENTS_REVIEW_ONLY.json','TENDER_INDEPENDENT_AUDIT_REVIEW_ONLY.json','PART4_PRICE_PROPOSAL_AUDIT.json','STAGE2_EVIDENCE.json']
            files = [result_dir / n for n in allowed if (result_dir / n).is_file()]
            if word.is_file():
                validate_word(word)
                files.append(word)
        preview_word = None
        if word.is_file():
            try:
                from suhail_docx_preview import render
                render(word, word.parent)
                pdf = word.with_suffix('.pdf')
                files.append(pdf)
                preview_word = sha(word.read_bytes())
            except RuntimeError as ex:
                if str(ex) != 'PDF_CONVERTER_UNAVAILABLE':
                    raise
        artifacts=[]
        for file in files:
            content=file.read_bytes()
            artifacts.append({'name':file.name,'sha256':sha(content),'base64':base64.b64encode(content).decode('ascii')})
            save_new(output / 'review_archive' / job['id'] / str(len(job['versions'])) / (sha(content)+'-'+file.name), content)
        gate={'passed':passed,'source_sha256':sources,'word_sha256':sha(word.read_bytes()) if word.is_file() else None,'preview_word_sha256':preview_word,'blocking_issues':blocking,'kind':job['task']}
        result=client.post('review-complete', {'job_id':job['id'],'lease_token':job['lease_token'],'files':artifacts,'gate':gate})
        if result.get('state') not in ('review_ready','needs_source_review'):
            raise ValueError('RESULT_UNCONFIRMED')
        return result['state'].upper()+':'+job['id']

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--server',required=True);p.add_argument('--device-id',required=True)
    p.add_argument('--secret-file',required=True);p.add_argument('--out',required=True)
    p.add_argument('--role',choices=('review','printer'),required=True)
    p.add_argument('--once',action='store_true');p.add_argument('--interval',type=int,default=15)
    a=p.parse_args()
    if a.interval<5:p.error('interval must be at least 5')
    output=Path(a.out).resolve();output.mkdir(parents=True,exist_ok=True)
    client=R19Client(a.server,a.device_id,Path(a.secret_file).read_text(encoding='utf-8-sig').strip())
    while True:
        try:print(run_once(client,a.role,output))
        except Exception as ex:
            # A missing completion stays leased then uncertain; never auto-replay a side effect.
            print('REVIEW_DEVICE_FAILED:'+type(ex).__name__,file=sys.stderr)
            if a.once:raise SystemExit(1)
        if a.once:return
        time.sleep(a.interval)

if __name__=='__main__':main()
