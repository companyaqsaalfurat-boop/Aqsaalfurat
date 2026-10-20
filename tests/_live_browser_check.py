"""Local fixture-only LIVE smoke test. Requires Playwright and installed Chromium.

Run after npm run build: python3 tests/_live_browser_check.py
No office credentials, microphone capture, laptop requests or external resources.
"""
import json
import hashlib
import os
from pathlib import Path
import subprocess
import tempfile
import time
from urllib.request import ProxyHandler, build_opener

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
PORT = 8789
BASE = f"http://127.0.0.1:{PORT}"
opener = build_opener(ProxyHandler({}))
server = subprocess.Popen(
    ["node", "scripts/preview_live.mjs"], cwd=ROOT,
    env={**os.environ, "AQSA_PREVIEW_PORT": str(PORT)},
    stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
)
errors, requests = [], []
artifacts = Path(os.environ['AQSA_LIVE_ARTIFACT_DIR']) if os.environ.get('AQSA_LIVE_ARTIFACT_DIR') else Path(tempfile.mkdtemp(prefix='aqsa-live-preview-'))
artifacts.mkdir(parents=True, exist_ok=True)
try:
    for attempt in range(50):
        if server.poll() is not None:
            raise RuntimeError("Fixture server failed: " + server.stderr.read())
        try:
            with opener.open(BASE + "/live", timeout=0.2) as response:
                assert response.status == 200
            break
        except OSError:
            time.sleep(0.1)
    else:
        raise RuntimeError("Fixture server did not start")

    with sync_playwright() as p:
        executable = next((path for path in ("/usr/bin/chromium", "/opt/pw-browsers/chromium") if Path(path).is_file()), None)
        browser = p.chromium.launch(headless=True, executable_path=executable, args=["--no-sandbox", "--disable-gpu"])
        page = browser.new_page(viewport={"width": 1440, "height": 1050})
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on("request", lambda request: requests.append((request.url, request.method)))
        page.route("**/*", lambda route: route.continue_() if route.request.url.startswith(BASE + "/") else route.abort())
        page.goto(BASE + "/live")
        page.locator("#pin").fill("demo-preview-only")
        page.locator("#login-form button").click()
        page.locator("#workspace").wait_for(state="visible")
        assert page.locator("#cards .card").count() == 12
        assert page.locator("#mic").get_attribute("aria-pressed") == "false"

        def command(value):
            page.locator("#command").fill(value)
            page.locator("#command-form button").click()

        command("يا أقصى، دورلي على مناقصات الكهرباء بكركوك")
        assert page.locator("#cards .card").count() == 3
        command("شوف الثانية")
        assert "تأهيل محطة كهرباء" in page.locator("#detail-title").inner_text()
        command("اطبع الثانية")
        assert "ما سجلت ولا أرسلت" in page.locator("#answer").inner_text()
        command("حالة المهام")
        assert page.locator("#status-items li").count() == 2
        assert "مو تأكيد تنفيذ" in page.locator("#answer").inner_text()
        assert "مُبلّغ عنها منجزة" in page.locator("#status-items").inner_text()
        assert "PRIVATE-FIXTURE" not in page.content()
        page.screenshot(path=str(artifacts / "AQSA_LIVE_STATUS_PREVIEW.png"), full_page=True)

        page.locator('#costing-panel').wait_for(state='visible')
        page.locator('#cost-example').click()
        expect(page.locator('#cost-message')).to_contain_text('مثال اختبار وهمي جاهز')
        page.locator('#cost-calculate').click()
        page.locator('#cost-result').wait_for(state='visible')
        assert '200 دينار' in page.locator('#cost-summary').inner_text()
        assert 'SYNTHETIC TEST ONLY' in page.locator('#cost-lines').inner_text()
        assert 'مو سعر عطاء معتمد' in page.locator('#cost-result-title').inner_text()
        page.screenshot(path=str(artifacts / 'AQSA_LIVE_COSTING_PREVIEW.png'), full_page=True)
        incomplete = json.loads((ROOT/'tests/fixtures/costing-preview.json').read_text())
        incomplete['prices'] = []
        page.locator('#cost-file').set_input_files({'name':'incomplete.json','mimeType':'application/json','buffer':json.dumps(incomplete).encode()})
        expect(page.locator('#cost-message')).to_contain_text('الجدول بذاكرة الصفحة')
        page.locator('#cost-calculate').click()
        expect(page.locator('#cost-result-title')).to_contain_text('الحسبة ناقصة')
        assert 'غير مكتمل' in page.locator('#cost-summary').inner_text()
        assert 'السعر ناقص' in page.locator('#cost-issues').inner_text()

        csv_data = '\ufeffid,material_id,unit,quantity\nrow-1,synthetic-cable,m,٢٫٥\n'
        page.locator('#cost-file').set_input_files({'name':'synthetic.csv','mimeType':'text/csv','buffer':csv_data.encode()})
        expect(page.locator('#cost-message')).to_contain_text('الجدول بذاكرة الصفحة')
        with page.expect_response(lambda r: r.url == BASE+'/live/costing/import') as imported_response:
            page.locator('#cost-calculate').click()
        assert imported_response.value.json()['provenance']['sha256'] == hashlib.sha256(csv_data.encode()).hexdigest()
        expect(page.locator('#cost-provenance')).to_contain_text('synthetic.csv')
        expect(page.locator('#cost-result-title')).to_contain_text('الحسبة ناقصة')
        assert '2.5 m' in page.locator('#cost-lines').inner_text()
        assert 'السعر ناقص' in page.locator('#cost-issues').inner_text()
        page.screenshot(path=str(artifacts / 'AQSA_LIVE_BOQ_PREVIEW.png'), full_page=True)

        page.locator('#cost-quotes-example').click()
        expect(page.locator('#cost-message')).to_contain_text('عروض وهمية جاهزة')
        page.locator('#cost-calculate').click()
        expect(page.locator('#cost-result-title')).to_contain_text('مقارنة عروض')
        assert '200 دينار' in page.locator('#cost-lines').inner_text()
        assert '250 دينار' in page.locator('#cost-lines').inner_text()
        assert 'منتهي' in page.locator('#cost-lines').inner_text()
        assert 'لا يوجد مجموع مقارنة صالح' in page.locator('#cost-lines').inner_text()
        assert 'الشحن: غير معروف' in page.locator('#cost-lines').inner_text()
        assert 'لا ترتيب أرخص' in page.locator('#cost-count').inner_text()
        page.screenshot(path=str(artifacts / 'AQSA_LIVE_QUOTES_PREVIEW.png'), full_page=True)

        # The same page handles small screens and accessibility without WebGL.
        page.set_viewport_size({"width": 390, "height": 844})
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"), "mobile overflow"
        page.emulate_media(reduced_motion="reduce")
        page.locator("#return-idle").click()
        assert page.locator("#status-panel").is_hidden()
        assert page.locator('#cost-result').is_hidden()
        assert page.locator("#cards").evaluate("el => getComputedStyle(el).animationName") == "none"
        page.screenshot(path=str(artifacts / "AQSA_LIVE_MOBILE_PREVIEW.png"), full_page=True)
        page.locator("#logout").click()
        assert page.locator("#workspace").is_hidden()
        assert page.locator("#cards .card").count() == 0
        assert page.locator('#cost-file').input_value() == ''
        assert page.locator('#cost-lines li').count() == 0
        assert page.locator("#status-items li").count() == 0
        page.locator("#pin").fill("demo-manager-preview-only")
        page.locator("#login-form button").click()
        page.locator("#workspace").wait_for(state="visible")
        command("حالة المهام")
        assert "الصلاحية" in page.locator("#answer").inner_text()
        assert page.locator("#status-items li").count() == 0
        assert not errors, errors
        assert page.locator('#costing-panel').is_hidden()
        assert page.evaluate("""async()=> (await fetch('/live/costing',{method:'POST',headers:{'Content-Type':'application/json','X-Office-Pin':'demo-manager-preview-only'},body:'{}'})).status""") == 403
        assert page.evaluate("""async()=> (await fetch('/live/costing/import',{method:'POST',headers:{'Content-Type':'application/json','X-Office-Pin':'demo-manager-preview-only'},body:'{}'})).status""") == 403
        assert page.evaluate("""async()=> (await fetch('/live/costing/compare',{method:'POST',headers:{'Content-Type':'application/json','X-Office-Pin':'demo-manager-preview-only'},body:'{}'})).status""") == 403
        assert all(url.startswith(BASE + '/') and (method == 'GET' or method == 'POST' and url in [BASE+'/live/costing',BASE+'/live/costing/import',BASE+'/live/costing/compare']) for url, method in requests), requests
        print(json.dumps({"result": "passed", "browser": browser.version, "requests": len(requests), "page_errors": errors, "artifacts": str(artifacts),
                          "checks": ["RTL desktop", "mobile overflow", "ordered tender selection", "blocked print", "reported task status", "role redaction", "lock cleanup", "reduced motion", "real local costing", "incomplete costing", "real CSV import with missing prices", "quotation comparison and expired total exclusion", "no company jobs or external network"]}))
        browser.close()
finally:
    server.terminate()
    try:
        server.communicate(timeout=5)
    except subprocess.TimeoutExpired:
        server.kill()
        server.communicate()
