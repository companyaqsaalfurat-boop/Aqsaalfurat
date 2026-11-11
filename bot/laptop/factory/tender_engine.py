#!/usr/bin/env python3
"""محرك المناقصات: دراسة ثم بناء، بلابتوب حارث (المصنع). لابتوب المكتب للطباعة بس.
هذا المدخل الوحيد للمصنع (بطاقة G). سكربتات scripts/suhail_tender_* القديمة: المفيد منهن صار
مكتبة بـ engine/evidence.py، والباقي بانتظار موافقة حارث على الأرشفة (docs/FACTORY_ONE_ROAD_AR.md).

    python tender_engine.py recipes
    python tender_engine.py part4 cfg.json --out مجلد          (وصفة الجزء الرابع للمقاولات، engine/part4.py)
    python tender_engine.py check <مجلد الحزمة> [--expect توقعات.json]  (المدقق؛ غلط = خروج 3 والإرسال يوكف)
    python tender_engine.py requirements وثائق.pdf [ملحق.docx ...] [--json بنود.json]
    python tender_engine.py recipe-propose وصفة.json          (مقترح من Claude؛ ما يشتغل)
    python tender_engine.py recipe-approve <id> --by حارث     (موافقة حارث؛ تشتغل بالقواعد بصفر كلفة)
    python tender_engine.py classify وثائق.pdf [--json تصنيف.json]  (جهة/نموذج بالقواعد بصفر كلفة)
    python tender_engine.py study  وثائق.pdf [--json دراسة.json]
    python tender_engine.py build  وثائق.pdf --config cfg.json --templates قوالب --out مجلد [--pdf]
    python tender_engine.py build  ... --official --decision "R261023-006 ندخل" [--archive]

البناء بلا --official مسودة: «العدد: مسودة» بدل رقم الصادر، وما ينحجز رقم.
--official يحتاج قرار المدير (--decision)، ويحجز أرقام الصادر من الشركات.json بمجلد
المصنع بالدرايف (AQSA_FACTORY_DATA أو --data)، ويكتبها بسجل الصادر.
نموذج غير معروف: الدراسة ترجع unsupported_or_unreadable وClaude يدرسها بنفسه.
"""
from __future__ import annotations
import argparse
import datetime as dt
import hashlib
import json
import os
import re
import shutil
import sys
import time
import zipfile
from pathlib import Path

FACTORY=Path(__file__).resolve().parent
if str(FACTORY) not in sys.path:
    sys.path.insert(0,str(FACTORY))
import lmd_tender as lmd
from engine import recipe_store
from engine import evidence
from engine import checker
from engine import invitation_audit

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

