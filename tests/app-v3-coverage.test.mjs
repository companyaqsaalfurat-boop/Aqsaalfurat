// V3 (طلب حارث): «اختبار يتأكد كل وظيفة إلها مكان، وماكو تغيير بالصلاحيات».
// المصدر: جرد الوظائف docs/design/app-v3/inventory.json (166 وظيفة من التطبيق الحالي والصفحات القديمة).
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync,existsSync} from 'node:fs';
import {capabilitiesFor} from '../bot/cloudflare/aqsa-integration/policy.mjs';

const root=new URL('../',import.meta.url);
const read=p=>readFileSync(new URL(p,root),'utf8');
const inventory=JSON.parse(read('docs/design/app-v3/inventory.json'));
const appDir='bot/cloudflare/app/src/';
const app=[read('bot/cloudflare/app/index.html'),...readdirSync(new URL(appDir,root)).filter(f=>f.endsWith('.mjs')).map(f=>read(appDir+f))].join('\n');

// كل شاشة من التطبيق الحالي: يا إما صارت بالتطبيق الجديد (native)، يا إما رابط لها من التطبيق الجديد.
const NATIVE_SCREENS={
 // شاشة المناقصات القديمة (tenders.html) منقولة كاملة: القائمة بـ tenders.mjs (محافظات ويه عدد، تقييم، جديد، فرز، تحديث تلقائي)
 // والتفاصيل و«ادرسها الليلة» بـ tender.mjs؛ جرد ميزاتها بأول tenders.mjs. ممنوع أي رابط منها لـ /suhail-app/tenders.html.
 'tenders.html':['#/tenders'],'tender.html':['#/tender/'],'login.html':['/api/aqsa/v1/session/login'],
 // الشاشة الرئيسية القديمة: كل أوامرها تمر بنفس محلل الخادم من «اطلب أي شي» وأزرار المناقصة واللابتوب.
 'index.html':['/api/aqsa/v1/app/home',"'تريد شي ثاني؟'",'#/tenders','تقرير حالة اللابتوب','#/account']
};
const LEGACY=/hq\.html|office\.html|nexus\.html/;
const screensOf=f=>String(f.today?.screen??'').match(/[a-z0-9-]+\.html/g)||[];

test('كل وظيفة بالجرد إلها مكان بالتطبيق الجديد (أو انشالت بقرار حارث)',()=>{
 assert.ok(inventory.length>=150,'الجرد ناقص');
 const missing=[],legacyOnly=[];
 for(const f of inventory){
  if(f.v3==='removed')continue; // الصوت ووجه سُهيل: قرار حارث 2026-11-12
  const screens=screensOf(f);
  if(String(f.today?.screen).includes('كل الصفحات')){if(!app.includes('/api/aqsa/v1/session/logout'))missing.push(f.id);continue;}
  const current=screens.filter(s=>!LEGACY.test(s));
  if(!current.length&&screens.some(s=>LEGACY.test(s))){
   // موجودة بس بالصفحات القديمة: لحد ما تنتقل، رابطها من «أدواتي» (حارث) لازم يبقى.
   legacyOnly.push(f.id);
   if(!app.includes("href:'/hq'"))missing.push(f.id);
   continue;
  }
  for(const s of current){
   const needles=NATIVE_SCREENS[s]??['/suhail-app/'+s];
   if(!needles.some(n=>app.includes(n)))missing.push(f.id+' ← '+s);
  }
 }
 assert.deepEqual(missing,[],'وظائف بلا مكان بالتطبيق الجديد');
 // قبل «حوّل» وحذف /hq (V3-8) لازم هذا الرقم يصير صفر.
 assert.ok(legacyOnly.length<=45,'وظائف الصفحات القديمة: '+legacyOnly.length);
});

test('كل شاشة قديمة مربوطة من التطبيق الجديد موجودة فعلاً',()=>{
 for(const [,page] of app.matchAll(/'\/suhail-app\/([a-z0-9-]+\.html)'/g))
  assert.ok(existsSync(new URL('bot/cloudflare/suhail-app/'+page,root)),page);
});

test('ماكو تغيير بالصلاحيات: جدول الأدوار نفسه قبل V3',()=>{
 const snap={
  'legacy:owner':['admin.ai.budget','admin.ai.compare','admin.audit','admin.devices','admin.health','admin.integrations','admin.laptop.sensitive','op.archive','op.devices.self','op.documents.edit','op.files','op.jobs.others','op.knowledge.approve','op.laptop.basic','op.package.build','op.pricing','op.print','op.register','op.tenders.batch','op.tenders.decide','op.tenders.read','op.tenders.study'],
  'legacy:director':['op.devices.self','op.files','op.print','op.tenders.batch','op.tenders.decide','op.tenders.read'],
  'v2:director':['op.archive','op.devices.self','op.documents.edit','op.files','op.jobs.others','op.knowledge.approve','op.laptop.basic','op.package.build','op.pricing','op.print','op.register','op.tenders.batch','op.tenders.decide','op.tenders.read','op.tenders.study']
 };
 snap['v2:owner']=snap['legacy:owner'];
 for(const [key,caps] of Object.entries(snap)){
  const [mode,role]=key.split(':');
  assert.deepEqual([...capabilitiesFor(role,mode==='v2'?{SUHAIL_RBAC_V2:'1'}:{})].sort(),caps,key);
 }
});

test('SUHAIL_DIRECTOR_FULL=1: المدير = كل op.* للمالك بالنمطين، وبدون أي admin.*',()=>{
 for(const base of [{},{SUHAIL_RBAC_V2:'1'}]){
  const env={...base,SUHAIL_DIRECTOR_FULL:'1'};
  assert.deepEqual(capabilitiesFor('director',env),capabilitiesFor('owner',env).filter(c=>c.startsWith('op.')));
  assert.equal(capabilitiesFor('director',env).some(c=>c.startsWith('admin.')),false);
 }
});

test('التطبيق الجديد ما يقرر الصلاحيات: القرار للمدير بالخادم، والواجهة ما بيها innerHTML',()=>{
 assert.equal(/innerHTML|outerHTML|insertAdjacentHTML|document\.write/.test(app),false);
 const api=read('bot/cloudflare/aqsa-integration/app-v3.mjs');
 assert.match(api,/role!=='director'|role==='director'/);
 assert.match(api,/mutation:true/);
});
