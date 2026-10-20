"""يولّد bot/single/worker.js: الوسيط ويه صفحة المكتب وNEXUS والتطبيق والمكتب 3D بداخله، حتى ينلصق بـ Cloudflare كملف واحد."""
import json
import subprocess
import sys
from bundle_modules import bundle_named
from pathlib import Path

here = Path(__file__).resolve().parent
# بيانات CORE الحقيقية (الشركات وأسعار حارث) تتولّد من مصادرها قبل التجميع
subprocess.run([sys.executable, str(here.parents[1] / 'scripts' / 'build_core_reference.py')], check=True)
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
assets = {}
for f in sorted((here / 'aqsa-live').rglob('*')):
    if not f.is_file() or not (f.suffix in ('.html', '.css') or (f.suffix == '.mjs' and f.parent.name == 'src')): continue
    relative = f.relative_to(here / 'aqsa-live').as_posix()
    key = '/aqsa-live/' + ('' if relative == 'index.html' else relative)
    assets[key] = {'body': f.read_text(encoding='utf-8'), 'type': {'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.mjs':'text/javascript; charset=utf-8'}[f.suffix]}
(here / 'aqsa-integration' / 'dev-assets.json').write_text(json.dumps(assets, ensure_ascii=False), encoding='utf-8')
assert src.count("'/*LIVE_ASSETS*/'") == 1
src = src.replace("'/*LIVE_ASSETS*/'", json.dumps(assets, ensure_ascii=False))
bundled, module_name = bundle_named(here / 'aqsa-integration' / 'worker.mjs')
live_import = "import {liveWorkerFetch,bindManagerDecision} from './aqsa-integration/worker.mjs';"
assert src.count(live_import) == 1
src = bundled + '\n' + src.replace(live_import, 'const {liveWorkerFetch,bindManagerDecision} = ' + module_name + ';')
out = here.parent / 'single' / 'worker.js'
out.write_text(src, encoding='utf-8')
print('wrote', out, out.stat().st_size, 'bytes')