def study(source, expected_sha256=None, use_condensed=False):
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
        # وصفة جهة وافق عليها حارث = دراسة بالقواعد بصفر كلفة (المرحلة 2)
        learned=recipe_store.identify(text)
        if learned is not None:
            return recipe_store.study_with_recipe(text,learned,common['source'])
        result={**common,'status':'unsupported_or_unreadable','recipe_id':None,
                'next_step':'document_lane',
                'missing_information':['نموذج غير معروف أو نص PDF غير مقروء؛ يحتاج مراجعة بشرية.']}
        if use_condensed:
            import condense
            summary, report=condense.condense(path)
            if report['source']['sha256']!=digest or _source_hash(path)!=digest:
                raise ValueError('source_changed_during_condense')
            # The condensed document remains an input for human/AI review; never an eligibility decision.
            result['condensed']={'schema_version':report['schema_version'], 'source':report['source'],
                'complete':report['complete'], 'pages':report['pages'],
                'missing_ocr_pages':report['missing_ocr_pages'], 'fields':report['fields'],
                'stats':report['stats'], 'text':summary}
            if report['missing_ocr_pages']:
                result['next_step']='ocr_required_before_document_lane'
                result['missing_information'].append('صفحات تحتاج OCR: '+', '.join(map(str,report['missing_ocr_pages'])))
            elif len(summary)>120000:
                result['next_step']='manual_condense_review'
                result['missing_information'].append('الملخص أطول من الحد المسموح؛ لا ترسله مباشرة.')
            else:
                result['next_step']='document_lane_condensed_after_review'
        return result
    contradictions,notes=lmd.checks(facts)
    try:
        pages=invitation_audit.pdf_pages(path)
        audit_findings=invitation_audit.inspect_invitation(
            pages,source=path.name,expected_number=facts.get('number'),facts=facts)
    except Exception:
        # Text-layer extraction may work when per-page evidence fails. Never
        # claim verified page references in this case.
        audit_findings=[{'code':'PAGE_EVIDENCE_UNAVAILABLE','severity':'critical',
            'message_ar':'تعذر تدقيق مصادر الشروط صفحة بصفحة؛ راجع الملف الأصلي.',
            'evidence':[],'requires_human_review':True}]
    # The legacy extractor supplies defaults for missing clauses.  A default is
    # not evidence that the invitation contains that requirement.
    missing=[]
    source_facts=dict(facts)
    if not re.search(r'عمل مماثل واحد منجز[\s\S]{0,60}?\d+\s*سنوات[\s\S]{0,120}?يعادل\s*\d+\s*%',text):
        source_facts['similar_years']=None
        source_facts['similar_pct']=None
        notes=[n for n in notes if not n.startswith('العمل المماثل المطلوب')]
        missing.append('شرط العمل المماثل غير مستخرج من الوثيقة؛ يلزم التحقق من الأصل.')
    if not re.search(r'مدة نفاذ العطاء\s*\[?\s*\]?\s*\d+',text):
        source_facts['validity_days']=None
        missing.append('مدة نفاذ العطاء غير مستخرجة؛ يلزم التحقق من الأصل.')
    if not (re.search(r'قيمة ضمان حسن الأداء تكون\s*\(\s*\)\s*\d+\s*%',text) or
            re.search(r'ضمان حسن الأداء[^\n]{0,40}?\d+\s*%',text)):
        source_facts['performance_pct']=None
        missing.append('نسبة ضمان حسن الأداء غير مستخرجة؛ يلزم التحقق من الأصل.')
    if not facts['manufacturer_auth']:
        source_facts['manufacturer_auth']=None
        missing.append('شرط تخويل الجهة المصنعة غير محسوم؛ يلزم التحقق من الأصل.')
    # The legacy extractor infers an entire payment clause from a single number.
    # Keep the clause unknown until the complete wording is extracted reliably.
    source_facts['payment']=None
    missing.append('شروط الدفع تحتاج مراجعة نص الوثيقة الأصلي.')
    if not facts['budget_liquidity_risk']:
        source_facts['budget_liquidity_risk']=None
    # The legacy prose also includes fixed tax assumptions, so never present it
    # as a document-derived study. Structured extracted fields remain available.
    lines=[f'دراسة أولية للدعوة {facts["number"]} — {facts["entity"]}',
           f'المشروع: {facts["title"]}', f'الغلق: {facts["closing"]} {facts.get("closing_time", "")}',
           'البنود المستخرجة:']
    lines.extend(f'  {item["no"]}- {item["name"]}: {item["qty"]:,} {item["unit"]}' for item in facts['items'])
    if contradictions:
        lines.append('التناقضات:')
        lines.extend(contradictions)
    if audit_findings:
        lines.append('فحوص الأدلة المرتبطة بصفحات المصدر:')
        for finding in audit_findings:
            refs=', '.join(str(e['page']) for e in finding['evidence'])
            lines.append(f"- {finding['message_ar']}" + (f" (الصفحات: {refs})" if refs else ""))
    if notes:
        lines.append('ملاحظات الأهلية:')
        lines.extend(notes)
    lines.append('شروط تحتاج مراجعة الأصل:')
    lines.extend(missing)
    lines.append('راجع أصل الوثيقة قبل قرار المدير؛ الدراسة لا تجيز بناء الحزمة.')
    narrative='\n'.join(lines)
    return {**common,'status':'human_review_required','recipe_id':'lmd','tender':source_facts,
            'contradictions':contradictions,'eligibility_notes':notes,
            'audit_findings':audit_findings,
            'study_text':narrative,
            'missing_information':missing+['تحقق من المستند الأصلي والأهلية والسيولة والعمل المماثل قبل قرار المدير.']}

