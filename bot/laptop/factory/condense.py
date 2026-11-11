#!/usr/bin/env python3
"""مكثّف المناقصة (بطاقة H): استخراج محلي مع إثبات الصفحة، بدون حكم أو أسعار مخمّنة.

Usage:
  python condense.py invitation.pdf --out summary.md --json fields.json [--kind contracting]
  python condense.py learn one.pdf two.pdf --kind contracting
Optional OCR: --ocr none|drive|paddle (default none; drive requires --ocr-dir page text exports).
"""
from __future__ import annotations
import argparse
import collections
import difflib
import hashlib
import json
import re
import sys
import unicodedata
from pathlib import Path

MAX_SIZE = 300 * 1024 * 1024
MAX_PARAGRAPH = 3000
FIELDS = {
    "estimated_cost": ("الكلفة التخمينية", r"(?:الكلفة|القيمة|السعر)\s*التخميني(?:ة)?|المبلغ\s*التخميني"),
    "closing": ("موعد الغلق", r"(?:موعد|تاريخ)\s*(?:غلق|الغلق|التقديم)|آخر\s*موعد"),
    "bid_security": ("التأمينات الأولية", r"التأمينات\s*(?:الأولية|الاولية)|ضمان\s*العطاء"),
    "performance": ("حسن التنفيذ", r"(?:ضمان|كفالة)\s*حسن\s*(?:الأداء|التنفيذ)"),
    "similar_work": ("العمل المماثل", r"(?:عمل|أعمال)\s*مماثل(?:ة|ه|ين)?"),
    "liquidity": ("السيولة", r"السيولة|الملاءة\s*المالية"),
    "execution_duration": ("مدة التنفيذ", r"(?:مدة|فترة)\s*(?:التنفيذ|التجهيز|الإنجاز)"),
    "offer_validity": ("نفاذ العطاء", r"(?:مدة|فترة)\s*نفاذ\s*(?:العطاء|العرض)"),
    "penalties": ("الغرامات", r"الغرامات|غرامة\s*التأخير"),
    "payment": ("شروط الدفع", r"(?:شروط|آلية|طريقة)\s*الدفع|الدفعات|سداد\s*المستحقات"),
}
ARABIC_DIGITS = str.maketrans("٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹", "01234567890123456789")
TASHKEEL = re.compile(r"[\u064b-\u065f\u0670\u0640]")
NUMBER = re.compile(r"[0-9٠-٩۰-۹]|[%٪]|(?:\b(?:يوم|أيام|يوماً|اشهر|أشهر|شهر|سنة|سنوات|مليون|مليار|دينار|"
              r"واحد|اثنين|ثلاثة|ثلاثين|اربعين|خمسين|ستين|سبعين|ثمانين|تسعين|مائة|مئة|"
              r"التاريخ|مدة|عدد|نسبة|المبلغ|التخمينية)\b)", re.I)
SENSITIVE = re.compile(r"@|(?:https?://)|(?:\+?\d[\d\s\-]{7,}\d)|(?:أقصى\s*الفرات|شمس\s*الهمام|مصرف\s*آسيا)|"
                       r"(?:العنوان\s*القانوني|رقم\s*الحساب|اسم\s*الشركة|بيانات\s*المتقدم|المدير\s*المفوض|البريد\s*الإلكتروني)", re.I)
BOILERPLATE_DIR = Path(__file__).resolve().parent / "data" / "boilerplate"

def normalize(text):
    text = TASHKEEL.sub("", unicodedata.normalize("NFKC", text)).translate(ARABIC_DIGITS)
    text = text.replace("أ", "ا").replace("إ", "ا").replace("آ", "ا").replace("ى", "ي").replace("ة", "ه")
    return re.sub(r"\s+", " ", text).strip().casefold()

def _hash(path):
    sha = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024*1024), b""):
            sha.update(chunk)
    return sha.hexdigest()

