"""يولّد bot/single/worker.js: الوسيط ويه صفحة المكتب وNEXUS والتطبيق والمكتب 3D بداخله، حتى ينلصق بـ Cloudflare كملف واحد."""
import json
from pathlib import Path

here = Path(__file__).resolve().parent
src = (here / 'worker.js').read_text(encoding='utf-8')
for name, marker in (('office.html', "'/*OFFICE_HTML*/'"), ('nexus.html', "'/*NEXUS_HTML*/'"), ('hq.html', "'/*HQ_HTML*/'")):
    html = (here / name).read_text(encoding='utf-8')
    assert src.count(marker) == 1, 'marker missing: ' + marker
    # json.dumps يعطي نص JavaScript صالح؛ نكسر </script حتى ما يتأثر شي لو انعرض
    literal = json.dumps(html, ensure_ascii=False).replace('</script', '<\\/script')
    src = src.replace(marker, literal)
# المكتب 3D لتطبيق أقصى ون: نص JavaScript يقدّمه الوسيط على /app/office3d.js
js = (here / 'office3d.js').read_text(encoding='utf-8')
assert src.count("'/*OFFICE3D_JS*/'") == 1, 'marker missing: OFFICE3D_JS'
src = src.replace("'/*OFFICE3D_JS*/'", json.dumps(js, ensure_ascii=False).replace('</script', '<\\/script'))
out = here.parent / 'single' / 'worker.js'
out.write_text(src, encoding='utf-8')
print('wrote', out, out.stat().st_size, 'bytes')
