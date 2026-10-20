// Real Chromium against the local development server (synthetic CORE data, signed mock laptop).
// SpeechRecognition and speechSynthesis are SIMULATED here (no microphone, no real STT/TTS): the test drives
// the page's own handlers to check Iraqi text flow, cancel, interruption, mic-permission denial and offline.
// Run: npm run build && AQSA_PLAYWRIGHT=<dir with playwright-core> AQSA_CHROMIUM=<chrome path> node --test tests/aqsa-live-browser.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {startDevelopmentServer} from '../scripts/aqsa-live-dev.mjs';
const PW=process.env.AQSA_PLAYWRIGHT,CHROME=process.env.AQSA_CHROMIUM;
const skip=!PW||!CHROME?'set AQSA_PLAYWRIGHT and AQSA_CHROMIUM to run the browser check':false;
const SHOTS=process.env.AQSA_SHOTS||'';
const SIMULATED_SPEECH=`(()=>{
 const S=window.__speech={instances:[],spoken:[],cancelled:0};
 class SimulatedRecognition{constructor(){S.instances.push(this);S.last=this;}start(){this.started=true;}abort(){this.aborted=true;}stop(){}}
 window.SpeechRecognition=SimulatedRecognition;window.webkitSpeechRecognition=SimulatedRecognition;
 window.__say=t=>{const r=S.last;r.onresult&&r.onresult({resultIndex:0,results:[Object.assign([{transcript:t}],{isFinal:true})]});r.onend&&r.onend();};
 window.__fail=c=>{const r=S.last;r.onerror&&r.onerror({error:c});};
 Object.defineProperty(window,'speechSynthesis',{value:{speak(u){S.spoken.push(u.text);S.utter=u;},cancel(){S.cancelled++;},getVoices(){return [{lang:'ar-IQ',name:'simulated'}];}}});
 window.SpeechSynthesisUtterance=class{constructor(t){this.text=t;}};
})();`;
async function open(server,{clock=false,viewport={width:1366,height:850},light=false}={}){
 const require=createRequire(join(PW,'package.json'));const {chromium}=require('playwright-core');
 const browser=await chromium.launch({executablePath:CHROME});
 const context=await browser.newContext({viewport,locale:'ar-IQ'});
 const page=await context.newPage();await page.addInitScript(SIMULATED_SPEECH);
 if(clock)await page.clock.install();
 const errors=[];page.on('pageerror',e=>errors.push(String(e)));
 const turns=[];page.on('request',r=>{if(r.url().endsWith('/assistant/turn'))turns.push(r.postData());});
 await page.goto(server.origin+'/aqsa-live/login.html');
 await page.fill('#pin','DEV-ONLY');await page.click('button[type=submit]');
 await page.waitForURL(/\/aqsa-live\/$/);
 if(light)await page.goto(server.origin+'/aqsa-live/?light=1');
 await page.waitForFunction(()=>document.getElementById('tenderCount').textContent!=='00'&&document.getElementById('tenderCount').textContent!=='—');
 const say=async text=>{await page.click('[data-screen=assistant]');await page.fill('#messageInput',text);await page.click('#sendButton');
  await page.waitForFunction(()=>!document.getElementById('sendButton').disabled&&document.getElementById('reply').textContent!=='بانتظار رد الخادم…');};
 const shot=async name=>{if(SHOTS){mkdirSync(SHOTS,{recursive:true});await page.screenshot({path:join(SHOTS,name+'.png'),fullPage:true});}};
 return {browser,context,page,errors,turns,say,shot};
}
const text=(page,id)=>page.textContent('#'+id);
test('browser: typed Iraqi commands show results, gaps and the decision rule',{skip},async t=>{
 const server=await startDevelopmentServer({port:0,mockLaptop:true});const b=await open(server);
 t.after(async()=>{await b.browser.close();await server.close();});
 await b.say('دور مناقصات كركوك');assert.match(await text(b.page,'reply'),/لكيت/);
 await b.say('الأولى');assert.match(await text(b.page,'reply'),/اخترت/);
 await b.say('حلللي هاي المناقصة');assert.equal(await b.page.isVisible('#insight'),true);
 assert.match(await text(b.page,'insightTitle'),/قراءة أولية/);assert.match(await text(b.page,'insightLists'),/قائمة الدراسة/);
 await b.shot('analysis-desktop');
 await b.say('احسب الكلفة');assert.match(await text(b.page,'insightTitle'),/كلفة/);
 await b.say('جهزلي كتاب تخويل');assert.match(await text(b.page,'insightTitle'),/ما انسوى ملف/);
 await b.say('نعم موافق');assert.match(await text(b.page,'insightTitle'),/للمدير بس/);
 await b.say('جهز حزمة مناقصة');assert.match(await text(b.page,'insightTitle'),/موقوف/);
 assert.deepEqual(b.errors,[]);
});
test('browser: simulated voice turn → mock laptop job → confirmed result; cancel, interrupt, mic denied',{skip},async t=>{
 const server=await startDevelopmentServer({port:0,mockLaptop:true});const b=await open(server);
 t.after(async()=>{await b.browser.close();await server.close();});
 const {page}=b;await page.click('[data-screen=assistant]');
 await page.click('#micButton');await page.evaluate(()=>window.__say('افحص اتصال اللابتوب'));
 await page.waitForFunction(()=>/سجلت المهمة/.test(document.getElementById('reply').textContent));
 await page.click('[data-screen=work]');
 await page.waitForFunction(()=>/مكتملة/.test(document.getElementById('jobState').textContent),null,{timeout:20000});
 assert.match(await text(page,'resultBody'),/MOCK_NOOP_ONLY|بدون محتوى/);
 await b.shot('job-completed');
 // cancel while listening: recognition aborted, nothing sent
 const before=b.turns.length;await page.click('[data-screen=assistant]');await page.click('#micButton');await page.click('#cancelButton');
 assert.equal(await page.evaluate(()=>window.__speech.last.aborted),true);assert.equal(b.turns.length,before);
 assert.match(await text(page,'voiceHelp'),/تم إيقاف/);
 // interrupt: pressing the mic while the reply is spoken stops the speech
 await b.say('شلونك');const cancels=await page.evaluate(()=>window.__speech.cancelled);
 await page.click('#micButton');assert.ok(await page.evaluate(c=>window.__speech.cancelled>c,cancels));await page.click('#cancelButton');
 // microphone permission denied
 await page.click('#micButton');await page.evaluate(()=>window.__fail('not-allowed'));
 assert.match(await text(page,'voiceHelp'),/إذن المايك مرفوض/);
 assert.deepEqual(b.errors,[]);
});
test('browser: offline shows an error, logout locks and the server session is gone',{skip},async t=>{
 const server=await startDevelopmentServer({port:0,mockLaptop:false});const b=await open(server);
 t.after(async()=>{await b.browser.close();await server.close();});
 const {page,context}=b;
 await context.setOffline(true);await b.say('دور مناقصات كركوك');
 assert.match(await text(page,'reply'),/تعذر/);assert.match(await text(page,'connectivityText'),/بدون إنترنت|تعذر/);
 await context.setOffline(false);
 await b.say('دور مناقصات كركوك');assert.match(await text(page,'reply'),/لكيت/);
 await page.waitForSelector('#logoutButton:not(.hidden)');await page.click('#logoutButton');
 assert.equal(await page.isVisible('#authOverlay'),true);assert.equal(await text(page,'transcript'),'');assert.equal(await page.isVisible('#insight'),false);
 await page.waitForTimeout(300);
 assert.equal(await page.evaluate(async()=>(await fetch('/api/aqsa/v1/tenders')).status),401);
});
test('browser: screen locks itself at session expiry even with the network down; ?light=1 and phone width',{skip},async t=>{
 const server=await startDevelopmentServer({port:0,mockLaptop:false});const b=await open(server,{clock:true,viewport:{width:390,height:844},light:true});
 t.after(async()=>{await b.browser.close();await server.close();});
 const {page,context}=b;
 assert.equal(await page.evaluate(()=>document.documentElement.classList.contains('lightweight')),true);
 assert.equal(await page.evaluate(()=>getComputedStyle(document.querySelector('.ticker-track')).animationName),'none');
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),'no horizontal scroll at phone width');
 await b.say('دور مناقصات كركوك');await page.waitForSelector('#logoutButton:not(.hidden)');await b.shot('phone-light');
 await context.setOffline(true);
 await page.clock.fastForward('16:00');
 await page.waitForSelector('#authOverlay:not(.hidden)');
 assert.equal(await text(page,'transcript'),'');assert.equal(await text(page,'tenderCount'),'00');
});
