#!/usr/bin/env python3
"""R18: deterministic, review-only tender clause discovery.

Candidates are anchored to verified local source bytes, NOT an interpretation of
legal obligations or evidence that a company qualifies. No OCR, AI or network.
"""
from __future__ import annotations
import re
from decimal import Decimal, InvalidOperation
from pathlib import Path
from hashlib import sha256

# A detected word means POSSIBLE RELEVANCE, never proof of a requirement.
TOPICS = {
    "similar_work": (r"الاعمال?\s+المماثل[ةه]?", r"خبر[ةه]\s+مماثل[ةه]?", r"similar\s+(?:work|project|experience)", r"previous\s+experience"),
    "financial_capacity": (r"السيول[ةه]\s+المالي[ةه]", r"القدر[ةه]\s+المالي[ةه]", r"الملاء[ةه]\s+المالي[ةه]", r"financial\s+capacity", r"liquid\s+assets", r"turnover"),
    "bid_security": (r"التأمينات\s+الاولية", r"خطاب\s+ضمان", r"ضمان\s+(?:العطاء|الدخول|الاشتراك)", r"bid\s+(?:bond|security|guarantee)"),
    "performance_security": (r"حسن\s+التنفيذ", r"الضمان\s+النهائي", r"performance\s+(?:bond|guarantee|security)"),
    "deadline": (r"موعد\s+(?:الغلق|الاغلاق|التقديم)", r"تاريخ\s+(?:الغلق|الاغلاق|التقديم)", r"آخر\s+موعد", r"(?:closing|submission)\s+(?:date|deadline)", r"bid\s+deadline"),
    "delivery_period": (r"مد[ةه]\s+(?:التنفيذ|التجهيز|العقد)", r"فتر[ةه]\s+التوريد", r"(?:delivery|execution|completion)\s+(?:period|time)"),
    "payment_terms": (r"شروط\s+الدفع", r"آلي[ةه]\s+الدفع", r"المستحقات\s+المالي[ةه]", r"payment\s+terms", r"advance\s+payment"),
    "penalties": (r"الغرامات?\s+(?:التاخيرية|اليومية)", r"غرام[ةه]\s+التأخير", r"liquidated\s+damages", r"delay\s+penalt"),
    "certificate": (r"شهاد[ةه]\s+(?:الجود[ةه]|المنشأ|التسجيل|الكفاء[ةه])", r"الشهادات?\s+المطلوب[ةه]", r"iso\s*9001", r"certificat(?:e|ion)"),
    "manufacturer_authorization": (r"تخويل\s+(?:المصنع|الشرك[ةه]\s+المصنع[ةه])", r"وكال[ةه]\s+(?:حصري[ةه]|المصنع)", r"manufacturer\s+authorization", r"authorization\s+letter"),
    "technical_spec": (r"المواصفات?\s+الفني[ةه]", r"المتطلبات?\s+الفني[ةه]", r"technical\s+(?:specification|requirement)", r"required\s+standard"),
    "bid_validity": (r"نفاذي[ةه]\s+العطاء", r"سريان\s+(?:العرض|العطاء)", r"bid\s+validity", r"validity\s+period"),
}
PATTERNS = {k: [re.compile(p, re.I|re.U) for p in rules] for k,rules in TOPICS.items()}
LIMIT_CANDIDATES = 280
MAX_CHARS = 520
MAX_DOC_PDF_PAGES = 500

def normalize(t: str) -> str:
    # Arabic spellings are normalized only for matching; quoted text is preserved.
    t = t.replace('أ','ا').replace('إ','ا').replace('آ','ا').replace('ٱ','ا').replace('ـ','')
    t = t.replace('ى','ي').replace('ة','ه')
    return re.sub(r'\s+', ' ', t).strip()

def plain(t) -> str:
    return re.sub(r'\s+', ' ', str(t or '')).strip()

def canonical_quantity(value):
    try:
        numeric=Decimal(str(value))
        if not numeric.is_finite() or numeric<=0:
            return None
        return numeric.normalize()
    except (InvalidOperation,TypeError,ValueError):
        return None

def digest(path: Path) -> str:
    h=sha256()
    with path.open('rb') as handle:
        for chunk in iter(lambda: handle.read(1024*1024), b''):
            h.update(chunk)
    return h.hexdigest()

