// Real Chromium + HTTP + executor + CORE. All tender data is labelled synthetic.
// Recognition and synthesis are simulated: this does not prove microphone, STT or audible TTS quality.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {startDevelopmentServer} from '../scripts/aqsa-live-dev.mjs';
const PW=process.env.AQSA_PLAYWRIGHT,CHROME=process.env.AQSA_CHROMIUM;
const SHOTS=process.env.AQSA_SHOTS||'';
async function shot(page,name){if(SHOTS){mkdirSync(SHOTS,{recursive:true});await page.screenshot({path:join(SHOTS,name+'.png'),fullPage:true});}}
const skip=!PW||!CHROME?'set AQSA_PLAYWRIGHT and AQSA_CHROMIUM':false;
function fixture(){const f=JSON.parse(readFileSync(new URL('../bot/aqsa-core/fixtures/synthetic-data.json',import.meta.url)));const seed=f.tenders[0];
 f.tenders=[...['ONE','TWO','THREE'].map((n,i)=>({...structuredClone(seed),id:`SYNTHETIC-${n}`,title:`SYNTHETIC ONLY ${i+1} - تجهيز معدات كهربائية`,deadline:`2027-0${i+2}-01`})),
 {...structuredClone(seed),id:'SYNTHETIC-CIVIL',title:'SYNTHETIC ONLY - إنشاء مدرسة',sector:'construction'},
 {...structuredClone(seed),id:'SYNTHETIC-BAGHDAD',title:'SYNTHETIC ONLY - كهرباء بغداد',governorate:'Baghdad'}];return f;}