def _pages_from_pdf(path, ocr, ocr_dir, ocr_pages=None):
    try:
        import fitz
    except ImportError as exc:
        raise ValueError("PyMuPDF_required") from exc
    pages, missing = [], []
    with fitz.open(str(path)) as document:
        if document.needs_pass:
            raise ValueError("encrypted_pdf_needs_password")
        for i, page in enumerate(document):
            text = page.get_text("text", sort=True)
            if len(normalize(text)) < 45:
                recovered = ""
                if ocr == "drive":
                    if not ocr_dir:
                        raise ValueError("drive_ocr_requires_ocr_dir")
                    # Offline export of Drive OCR; never send confidential PDFs to a new service here.
                    source = Path(ocr_dir) / f"page-{i+1:04d}.txt"
                    if source.is_file():
                        recovered = source.read_text(encoding="utf-8")
                elif ocr == "paddle":
                    try:
                        from paddleocr import PaddleOCR
                        import tempfile
                        with tempfile.TemporaryDirectory() as tmp:
                            image = Path(tmp) / "page.png"
                            page.get_pixmap(dpi=180, alpha=False).save(str(image))
                            # API varies between PaddleOCR releases. A failure is explicit, never silently skipped.
                            reader = PaddleOCR(lang="ar")
                            if hasattr(reader, "predict"):
                                results = reader.predict(str(image))
                                lines = [word for block in (results or [])
                                         for word in (block.get("rec_texts", []) if hasattr(block, "get") else [])]
                            else:
                                results = reader.ocr(str(image), cls=True)
                                lines = [str(line[1][0]) for block in (results or [])
                                         for line in (block or []) if isinstance(line, (list, tuple)) and
                                         len(line) > 1 and isinstance(line[1], (list, tuple))]
                            recovered = "\n".join(lines)
                    except Exception as exc:
                        raise ValueError(f"paddle_ocr_unavailable_or_failed_page_{i+1}") from exc
                if len(normalize(recovered)) >= 45:
                    text = recovered
                    if ocr_pages is not None:
                        ocr_pages.append(i+1)
                else:
                    missing.append(i+1)
            pages.append((i+1,text))
    return pages, missing

def _pages_from_office(path):
    # MarkItDown is the preferred high-fidelity converter; fallback is explicit and deterministic.
    try:
        from markitdown import MarkItDown
        result = MarkItDown().convert(str(path))
        if result.text_content and result.text_content.strip():
            return [(1,result.text_content)], "markitdown"
    except (ImportError, ValueError, RuntimeError):
        pass
    if path.suffix.lower() == ".docx":
        from docx import Document
        doc = Document(str(path))
        text = "\n\n".join(p.text for p in doc.paragraphs if p.text.strip())
        for table in doc.tables:
            for row in table.rows:
                text += "\n" + " | ".join(c.text for c in row.cells)
        return [(1,text)], "python-docx_fallback"
    if path.suffix.lower() in (".xlsx", ".xlsm"):
        from openpyxl import load_workbook
        wb = load_workbook(path,read_only=True,data_only=True)
        pages=[]
        try:
            for i, sheet in enumerate(wb,1):
                rows=[" | ".join(str(c) for c in r if c is not None) for r in sheet.iter_rows(values_only=True)]
                pages.append((i,sheet.title+"\n"+"\n".join(rows)))
        finally:
            wb.close()
        return pages, "openpyxl_fallback_sheets_not_pdf_pages"
    raise ValueError("markitdown_required_for_file_type")

def extract(path, ocr="none", ocr_dir=None, ocr_pages=None):
    path=Path(path)
    if not path.is_file() or path.is_symlink() or path.stat().st_size > MAX_SIZE:
        raise ValueError("source_invalid_or_too_large")
    if ocr not in ("none","drive","paddle"):
        raise ValueError("unknown_ocr_reader")
    ext=path.suffix.lower()
    if ext==".pdf":
        pages, missing=_pages_from_pdf(path,ocr,ocr_dir,ocr_pages)
        reader="pymupdf_text"+(("+ocr_"+ocr) if ocr!="none" else "")
    elif ext in (".docx",".xlsx",".xlsm"):
        pages, reader=_pages_from_office(path)
        missing=[]
    elif ext in (".txt",".md"):
        pages=[(1,path.read_text(encoding="utf-8"))]
        reader="utf8_fixture"
        missing=[]
    else:
        raise ValueError("unsupported_file_type")
    return pages,missing,reader