def requirements(sources, tender_id='tender'):
    """بنود الوثيقة (engine.evidence) + وثائق الجزء الثالث اللي الدعوة تذكرها. ما يجيز دخول ولا بناء."""
    paths=[Path(s) for s in sources]
    result=evidence.requirements(paths,tender_id)
    text=''
    for p in paths:
        if p.suffix.lower()=='.pdf':
            try:
                text+='\n'+lmd.read_text(p)
            except Exception:
                result.setdefault('warnings',[]).append({'source_ref':p.name,'warning':'pdf_text_unreadable'})
    result['part3_documents']=evidence.part3_documents(text)
    return result

RECIPES={'lmd':{'name':'كهرباء الوسط (LMD) — وثائق العطاء القياسية للسلع',
                'templates':['1_عرض_فني.docx','2_جدول_مطابقة_المواصفات.docx','3_تعهد.docx',
                             '4_تعهد_هوية_الشركة.docx','5_معلومات_الشركة.docx','6_عرض_تجاري.docx',
                             '7_القسم_الرابع.docx']}}
COMPANY='أقصى الفرات'
LOCK_STALE_SECONDS=600

class Refused(ValueError):
    """البناء انرفض قبل ما يكتب أي شي رسمي."""

def recipes():
    out={k:{'name':v['name'],'templates':v['templates'],'source':'builtin'} for k,v in RECIPES.items()}
    for k,v in recipe_store.load_approved().items():
        out[k]={'name':v['name'],'entity':v['entity'],'templates':v['required_letters'],'source':'learned',
                'approved_by':v['approved']['by']}
    for k,v in recipe_store.load_proposed().items():
        out.setdefault(k,{'name':v['name'],'entity':v['entity'],'templates':v['required_letters'],'source':'proposed'})
    return out

def _file_hash(path: Path) -> str:
    h=hashlib.sha256()
    with path.open('rb') as f:
        for chunk in iter(lambda:f.read(1024*1024),b''):
            h.update(chunk)
    return h.hexdigest()

def _data_dir(data):
    root=Path(data or os.environ.get('AQSA_FACTORY_DATA','') or '.')
    if not (root/'الشركات.json').is_file():
        raise Refused(f'ما لكيت الشركات.json بمجلد المصنع: {root}. حدد --data أو AQSA_FACTORY_DATA.')
    return root

def _lock(root: Path):
    lock=root/'الشركات.json.lock'
    for _ in range(50):
        try:
            fd=os.open(str(lock),os.O_CREAT|os.O_EXCL|os.O_WRONLY)
            os.write(fd,str(os.getpid()).encode())
            os.close(fd)
            return lock
        except FileExistsError:
            if time.time()-lock.stat().st_mtime>LOCK_STALE_SECONDS:
                lock.unlink(missing_ok=True)
                continue
            time.sleep(0.2)
    raise Refused('ملف الأرقام مقفول من بناء ثاني؛ انتظر وعيد.')

def counter_enabled():
    """عداد الرقم الصادر بالوسيط (D1). يتفعّل بلابتوب المصنع بمتغير AQSA_OUTGOING_COUNTER_ENABLED=1 (بعد ما حارث يفعّله بالوسيط)."""
    return os.environ.get('AQSA_OUTGOING_COUNTER_ENABLED','')=='1'

