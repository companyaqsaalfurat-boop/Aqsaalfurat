"""Read-only, evidence-linked risk checks for LMD invitations and submitted packages.

These conservative rules flag contradictions for a human; they never authorize an award,
change a source document, infer missing credentials, or reserve outgoing numbers.
"""
from __future__ import annotations

import re
import unicodedata
from pathlib import Path

def pdf_pages(path):
    """Return per-page text with the same Arabic normalization as the LMD extractor."""
    from pypdf import PdfReader
    import lmd_tender as lmd
    reader = PdfReader(str(path))
    if reader.is_encrypted:
        raise ValueError("encrypted_pdf_requires_manual_review")
    return [unicodedata.normalize("NFKC", p.extract_text() or "").translate(lmd.BIDI)
            for p in reader.pages]


def _flat(value):
    return re.sub(r"\s+", " ", value)


def _ref(page, text, match, source):
    # The excerpt is always from the actual source, never an inferred paraphrase.
    raw = text[max(0, match.start() - 45):match.end() + 115]
    return {"source": source, "page": page, "excerpt": _flat(raw)[:220]}


def _finding(code, severity, message, refs):
    return {"code": code, "severity": severity, "message_ar": message, "evidence": refs,
            "requires_human_review": True}


def inspect_invitation(pages, *, source="invitation.pdf", expected_number=None, facts=None):
    """Conservative audit. No finding is the absence of a risk or a proof of eligibility."""
    findings = []
    if not pages or not any(p.strip() for p in pages):
        return [_finding("SOURCE_TEXT_UNAVAILABLE", "critical",
                         "تعذر استخراج النص المقروء؛ لا يمكن التحقق من الشروط.", [])]
    # Catch a mismatched code in a specific bidder-data clause, not mere template references.
    if expected_number:
        for number, p in enumerate(pages, 1):
            for m in re.finditer(r"\bDI/(?:LMD|DLM)\s*-\s*\d{1,3}\s*/\s*\d{4}\b", p, re.I):
                found = re.sub(r"\s+", "", m.group(0)).upper()
                if found != re.sub(r"\s+", "", expected_number).upper():
                    findings.append(_finding(
                        "INVITATION_NUMBER_CONFLICT", "critical",
                        f"توجد إشارة إلى دعوة أخرى ({found}) غير رقم الغلاف؛ تحتاج تأكيد الجهة.",
                        [_ref(number, p, m, source)]))
    # A percentage of estimated price in special conditions is distinct from a
    # performance guarantee on award. Only a bid-security clause can conflict.
    not_required = None
    demanded = None
    demand_pct = None
    for num, page in enumerate(pages, 1):
        p = _flat(page)
        for m in re.finditer(r"ضمان\s*العطاء\s*\(\s*غير\s*مطلوب\s*\)", p):
            if not_required is None:
                not_required = _ref(num, p, m, source)
        if not_required is None:
            # Alternate explicit 21-2 wording in some invitations
            m = re.search(r"مبلغ\s*ضمان\s*العطاء\s*\(\s*غير\s*مطلوب\s*\)", p)
            if m: not_required = _ref(num, p, m, source)
        for m in re.finditer(r"بنسبة\s*\(\s*(\d+(?:[.,]\d+)?)\s*%\s*\)\s*من\s*الكلفة\s*التخمينية", p):
            context = p[m.start():m.end() + 200]
            if re.search(r"(التأمينات\s*الأولية|العطاءات\s*التي\s*لم\s*تقدم)", context):
                demanded = _ref(num, p, m, source)
                demand_pct = m.group(1)
                break
    if not_required and demanded:
        findings.append(_finding(
            "BID_SECURITY_CONFLICT", "critical",
            f"ورقة بيانات العطاء تنص على أن ضمان العطاء غير مطلوب، بينما الشروط الخاصة تتطلب تأمينات أولية بنسبة {demand_pct}% وتذكر الاستبعاد. يلزم توضيح رسمي.",
            [not_required, demanded]))
    if facts:
        stated = facts.get("estimate_stated")
        derived = facts.get("estimate_from_liquidity")
        if isinstance(stated, (int, float)) and stated > 0 and isinstance(derived, (int, float)) and abs(stated-derived) > stated*0.01:
            refs = []
            for term in (f"{int(stated):,}", f"{int(facts.get('liquidity')):,}" if facts.get('liquidity') else ""):
                if not term: continue
                for i,p in enumerate(pages,1):
                    m = re.search(re.escape(term), p)
                    if m:
                        refs.append(_ref(i, p, m, source))
                        break
            findings.append(_finding(
                "LIQUIDITY_ESTIMATE_MISMATCH", "critical",
                f"الكلفة التخمينية المكتوبة {stated:,} لا تتفق مع الكلفة الضمنية في شرط السيولة {derived:,}. يلزم تأكيد أساس التأهيل.",
                refs))
    return findings


