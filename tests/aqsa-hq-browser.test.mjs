// التطبيق الموحّد بمتصفح Chromium حقيقي على الوسيط المولّد (scripts/aqsa-one-dev.mjs، بيانات تجريبية).
// الصوت محاكاة معلنة (SpeechRecognition/speechSynthesis)؛ ماكو مايك حقيقي ولا لابتوب حقيقي (لابتوب وهمي موقّع).
// تشغيل: npm run build && AQSA_PLAYWRIGHT=<playwright-core> AQSA_CHROMIUM=<chrome> node --test tests/aqsa-hq-browser.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {startUnifiedPreview} from '../scripts/aqsa-one-dev.mjs';
const PW=process.env.AQSA_PLAYWRIGHT,CHROME=process.env.AQSA_CHROMIUM,SHOTS=process.env.AQSA_SHOTS||'';
const skip=!PW||!CHROME?'set AQSA_PLAYWRIGHT and AQSA_CHROMIUM to run the browser check':false;
const SIMULATED_SPEECH=`(()=>{const S=window.__speech={spoken:[],cancelled:0};
 class R{constructor(){S.last=this}start(){}abort(){this.aborted=true}stop(){}}
 window.SpeechRecognition=R;window.webkitSpeechRecognition=R;
 window.__say=t=>{const r=S.last;r.onresult&&r.onresult({resultIndex:0,results:[Object.assign([{transcript:t}],{isFinal:true})]});r.onend&&r.onend();};
 Object.defineProperty(window,'speechSynthesis',{value:{speak(u){S.spoken.push(u.text);setTimeout(()=>u.onend&&u.onend(),20)},cancel(){S.cancelled++},getVoices(){return [{lang:'ar-IQ'}]}}});
 window.SpeechSynthesisUtterance=class{constructor(t){this.text=t}};})();`;