def paragraphs(pages):
    for number,text in pages:
        # One line per small clause, but keep multi-line paragraphs joined where blank lines exist.
        blocks=re.split(r"\n\s*\n+",text.replace("\r\n","\n"))
        if len(blocks)<2:
            blocks=text.splitlines()
        for block in blocks:
            block=" ".join(block.split()).strip()
            if block:
                for start in range(0,len(block),MAX_PARAGRAPH):
                    yield {"page":number,"text":block[start:start+MAX_PARAGRAPH]}

def _has_key(text):
    n=normalize(text)
    return any(re.search(normalize(pat),n) for _,pat in FIELDS.values())

def load_boilerplate(kind):
    if not re.fullmatch(r"[a-z][a-z0-9_-]{0,39}",kind):
        raise ValueError("invalid_kind")
    path=BOILERPLATE_DIR / (kind+".txt")
    return [x.strip() for x in path.read_text(encoding="utf-8").split("\n\n") if x.strip()] if path.exists() else []

def is_boilerplate(text, library):
    if _has_key(text):
        return False
    n=normalize(text)
    if len(n)<50:
        return False
    for item in library:
        raw=item.strip()
        if NUMBER.search(text):
            # Sensitive numbers/dates must match *literally*. Safer: never suppress numeric clauses.
            continue
        if n==normalize(raw) or difflib.SequenceMatcher(None,n,normalize(raw)).ratio()>=0.9:
            return True
    return False

def collect_fields(chunks):
    fields = {}
    number_required = {
        "estimated_cost", "closing", "bid_security", "performance",
        "similar_work", "liquidity", "execution_duration", "offer_validity", "penalties",
    }
    for key, (label, pattern) in FIELDS.items():
        candidates = []
        for index, item in enumerate(chunks):
            if re.search(normalize(pattern), normalize(item["text"])):
                clause = item["text"]
                # Many tenders print the field title and its number on consecutive lines.
                # Attach only the immediately following clause on the SAME page as evidence.
                if key in number_required and not re.search(r"[0-9٠-٩۰-۹]", clause) and index + 1 < len(chunks):
                    nxt = chunks[index + 1]
                    if nxt["page"] == item["page"] and len(clause) + len(nxt["text"]) < 500:
                        clause += " | " + nxt["text"]
                candidates.append({"value": clause[:450], "page": item["page"]})
        # A label without a number is not a numerical finding.
        proven = [v for v in candidates if key not in number_required or re.search(r"[0-9٠-٩۰-۹]", v["value"])]
        fields[key] = {
            "label": label, "status": "found" if proven else "missing",
            "value": proven[0]["value"] if proven else "missing",
            "page": proven[0]["page"] if proven else None,
            "evidence": candidates[:4],
        }
    return fields


EVIDENCE_SCHEMA = 1
EVIDENCE_MAX_FACTS_PER_KEY = 4
EVIDENCE_MAX_QUOTE = 450
NUMBER_REQUIRED = {
    "estimated_cost", "closing", "bid_security", "performance",
    "similar_work", "liquidity", "execution_duration", "offer_validity", "penalties",
}


def _flat(text):
    return " ".join(str(text).split())


def evidence(source_sha, pages, missing, ocr_pages, fields):
    """ذاكرة الأدلة (بطاقة EVIDENCE-MEMORY): فهرس صفحات + حقائق بالقواعد، كل حقيقة بصفحتها ونصها الحرفي.

    No page text leaves the laptop: pages carry only sha256 of their text and a character count. Every fact is a
    verbatim quote (or two consecutive clauses joined with " | ") that is checked against its own page here, so a
    fact the server stores can always be re-proved on the original. origin is always 'rules' from this side.
    """
    flat = {number: _flat(text) for number, text in pages}
    index = [{"page": number, "text_sha256": hashlib.sha256(text.encode("utf-8")).hexdigest(),
              "chars": len(text), "ocr": number in set(ocr_pages or ()), "readable": number not in set(missing)}
             for number, text in pages]
    facts = []
    for key, field in fields.items():
        seen = set()
        for item in field.get("evidence", []):
            quote = str(item.get("value", ""))[:EVIDENCE_MAX_QUOTE]
            page = item.get("page")
            if key in NUMBER_REQUIRED and not re.search(r"[0-9٠-٩۰-۹]", quote):
                continue
            # The quote must exist on its page (each joined part, in order); otherwise it is not evidence.
            text = flat.get(page, "")
            parts = [p for p in quote.split(" | ") if p]
            if not parts or any(p not in text for p in parts) or (page, quote) in seen:
                continue
            seen.add((page, quote))
            facts.append({"key": key, "value": quote, "page": page, "quote": quote, "origin": "rules"})
            if len(seen) >= EVIDENCE_MAX_FACTS_PER_KEY:
                break
    return {"schema": EVIDENCE_SCHEMA, "source_sha256": source_sha, "pages": index, "facts": facts}