def _counter_client():
    """نفس Client ومفتاح DPAPI مال factory_agent (جهاز المصنع الموقّع)."""
    import factory_agent as fa
    try:
        cfg,secret=fa.load_config()
    except (OSError,ValueError,KeyError) as exc:
        raise Refused('مفتاح جهاز المصنع مو موجود؛ شغّل factory_agent setup.') from exc
    return fa.Client(cfg['origin'],cfg['device_id'],secret)

def _reserve_remote(count, subject, entity, number, ref, client=None):
    """يحجز من الوسيط. إذا الوسيط ما رد أو رفض: يرفض البناء الرسمي ولا يرجع للملف."""
    client=client or _counter_client()
    body={'count':count,'subject':subject,'entity':entity,'tender_number':number}
    if ref:
        body['ref']=ref
    try:
        status,raw=client.send('/api/aqsa/v1/agent/outgoing/reserve',json.dumps(body,ensure_ascii=False).encode())
        data=json.loads(raw or b'{}')
    except (OSError,ValueError) as exc:
        raise Refused('عداد الأرقام بالوسيط ما رد؛ البناء الرسمي وكف (المسودة تشتغل بلا إنترنت). ما نرجع للملف حتى ما يتكرر رقم.') from exc
    if status!=200:
        code=data.get('error','?') if isinstance(data,dict) else '?'
        if code=='counter_not_seeded':
            raise Refused('العداد مو مبذور بعد؛ حارث يأكد الرقم التالي ويبذره (bridge.py number seed).')
        raise Refused(f'الوسيط رفض حجز الأرقام ({status}: {code}).')
    nums=data.get('numbers') if isinstance(data,dict) else None
    if not isinstance(nums,list) or len(nums)!=count or not all(isinstance(n,int) for n in nums):
        raise Refused('جواب العداد غير صالح؛ البناء الرسمي وكف.')
    return nums

def reserve_numbers(data, count, subject, entity='', number='', company=COMPANY, ref='', client=None):
    """يحجز «count» رقم صادر. العداد مفعّل = من الوسيط (D1)، وإلا من الشركات.json بالترتيب (يتخطى أرقام_متخطاة). يسجلهن بسجل الصادر."""
    if count<1:
        return []
    root=_data_dir(data)
    if counter_enabled():
        nums=_reserve_remote(count,subject,entity,number,ref,client)
    else:
        lock=_lock(root)
        try:
            path=root/'الشركات.json'
            companies=json.loads(path.read_text(encoding='utf-8'))
            if company not in companies:
                raise Refused(f'الشركة «{company}» مو موجودة بالشركات.json')
            c=companies[company]
            n=int(c.get('الرقم_التالي',1))
            skip={int(x) for x in c.get('أرقام_متخطاة',[])}
            nums=[]
            while len(nums)<count:
                if n not in skip:
                    nums.append(n)
                n+=1
            c['الرقم_التالي']=nums[-1]+1
            tmp=path.with_suffix('.json.tmp')
            tmp.write_text(json.dumps(companies,ensure_ascii=False,indent=2),encoding='utf-8')
            os.replace(tmp,path)
        finally:
            lock.unlink(missing_ok=True)
    import factory
    today=dt.date.today().isoformat()
    try:
        factory.append_xlsx(str(root/'سجل الصادر.xlsx'),['التاريخ','الرقم','الشركة','الموضوع','الجهة','رقم الدعوة'],
                            [[today,k,company,subject,entity,number] for k in nums])
    except OSError as exc:
        if not counter_enabled():
            raise
        print(f'تنبيه: الأرقام {nums} انحجزت بالعداد بس سجل الصادر.xlsx ما انكتب ({exc}).',file=sys.stderr)
    return nums

def _apply_numbers(path: Path, number):
    old=f'العدد: {lmd.DRAFT_NUMBER}'
    tmp=path.with_suffix('.tmp')
    found=False
    with zipfile.ZipFile(path) as zin, zipfile.ZipFile(tmp,'w',zipfile.ZIP_DEFLATED) as zout:
        for item in zin.infolist():
            data=zin.read(item.filename)
            if item.filename.endswith('.xml'):
                x=data.decode('utf-8')
                if old in x:
                    found=True
                    x=x.replace(old,f'العدد: {number}')
                data=x.encode('utf-8')
            zout.writestr(item,data)
    if not found:
        tmp.unlink()
        raise Refused(f'ما لكيت «{old}» بـ {path.name}؛ الرقم ما انكتب.')
    tmp.replace(path)