def segments(ref: str, path: Path):
    ext=path.suffix.lower()
    warnings=[]
    found=[]
    if ext=='.pdf':
        import fitz
        with fitz.open(path) as pdf:
            if pdf.needs_pass:
                raise ValueError('encrypted_pdf_not_supported')
            for page_no in range(min(len(pdf),MAX_DOC_PDF_PAGES)):
                text=pdf[page_no].get_text('text')
                if not text.strip():
                    warnings.append('pdf_page_needs_ocr:'+str(page_no+1))
                else:
                    # Long paragraphs are grouped by page; never infer page text order.
                    for idx, line in enumerate(text.splitlines()[:300],1):
                        found.append(('pdf:page:'+str(page_no+1)+':line:'+str(idx),line))
            if len(pdf)>MAX_DOC_PDF_PAGES: warnings.append('pdf_page_limit')
    elif ext=='.docx':
        from docx import Document
        d=Document(path)
        for idx,p in enumerate(d.paragraphs[:3000],1):
            found.append(('docx:paragraph:'+str(idx),p.text))
        for tno,tab in enumerate(d.tables[:100],1):
            for rno,row in enumerate(tab.rows[:400],1):
                found.append(('docx:table:'+str(tno)+':row:'+str(rno),
                              ' | '.join(c.text for c in row.cells[:20])))
        if len(d.paragraphs)>3000 or len(d.tables)>100: warnings.append('docx_scan_limit')
    elif ext=='.xlsx':
        from openpyxl import load_workbook
        wb=load_workbook(path,read_only=True,data_only=False,keep_links=False)
        try:
            for sheet in wb.worksheets[:20]:
                for rowno,row in enumerate(sheet.iter_rows(max_row=2000,max_col=16,values_only=True),1):
                    for colno,cell in enumerate(row,1):
                        if isinstance(cell,str) and not cell.startswith('='):
                            found.append((f'xlsx:sheet:{sheet.title[:60]}:row:{rowno}:col:{colno}',cell))
            if len(wb.worksheets)>20: warnings.append('xlsx_sheet_limit')
        finally:
            wb.close()
    else: raise ValueError('unsupported_evidence_file')
    return found,warnings

def build(documents: list[tuple[str,Path,str]], tender_id: str, company_id: str):
    """Inputs (ref, existing_file, expected_sha256) already confined to input root."""
    if len(documents)>20: raise ValueError('too_many_source_documents')
    items=[]
    warnings=[]
    document_meta=[]
    counts={k:0 for k in TOPICS}
    seen_refs=set()
    for ref,path,expected in documents:
        if ref in seen_refs: raise ValueError('duplicate_source_ref')
        seen_refs.add(ref)
        if path.is_symlink() or not path.is_file() or path.stat().st_size>25*1024*1024:
            raise ValueError('unsafe_source')
        sha=digest(path)
        if sha!=expected: raise ValueError('source_changed_during_review')
        chunks,problems=segments(ref,path)
        warnings.extend({'source_ref':ref,'warning':x} for x in problems[:500])
        matched=0
        for loc,raw in chunks:
            line=plain(raw)
            if len(line)<5: continue
            norm=normalize(line)
            categories=[topic for topic,patterns in PATTERNS.items()
                        if any(p.search(norm) for p in patterns)]
            for topic in categories:
                if len(items)>=LIMIT_CANDIDATES:
                    break
                # Long paragraphs are quotes only; truncated items cannot serve as proof.
                items.append({
                    'topic':topic,'source_ref':ref,'source_sha256':sha,
                    'locator':loc,'quote':line[:MAX_CHARS],
                    'quote_truncated':len(line)>MAX_CHARS,
                    'classification':'possible_clause_needs_human_interpretation',
                    'status':'unverified'
                })
                counts[topic]+=1
                matched+=1
            if len(items)>=LIMIT_CANDIDATES: break
        document_meta.append({'ref':ref,'sha256':sha,'format':path.suffix.lower()[1:],
            'possible_clauses':matched,'authenticity':'unverified'})
        if len(items)>=LIMIT_CANDIDATES:
            warnings.append({'source_ref':ref,'warning':'candidate_limit_reached'})
            break
    unobserved=[topic for topic,count in counts.items() if not count]
    if not documents: warnings.append({'source_ref':None,'warning':'no_source_documents'})
    return {
        'schema_version':1,'kind':'suhail_tender_requirements_review_only',
        'tender_id':tender_id,'company_id':company_id,'review_only':True,
        'source_authenticity_verified':False,'compliance_determined':False,
        'human_entry_decision_required':True,'may_submit':False,'may_print':False,
        'documents':document_meta,'possible_clauses':items,
        'coverage':{
            'possible_clauses_found':len(items),'counts':counts,
            'topics_not_observed_in_readable_text':unobserved,
            'interpretation':'no_match_is_not_evidence_that_a_requirement_is_absent',
            'company_compliance':'not_assessed'},
        'warnings':warnings[:550],
        'ocr_performed':False,'ai_calls':0,'paid_model_tokens':0
    }

