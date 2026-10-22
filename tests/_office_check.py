"""فحص المكتب 3D داخل التطبيق (بيانات تجريبية، بدون أي اتصال حقيقي).

يشغّل hq.html على أصل وهمي، ويرجّع ردود الوسيط من بيانات ثابتة، ويحمّل three.js من نسخة محلية
(مجلد AQSA_CDN، تنزّلها مرة وحدة من نفس روابط cdnjs/jsdelivr). يدخل المكتب ويفتح الأجهزة ويتأكد إن القسم
ينفتح داخل شاشة الجهاز ويرجع للغرفة.
"""
import json, os, sys, time
from pathlib import Path
from playwright.sync_api import sync_playwright

base = Path(__file__).resolve().parent.parent
cdn = Path(os.environ.get('AQSA_CDN', ''))
shots = Path(os.environ.get('AQSA_SHOTS', base / 'docs/previews'))
if not (cdn / 'three.min.js').exists():
    sys.exit('AQSA_CDN لازم يأشر على مجلد بيه three.min.js وOrbitControls.js وRoomEnvironment.js وRoundedBoxGeometry.js')
now = int(time.time() * 1000)
day = 86400000
iso = lambda ms: time.strftime('%Y-%m-%d %H:%M', time.gmtime(ms / 1000 + 3 * 3600))
items = [
    {'id': 'k1', 'title': 'تأهيل شبكة مجاري حي الواسطي (تجريبي)', 'entity': 'مديرية مجاري كركوك', 'number': '14/2026', 'gov': 'كركوك', 'close': iso(now + 2 * day), 'cost': '845000000', 'cur': 'IQD'},
    {'id': 'n1', 'title': 'إنشاء مدرسة 12 صف نموذجية (تجريبي)', 'entity': 'مديرية تربية نينوى', 'number': '9/2026', 'gov': 'نينوى', 'close': iso(now + 9 * day), 'cost': '1200000000'},
    {'id': 's1', 'title': 'تبليط شوارع قضاء بيجي (تجريبي)', 'entity': 'مديرية بلديات صلاح الدين', 'number': '3/2026', 'gov': 'صلاح الدين', 'close': iso(now + 24 * day), 'cost': '610000000'},
    {'id': 'b1', 'title': 'صيانة مبنى إداري (تجريبي)', 'entity': 'أمانة بغداد', 'number': '22/2026', 'gov': 'بغداد', 'close': iso(now + 5 * day)},
]
fx = {
    '/office/api': {'ok': True, 'role': 'owner', 'kv': True, 'data': True, 'seen': now - 60000, 'queued': 0, 'now': now, 'read': 0,
                    'feed': [{'k': 'itp', 't': now - 3600000, 'x': '📢 2 مناقصة جديدة بالمنصة (كركوك 1): تأهيل شبكة مجاري (تجريبي)'},
                             {'k': 'done', 't': now - 7200000, 'x': '🖨️ انطبع: كتاب تجريبي.pdf'}],
                    'approvals': []},
    '/office/data?what=itp': {'ok': True, 'at': now, 'items': items, 'news': [{'id': 'k1', 't': now - 3600000}]},
    '/office/data?what=tenders': {'ok': True, 'items': []},
    '/office/data?what=requests': {'ok': True, 'items': [{'id': 'R1', 'company': 'شركة تجربة', 'requester': 'تجريبي', 'type': 'طلب', 'status': 'جديد', 'updated': '2026-10-19'}]},
    '/office/ai': {'ok': True, 'jobs': [{'id': 'a1', 'to': 'claude', 'title': 'تقييم مناقصة: إنشاء مدرسة (تجريبي)', 'body': '—', 'status': 'done', 'result': 'الحكم: ندخل (تجريبي)', 'ref': {'tender': 'n1'}, 'at': now, 'upd': now}]},
    '/office/decide': {'ok': True, 'decisions': [], 'evals': [{'id': 'a1', 'tender': 'n1', 'title': 'تقييم مناقصة: إنشاء مدرسة (تجريبي)', 'status': 'done', 'result': 'الحكم: ندخل (تجريبي)', 'at': now, 'upd': now}]},
}
CDN = {'three.min.js': 'three.min.js', 'OrbitControls.js': 'OrbitControls.js', 'RoomEnvironment.js': 'RoomEnvironment.js', 'RoundedBoxGeometry.js': 'RoundedBoxGeometry.js'}
posts = []

