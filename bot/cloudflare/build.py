"""يولّد bot/single/worker.js: الوسيط ويه صفحة المكتب وNEXUS والتطبيق والمكتب 3D بداخله، حتى ينلصق بـ Cloudflare كملف واحد."""
import json
from pathlib import Path

here = Path(__file__).resolve().parent
src = (here / 'worker.js').read_text(encoding='utf-8')
# Preserve the standalone Worker upload workflow while keeping the protocol modular.
job_import = "import { liveJobsRoute } from './live-jobs.js';"
assert src.count(job_import) == 1, 'job module import missing'
job_module = (here / 'live-jobs.js').read_text(encoding='utf-8')
assert job_module.count('export async function liveJobsRoute') == 1
src = src.replace(job_import, job_module.replace('export async function liveJobsRoute', 'async function liveJobsRoute'))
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
for name, marker in (('live.html', 'LIVE_HTML'), ('live-core.js', 'LIVE_CORE_JS'), ('live-app.js', 'LIVE_APP_JS'), ('live.css', 'LIVE_CSS')):
    token = "'/*" + marker + "*/'"
    assert src.count(token) == 1, 'marker missing: ' + marker
    src = src.replace(token, json.dumps((here / name).read_text(encoding='utf-8'), ensure_ascii=False).replace('</script', '<\\/script'))
out.write_text(src, encoding='utf-8')
print('wrote', out, out.stat().st_size, 'bytes')