def condense(path,kind="general",ocr="none",ocr_dir=None):
    ocr_pages=[]
    pages,missing,reader=extract(path,ocr,ocr_dir,ocr_pages)
    chunks=list(paragraphs(pages))
    lib=load_boilerplate(kind)
    variable,removed=[],[]
    for item in chunks:
        (removed if is_boilerplate(item["text"],lib) else variable).append(item)
    fields=collect_fields(chunks)
    before=sum(len(t)/3.5 for _,t in pages)
    # All extracted field clauses always retained, even if their matching paragraph was boilerplate.
    notes=[f"صفحات تحتاج OCR أو قراءة يدوية: {', '.join(map(str,missing))}"] if missing else []
    summary=[
        "# ملخص مناقصة — يحتاج مراجعة الأصل",
        f"المصدر: {Path(path).name} | SHA256: {_hash(Path(path))}",
        f"نوع القراءة: {reader} | الصفحات: {len(pages)}",
        "## الحقول المستخرجة (نصوص أصلية؛ ماكو أرقام مخمّنة)",
        "| الحقل | النص كما ورد | الصفحة |", "|---|---|---|",
    ]
    for field in fields.values():
        value=str(field["value"]).replace("|","/").replace("\n"," ")[:300]
        summary.append(f'| {field["label"]} | {value} | {field["page"] or "missing"} |')
    summary += ["","## الفقرات المتغيرة والغير قياسية"]
    for item in variable:
        summary.append(f'- [صفحة {item["page"]}] {item["text"]}')
    if missing:
        summary.extend(["","## تنبيه: صفحات غير مقروءة",", ".join(map(str,missing)),
                        "هذا الملخص غير مكتمل. لا ترسله للدراسة المدفوعة بوصفه كاملاً."])
    summary += ["","## إحصاء"]
    base="\n".join(summary)
    fixed=[f"- التوكنز التقريبية قبل: {round(before)}",
           f"- الفقرات القياسية المحذوفة: {len(removed)}",
           "- المقياس تقريبي بعدد المحارف، مو قياس API.",
           "- وجود صفحة غير مقروءة أو حقل ناقص يعني يحتاج الإنسان يرجع للأصل."]
    def render(estimate):
        lines=[base, f"- التوكنز التقريبية بعد: {estimate}",
               "- التوفير التقريبي: {saved:.1f}%".format(saved=saved),
               *fixed]
        return "\n".join(lines)+"\n"
    # The metric in Markdown must match the metric in the JSON report.
    after=0
    saved=0
    for _ in range(7):
        text=render(round(after))
        next_after=len(text)/3.5
        next_saved=round(max(0,100*(1-next_after/max(before,1))),1)
        if round(after)==round(next_after) and saved==next_saved:
            break
        after,saved=next_after,next_saved
    text=render(round(after))
    after=len(text)/3.5
    saved=round(max(0,100*(1-after/max(before,1))),1)
    text=render(round(after))
    source_sha=_hash(Path(path))
    return text,{
        "schema_version":1,"source":{"name":Path(path).name,"sha256":source_sha},
        "reader":reader,"kind":kind,"pages":len(pages),"missing_ocr_pages":missing,
        "complete":not missing,"fields":fields,
        "stats":{"input_tokens_approx":round(before),"output_tokens_approx":round(after),
                 "saved_pct_approx":round(saved,1),"removed_boilerplate":len(removed)},
        "warnings":notes+["المعلومات تحتاج مراجعة الأصل قبل قرار المدير."],
        "text":text,
        "evidence":evidence(source_sha,pages,missing,ocr_pages,fields)
    }

