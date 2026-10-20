import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../bot/single/worker.js';

const cache={at:Date.now(),items:[{id:'t1',title:'أسلاك كهرباء كركوك',gov:'كركوك',close:'2099-01-01',entity:'دائرة اختبار',privateNote:'SECRET'},{id:'t2',title:'تأهيل مبنى',gov:'بغداد'}]};
function environment(){
  const map=new Map([['itp',JSON.stringify(cache)],['seen',String(Date.now())]]);
  return {LIVE_PREVIEW_ENABLED:'1',OFFICE_PIN:'owner-test',MANAGER_PIN:'manager-test',OFFICE_KV:{get:async k=>map.get(k)??null,put:async()=>{throw Error('unexpected write')}}};
}
const request=(path='/live/data',pin='manager-test',init={})=>new Request('https://aqsa.test'+path,{...init,headers:{'X-Office-Pin':pin,...init.headers}});
test('LIVE is disabled by default including assets and data',async()=>{
  for(const path of ['/live','/live/core.js','/live/app.js','/live/data']){
    const env=environment();delete env.LIVE_PREVIEW_ENABLED;
    assert.equal((await worker.fetch(request(path),env,{})).status,404);
  }
});
test('LIVE cache read returns minimal tender metadata without laptop data to manager',async()=>{
  const r=await worker.fetch(request(),environment(),{});assert.equal(r.status,200);
  const d=await r.json();assert.equal(d.items[0].id,'t1');assert.equal(d.items[0].privateNote,undefined);
  assert.equal(d.laptop,null);assert.equal(d.source,'cached-itp');assert.equal(d.demo,false);
  assert.equal(r.headers.get('Cache-Control'),'no-store, private');
});
test('LIVE owner heartbeat is observation, never task completion',async()=>{
  const d=await (await worker.fetch(request('/live/data','owner-test'),environment(),{})).json();
  assert.equal(d.laptop.online,true);assert.equal(d.jobs,undefined);
  assert.equal(d.capabilities,undefined,'Cloudflare must not advertise a local Python capability');
  for(const path of ['/live/costing','/live/costing/import','/live/costing/compare'])assert.equal((await worker.fetch(request(path,'owner-test',{method:'POST',body:'{}'}),environment(),{})).status,405);
});
test('LIVE denies missing credentials, cross-site reads and all writes',async()=>{
  let env=environment();env.OFFICE_KV={...env.OFFICE_KV,put:async()=>{}};
  assert.equal((await worker.fetch(request('/live/data',''),env,{})).status,403);
  assert.equal((await worker.fetch(request('/live/data','manager-test',{headers:{Origin:'https://evil.test'}}),env,{})).status,403);
  assert.equal((await worker.fetch(request('/live/data','manager-test',{headers:{'Sec-Fetch-Site':'cross-site'}}),env,{})).status,403);
  for(const method of ['POST','PUT','DELETE'])assert.equal((await worker.fetch(request('/live/data','owner-test',{method}),env,{})).status,405);
});
test('LIVE never fetches upstream or creates jobs when cache is absent or broken',async()=>{
  for(const value of [null,'{bad','{"items":{}}']){
    const env=environment();env.OFFICE_KV.get=async()=>value;
    assert.equal((await worker.fetch(request(),env,{})).status,503);
  }
});
test('LIVE shell permits only same-origin microphone and serves scripts separately',async()=>{
  const r=await worker.fetch(request('/live'),environment(),{});
  assert.equal(r.status,200);assert.match(r.headers.get('Permissions-Policy'),/microphone=\(self\)/);
  assert.doesNotMatch(r.headers.get('Content-Security-Policy'),/unsafe-inline/);
  assert.match(await r.text(),/نسخة تطوير/);
});
test('Iraqi commands preserve ordered session references and reject business side effects',async()=>{
  const {understand}=await import('../bot/cloudflare/live-core.js');
  const items=[...cache.items,{id:'t3',title:'محولات كهربائية',gov:'كركوك'}];
  const search=understand('يا أقصى، دورلي على مناقصات الكهرباء بكركوك.',{},items);
  assert.equal(search.kind,'search');assert.deepEqual(search.context.ids,['t1','t3']);
  assert.equal(understand('شوف الأولى',search.context,items).context.selected,'t1');
  const selected=understand('شوف الثانية',search.context,items);
  assert.equal(selected.kind,'detail');assert.equal(selected.context.selected,'t3');
  assert.equal(understand('هاي',selected.context,items).context.selected,'t3');
  for(const command of ['اطبع الثانية','سوّيلي ملفها','لا تطبع','شوف الثانية واطبعها','بدل الشركة','احسب كلفتها']){
    assert.equal(understand(command,selected.context,items).kind,'blocked',command);
  }
  assert.equal(understand('شوف الثانية',{},items).kind,'clarify');
  assert.equal(understand('شوف العاشرة',search.context,items).kind,'clarify');
  assert.equal(understand('شنو رأيك بتطوير الشركة؟',{},items).kind,'unsupported');
});
test('negated, unknown and compound searches require clarification rather than guessed action',async()=>{
  const {understand}=await import('../bot/cloudflare/live-core.js');
  for(const text of ['لا تدورلي مناقصات كركوك','مناقصات الموصل','مناقصات كركوك وبغداد','مناقصات كركوك وبعدها الثانية']){
    assert.equal(understand(text,{},cache.items).kind,'clarify',text);
  }
});
