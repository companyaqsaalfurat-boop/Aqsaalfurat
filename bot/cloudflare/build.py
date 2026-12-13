import base64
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
for name, marker in (('company.html', "'/*COMPANY_HTML*/'"), ('office.html', "'/*OFFICE_HTML*/'"), ('nexus.html', "'/*NEXUS_HTML*/'"), ('hq.html', "'/*HQ_HTML*/'")):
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
types = {
    '.html':'text/html; charset=utf-8',
    '.css':'text/css; charset=utf-8',
    '.mjs':'text/javascript; charset=utf-8',
    '.webmanifest':'application/manifest+json; charset=utf-8',
    '.svg':'image/svg+xml',
    '.png':'image/png',
    '.woff2':'font/woff2'
}
# V3 (2026-11-12): التطبيق الجديد بـ bot/cloudflare/app ينخدم على /app/ (ورا AQSA_APP_V3_ENABLED).
for app_folder in ('aqsa-live', 'suhail-app', 'app'):
    for f in sorted((here / app_folder).rglob('*')):
        # app/sw.mjs (عامل الخدمة) لازم بجذر /app/ حتى يغطي التطبيق كله.
        if not f.is_file() or f.suffix not in types or (f.suffix == '.mjs' and f.parent.name != 'src' and not (app_folder == 'app' and f.name == 'sw.mjs' and f.parent.name == 'app')):
            continue
        relative = f.relative_to(here / app_folder).as_posix()
        key = '/' + app_folder + '/' + ('' if relative == 'index.html' else relative)
        if f.suffix in ('.png', '.woff2'):
            assets[key] = {'body': base64.b64encode(f.read_bytes()).decode('ascii'), 'type': types[f.suffix], 'encoding': 'base64'}
            continue
        assets[key] = {'body': f.read_text(encoding='utf-8'), 'type': types[f.suffix]}
(here / 'aqsa-integration' / 'dev-assets.json').write_text(json.dumps(assets, ensure_ascii=False), encoding='utf-8')
assert src.count("'/*LIVE_ASSETS*/'") == 1
src = src.replace("'/*LIVE_ASSETS*/'", json.dumps(assets, ensure_ascii=False))
bundled, module_name = bundle_named(here / 'aqsa-integration' / 'worker.mjs')
live_names = 'liveWorkerFetch,runBatchCron,bindManagerDecision,queueOwnerDeviceJob,queueLaptopCommand,laptopJobView,decideLaptopApproval,laptopLiveError,outgoingForOwner,notifyEvent,notifyEnabled,addNotifySink,registerPackage,printReadyPackage'
live_import = "import {" + live_names + "} from './aqsa-integration/worker.mjs';"
assert src.count(live_import) == 1
src = src.replace(live_import, 'const {' + live_names + '} = ' + module_name + ';')
# بطاقة D: البوت بالوسيط (bot/cloudflare/aqsa-bot/) وحدة لحالها بأسماء ما تتعارض
bot_bundled, bot_module = bundle_named(here / 'aqsa-bot' / 'index.mjs', prefix='__aqsa_bot_module_')
bot_names = 'botInWorker,handleBotUpdate,botApiRoute,botCron,botManagerId,botRecentRequests'
bot_import = "import {" + bot_names + "} from './aqsa-bot/index.mjs';"
assert src.count(bot_import) == 1
src = src.replace(bot_import, 'const {' + bot_names + '} = ' + bot_module + ';')
# Cloudflare single-worker build must inline all named imports from worker.js.
# Otherwise local module tests work while the deployed file fails to load.
extra=[]
for exported, file_name, tag in (
 ('recordCronTick,healthAlerts','aqsa-integration/health.mjs','health_'),
 ('isAdmin,isFullOperator,directorFull','aqsa-integration/policy.mjs','policy_'),
 ('rateTender,ratingConfig','itp-rating/rate.mjs','rating_'),
 ('RATING_FACTS','itp-rating/facts.mjs','facts_'),
 ('createTenderRegister','aqsa-executor/tender-register.mjs','tregister_'),
 ('filesR2Enabled,createR2FilesStore','aqsa-integration/files-store.mjs','files_'),
):
    statement="import {"+exported+"} from './"+file_name+"';"
    assert src.count(statement)==1, 'worker import missing: '+statement
    addition, handle=bundle_named(here/file_name,prefix='__aqsa_'+tag)
    src=src.replace(statement,'const {'+exported+'} = '+handle+';')
    extra.append(addition)
src = bundled + '\n' + bot_bundled + '\n' + '\n'.join(extra) + '\n' + src + '\nexport const SuhailDecisionGate = ' + module_name + '.SuhailDecisionGate;\n'
out = here.parent / 'single' / 'worker.js'
out.write_text(src, encoding='utf-8')
print('wrote', out, out.stat().st_size, 'bytes')