def learn(files,kind):
    # Only clauses repeated verbatim in at least two *different* sources.
    seen=collections.defaultdict(dict)
    for f in files:
        chunks=list(paragraphs(extract(f)[0]))
        sha=_hash(Path(f))
        for item in chunks:
            t=item["text"]
            if len(normalize(t))<70 or len(t)>1500 or NUMBER.search(t) or SENSITIVE.search(t) or _has_key(t):
                continue
            seen[normalize(t)][sha]=t
    candidates = [(next(iter(m.values())), sorted(m)) for m in seen.values() if len(m) >= 2]
    existing = load_boilerplate(kind)
    novel = [(value, sources) for value, sources in candidates if not is_boilerplate(value, existing)]
    if novel:
        BOILERPLATE_DIR.mkdir(parents=True, exist_ok=True)
        target = BOILERPLATE_DIR / (kind + ".txt")
        provenance_path = BOILERPLATE_DIR / (kind + ".sources.json")
        provenance = json.loads(provenance_path.read_text(encoding="utf-8")) if provenance_path.exists() else []
        # No tender name, path, contents of sources or private filenames leave the processing machine.
        provenance.extend({"clause_sha256": hashlib.sha256(normalize(value).encode("utf-8")).hexdigest(),
                           "sources_sha256": sources, "source_count": len(sources)}
                          for value, sources in novel)
        with target.open("w", encoding="utf-8") as stream:
            stream.write("\n\n".join(existing + [v for v, _ in novel]) + "\n")
        provenance_path.write_text(json.dumps(provenance, ensure_ascii=False, indent=2), encoding="utf-8")
    return {"added": len(novel), "total": len(existing) + len(novel), "kind": kind,
            "note": "نصوص مكررة في مصدرين مختلفين؛ تحفظ بصمات المصادر فقط بلا أسماء الملفات."}


def main(argv=None):
    parser=argparse.ArgumentParser(description=__doc__)
    sub=parser.add_subparsers(dest="command")
    parser.add_argument("source",nargs="?")
    parser.add_argument("--out")
    parser.add_argument("--json")
    parser.add_argument("--kind",default="general")
    parser.add_argument("--ocr",choices=["none","drive","paddle"],default="none")
    parser.add_argument("--ocr-dir")
    # Dispatch 'learn' as a separate top-level operation without changing the normal CLI.
    argsv=list(sys.argv[1:] if argv is None else argv)
    if argsv and argsv[0]=="learn":
        lp=argparse.ArgumentParser()
        lp.add_argument("files",nargs="+")
        lp.add_argument("--kind",default="general")
        opts=lp.parse_args(argsv[1:])
        try:
            print(json.dumps(learn(opts.files,opts.kind),ensure_ascii=False))
            return 0
        except (OSError,ValueError) as e:
            print(json.dumps({"error":str(e)},ensure_ascii=False))
            return 2
    opts=parser.parse_args(argsv)
    if not opts.source:
        parser.error("source_required")
    try:
        text,data=condense(opts.source,kind=opts.kind,ocr=opts.ocr,ocr_dir=opts.ocr_dir)
        outputs=[Path(x) for x in (opts.out,opts.json) if x]
        resolved=[p.resolve() for p in outputs]
        if len(set(resolved))!=len(resolved) or any(p==Path(opts.source).resolve() for p in resolved):
            raise ValueError("outputs_must_be_distinct_from_source")
        if any(p.exists() for p in outputs):
            raise ValueError("cannot_overwrite_existing_output")
        if opts.out:
            out=Path(opts.out)
            out.parent.mkdir(parents=True,exist_ok=True)
            with out.open("x",encoding="utf-8") as stream:
                stream.write(text)
        if opts.json:
            out=Path(opts.json)
            out.parent.mkdir(parents=True,exist_ok=True)
            with out.open("x",encoding="utf-8") as stream:
                stream.write(json.dumps(data,ensure_ascii=False,indent=2))
        print(json.dumps({"source":data["source"],"complete":data["complete"],
                          "stats":data["stats"],"pages":data["pages"],
                          "missing_ocr_pages":data["missing_ocr_pages"]},ensure_ascii=False))
        return 0 if data["complete"] else 3
    except (OSError,ValueError) as exc:
        print(json.dumps({"error":str(exc)},ensure_ascii=False))
        return 2

if __name__=="__main__":
    sys.exit(main())
