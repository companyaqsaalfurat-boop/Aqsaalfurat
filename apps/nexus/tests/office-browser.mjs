// Real live office HTML + real NEXUS worker/UI. Only external service data is mocked.
import {createServer} from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,mkdirSync} from 'node:fs';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import worker from '../cloud/worker.mjs';
const require=createRequire(import.meta.url),{chromium}=require(require.resolve('playwright',{paths:[process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES]}));
const original=readFileSync(new URL('./fixtures/office-live.html',import.meta.url),'utf8');
const db=new DatabaseSync(':memory:');db.exec(readFileSync(new URL('../cloud/schema.sql',import.meta.url),'utf8'));
const DB={prepare(sql){let args=[];return {bind(...a){args=a;return this},async first(){return db.prepare(sql).get(...args)||null},async all(){return {results:db.prepare(sql).all(...args)}},async run(){const a=db.prepare(sql).run(...args);return {meta:{last_row_id:Number(a.lastInsertRowid),changes:Number(a.changes)}}}}},async batch(a){return Promise.all(a.map(x=>x.run()))}};
const env={DB,SESSION_SECRET:'isolated-ui-test-'.repeat(4),LEGACY:{async fetch(r){const u=new URL(r.url);if(u.pathname==='/office'||u.pathname==='/office/')return new Response(original,{headers:{'Content-Type':'text/html; charset=utf-8'}});if(r.headers.get('X-Office-Pin')!=='ui-test-pin')return new Response('no',{status:403});return Response.json(u.pathname==='/office/api'?{ok:true,role:'owner',seen:Date.now(),now:Date.now(),queued:0,feed:[],data:true,kv:true}:u.searchParams.get('what')==='itp'?{ok:true,at:Date.now(),open:1,items:[{id:1,title:'فرصة اختبار حقيقية المصدر المحلي',number:'UI-1',entity:'مصدر اختبار',gov:'كركوك',close:'2026-12-01 12:00'}]}:{ok:true,at:Date.now(),items:[]})}}};
const server=createServer(async(req,res)=>{try{const chunks=[];for await(const c of req)chunks.push(c);const headers=new Headers(req.headers);if(headers.get('origin'))headers.set('origin','https://nexus.test');const r=new Request('https://nexus.test'+req.url,{method:req.method,headers,...(!['GET','HEAD'].includes(req.method)?{body:Buffer.concat(chunks)}:{})});const out=req.url==='/office?baseline'?new Response(original,{headers:{'Content-Type':'text/html'}}):await worker.fetch(r,env);res.writeHead(out.status,Object.fromEntries([...out.headers].map(([k,v])=>[k,k==='set-cookie'?v.replace('; Secure',''):v])));res.end(Buffer.from(await out.arrayBuffer()))}catch(e){res.writeHead(500);res.end(String(e))}});
await new Promise(r=>server.listen(8793,'127.0.0.1',r));
const browser=await chromium.launch({headless:true,executablePath:process.env.AQSA_CHROMIUM_PATH||'/tmp/aqsa-browser/chromium',args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});mkdirSync('cloud/qa',{recursive:true});
const cdnFiles={'https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js':'build/three.min.js','https://cdn.jsdelivr.net/npm/three@0.128.0/examples/js/controls/OrbitControls.js':'examples/js/controls/OrbitControls.js','https://cdn.jsdelivr.net/npm/three@0.128.0/examples/js/environments/RoomEnvironment.js':'examples/js/environments/RoomEnvironment.js','https://cdn.jsdelivr.net/npm/three@0.128.0/examples/js/geometries/RoundedBoxGeometry.js':'examples/js/geometries/RoundedBoxGeometry.js'};
try{
 for(const mobile of [false,true]){
  const context=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1440,height:1000},reducedMotion:'reduce',...(mobile?{isMobile:true,hasTouch:true}:{})});const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await context.route('https://**/*',route=>{const p=cdnFiles[route.request().url()];return p?route.fulfill({contentType:'application/javascript',body:readFileSync('/tmp/aqsa-browser/node_modules/three/'+p,'utf8')+(p==='build/three.min.js'?`;{const Original=THREE.WebGLRenderer;THREE.WebGLRenderer=new Proxy(Original,{construct(C,args){const renderer=new C(...args),render=renderer.render;renderer.render=function(scene,camera){window.qaCamera={position:camera.position.toArray(),rotation:camera.quaternion.toArray()};return render.apply(this,arguments)};return renderer}})}`:'')}):route.abort()});

  await page.goto('http://127.0.0.1:8793/office');await page.locator('#pin').fill('ui-test-pin');await page.locator('#pinf button').click();try{await page.waitForFunction(()=>window.__office3d&&document.getElementById('loading3d').hidden,null,{timeout:30000})}catch(e){await page.screenshot({path:'cloud/qa/office-error.png',fullPage:true});throw new Error(JSON.stringify({errors,text:await page.locator('body').innerText()}))}
  // Move with the existing keyboard/joystick modes, then use the existing device event API.
  await page.screenshot({path:`cloud/qa/office-${mobile?'mobile':'desktop'}.png`,fullPage:true});
  const before=await page.evaluate(()=>({camera:window.qaCamera,canvas:document.getElementById('c')}));
  await page.locator('#t-places').click();await page.locator('#t-stations [data-st="3"]').click();
  await page.waitForFunction(()=>Math.abs(window.qaCamera.position[0]-.3)<.00001);
  const cameraBefore=await page.evaluate(()=>window.qaCamera);
  const waitOffice=async()=>{await page.locator('#dev').waitFor({state:'hidden'});await page.waitForFunction(expected=>window.qaCamera.position.every((v,i)=>Math.abs(v-expected.position[i])<1e-7)&&window.qaCamera.rotation.every((v,i)=>Math.abs(v-expected.rotation[i])<1e-7),cameraBefore)};
  const canvasHandle=await page.locator('#c').elementHandle();
  // The original spotlight click invokes HOT.hp.act -> openDevice -> showDevice -> bridge.
  const hp=page.locator('#spots .spot').filter({hasText:'لابتوب المكتب'});const openHP=async()=>{if(mobile)await hp.evaluate(b=>b.click());else await hp.click()};await openHP();
  await page.locator('#nexus-frame').waitFor({state:'visible'});const frame=page.frameLocator('#nexus-frame');const childNav=async p=>{if(mobile)await frame.locator('#menuBtn').click();await frame.locator('[data-page="'+p+'"]').click()};await frame.locator('#shell').waitFor({state:'visible'});assert.ok(await frame.locator('#returnOffice').isVisible());
  const src=await page.locator('#nexus-frame').getAttribute('src');assert.equal(src,'/nexus');
  await page.screenshot({path:`cloud/qa/nexus-in-office-${mobile?'mobile':'desktop'}.png`,fullPage:true});
  await childNav('tasks');await frame.locator('[data-modal="task"]').click();await frame.locator('[name="title"]').fill('مهمة داخل اللابتوب '+mobile);await frame.locator('#createForm button[type="submit"]').click();await frame.getByText('مهمة داخل اللابتوب '+mobile,{exact:true}).waitFor();
  await frame.locator('#returnOffice').click();await waitOffice();await page.waitForTimeout(150);
  assert.deepEqual(await page.evaluate(()=>window.qaCamera),cameraBefore,'camera must return to its exact saved transform');assert.equal(await page.locator('#c').elementHandle().then(h=>h.evaluate((el,other)=>el===other,canvasHandle)),true,'same canvas instance');
  await openHP();await page.locator('#nexus-frame').waitFor({state:'visible'});await childNav('tasks');await frame.getByText('مهمة داخل اللابتوب '+mobile,{exact:true}).waitFor();
  await page.evaluate(()=>history.back());await waitOffice();
  await openHP();await page.locator('#nexus-frame').waitFor({state:'visible'});
  await page.getByRole('button',{name:'الأوامر والطباعة',exact:true}).click();await page.locator('#v-laptop').waitFor({state:'visible'});assert.equal(await page.locator('#nexus-frame').isVisible(),false);
  await page.locator('#dev-web').click();await page.locator('#lap-dock [data-in="nexus"]').click();await page.locator('#nexus-frame').waitFor({state:'visible'});
  // Escape inside the child returns to the same scene using original closeDevice.
  await frame.locator('#page').click();await page.keyboard.press('Escape');await waitOffice();
  // The printer's existing spotlight must retain old commands, without dispatching any command.
  await page.locator('#spots .spot').filter({hasText:'الطابعة'}).evaluate(b=>b.click());await page.locator('#v-laptop').waitFor({state:'visible'});assert.equal(await page.locator('#nexus-frame').isVisible(),false);await page.locator('#dev-x').click();await waitOffice();
  // Existing screen interaction opens the tenders module; archive opens archive.
  await page.evaluate(()=>window.__office3d.openView('tenders'));await page.locator('#nexus-frame').waitFor({state:'visible'});await frame.getByRole('heading',{name:'ذكاء المناقصات',exact:true}).waitFor();await page.locator('#dev-x').click();await waitOffice();
  await page.locator('#spots .spot').filter({hasText:'الأرشيف'}).evaluate(b=>b.click());await page.locator('#nexus-frame').waitFor({state:'visible'});await frame.getByRole('heading',{name:'الذاكرة والأرشيف',exact:true}).waitFor();await page.getByRole('button',{name:'أرشيف Drive',exact:true}).click();assert.equal(await page.locator('#lap-frame').getAttribute('src'),'https://drive.google.com/embeddedfolderview?id=18ypIMmqpsXTlMFNFN0LtX64V0ipAUXSY#list');
  // Close the legacy Drive view through its unchanged close control.
  await page.locator('#dev-x').click();await waitOffice();
  await openHP();await page.locator('#nexus-frame').waitFor({state:'visible'});await frame.locator('#logoutBtn').click();await page.locator('#v-gate').waitFor({state:'visible'});assert.equal(await page.locator('#nexus-frame').getAttribute('src'),null);
  assert.deepEqual(errors,[]);await context.close();console.log(`${mobile?'Mobile':'Desktop'} office: laptop/NEXUS, task persistence, camera/canvas preservation, close/Escape/back, original printer/Drive, screen/archive mapping, and logout passed.`);
 }
}finally{await browser.close();server.close()}