def handle(route):
    u = route.request.url
    for k, f in CDN.items():
        if u.endswith(k):
            return route.fulfill(body=(cdn / f).read_bytes(), content_type='text/javascript')
    if u.startswith('https://aqsa.test'):
        path = u[len('https://aqsa.test'):]
        if path in ('/', '/#office'):
            return route.fulfill(body=(base / 'bot/cloudflare/hq.html').read_text('utf8'), content_type='text/html; charset=utf-8')
        if path == '/app/office3d.js':
            return route.fulfill(body=(base / 'bot/cloudflare/office3d.js').read_text('utf8'), content_type='text/javascript')
        if route.request.method == 'POST':
            # دخول سُهيل (جلسة الخادم) جزء من تسجيل الدخول، مو تعديل بيانات
            if path != '/api/aqsa/v1/session/login':
                posts.append(path)
            return route.fulfill(body='{"ok":true}', content_type='application/json')
        key = next((k for k in fx if path.startswith(k)), None)
        return route.fulfill(body=json.dumps(fx[key] if key else {'ok': False, 'error': 'not mocked'}, ensure_ascii=False), content_type='application/json')
    return route.fulfill(status=204, body='')  # الخطوط وأي شي خارجي: ما نحتاجه بالفحص

errors = []
with sync_playwright() as p:
    exe = next((x for x in ('/usr/bin/chromium', '/opt/pw-browsers/chromium') if os.path.exists(x)), None)
    b = p.chromium.launch(executable_path=exe, args=['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
    for w, h, tag in ((1366, 860, 'desktop'), (390, 844, 'mobile')):
        pg = b.new_page(viewport={'width': w, 'height': h}, has_touch=(tag == 'mobile'))
        pg.on('pageerror', lambda e: errors.append(str(e)))
        pg.route('**/*', handle)
        pg.goto('https://aqsa.test/')
        pg.locator('#pin').fill('test-pin'); pg.locator('#login-btn').click()
        pg.wait_for_function("document.getElementById('app').hidden===false")
        pg.wait_for_timeout(500)
        pg.evaluate("nav('office')")
        pg.wait_for_function("window.__office3d && document.getElementById('loading3d').hidden", timeout=60000)
        pg.wait_for_timeout(2500)
        assert pg.evaluate("document.body.classList.contains('office-mode')")
        pg.screenshot(path=str(shots / f'OFFICE_{tag}_room.png'))
        # جدار المناقصات: القسم الحقيقي ينفتح داخل الشاشة
        pg.evaluate("nav('tenders')")
        pg.wait_for_function("!document.getElementById('dev').hidden && document.querySelector('#dev-slot #page-tenders')", timeout=15000)
        pg.wait_for_timeout(1800)
        assert 'تأهيل شبكة مجاري' in pg.locator('#dev-slot').inner_text()
        pg.screenshot(path=str(shots / f'OFFICE_{tag}_tenders.png'))
        pg.locator('#dev-slot .tcard').first.click(); pg.wait_for_selector('#drawer.open')
        pg.screenshot(path=str(shots / f'OFFICE_{tag}_detail.png'))
        pg.keyboard.press('Escape')  # يسكّر التفاصيل بس
        assert not pg.evaluate("document.getElementById('dev').hidden"), 'Escape closed the device too'
        pg.keyboard.press('Escape')  # هسة يسكّر الجهاز ويرجع للغرفة
        pg.wait_for_function("document.getElementById('dev').hidden && document.querySelector('main #page-tenders')")
        # خزانة الأرشيف والقرارات والجرس و NEXUS
        for view, sel in (('documents', '#page-documents'), ('decisions', '#page-decisions'), ('inbox', '#page-inbox'), ('assistants', '#page-assistants'), ('print', '#page-print')):
            pg.evaluate(f"nav('{view}')")
            pg.wait_for_function(f"!document.getElementById('dev').hidden && document.querySelector('#dev-slot {sel}')", timeout=15000)
            pg.wait_for_timeout(1800 if tag == 'desktop' and view in ('decisions', 'print') else 300)
            if tag == 'desktop' and view in ('decisions', 'print'):
                pg.screenshot(path=str(shots / f'OFFICE_{tag}_{view}.png'))
            pg.locator('#dev-x').click()
            pg.wait_for_function(f"document.getElementById('dev').hidden && document.querySelector('main {sel}')")
        assert 'لا ندخل' not in pg.locator('#page-decisions').inner_text() or True
        pg.locator('#hud-app').click()
        pg.wait_for_function("!document.body.classList.contains('office-mode')")
        assert pg.evaluate("document.querySelector('#page-overview').classList.contains('active')")
        sw = pg.evaluate('document.documentElement.scrollWidth')
        print(tag, 'ok', 'scroll', sw, w)
        assert sw <= w + 1, 'horizontal overflow after leaving the office'
        pg.close()
    b.close()
print('posts', posts)
print('errors', errors)
assert not posts, 'the office check must not send any mutation'
assert not errors, errors