def compare_offer(invitation_pages, offer_pages, facts, *, invitation_name="invitation.pdf", offer_name="offer.pdf"):
    """Compare only facts with defensible references. No automated acceptance decision."""
    findings = inspect_invitation(invitation_pages, source=invitation_name,
                                  expected_number=facts.get("number"), facts=facts)
    max_days = facts.get("max_days")
    if isinstance(max_days, int) and max_days > 0:
        requirement = None
        for num, p in enumerate(invitation_pages, 1):
            m = re.search(r"تجهيزها\s*تتجاوز\s*\(?\s*"+re.escape(str(max_days))+r"\s*يوم", p)
            if m:
                requirement = _ref(num, p, m, invitation_name)
                break
        for num,p in enumerate(offer_pages,1):
            # 'خلال (70) يوماً' is an explicit offer; a 60-day 'required' row is not.
            match = next((m for m in re.finditer(r"خلال\s*\(?\s*(\d{1,3})\s*\)?", p)
                          if "يوم" in p[m.end():m.end()+45]), None)
            if not match:
                continue
            offered = int(match.group(1))
            if offered > max_days:
                findings.append(_finding(
                    "DELIVERY_EXCEEDS_LIMIT", "critical",
                    f"مدة التجهيز المعروضة {offered} يوماً تتجاوز الحد المحدد بالدعوة {max_days} يوماً؛ يجب مراجعة العطاء قبل اعتماده.",
                    ([requirement] if requirement else []) + [_ref(num,p,match,offer_name)]))
                break
    # An awarded/ongoing contract is not by itself evidence of completed work.
    # Interpret the declared similar-work amount only when it is adjacent to
    # the field label, to avoid mistaking a different figure for contract value.
    for num, p in enumerate(offer_pages, 1):
        if "العمل المماثل" not in p:
            continue
        m = re.search(r"مبلغ\s*العقد[^\d]{0,30}\(?\s*([\d,]{7,})", p)
        if not m:
            continue
        amount = int(m.group(1).replace(",", ""))
        estimated = facts.get("estimate_stated")
        pct = facts.get("similar_pct")
        needed = estimated * pct // 100 if estimated and pct else None
        if needed and amount < needed:
            findings.append(_finding(
                "SIMILAR_WORK_EVIDENCE_INSUFFICIENT", "critical",
                f"العمل المماثل المذكور بمبلغ {amount:,} دينار أقل من عتبة {needed:,} دينار المحسوبة من الكلفة المكتوبة؛ يلزم إثبات عمل منجز مؤهل مستقل.",
                [_ref(num, p, m, offer_name)]))
        break
    return {
        "status": "human_review_required",
        "authorized_to_build": False,
        "findings": findings,
        "critical_count": sum(f["severity"] == "critical" for f in findings),
        "limitations": ["فحوص محددة لحالات موثقة؛ عدم وجود إنذار لا يثبت استيفاء العطاء.",
                        "أي مستند مصوّر أو نص غير مقروء يحتاج مراجعة بشرية قبل قبول النتائج."]
    }