async function open(preview,pin,{viewport={width:1366,height:820},clock=false}={}){
 const require=createRequire(join(PW,'package.json'));const {chromium}=require('playwright-core');
 const browser=await chromium.launch({executablePath:CHROME});const context=await browser.newContext({viewport,locale:'ar-IQ'});
 await context.addInitScript(SIMULATED_SPEECH);const page=await context.newPage();if(clock)await page.clock.install();
 const urls=[],errors=[];page.on('request',r=>urls.push(r.url()));page.on('pageerror',e=>errors.push(String(e)));
 await page.goto(preview.origin+'/hq');await page.fill('#pin',pin);await page.click('#login-btn');
 await page.waitForSelector('#app:not([hidden])');
 const shot=async n=>{if(SHOTS){mkdirSync(SHOTS,{recursive:true});await page.screenshot({path:join(SHOTS,n+'.png')});}};
 return {browser,context,page,urls,errors,shot};
}
const frameOf=async page=>{const h=await page.waitForSelector('#suhail-slot iframe');const f=await h.contentFrame();await f.waitForFunction(()=>Number(document.getElementById('tenderCount')?.textContent)>0);return f;};
async function say(f,text){
 const response=f.page().waitForResponse(r=>r.url().endsWith('/assistant/turn'));
 await f.click('#micButton');await f.evaluate(t=>window.__say(t),text);
 const r=await response;assert.equal(r.status(),200);const reply=await r.json();
 await f.waitForFunction(()=>!document.getElementById('sendButton').disabled);return reply;
}
test('director: Hussein lands on Suhail over the slow tender display, no menus, no 3D',{skip},async t=>{
 const p=await startUnifiedPreview({port:0});const b=await open(p,'DEV-MANAGER');t.after(async()=>{await b.browser.close();await p.close();});
 const {page}=b;
 assert.equal(await page.evaluate(()=>document.body.classList.contains('director-mode')),true);
 assert.equal(await page.isVisible('#director-bar'),true);assert.equal(await page.isVisible('#sidebar'),false);
 const f=await frameOf(page);
 assert.match(await f.evaluate(()=>location.search),/director=1/);
 assert.equal(await f.evaluate(()=>document.documentElement.classList.contains('director')),true);
 assert.equal(await f.evaluate(()=>document.documentElement.classList.contains('embedded')),true);
 assert.equal(await f.isVisible('#logoutButton'),false,'parent owns embedded logout');
 assert.equal(await f.getAttribute('#authLogin','href'),'/hq');assert.equal(await f.getAttribute('#authLogin','target'),'_top');
 assert.equal(await f.isVisible('#tendersScreen'),true);assert.equal(await f.isVisible('.primary-nav'),false);
 assert.equal(await f.isVisible('#micButton'),true,'Suhail stays available over the tenders');
 assert.match(await f.textContent('#featuredTitle'),/تجريبي/);
 await b.shot('director-idle');
 // speaking: tenders fade, Suhail becomes the focus
 const listed=await say(f,'دور مناقصات كركوك');
 assert.equal(await f.isVisible('#assistantScreen'),true);assert.equal(await f.isVisible('#tendersScreen'),false);
 assert.equal(listed.data.kind,'tender_list');assert.ok(listed.data.items.length>0);
 const spoken=await f.evaluate(()=>window.__speech.spoken);assert.ok(spoken.length>0,'reply queued for browser voice (simulated)');
 assert.ok(spoken.at(-1).startsWith(listed.speech_text.split(/\s+[0-9٠-٩]/)[0]),'spoken reply keeps the server text; small counts may be pronounced as words');
 await say(f,'الأولى');await say(f,'حلللي هاي المناقصة');
 assert.equal(await f.getAttribute('#insight','data-kind'),'analyze_tender');await b.shot('director-talking');
 const refused=await say(f,'نعم موافق');assert.equal(refused.job,null);assert.match(refused.speech_text,/للمدير بس|موافقة/);
 assert.ok(!b.urls.some(u=>/three|office3d/.test(u)),'heavy 3D never loaded for the director');
 assert.equal(await page.evaluate(async()=>(await fetch('/api/aqsa/v1/approvals/x/decision',{method:'POST',body:'{}'})).status),403,'no web approval path');
 // decisions stay one tap away
 await page.click('#director-bar [data-nav=decisions]');assert.equal(await page.isVisible('#page-decisions'),true);
 await page.click('#director-bar [data-nav=suhail]');
 await page.click('#director-logout');await page.waitForSelector('#login:not([hidden])');
 assert.equal(await page.evaluate(async()=>(await fetch('/api/aqsa/v1/tenders')).status),401,'logout ends the Suhail session too');
 assert.deepEqual(b.errors,[]);
});
test('director: after the conversation the screen returns to the tenders by itself',{skip},async t=>{
 // The fake clock does not reach into iframes, so this checks the same Suhail module opened directly in director mode.
 const p=await startUnifiedPreview({port:0});
 const require=createRequire(join(PW,'package.json'));const {chromium}=require('playwright-core');
 const browser=await chromium.launch({executablePath:CHROME});const context=await browser.newContext();await context.addInitScript(SIMULATED_SPEECH);
 const page=await context.newPage();t.after(async()=>{await browser.close();await p.close();});
 await page.goto(p.origin+'/aqsa-live/login.html');await page.fill('#pin','DEV-MANAGER');await page.click('button[type=submit]');await page.waitForURL(url=>!url.pathname.includes('login'));
 await page.clock.install();await page.goto(p.origin+'/aqsa-live/?director=1');
 await page.waitForFunction(()=>document.getElementById('tenderCount').textContent!=='—');
 await page.click('#micButton');await page.evaluate(()=>window.__say('شلونك'));
 await page.waitForFunction(()=>document.getElementById('reply').textContent.length>3&&!document.getElementById('sendButton').disabled);
 assert.equal(await page.isVisible('#assistantScreen'),true);
 await page.clock.fastForward('01:25');
 await page.waitForFunction(()=>!document.getElementById('tendersScreen').hidden);
});
test('Harith: one app — Suhail page, real laptop job cycle (mock device), offline laptop, optional 3D office',{skip},async t=>{
 const p=await startUnifiedPreview({port:0});const b=await open(p,'DEV-OWNER');t.after(async()=>{await b.browser.close();await p.close();});
 const {page}=b;
 assert.equal(await page.evaluate(()=>document.body.classList.contains('director-mode')),false);
 assert.equal(await page.isVisible('#sidebar'),true);
 await page.click('#sidebar [data-page=suhail]');const f=await frameOf(page);
 assert.doesNotMatch(await f.evaluate(()=>location.search),/director/);
 await say(f,'تقرير حالة اللابتوب');

 await f.waitForFunction(()=>/حالة اللابتوب/.test(document.getElementById('resultBody').textContent),null,{timeout:20000});
 assert.match(await f.textContent('#resultBody'),/لابتوب تجريبي/);
 assert.equal(await f.isVisible('#workScreen'),true,'completed job stays visible');
 assert.equal(await f.isVisible('#notice'),true);assert.match(await f.textContent('#notice'),/خلصت/);
 await b.shot('owner-suhail-job');
 // «/» صار سُهيل 2 (PR #10)؛ الواجهة اللي تقبل embed/director هي /aqsa-live/ (نفسها اللي ينفتح بالإطار)
 const direct=await b.context.newPage();await direct.goto(p.origin+'/aqsa-live/?embed=1&director=1');
 await direct.waitForFunction(()=>Number(document.getElementById('tenderCount')?.textContent)>0);
 assert.equal(await direct.evaluate(()=>document.documentElement.classList.contains('embedded')),false,'top-level query cannot hide standalone controls');
 assert.equal(await direct.evaluate(()=>document.documentElement.classList.contains('director')),false,'query cannot change owner session role');
 assert.equal(await direct.isVisible('#logoutButton'),true);await direct.close();
 // the other app sections are still there
 for(const pg of ['tenders','decisions','devices','print','documents'])assert.equal(await page.locator(`#sidebar [data-page=${pg}]`).count(),1,pg);
 await page.click('#sidebar [data-page=office]');
 await page.waitForTimeout(800);
 assert.ok(b.urls.some(u=>/three(\.min)?\.js|office3d\.js/.test(u)),'3D office loads only when opened');
});
test('laptop off: the job is shown as waiting/offline, never as done',{skip},async t=>{
 const p=await startUnifiedPreview({port:0,laptop:false});await p.kv.put('seen','0');
 const b=await open(p,'DEV-OWNER');t.after(async()=>{await b.browser.close();await p.close();});
 await b.page.click('#sidebar [data-page=suhail]');const f=await frameOf(b.page);
 await say(f,'تقرير حالة اللابتوب');
 await f.waitForFunction(()=>/غير متصل|بانتظار/.test(document.getElementById('jobState').textContent+document.getElementById('progressLabel').textContent),null,{timeout:20000});
 assert.doesNotMatch(await f.textContent('#jobState'),/مكتملة/);
});