def build(source, cfg, templates, out, *, official=False, decision=None, data=None, pdf=False,
          archive=False, company=COMPANY):
    """يبني حزمة LMD. بلا official = مسودة بلا أرقام. official = قرار المدير + حجز أرقام."""
    path=Path(source)
    if path.is_symlink() or not path.is_file():
        raise Refused('source_not_regular_file')
    if isinstance(cfg,(str,Path)):
        cfg=json.loads(Path(cfg).read_text(encoding='utf-8'))
    cfg=dict(cfg)
    if 'outgoing_start' in cfg:
        raise Refused('لا تكتب outgoing_start بالإعدادات؛ الأرقام ينحجزن من الشركات.json بـ --official.')
    if 'date' not in cfg:
        raise Refused('الإعدادات ناقصها "date" (تاريخ الكتب).')
    if official:
        if not isinstance(decision,str) or len(decision.strip())<3:
            raise Refused('البناء الرسمي يحتاج قرار المدير «ندخل» (--decision، مثل رقم طلب البوت).')
        _data_dir(data)
    templates=Path(templates)
    missing=[t for t in RECIPES['lmd']['templates'] if not (templates/t).is_file()]
    if missing:
        raise Refused('قوالب ناقصة: '+'، '.join(missing))
    out=Path(out)
    if out.exists() and any(out.iterdir()):
        raise Refused(f'مجلد الإخراج مو فارغ: {out}')
    digest=_file_hash(path)
    try:
        facts=lmd.extract(lmd.read_text(path))
    except lmd.NotLmd as exc:
        raise Refused('الوثيقة مو نموذج LMD؛ تحتاج دراسة وبناء من Claude.') from exc
    if _file_hash(path)!=digest:
        raise Refused('source_changed_during_read')
    cfg['draft']=True
    result=lmd.build(facts,cfg,templates,out)
    numbered=[n for n in lmd.NUMBERED if (out/f'{n}.docx').is_file()]
    own=[n for n in numbered if not n.startswith('2_')]
    outgoing={}
    reservation=None
    if official:
        nums=reserve_numbers(data,len(own),'حزمة '+facts['number'],facts.get('entity',''),facts['number'],company,
                             ref=f"{facts['number']}|{decision.strip()}|{digest[:16]}")
        outgoing=dict(zip(own,nums))
        reservation={'source':'counter' if counter_enabled() else 'file','numbers':nums}
        if '2_جدول_مطابقة_المواصفات' in numbered:
            outgoing['2_جدول_مطابقة_المواصفات']=outgoing['1_عرض_فني']
        for name in numbered:
            _apply_numbers(out/f'{name}.docx',outgoing[name])
    result['outgoing']=outgoing
    if pdf:
        result['pdf']=str(lmd.to_pdf(out))
    manifest={'schema_version':1,'recipe_id':'lmd','mode':'official' if official else 'draft',
              'built_at':dt.datetime.now().isoformat(timespec='seconds'),
              'source':{'name':path.name,'sha256':digest},'tender':{'number':facts['number'],
              'entity':facts.get('entity'),'title':facts.get('title'),'closing':facts.get('closing')},
              'manager_decision':decision.strip() if official else None,
              'outgoing':outgoing,'reservation':reservation,'total':result['total'],'words':result['words'],
              'expect':{'tender_number':facts['number'],'entity':facts.get('entity'),'date':cfg['date'],
                        'validity_days':facts.get('validity_days'),'max_delivery_days':facts.get('max_days'),
                        'part3_required':list(cfg.get('part3_required') or []),
                        # التخميني المعلن بالوثيقة (مو المستعمل بالتسعير) حتى المدقق يفحص حد الـ 20% (م13)
                        'estimate':facts.get('estimate_stated'),'bid_total':result['total']},
              'files':{p.name:_file_hash(p) for p in sorted(out.rglob('*')) if p.is_file()}}
    (out/'manifest.json').write_text(json.dumps(manifest,ensure_ascii=False,indent=1),encoding='utf-8')
    if archive and official:
        import factory
        root=factory.Data(str(_data_dir(data))).archive_root()
        if not root:
            result['archive']=None
            result.setdefault('warnings',[]).append('ما لكيت مجلد الأرشيف؛ الحزمة بقت بمجلد الإخراج.')
        else:
            name=re.sub(r'[\\/:*?"<>|]','-',f'{facts["number"].replace("/","-")} - {facts.get("title","")[:60]}')
            dest=Path(root)/'03_مناقصات_مقدمة'/name/('الحزمة '+dt.date.today().isoformat())
            if dest.exists():
                raise Refused(f'مجلد الأرشيف موجود: {dest}')
            shutil.copytree(out,dest)
            result['archive']=str(dest)
    result['mode']=manifest['mode']
    return result

