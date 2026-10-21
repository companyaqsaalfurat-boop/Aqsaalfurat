import json, os, time
from playwright.sync_api import sync_playwright
from pathlib import Path
base=Path(__file__).resolve().parent.parent
now=int(time.time()*1000)
itp={'ok':True,'at':now,'items':[
 {'id':'mock01','title':'توريد أجهزة ومعدات لقطاع الخدمات — بيانات اختبار','entity':'شركة خدمات تجريبية','number':'T-2026-001','gov':'كركوك','close':'2027-01-14 10:00','cost':'125000000','cur':'IQD'},
 {'id':'mock02','title':'مشروع تحديث منظومة تقنية — بيانات اختبار','entity':'مؤسسة اختبار','number':'T-2026-002','gov':'بغداد','close':'2027-01-20 10:00','cost':'88000000','cur':'IQD'},
 {'id':'mock03','title':'تجهيز مختبرات — بيانات اختبار','entity':'مديرية تجريبية','number':'T-2026-003','gov':'نينوى','close':'2027-01-24 10:00'},
 {'id':'mock04','title':'أجهزة صناعية — بيانات اختبار','entity':'شركة تجريبية','number':'T-2026-004','gov':'صلاح الدين','close':'2027-02-02 10:00'}
],'news':[{'id':'mock01','t':now-3600000}]}
status={'ok':True,'role':'owner','kv':True,'data':True,'seen':now,'feed':[{'k':'done','t':now,'x':'اكتمال فحص تجريبي'},{'k':'cmd','t':now,'x':'تحديث بيانات تجريبي'}],'now':now,'queued':0,'approvals':[{'id':'p1','op':'screenshot','desc':'صورة لشاشة اللابتوب','who':'Claude','at':now,'args':[]}]}
selected={'ok':True,'items':[{'title':'توريد معدات منتقاة — اختبار','entity':'جهة تجريبية','number':'S-001','gov':'كركوك','status':'قيد المتابعة','closing':'2027-02-11'}]}
requests={'ok':True,'items':[{'id':'R1','company':'شركة تجربة','requester':'مستخدم اختبار','type':'طلب عرض','number':'123','status':'جديد','updated':'2026-10-19'}]}
jobs={'ok':True,'jobs':[{'id':'a01','to':'claude','title':'تحليل مناقصة اختبارية','body':'لا توجد بيانات حقيقية','status':'new','at':now,'upd':now},{'id':'a02','to':'claude','title':'تقييم مناقصة: تجهيز مختبرات','body':'—','status':'done','result':'الحكم: لا ندخل لأن العمل المماثل ناقص','ref':{'tender':'mock03'},'at':now,'upd':now}]}
errors=[]
with sync_playwright() as p:
 browser=p.chromium.launch(headless=True,executable_path=next((x for x in ('/usr/bin/chromium','/opt/pw-browsers/chromium') if os.path.exists(x)),None),args=['--no-sandbox','--disable-gpu'])
 page=browser.new_page(viewport={'width':1440,'height':1050},device_scale_factor=1)
 page.on('pageerror',lambda err:errors.append(str(err)))
 page.evaluate('''(()=>{ const fixtures = '''+json.dumps({'/office/api':status,'/office/data?what=itp':itp,'/office/data?what=tenders':selected,'/office/data?what=requests':requests,'/office/decide':{'ok':True,'decisions':[{'tender':'mock02','title':'مشروع تحديث منظومة تقنية','decision':'enter','note':'','by':'manager','at':now}],'evals':[{'id':'a02','tender':'mock03','title':'تقييم مناقصة: تجهيز مختبرات','status':'done','result':'الحكم: لا ندخل لأن العمل المماثل ناقص','at':now,'upd':now}]},'/office/ai':jobs,'/office/pc':{'ok':True,'id':'p1','seen':now,'now':now,'data':{'roots':['G:\\My Drive\\أرشيف تجريبي']}}},ensure_ascii=False)+'''; window.fetch = async (path, opts={}) => { const u=String(path); const key=Object.keys(fixtures).find(k=>u.startsWith(k)); const data=key?fixtures[key]:{ok:false,error:'not mocked '+u}; return new Response(JSON.stringify(data),{status:200,headers:{'Content-Type':'application/json'}});};})()''')
 page.set_content((base/'bot/cloudflare/hq.html').read_text(encoding='utf8'),wait_until='domcontentloaded')
 page.locator('#pin').fill('test-pin')
 page.locator('#login-btn').click()
 page.wait_for_function("document.getElementById('app').hidden === false")
 page.wait_for_timeout(600)
 page.screenshot(path=str(base/'docs/previews/NEXUS_V2_PREVIEW.png'),full_page=True)
 print('overview',page.locator('#stats').inner_text()[:200])
 assert page.locator('.bell-badge').first.inner_text().strip()!='', 'bell badge empty'
 assert 'مناقصات جديدة' in page.locator('#attention').inner_text()
 page.locator('#sidebar [data-page=tenders]').click()
 assert 'جديد' in page.locator('#tender-results').inner_text()
 page.locator('#t-search').fill('مختبرات')
 assert 'تجهيز مختبرات' in page.locator('#tender-results').inner_text()
 assert 'توريد أجهزة' not in page.locator('#tender-results').inner_text()
 page.locator('#tender-results .tcard').first.click()
 page.wait_for_selector('#drawer.open')
 assert 'شوف التقييم' in page.locator('#drawer-actions').inner_text()
 page.keyboard.press('Escape')
 page.locator('#sidebar [data-page=decisions]').click()
 assert 'لا ندخل' in page.locator('#decisions-body').inner_text()
 assert 'سجل القرارات' in page.locator('#decisions-body').inner_text() and 'مشروع تحديث' in page.locator('#decisions-body').inner_text()
 assert 'صورة لشاشة اللابتوب' in page.locator('#decisions-body').inner_text()
 page.locator('.topbar .bell').click()
 page.wait_for_selector('#drawer.open')
 assert 'اكتمال فحص تجريبي' in page.locator('#drawer-body').inner_text()
 page.keyboard.press('Escape')
 page.locator('#sidebar [data-page=documents]').click()
 page.locator('#f-roots').click()
 page.wait_for_function("document.getElementById('f-list').innerText.includes('أرشيف تجريبي')",timeout=15000)
 page.locator('#sidebar [data-page=devices]').click()
 assert page.locator('#pc-quick .action-tile').count()==7
 page.locator('#sidebar [data-page=assistants]').click()
 assert 'تحليل مناقصة اختبارية' in page.locator('#jobs-board').inner_text()
 print('browse test passed, title:',page.title(),'screenshot bytes', (base/'docs/previews/NEXUS_V2_PREVIEW.png').stat().st_size)
 page.set_viewport_size({'width':390,'height':844})
 page.evaluate("nav('overview')")
 page.wait_for_timeout(150)
 mobile=page.evaluate('({scroll:document.documentElement.scrollWidth,width:window.innerWidth})')
 page.screenshot(path=str(base/'docs/previews/NEXUS_V2_MOBILE_PREVIEW.png'),full_page=True)
 print('mobile',mobile)
 assert page.locator('#bottom-nav').is_visible()
 assert mobile['scroll']<=mobile['width']+1, 'Horizontal overflow on mobile'
 print('errors',errors)
 browser.close()

assert not errors,errors