const speech=`(()=>{window.__speech={instances:[],spoken:[]};class Recognition{constructor(){window.__speech.last=this;}start(){}abort(){}stop(){}}window.SpeechRecognition=Recognition;
window.__say=text=>{const r=window.__speech.last;r.onresult({resultIndex:0,results:[Object.assign([{transcript:text}],{isFinal:true})]});r.onend?.();};
Object.defineProperty(window,'speechSynthesis',{value:{getVoices(){return [{lang:'ar-IQ',name:'synthetic'}]},speak(u){window.__speech.spoken.push(u.text);u.onstart?.();setTimeout(()=>u.onend?.(),0);},cancel(){},addEventListener(){},removeEventListener(){}}});window.SpeechSynthesisUtterance=class{constructor(text){this.text=text;}};})();`;
async function open(t,{pin='DEV-ONLY',viewport={width:1280,height:850}}={}){
 const server=await startDevelopmentServer({port:0,mockLaptop:false,fixtureData:fixture()});
 const {chromium}=createRequire(join(PW,'package.json'))('playwright-core');const browser=await chromium.launch({executablePath:CHROME});
 t.after(async()=>{await browser.close();await server.close();});const page=await browser.newPage({locale:'ar-IQ',viewport});await page.addInitScript(speech);
 const errors=[],turns=[];page.on('pageerror',e=>errors.push(String(e)));page.on('request',r=>{if(r.url().endsWith('/assistant/turn'))turns.push(JSON.parse(r.postData()));});
 await page.goto(server.origin+'/aqsa-live/login.html');await page.fill('#pin',pin);await page.click('button[type=submit]');await page.waitForURL(url=>!url.pathname.includes('login'));
 await page.waitForFunction(()=>document.getElementById('tenderCount')?.textContent==='05');
 const send=async(text,voice=false)=>{const response=page.waitForResponse(r=>r.url().endsWith('/assistant/turn'));
  if(voice){await page.click('#micButton');await page.evaluate(text=>window.__say(text),text);}else{await page.fill('#messageInput',text);await page.click('#sendButton');}
  const r=await response;assert.equal(r.status(),200);const reply=await r.json();await page.waitForFunction(()=>!document.getElementById('sendButton').disabled);return reply;};
 return {page,server,send,errors,turns};
}
async function ordered(page){return page.locator('#activeResults button[data-tender-id]').evaluateAll(nodes=>nodes.map(n=>({id:n.dataset.tenderId,title:n.textContent})));}
for(const voice of [false,true])test(`AQSA ONE browser: ${voice?'simulated mic':'typed'} exact sequence renders second tender and analysis`,{skip},async t=>{
 const b=await open(t);const {page}=b;
 assert.equal(await page.getAttribute('#app','data-mode'),'idle');
 const list=await b.send('جيبلي مناقصات الكهرباء بكركوك',voice);const expected=list.data.items;assert.equal(expected.length,3);
 assert.equal(await page.getAttribute('#app','data-mode'),'active');
 const dates=await page.locator('#activeResults .result-deadline').allTextContents();assert.equal(dates.length,3);assert.ok(dates.every(x=>/[0-9٠-٩]/.test(x)));
 const visible=await ordered(page);assert.deepEqual(visible.map(x=>x.id),expected.map(x=>x.id));for(let i=0;i<3;i++)assert.ok(visible[i].title.includes(expected[i].title));
 assert.ok(!visible.some(x=>/CIVIL|BAGHDAD/.test(x.id)));await shot(page,voice?'simulated-mic-results':'typed-results');const second=expected[1];
 const details=await b.send('افتح الثانية',voice);assert.equal(details.data.tender_id,second.id);
 assert.equal(await page.getAttribute('#insight','data-tender-id'),second.id);assert.equal(await page.getAttribute('#insight','data-kind'),'get_tender_details');
 assert.ok((await page.textContent('#insight')).includes(second.title));assert.ok((await page.textContent('#selectedTenderId')).includes(second.id));
 await shot(page,voice?'simulated-mic-second-detail':'typed-second-detail');
 const analysis=await b.send('حللها',voice);assert.equal(analysis.data.tender_id,second.id);
 assert.equal(await page.getAttribute('#insight','data-kind'),'analyze_tender');assert.equal(await page.getAttribute('#insight','data-tender-id'),second.id);
 assert.ok((await page.textContent('#insight')).includes(second.title));assert.match(await page.textContent('#insight'),/أولي|دراسة|ناقص/);
 await shot(page,voice?'simulated-mic-second-analysis':'typed-second-analysis');
 const idle=await b.send('ارجع للمناقصات',voice);assert.deepEqual(idle.actions,[{type:'return_to_idle'}]);assert.equal(await page.isVisible('#activeResultsPanel'),false);assert.equal(await page.isVisible('#tendersScreen'),true);assert.equal(await page.getAttribute('#app','data-mode'),'idle');
 assert.deepEqual(b.turns.map(x=>x.text),['جيبلي مناقصات الكهرباء بكركوك','افتح الثانية','حللها','ارجع للمناقصات']);assert.deepEqual(b.errors,[]);assert.equal(b.server.store.jobs.size,0);
});
test('AQSA ONE browser: refresh and visibility preserve active order; click synchronizes analysis', {skip},async t=>{
 const b=await open(t);const {page}=b;await b.send('جيبلي مناقصات الكهرباء بكركوك');const before=await ordered(page);
 await page.route('**/api/aqsa/v1/tenders',async route=>{const response=await route.fetch();const data=await response.json();data.items.reverse();await route.fulfill({response,json:data});});
 const refreshed=page.waitForResponse(r=>r.url().endsWith('/tenders'));await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));await refreshed;assert.deepEqual(await ordered(page),before);
 await page.click('#refreshTenders');await page.waitForLoadState('networkidle');assert.deepEqual(await ordered(page),before);
 const reply=page.waitForResponse(r=>r.url().endsWith('/assistant/turn'));await page.locator('#activeResults button[data-tender-id]').nth(1).click();assert.equal((await (await reply).json()).data.tender_id,before[1].id);
 await page.waitForFunction(()=>!document.getElementById('sendButton').disabled);assert.equal((await b.send('حللها')).data.tender_id,before[1].id);assert.deepEqual(b.errors,[]);
});
test('AQSA ONE browser: forged display instructions are rejected and voice approval creates no jobs',{skip},async t=>{
 const b=await open(t);await b.send('جيبلي مناقصات الكهرباء بكركوك');const conversation=b.turns[0].conversation_id;
 await b.page.route('**/assistant/turn',async route=>{const response=await route.fetch();const data=await response.json();data.actions=[{type:'print_document',tender_id:'SYNTHETIC-ONE'}];await route.fulfill({response,json:data});});
 await b.send('افتح الثانية');assert.equal((await ordered(b.page)).length,0);assert.equal(await b.page.isVisible('#insight'),false);assert.equal(b.server.store.jobs.size,0);
 await b.page.unroute('**/assistant/turn');assert.equal((await b.send('افتح الثانية')).status,'clarification');assert.notEqual(b.turns.at(-1).conversation_id,conversation);for(const text of ['نعم موافق','ندخل المناقصة']){const r=await b.send(text,true);assert.equal(r.job,null);}assert.equal(b.server.store.jobs.size,0);assert.equal(b.server.store.approvals.size,0);assert.deepEqual(b.errors,[]);
});