def compare_documents(invitation, offer):
    """Read-only comparison against a submitted LMD package. No approvals or writes."""
    source, submitted = Path(invitation), Path(offer)
    for path in (source, submitted):
        if path.is_symlink() or not path.is_file() or path.stat().st_size > MAX_BYTES:
            raise Refused('source_not_regular_file_or_too_large')
        _source_hash(path)
    inv_digest, offer_digest = _file_hash(source), _file_hash(submitted)
    try:
        facts=lmd.extract(lmd.read_text(source))
        result=invitation_audit.compare_offer(
            invitation_audit.pdf_pages(source), invitation_audit.pdf_pages(submitted),
            facts, invitation_name=source.name, offer_name=submitted.name)
    except Exception as exc:
        if isinstance(exc, lmd.NotLmd):
            raise Refused('invitation_is_not_lmd') from exc
        raise Refused('comparison_unreadable_pdf') from exc
    if _file_hash(source)!=inv_digest or _file_hash(submitted)!=offer_digest:
        raise Refused('source_changed_during_comparison')
    result.update({'invitation':{'name':source.name,'sha256':inv_digest},
                   'offer':{'name':submitted.name,'sha256':offer_digest},
                   'tender_number':facts['number']})
    return result

FIRST_PAGE_CHARS=6000   # ~2-3 آلاف توكن عربي: سقف ما يدزه الخادم لـ Haiku

def _read_pages(path: Path):
    from pypdf import PdfReader
    import unicodedata
    return [unicodedata.normalize('NFKC',p.extract_text() or '').translate(lmd.BIDI) for p in PdfReader(str(path)).pages]

