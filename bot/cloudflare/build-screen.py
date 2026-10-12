"""يولّد bot/single/screen.js: وركر شاشة المناقصات المستقل ويه صفحته بداخله، ملف واحد ينلصق بـ Cloudflare."""
import json
from pathlib import Path

here = Path(__file__).resolve().parent
src = (here / 'screen-worker.js').read_text(encoding='utf-8')
html = (here / 'screen.html').read_text(encoding='utf-8')
# الوركر المستقل ياخذ المناقصات من /data مال نفسه، مو من وسيط البوت
html = html.replace('<body data-api="/office/data?what=itp">', '<body data-api="/data">')
assert 'data-api="/data"' in html, 'data-api marker missing'
marker = "'/*SCREEN_HTML*/'"
assert src.count(marker) == 1, 'marker missing'
# json.dumps يعطي نص JavaScript صالح؛ نكسر </script حتى ما يتأثر شي لو انعرض
literal = json.dumps(html, ensure_ascii=False).replace('</script', '<\\/script')
out = here.parent / 'single' / 'screen.js'
out.write_text(src.replace(marker, literal), encoding='utf-8')
print('wrote', out, out.stat().st_size, 'bytes')