test('AQSA ONE browser: authenticated unsafe action is refused and director remains read-only',{skip},async t=>{
 const b=await open(t,{pin:'DEV-DIRECTOR'});await b.send('جيبلي مناقصات الكهرباء بكركوك');
 const first=(await ordered(b.page))[0];
 const response=await b.page.evaluate(async({conversation,id})=>{const session=await (await fetch('/api/aqsa/v1/session')).json();
 const r=await fetch('/api/aqsa/v1/assistant/turn',{method:'POST',headers:{'content-type':'application/json','x-aqsa-csrf':session.csrf_token},body:JSON.stringify({request_id:crypto.randomUUID(),conversation_id:conversation,text:'افتح المناقصة المحددة',client:'aqsa-live',action:{type:'print_document',tender_id:id}})});return {status:r.status,body:await r.json()};},{conversation:b.turns[0].conversation_id,id:first.id});
 assert.ok(response.status===400||response.status===403||['error','clarification'].includes(response.body.status));assert.equal(response.body.job??null,null);
 const device=await b.send('تقرير حالة اللابتوب');assert.equal(device.job,null);assert.match(device.speech_text,/لحارث بس/);
 for(const text of ['نعم موافق','ندخل المناقصة'])assert.equal((await b.send(text,true)).job,null);
 assert.equal(b.server.store.jobs.size,0);assert.equal(b.server.store.approvals.size,0);assert.deepEqual(b.errors,[]);
});
test('AQSA ONE browser: new simulated recognition supersedes a delayed prior response',{skip},async t=>{
 const b=await open(t);let held,release,finished;const intercepted=new Promise(r=>held=r),gate=new Promise(r=>release=r),released=new Promise(r=>finished=r);t.after(()=>release());let first=true;
 await b.page.route('**/assistant/turn',async route=>{
  if(!first){await route.continue();return;}first=false;const response=await route.fetch();held();await gate;
  try{await route.fulfill({response});}catch{/* Browser already aborted this old request. */}finally{finished();}
 });
 await b.page.fill('#messageInput','جيبلي مناقصات الكهرباء بكركوك');await b.page.click('#sendButton');await intercepted;
 const newest=await b.send('جيبلي مناقصات بغداد',true);assert.equal(newest.data.items.length,1);assert.equal(newest.data.items[0].id,'SYNTHETIC-BAGHDAD');
 release();await released;await b.page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
 assert.deepEqual((await ordered(b.page)).map(x=>x.id),['SYNTHETIC-BAGHDAD']);assert.equal(await b.page.textContent('#transcript'),'جيبلي مناقصات بغداد');assert.deepEqual(b.errors,[]);
});