def classify(source, expected_sha256=None, directory=None):
    """شنو هالوثيقة ولأي جهة، محلياً وبصفر كلفة: كهرباء الوسط ثم الوصفات الموافَق عليها.
    إذا ماكو تطابق: نرجع نص الصفحة الأولى فقط (مو الـ PDF) ليتصنف بـ Haiku عند الحاجة. ما يحكم بشي ولا يخول بناء."""
    path=Path(source)
    if path.is_symlink() or not path.is_file():
        raise ValueError('source_not_regular_file')
    if path.stat().st_size>MAX_BYTES:
        raise ValueError('source_too_large')
    digest=_source_hash(path)
    if expected_sha256 is not None and digest!=expected_sha256:
        raise ValueError('source_digest_mismatch')
    try:
        pages=_read_pages(path)
    except Exception as exc:
        raise ValueError('pdf_read_failed') from exc
    if _source_hash(path)!=digest:
        raise ValueError('source_changed_during_read')
    text='\n'.join(pages)
    out={'schema_version':1,'source':{'name':path.name,'sha256':digest},'pages':len(pages),
         'authorized_to_build':False,'cost':{'tier':'rules','estimated_cost_micros':0}}
    try:
        lmd.extract(text)
        return {**out,'classified_by':'rules','recipe_id':'lmd','entity':'كهرباء الوسط','form':'LMD','is_tender':True,'next_step':None}
    except Exception:
        pass   # مو LMD (أو LMD مكسور): يكمل بالوصفات بدل ما ينهار
    learned=recipe_store.identify(text,directory=directory) if directory else recipe_store.identify(text)
    if learned is not None:
        return {**out,'classified_by':'rules','recipe_id':learned['recipe_id'],'entity':learned['entity'],
                'form':learned['name'],'is_tender':True,'next_step':None}
    first=(pages[0] if pages else '').strip()[:FIRST_PAGE_CHARS]
    if len(first)<40:
        return {**out,'classified_by':None,'recipe_id':None,'entity':None,'form':None,'is_tender':None,
                'next_step':'ocr_required_before_ai_classify','first_page_text':None}
    return {**out,'classified_by':None,'recipe_id':None,'entity':None,'form':None,'is_tender':None,
            'next_step':'ai_classify','first_page_text':first}

