"""يبني كتاب أقصى الفرات على الفورمة الرسمية، ويطلع PDF، ويختمه إذا طُلب.

الاستعمال:
    python make_letter.py letter.json --out <مجلد> [--en] [--stamp] [--body 15]

- بدون --en: كتاب عربي (aqsa_letter.py).  ويه --en: كتاب انگليزي (en_letter.py) ولازم بالـ json "signer".
- --stamp: يطلع نسخة إضافية «- مختوم.pdf» بيها صورة الختم والتوقيع فوگ «المدير المفوض».
- --body: حجم نص الكتاب العربي (الافتراضي 16؛ نزّله لـ 15 بس إذا الكتاب ما يلزم صفحة).
- إذا الختم يغطي النص: الكتاب ضيق؛ قصّر النص (لا تصغّر أكثر من 15).
"""
import argparse, json, subprocess, sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
STAMP = HERE / 'data' / 'stamp.png'


def stamp_pdf(pdf: Path, out: Path, width=110, english=False):
    import pymupdf
    d = pymupdf.open(str(pdf)); p = d[0]; r = None
    for b in p.get_text('dict')['blocks']:
        for l in b.get('lines', []):
            t = ''.join(s['text'] for s in l['spans'])
            if 'المدير' in t or t.strip() == 'Managing Director':
                r = pymupdf.Rect(l['bbox'])
    if r is None:
        raise SystemExit('ما لكيت سطر «المدير المفوض» حتى أحط الختم')
    cx = (r.x0 + r.x1) / 2; h = width * 710 / 655; off = -3 if english else 5
    p.insert_image(pymupdf.Rect(cx - width / 2, r.y0 + off - h, cx + width / 2, r.y0 + off),
                   filename=str(STAMP), overlay=True)
    d.save(str(out))
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('config'); ap.add_argument('--out', default='.')
    ap.add_argument('--en', action='store_true'); ap.add_argument('--stamp', action='store_true')
    ap.add_argument('--body', type=int, default=16)
    a = ap.parse_args()
    cfg = json.loads(Path(a.config).read_text(encoding='utf-8'))
    out = Path(a.out); out.mkdir(parents=True, exist_ok=True)
    docx = out / cfg['file']
    if a.en:
        subprocess.run([sys.executable, str(HERE / 'en_letter.py'), a.config, str(out)], check=True)
    else:
        import aqsa_letter as L
        L.DATE_BLOCK_INDENT = 310          # حتى «التاريخ: 28/11/2026» يبقى بسطر واحد
        if a.body != 16:
            orig = L._para
            def p(d, parts, size, align, **k):
                if size == 16 and align == L.JUSTIFY:
                    size = a.body
                return orig(d, parts, size, align, **k)
            L._para = p
        _, pages = L.build_fit(cfg, docx)
        print('صفحات:', pages)
    subprocess.run([sys.executable, str(HERE / 'preview_pdf.py'), str(docx)], check=False,
                   stdout=subprocess.DEVNULL)
    pdf = docx.with_suffix('.pdf')
    print(pdf)
    if a.stamp:
        print(stamp_pdf(pdf, pdf.with_name(pdf.stem + (' - Signed' if a.en else ' - مختوم') + '.pdf'), english=a.en))


if __name__ == '__main__':
    main()