def independent_audit(input_obj:dict,evidence:dict,review:dict,reqs:dict,word_path:Path|None=None,audit:dict|None=None):
    """Cross-check consistency; reports NEEDS_REVIEW on everything not verifiable."""
    issues=[]
    verified_sources={d.get('ref'):d.get('sha256') for d in evidence.get('documents',[])}
    clause_docs={d['ref']:d['sha256'] for d in reqs.get('documents',[])}
    declared=input_obj.get('source_files',[])
    # Read only local manifests: no access to production state or external services.
    if len(declared)!=len(verified_sources) or verified_sources!=clause_docs or set(verified_sources)!={d.get('ref') for d in declared}:
        issues.append({'code':'SOURCE_MANIFEST_MISMATCH','severity':'blocking_review'})
    if (reqs.get('tender_id')!=review.get('tender_id') or
        reqs.get('company_id')!=review.get('company_id') or
        reqs.get('tender_id')!=input_obj.get('tender',{}).get('id')):
        issues.append({'code':'TENDER_IDENTITY_MISMATCH','severity':'blocking_review'})
    proof={}
    for doc in evidence.get('documents',[]):
        for candidate in doc.get('boq_candidates',[]):
            link=(str(doc.get('ref'))+'#'+str(candidate.get('locator')),doc.get('sha256'))
            proof.setdefault(link,[]).append(candidate)
    rows=review.get('part_four',{}).get('rows',[])
    for row in rows:
        link=(row.get('document_page_ref'),row.get('source_file_sha256'))
        candidates=proof.get(link,[])
        if len(candidates)!=1:
            issues.append({'code':'BOQ_SOURCE_LINK_UNVERIFIED','severity':'blocking_review',
                           'boq_id':str(row.get('boq_id'))[:120]})
        else:
            candidate=candidates[0]
            same=(normalize(str(row.get('description') or '')).casefold()==
                  normalize(str(candidate.get('description') or '')).casefold() and
                  normalize(str(row.get('unit') or '')).casefold()==
                  normalize(str(candidate.get('unit') or '')).casefold() and
                  canonical_quantity(row.get('quantity')) is not None and
                  canonical_quantity(row.get('quantity'))==canonical_quantity(candidate.get('quantity')))
            if not same:
                issues.append({'code':'BOQ_CANDIDATE_CONTENT_DIFFERS','severity':'blocking_review',
                               'boq_id':str(row.get('boq_id'))[:120]})
    discrepancies=review.get('source_reconciliation',{}).get('differences',[])
    if discrepancies:
        issues.append({'code':'BOQ_RECONCILIATION_DIFFERENCES','severity':'blocking_review',
                       'count':len(discrepancies)})
    if not rows:
        issues.append({'code':'NO_RECONCILED_BOQ','severity':'blocking_review'})
    if word_path is not None:
        if not word_path.is_file() or not audit or audit.get('output_sha256')!=digest(word_path):
            issues.append({'code':'DRAFT_HASH_UNVERIFIED','severity':'blocking_review'})
        if audit and (audit.get('approved') is not False or audit.get('printed') is not False):
            issues.append({'code':'DRAFT_APPROVAL_STATE_INVALID','severity':'blocking_review'})
    issues.append({'code':'ELIGIBILITY_REQUIRES_HUMAN_DECISION','severity':'manual_review'})
    if reqs.get('warnings'):
        issues.append({'code':'SOURCE_READING_WARNINGS','severity':'manual_review',
                       'count':len(reqs['warnings'])})
    if reqs.get('coverage',{}).get('topics_not_observed_in_readable_text'):
        issues.append({'code':'UNOBSERVED_REQUIREMENT_TOPICS','severity':'manual_review',
                       'topics':reqs['coverage']['topics_not_observed_in_readable_text']})
    if audit and audit.get('missing_proposed_prices'):
        issues.append({'code':'BID_PRICES_UNAPPROVED_OR_MISSING','severity':'manual_review'})
    blocking=any(i['severity']=='blocking_review' for i in issues)
    return {'schema_version':1,'kind':'suhail_independent_tender_review_only',
        'tender_id':review.get('tender_id'),'company_id':review.get('company_id'),
        'status':'source_link_review_required' if blocking else 'human_review_required',
        'verified_for_submission':False,'approved':False,'printed':False,
        'source_document_count':len(verified_sources),'boq_rows_checked':len(rows),
        'issues':issues,'ai_calls':0,'may_submit':False,'may_print':False}