def main(argv=None):
    parser=argparse.ArgumentParser(description=__doc__,formatter_class=argparse.RawDescriptionHelpFormatter)
    sub=parser.add_subparsers(dest='action',required=True)
    sub.add_parser('recipes')
    cl=sub.add_parser('classify',help='تصنيف الوثيقة (جهة/نموذج) بالقواعد والوصفات بصفر كلفة؛ المجهول يرجع نص الصفحة الأولى فقط')
    cl.add_argument('source')
    cl.add_argument('--sha256')
    cl.add_argument('--json',help='يحفظ النتيجة JSON بهذا المسار')
    st=sub.add_parser('study')
    st.add_argument('source')
    st.add_argument('--sha256')
    st.add_argument('--condensed',action='store_true',help='للنموذج المجهول: أرفق ملخصاً محلياً (لا يخول البناء)')
    st.add_argument('--json',help='يحفظ الدراسة JSON بهذا المسار')
    cp=sub.add_parser('compare',help='يقارن دعوة LMD الأصلية بحزمة العطاء، قراءة فقط وبدون أي حجز أو إرسال')
    cp.add_argument('invitation')
    cp.add_argument('offer')
    cp.add_argument('--json',help='يحفظ تقرير المقارنة JSON')
    bd=sub.add_parser('build')
    bd.add_argument('source')
    bd.add_argument('--config',required=True)
    bd.add_argument('--templates',required=True)
    bd.add_argument('--out',required=True)
    bd.add_argument('--official',action='store_true')
    bd.add_argument('--decision')
    bd.add_argument('--data',default=os.environ.get('AQSA_FACTORY_DATA',''))
    bd.add_argument('--company',default=COMPANY)
    bd.add_argument('--pdf',action='store_true')
    bd.add_argument('--archive',action='store_true')
    rp=sub.add_parser('recipe-propose',help='يحفظ وصفة جهة مقترحة (من Claude) بمجلد _proposed؛ ما تشتغل لحد ما حارث يوافق')
    rp.add_argument('file')
    ra=sub.add_parser('recipe-approve',help='موافقة حارث على وصفة مقترحة: تصير فعّالة وتشتغل بالقواعد بصفر كلفة')
    ra.add_argument('recipe_id')
    ra.add_argument('--by',required=True,help='اسم الموافق (حارث)')
    ck=sub.add_parser('check',help='المدقق: يفحص مجلد الحزمة قبل أي إرسال للمدير (غلط = يوكف)')
    ck.add_argument('folder')
    ck.add_argument('--expect',help='توقعات JSON (تغلب manifest.json)')
    ck.add_argument('--data',default=os.environ.get('AQSA_FACTORY_DATA',''))
    rq=sub.add_parser('requirements',help='بنود الوثيقة المحتملة + وثائق الجزء الثالث (مراجعة بشرية بس)')
    rq.add_argument('sources',nargs='+')
    rq.add_argument('--tender-id',default='tender')
    rq.add_argument('--json',help='يحفظ النتيجة JSON بهذا المسار')
    p4=sub.add_parser('part4',help='المقاولات: وصفة الجزء الرابع من cfg.json، أو كلفة/جدول كميات/جزء رابع من طلب xlsx (بلا رقم صادر)')
    p4.add_argument('request')
    p4.add_argument('--data',default=os.environ.get('AQSA_FACTORY_DATA',''))
    p4.add_argument('--out',default='')
    p4.add_argument('--template',default='',help='قالب الجزء الرابع (افتراضي: bot/laptop/templates)')
    r5=sub.add_parser('r5-draft',help='مسودة اختبار R5 اصطناعية فقط؛ مطفأة افتراضياً، بلا إرسال أو طباعة')
    r5.add_argument('--config',required=True)
    r5.add_argument('--evidence',required=True)
    r5.add_argument('--source',required=True)
    r5.add_argument('--out',required=True)
    r5.add_argument('--template',default='')
    args=parser.parse_args(argv)
    try:
        if args.action=='recipes':
            result=recipes()
        elif args.action=='check':
            result=checker.check(args.folder,args.expect,args.data or None)
            result['summary']=checker.summary_ar(result)
            print(json.dumps(result,ensure_ascii=False))
            return 0 if result['ok'] else 3
        elif args.action=='r5-draft':
            from engine import part4
            result=part4.reviewed_draft(args.config,args.evidence,args.source,args.out,args.template or None)
        elif args.action=='requirements':
            result=requirements(args.sources,args.tender_id)
            if args.json:
                Path(args.json).write_text(json.dumps(result,ensure_ascii=False,indent=1),encoding='utf-8')
        elif args.action=='part4' and args.request.lower().endswith('.json'):
            from engine import part4
            if not args.out:
                raise Refused('حدد --out لمجلد الجزء الرابع.')
            result=part4.build(args.request,args.out,args.template or None)
        elif args.action=='part4':
            import tools
            result=tools.run(args.request,str(_data_dir(args.data)),args.out or None)
            if not result.get('ok'):
                raise Refused('الملف مو طلب جزء رابع أو كلفة أو جدول كميات.')
        elif args.action=='recipe-propose':
            path=recipe_store.propose(json.loads(Path(args.file).read_text(encoding='utf-8')))
            result={'status':'proposed','path':str(path),'note':'ما تشتغل لحد ما حارث يوافق: recipe-approve <id> --by حارث'}
        elif args.action=='recipe-approve':
            path=recipe_store.approve(args.recipe_id,args.by)
            result={'status':'approved','path':str(path)}
        elif args.action=='classify':
            result=classify(args.source,expected_sha256=args.sha256)
            if args.json:
                Path(args.json).write_text(json.dumps(result,ensure_ascii=False,indent=1),encoding='utf-8')
        elif args.action=='study':
            result=study(args.source,expected_sha256=args.sha256,use_condensed=args.condensed)
            if args.json:
                Path(args.json).write_text(json.dumps(result,ensure_ascii=False,indent=1),encoding='utf-8')
        elif args.action=='compare':
            result=compare_documents(args.invitation,args.offer)
            if args.json:
                Path(args.json).write_text(json.dumps(result,ensure_ascii=False,indent=1),encoding='utf-8')
        else:
            result=build(args.source,args.config,args.templates,args.out,official=args.official,
                         decision=args.decision,data=args.data,pdf=args.pdf,archive=args.archive,
                         company=args.company)
    except (OSError,ValueError) as exc:
        print(json.dumps({'status':'failed','error':str(exc)},ensure_ascii=False))
        return 2
    print(json.dumps(result,ensure_ascii=False))
    return 0

if __name__=='__main__':
    sys.exit(main())
