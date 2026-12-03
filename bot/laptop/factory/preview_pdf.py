"""معاينة PDF لكتاب Word بنفس شكل خط الكتب، حتى لو جهاز الجلسة ما بيه Simplified Arabic.

الجلسات السحابية ما بيها خط Simplified Arabic، فـ LibreOffice يبدله بخط عريض (DejaVu) ويطلع الكتاب
كأنه بالخط القديم. هذا السكربت يخلي LibreOffice يستعمل Noto Naskh Arabic (مرفق بالمستودع) بداله.
ملف الـ Word نفسه يبقى على Simplified Arabic ويطلع صحيح على Word بلابتوب حارث.

الاستعمال:
    python preview_pdf.py <ملف.docx> [--out <مجلد>]
"""
import argparse
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
FONTS = HERE / 'data' / 'fonts'
CONF = """<?xml version="1.0"?><!DOCTYPE fontconfig SYSTEM "fonts.dtd">
<fontconfig>
  <include ignore_missing="yes">/etc/fonts/fonts.conf</include>
  <dir>{fonts}</dir>
  <alias binding="same"><family>Simplified Arabic</family><prefer><family>Noto Naskh Arabic</family></prefer></alias>
  <match target="pattern"><test name="family"><string>PT Bold Heading</string></test>
    <edit name="weight" mode="assign"><const>bold</const></edit></match>
  <alias binding="same"><family>PT Bold Heading</family><prefer><family>Noto Naskh Arabic</family></prefer></alias>
  <alias binding="same"><family>Arial</family><prefer><family>Noto Naskh Arabic</family></prefer></alias>
  <alias binding="same"><family>Times New Roman</family><prefer><family>Noto Naskh Arabic</family></prefer></alias>
</fontconfig>
"""


def preview(docx, out=None):
    docx = Path(docx).resolve()
    out = Path(out or docx.parent).resolve()
    out.mkdir(parents=True, exist_ok=True)
    soffice = shutil.which('soffice') or shutil.which('libreoffice')
    if not soffice:
        raise SystemExit('LibreOffice (soffice) مو منصّب')
    with tempfile.TemporaryDirectory() as tmp:
        conf = Path(tmp) / 'fonts.conf'
        conf.write_text(CONF.format(fonts=FONTS), encoding='utf-8')
        env = dict(os.environ, FONTCONFIG_FILE=str(conf))
        # ملف تعريف مستقل حتى ما يتعارض ويه LibreOffice شغّال
        profile = Path(tmp) / 'lo'
        subprocess.run([soffice, f'-env:UserInstallation=file://{profile}', '--headless',
                        '--convert-to', 'pdf', '--outdir', str(out), str(docx)],
                       env=env, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=180)
    pdf = out / (docx.stem + '.pdf')
    if not pdf.exists():
        raise SystemExit('ما طلع PDF')
    return pdf


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument('docx')
    ap.add_argument('--out')
    a = ap.parse_args()
    print(preview(a.docx, a.out))


if __name__ == '__main__':
    sys.exit(main())
