// مركز الملفات: الصفحة لازم تشتغل (قبل، import لـ finish-file كسر كل السكربت فبقى زر الطباعة ميت).
// متصفح حقيقي على صفحة files.html من الوسيط الفعلي، موبايل، بدون رمز مكتب: اختيار ملف ← موافقة ← ضغطتين ← طلب.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
const guard=readFileSync(new URL('../bot/cloudflare/suhail-app/src/finish-file.mjs',import.meta.url),'utf8');
test('finish-file does nothing on pages that do not have its elements',()=>{
 assert.match(guard,/function initFinishFile\(\)\{\s*if\(!document\.getElementById\("finishConnect"\)\)return;/);
});
let chromium=null;
try{chromium=createRequire(import.meta.url)('playwright').chromium;}catch{}
test('files page boots and a phone owner can queue a print with two taps and no office PIN',{skip:chromium?false:'Playwright/Chromium not available'},async()=>{
 const {readFileSync:read,existsSync,statSync}=await import('node:fs');
 const {join,extname}=await import('node:path');
 const ROOT=decodeURIComponent(new URL('../bot/cloudflare/suhail-app/',import.meta.url).pathname),LIVE=decodeURIComponent(new URL('../bot/cloudflare/aqsa-live/',import.meta.url).pathname);
 const browser=await chromium.launch(),ctx=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
 const page=await ctx.newPage(),errors=[],office=[];
 page.on('pageerror',e=>errors.push(e.message));
 page.on('dialog',d=>{errors.push('unexpected dialog');d.dismiss();});
 try{
  await page.route('**/*',async r=>{
   const u=new URL(r.request().url()),p=u.pathname,j=(o)=>r.fulfill({status:200,contentType:'application/json',body:JSON.stringify(o)});
   if(u.host!=='x.test')return j({});
   if(p==='/api/aqsa/v1/session')return j({role:'owner',company_id:'c',csrf_token:'tok',expires_in:900});
   if(p.startsWith('/office/')){const h=r.request().headers();office.push({p,pin:h['x-office-pin']||null,csrf:h['x-aqsa-csrf']||null});
    return j(p==='/office/commit'?{ok:true,id:'job-11111111-1111-1111-1111-111111111111'}:{ok:true});}
   if(p.startsWith('/api/'))return j({});
   const f=p.startsWith('/aqsa-live/')?join(LIVE,p.slice(11)):join(ROOT,p.replace('/suhail-app/','')||'index.html');
   if(existsSync(f)&&statSync(f).isFile())return r.fulfill({status:200,contentType:{'.mjs':'text/javascript','.html':'text/html','.css':'text/css','.svg':'image/svg+xml'}[extname(f)]||'application/octet-stream',body:read(f)});
   return r.fulfill({status:404,body:''});
  });
  await page.goto('https://x.test/suhail-app/files.html');
  await page.waitForFunction(()=>document.getElementById('printHint')?.textContent);
  await page.setInputFiles('#printFiles',{name:'a.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4 x')});
  await page.check('#printApproval');
  assert.equal(await page.$eval('#printSend',e=>e.disabled),false);
  await page.tap('#printSend');
  assert.equal(office.length,0,'first tap only asks to confirm');
  await page.tap('#printSend');
  await page.waitForFunction(()=>/انرسل أمر طباعة/.test(document.getElementById('feedback').textContent));
  assert.ok(office.length>=2&&office.every(o=>o.pin===null&&o.csrf==='tok'),'session + csrf, no PIN');
  assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});