test('AQSA ONE browser: desktop and phone fit viewport through results and detail',{skip},async t=>{
 for(const viewport of [{width:1280,height:850},{width:390,height:844}]){
  const b=await open(t,{viewport});
  for(const text of [null,'جيبلي مناقصات الكهرباء بكركوك','افتح الثانية','حللها']){
   if(text)await b.send(text);
   // RTL overflow:hidden previously let focus scrolling move the entire app 250px toward its decorative glow.
   for(let attempt=0;attempt<3;attempt++){
    const offsets=await b.page.evaluate(()=>{const app=document.getElementById('app');app.scrollLeft=-250;const input=document.getElementById('messageInput');input.focus();input.scrollIntoView({block:'nearest',inline:'nearest'});return {app:app.scrollLeft,document:document.documentElement.scrollLeft,body:document.body.scrollLeft};});
    assert.deepEqual(offsets,{app:0,document:0,body:0},`${viewport.width}px ${text||'idle'} focus must not displace app`);
   }
   const size=await b.page.evaluate(()=>({scroll:document.documentElement.scrollWidth,width:innerWidth,body:document.body.scrollWidth}));
   assert.ok(size.scroll<=size.width+1&&size.body<=size.width+1,`${viewport.width}px ${text||'idle'} overflows: ${JSON.stringify(size)}`);
   for(const selector of ['#assistantScreen','#voiceStage','#messageInput','#activeResults','#assistantScreen h1','#micButton']){
    const element=b.page.locator(selector);if(!await element.isVisible())continue;const box=await element.boundingBox();
    assert.ok(box&&box.x>=-1&&box.x+box.width<=viewport.width+1,`${viewport.width}px ${text||'idle'} clipped ${selector}: ${JSON.stringify(box)}`);
   }
  }
  await shot(b.page,viewport.width===390?'phone-second-analysis':'desktop-second-analysis');
  t.diagnostic(JSON.stringify(await b.page.evaluate(()=>{const p=performance.getEntriesByType('navigation')[0];return {viewport:innerWidth,domContentLoadedMs:Math.round(p.domContentLoadedEventEnd),loadedResourceCount:performance.getEntriesByType('resource').length,domElements:document.querySelectorAll('*').length};})));
 }
});
test('AQSA ONE browser: abandoning a committed but unseen search resets ordinal context',{skip},async t=>{
 const b=await open(t);await b.send('جيبلي مناقصات الكهرباء بكركوك');const oldConversation=b.turns[0].conversation_id;let intercepted,release,done;
 const held=new Promise(r=>intercepted=r),gate=new Promise(r=>release=r),released=new Promise(r=>done=r);t.after(()=>release());let first=true;
 await b.page.route('**/assistant/turn',async route=>{if(!first){await route.continue();return;}first=false;
  const response=await route.fetch();intercepted();await gate;try{await route.fulfill({response});}catch{}finally{done();}
 });
 await b.page.fill('#messageInput','اعرض المناقصات');await b.page.click('#sendButton');await held;
 const result=await b.send('افتح الثانية',true);assert.equal(result.status,'clarification');assert.equal(result.job,null);
 assert.notEqual(b.turns.at(-1).conversation_id,oldConversation);assert.equal((await ordered(b.page)).length,0);assert.equal(await b.page.isVisible('#insight'),false);
 release();await released;await b.page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
 assert.equal((await ordered(b.page)).length,0);assert.equal(b.server.store.jobs.size,0);assert.deepEqual(b.errors,[]);
});

test('AQSA ONE browser: committed search with lost response clears context and retains running job',{skip},async t=>{
 const b=await open(t);const queued=await b.send('افحص اتصال اللابتوب');const jobId=queued.job.job_id;
 const now=Math.floor(Date.now()/1000);const claimed=await b.server.store.claim('SYNTHETIC-DEVICE',now,['mock_noop']);await b.server.store.ack(claimed.jobId,'SYNTHETIC-DEVICE',claimed.leaseToken,now);
 await b.send('جيبلي مناقصات الكهرباء بكركوك');const conversation=b.turns.at(-1).conversation_id;
 await b.page.route('**/assistant/turn',async route=>{await route.fetch();await route.abort('failed');});
 await b.page.fill('#messageInput','اعرض المناقصات');await b.page.click('#sendButton');
 await b.page.waitForFunction(()=>!document.getElementById('sendButton').disabled&&document.getElementById('reply').textContent.includes('تعذر'));
 assert.equal((await ordered(b.page)).length,0);assert.equal(await b.page.isVisible('#insight'),false);
 await b.page.unroute('**/assistant/turn');const ordinal=await b.send('افتح الثانية');assert.equal(ordinal.status,'clarification');assert.notEqual(b.turns.at(-1).conversation_id,conversation);
 assert.equal(await b.page.textContent('#jobId'),jobId);assert.equal((await b.server.store.readJob(jobId)).state,'running');assert.equal(b.server.store.jobs.size,1);assert.deepEqual(b.errors,[]);
});
