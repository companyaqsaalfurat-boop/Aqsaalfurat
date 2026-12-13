import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../bot/single/worker.js';

class MemoryKV {
  constructor(initial={}) { this.map = new Map(Object.entries(initial)); }
  async get(k,opts) { const v=this.map.get(k)??null; return v===null?null:opts?.type==='json'?JSON.parse(v):opts?.type==='arrayBuffer'?new TextEncoder().encode(v).buffer:v; }
  async put(k,v) { this.map.set(k,typeof v==='string'?v:new TextDecoder().decode(v)); }
  async delete(k) { this.map.delete(k); }
  async list({prefix}) { return { keys: [...this.map.keys()].filter(k=>k.startsWith(prefix)).map(name=>({name})) }; }
}
function context() { return {waitUntil(p){void Promise.resolve(p).catch(()=>{})}}; }
function setup() {
  const OFFICE_KV=new MemoryKV({
    'seen': String(Date.now()),
    'feed': JSON.stringify([{k:'done',t:Date.now(),x:'تم التشغيل'}]),
    'queue':'[]',
    'itp': JSON.stringify({at:Date.now(),items:[{id:'demo',title:'مناقصة اختبار',gov:'كركوك',close:'2099-01-01 10:00'}] }),
    'itp:at':String(Date.now())
  });
  const env={OFFICE_PIN:'owner-secret', MANAGER_PIN:'manager-secret',
    TG_SECRET:'telegram-secret', OFFICE_KV};
  return {env,OFFICE_KV};
}
async function req(path,{method='GET',pin,body,headers={}}={}) {
  return new Request('https://nexus.example'+path,{method,headers:{...(pin?{'X-Office-Pin':pin}:{}),...(body?{'Content-Type':'application/json'}:{}),...headers},...(body?{body:JSON.stringify(body)}:{})});
}
test('root serves the public company page, fully separate from the app',async()=>{
  for(const flags of [{},{AQSA_LIVE_ENABLED:'1',AQSA_APP_V3_ENABLED:'1',AQSA_APP_V3_HOME:'1'}]){
    const {env}=setup();Object.assign(env,flags);const r=await worker.fetch(await req('/'),env,context());const html=await r.text();
    assert.equal(r.status,200);assert.match(html,/شركة أقصى الفرات/);assert.match(html,/حسين حمود عبد/);assert.match(html,/href="mailto:/);
    assert.doesNotMatch(html,/<script/i);assert.doesNotMatch(html,/href="\/(app|suhail|hq|office|nexus|admin)/);assert.doesNotMatch(html,/manifest/);
    assert.equal(r.headers.get('X-Frame-Options'),'DENY');assert.match(r.headers.get('Content-Security-Policy'),/default-src 'none'/);assert.doesNotMatch(r.headers.get('Content-Security-Policy'),/script-src/);
  }
});
test('new HQ route exists, legacy routes remain unchanged',async()=>{
  const {env}=setup();const h=await worker.fetch(await req('/hq'),env,context());assert.match(await h.text(),/page-decisions/);
  const office=await worker.fetch(await req('/office'),env,context());assert.match(await office.text(),/مكتب أقصى الفرات/);
  const nexus=await worker.fetch(await req('/nexus'),env,context());assert.match(await nexus.text(),/AQSA NEXUS/);
});
test('healthz returns no operational credentials',async()=>{
  const {env}=setup();const r=await worker.fetch(await req('/healthz'),env,context());const s=await r.json();
  assert.deepEqual(s,{ok:true,service:'aqsa-nexus',version:'command-v2'});assert.equal(r.headers.get('Cache-Control'),'no-store, private');
});
test('owner permissions and manager redaction',async()=>{
  const {env}=setup();const owner=await worker.fetch(await req('/office/api',{pin:'owner-secret'}),env,context());const ownerData=await owner.json();
  assert.equal(ownerData.role,'owner');assert.equal(ownerData.feed.length,1);
  const manager=await worker.fetch(await req('/office/api',{pin:'manager-secret'}),env,context());const managerData=await manager.json();
  assert.equal(managerData.role,'manager');assert.deepEqual(managerData.feed,[]);assert.equal(managerData.seen,0);
  const bad=await worker.fetch(await req('/office/api',{pin:'incorrect'}),env,context());assert.equal(bad.status,403);
});
test('ITP read works and does not consume external API when cache is fresh',async()=>{
  const {env}=setup();const r=await worker.fetch(await req('/office/data?what=itp',{pin:'manager-secret'}),env,context());
  const d=await r.json();assert.equal(d.items[0].gov,'كركوك');assert.equal(d.ok,true);
});
test('requests and assistant jobs are owner-only',async()=>{
  const {env}=setup();
  const r=await worker.fetch(await req('/office/data?what=requests',{pin:'manager-secret'}),env,context());assert.equal(r.status,403);
  const a=await worker.fetch(await req('/office/ai',{pin:'manager-secret'}),env,context());assert.equal(a.status,403);
  const b=await worker.fetch(await req('/office/pc',{method:'POST',pin:'manager-secret',body:{op:'status',args:{}}}),env,context());assert.equal(b.status,403);
});
test('existing AI queue accepts an authorized task without any paid API',async()=>{
  const {env}=setup();
  const r=await worker.fetch(await req('/office/ai',{method:'POST',pin:'owner-secret',body:{action:'create',to:'claude',title:'فحص المشروع',body:'أعد تقريراً'}}),env,context());
  assert.equal(r.status,200);const d=await r.json();assert.equal(d.job.to,'claude');assert.equal(d.job.status,'new');
  const list=await worker.fetch(await req('/office/ai',{pin:'owner-secret'}),env,context());
  assert.equal((await list.json()).jobs.length,1);
});
test('legacy Telegram POST rejects forged inbound webhooks',async()=>{
  const {env}=setup();
  const invalid=await worker.fetch(await req('/',{method:'POST',body:{message:{text:'test'}}}),env,context());
  assert.equal(invalid.status,403);
});

test('MCP endpoint is disabled without its dedicated read secret',async()=>{
  const {env}=setup();
  const r=await worker.fetch(await req('/mcp',{method:'POST',body:{jsonrpc:'2.0',id:1,method:'initialize'}}),env,context());
  assert.equal(r.status,503);
});
test('read-only MCP handshake and tool discovery with secret',async()=>{
  const {env}=setup();env.MCP_READ_TOKEN='mcp-dedicated-secret';
  const headers={Authorization:'Bearer mcp-dedicated-secret'};
  const unauthorized=await worker.fetch(await req('/mcp',{method:'POST',body:{jsonrpc:'2.0',id:1,method:'initialize'}}),env,context());
  assert.equal(unauthorized.status,401);
  const init=await worker.fetch(await req('/mcp',{method:'POST',headers,body:{jsonrpc:'2.0',id:1,method:'initialize'}}),env,context());
  assert.equal((await init.json()).result.serverInfo.name,'aqsa-nexus-readonly');
  const list=await worker.fetch(await req('/mcp',{method:'POST',headers,body:{jsonrpc:'2.0',id:2,method:'tools/list'}}),env,context());
  const tools=(await list.json()).result.tools.map(t=>t.name);
  assert.deepEqual(tools,['nexus_status','nexus_tenders_search','nexus_ai_task_statuses']);
  assert.equal(tools.some(t=>t.includes('pc')||t.includes('shutdown')),false);
});
test('R0 Claude probe is isolated, feature gated, read-only and uses separate credentials',async()=>{
  const {env}=setup();
  const r0='/mcp/claude-r0', legacy='/mcp';
  const secret='r0-stage-strong-secret-minimum-32-characters';
  const r0Headers={Authorization:'Bearer '+secret};
  const rpc=(path,id,method,params,headers=r0Headers)=>req(path,{
    method:'POST',headers,body:{jsonrpc:'2.0',id,method,...(params?{params}:{})}
  });
  const disabled=await worker.fetch(await rpc(r0,1,'tools/list'),env,context());
  assert.equal(disabled.status,503);
  env.SUHAIL_CLAUDE_R0_ENABLED='1';
  assert.equal((await worker.fetch(await rpc(r0,2,'tools/list'),env,context())).status,503);
  env.MCP_R0_TOKEN='weak-stage-token';
  assert.equal((await worker.fetch(await rpc(r0,3,'tools/list'),env,context())).status,503);
  env.MCP_R0_TOKEN=secret;
  assert.equal((await worker.fetch(await rpc(r0,3,'tools/list',null,{}),env,context())).status,401);
  const init=await worker.fetch(await rpc(r0,4,'initialize'),env,context());
  assert.equal((await init.json()).result.protocolVersion,'2025-11-25');
  const listed=await worker.fetch(await rpc(r0,5,'tools/list'),env,context());
  assert.deepEqual((await listed.json()).result.tools.map(t=>t.name),['suhail_health']);
  const oldUnauthorized=await worker.fetch(await rpc(legacy,6,'tools/list'),env,context());
  assert.equal(oldUnauthorized.status,503); // R0's token never enables the legacy endpoint.
  env.MCP_READ_TOKEN='legacy-read-secret';
  const oldWithR0Token=await worker.fetch(await rpc(legacy,7,'tools/list'),env,context());
  assert.equal(oldWithR0Token.status,401);
  const oldList=await worker.fetch(await rpc(legacy,8,'tools/list',null,
    {Authorization:'Bearer legacy-read-secret'}),env,context());
  assert.deepEqual((await oldList.json()).result.tools.map(t=>t.name),
    ['nexus_status','nexus_tenders_search','nexus_ai_task_statuses']);
  const dataTool=await worker.fetch(await rpc(r0,9,'tools/call',
    {name:'nexus_tenders_search',arguments:{}}),env,context());
  assert.equal((await dataTool.json()).error.code,-32602);
  const good=await worker.fetch(await rpc(r0,10,'tools/call',
    {name:'suhail_health',arguments:{}}),{...env,OFFICE_KV:undefined},context());
  const result=JSON.parse((await good.json()).result.content[0].text);
  assert.deepEqual(result,{
    service:'suhail',probe:'R0',mcp_endpoint_reachable:true,mobile_claude_verified:false,
    tender_study_enabled:false,official_actions_enabled:false
  });
  const excess=await worker.fetch(await rpc(r0,11,'tools/call',
    {name:'suhail_health',arguments:{approve:true}}),env,context());
  assert.equal((await excess.json()).error.code,-32602);
  const badOrigin=await worker.fetch(await rpc(r0,12,'tools/list',null,
    {...r0Headers,Origin:'https://unauthorized.invalid'}),env,context());
  assert.equal(badOrigin.status,403);
  env.MCP_R0_ALLOWED_ORIGINS='https://staging-client.example';
  const allowedOrigin=await worker.fetch(await rpc(r0,13,'tools/list',null,
    {...r0Headers,Origin:'https://staging-client.example'}),env,context());
  assert.equal(allowedOrigin.status,200);
  assert.equal((await worker.fetch(await req(r0,{headers:r0Headers}),env,context())).status,405);
  env.SUHAIL_CLAUDE_R0_ENABLED='0';
  assert.equal((await worker.fetch(await rpc(r0,14,'tools/list'),env,context())).status,503);
});
test('MCP searches only cached, non-sensitive tender metadata',async()=>{
  const {env}=setup();env.MCP_READ_TOKEN='mcp-dedicated-secret';
  const headers={Authorization:'Bearer mcp-dedicated-secret'};
  const r=await worker.fetch(await req('/mcp',{method:'POST',headers,body:{jsonrpc:'2.0',id:3,method:'tools/call',params:{name:'nexus_tenders_search',arguments:{query:'اختبار'}}}}),env,context());
  const payload=JSON.parse((await r.json()).result.content[0].text);
  assert.equal(payload.items.length,1);assert.equal(payload.items[0].governorate,'كركوك');
  assert.ok(!JSON.stringify(payload).includes('owner-secret'));
  const invalid=await worker.fetch(await req('/mcp',{method:'POST',headers:{...headers,Origin:'https://evil.example'},body:{jsonrpc:'2.0',id:4,method:'tools/list'}}),env,context());
  assert.equal(invalid.status,403);
});

// ---- التطبيق الموحّد: الموافقات المعلّقة، المناقصات الجديدة، ملف التطبيق ----
function stubFetch(handler){const orig=globalThis.fetch;const calls=[];globalThis.fetch=async(u,o={})=>{calls.push(String(u));return handler(String(u),o)};return {calls,restore(){globalThis.fetch=orig}}}
test('pending approvals reach the app and clear after the Telegram decision',async()=>{
  const {env,OFFICE_KV}=setup();env.PC_KEY='pc-secret';env.TG_TOKEN='t';env.OWNER_ID='1';env.LEGACY_KV_QUEUE_ENABLED='true'; // legacy compatibility test only; NEVER enable by default
  const f=stubFetch(async()=>new Response('{"ok":true}'));
  try{
    const r=await worker.fetch(await req('/pc/cmd',{method:'POST',headers:{'X-PC-Key':'pc-secret'},body:{op:'screenshot',args:{}}}),env,context());
    const {id,awaiting_approval}=await r.json();assert.equal(awaiting_approval,true);
    let api=await (await worker.fetch(await req('/office/api',{pin:'owner-secret'}),env,context())).json();
    assert.equal(api.approvals.length,1);assert.equal(api.approvals[0].op,'screenshot');assert.equal(api.approvals[0].who,'Claude');
    const mgr=await (await worker.fetch(await req('/office/api',{pin:'manager-secret'}),env,context())).json();
    assert.equal(mgr.approvals,undefined);
    const cb={callback_query:{id:'c',data:'pcok:'+id,from:{id:1},message:{chat:{id:1},message_id:2,text:'x'}}};
    const tgr=await worker.fetch(new Request('https://nexus.example/',{method:'POST',headers:{'X-Telegram-Bot-Api-Secret-Token':'telegram-secret'},body:JSON.stringify(cb)}),env,context());
    assert.equal(tgr.status,200);
    api=await (await worker.fetch(await req('/office/api',{pin:'owner-secret'}),env,context())).json();
    assert.equal(api.approvals.length,0);assert.equal(JSON.parse(OFFICE_KV.map.get('queue')).length,1);
    assert.ok(api.feed.some(x=>x.k==='ok'));
  }finally{f.restore()}
});
test('new platform tenders are marked for the app bell without flagging the first sync',async()=>{
  const {env,OFFICE_KV}=setup();OFFICE_KV.map.set('itp:at','0');
  const row=(id,title)=>({tenderId:id,title,status:'Published',closeDate:'2099-01-01T07:00:00Z',organization:{name:'جهة'}});
  let rows=[row('k1','مناقصة كركوك الاولى')];
  const f=stubFetch(async u=>u.includes('itp.iq')?new Response(JSON.stringify({data:rows})):new Response('{}'));
  try{
    let d=await (await worker.fetch(await req('/office/data?what=itp&fresh=1',{pin:'owner-secret'}),env,context())).json();
    assert.deepEqual(d.news,[]);
    OFFICE_KV.map.set('itp:at','0');rows=[row('k1','مناقصة كركوك الاولى'),row('k2','مناقصة كركوك الثانية')];
    d=await (await worker.fetch(await req('/office/data?what=itp&fresh=1',{pin:'manager-secret'}),env,context())).json();
    assert.deepEqual(d.news.map(n=>n.id),['k2']);
    const feed=JSON.parse(OFFICE_KV.map.get('feed'));assert.equal(feed[0].k,'itp');assert.match(feed[0].x,/كركوك 1/);
  }finally{f.restore()}
});
test('app manifest and icon are served for add-to-home-screen',async()=>{
  const {env}=setup();
  const m=await worker.fetch(await req('/manifest.webmanifest'),env,context());assert.equal(m.status,200);
  const j=await m.json();assert.equal(j.start_url,'/app/');assert.equal(j.dir,'rtl');
  const i=await worker.fetch(await req('/icon.svg'),env,context());assert.match(i.headers.get('Content-Type'),/svg/);
});

// ---- أقصى ون: قرار المدير، المقروء، وملف المكتب 3D ----
test('only the manager records enter/skip decisions, and both roles read them with evaluations',async()=>{
  const {env,OFFICE_KV}=setup();env.TG_TOKEN='t';env.OWNER_ID='1';
  OFFICE_KV.map.set('ai:jobs',JSON.stringify([{id:'a1',to:'claude',title:'تقييم مناقصة: x',status:'done',result:'لا ندخل',ref:{tender:'demo'},at:1,upd:2}]));
  const f=stubFetch(async()=>new Response('{"ok":true}'));
  try{
    const body={tender:'demo',title:'مناقصة اختبار',decision:'enter',note:'نحتاج تخويل'};
    const own=await worker.fetch(await req('/office/decide',{method:'POST',pin:'owner-secret',body}),env,context());assert.equal(own.status,403);
    const bad=await worker.fetch(await req('/office/decide',{method:'POST',pin:'manager-secret',body:{...body,decision:'maybe'}}),env,context());assert.equal(bad.status,400);
    const ok=await worker.fetch(await req('/office/decide',{method:'POST',pin:'manager-secret',body}),env,context());assert.equal(ok.status,200);
    assert.equal((await ok.json()).decision.by,'manager');
    assert.ok(f.calls.some(u=>u.includes('api.telegram.org')),'Harith gets the decision on Telegram as a fallback');
    for(const pin of ['owner-secret','manager-secret']){
      const g=await (await worker.fetch(await req('/office/decide',{pin}),env,context())).json();
      assert.equal(g.decisions[0].decision,'enter');assert.equal(g.evals[0].tender,'demo');
    }
    assert.equal(JSON.parse(OFFICE_KV.map.get('feed'))[0].k,'dec');
    const anon=await worker.fetch(await req('/office/decide'),env,context());assert.equal(anon.status,403);
  }finally{f.restore()}
});
test('read marker is stored per role so phone and desktop agree',async()=>{
  const {env}=setup();
  const r=await worker.fetch(await req('/office/read',{method:'POST',pin:'manager-secret',body:{t:12345}}),env,context());assert.equal(r.status,200);
  const m=await (await worker.fetch(await req('/office/api',{pin:'manager-secret'}),env,context())).json();assert.equal(m.read,12345);
  const o=await (await worker.fetch(await req('/office/api',{pin:'owner-secret'}),env,context())).json();assert.equal(o.read,0);
  const future=await (await worker.fetch(await req('/office/read',{method:'POST',pin:'owner-secret',body:{t:Date.now()+9e9}}),env,context())).json();
  assert.ok(future.read<=Date.now());
});
test('3D office script is served for the app and allowed by its CSP',async()=>{
  const {env}=setup();
  const js=await worker.fetch(await req('/app/office3d.js'),env,context());assert.equal(js.status,200);
  assert.match(js.headers.get('Content-Type'),/javascript/);assert.match(await js.text(),/window\.AqsaOffice3D/);
  const csp=(await worker.fetch(await req('/hq'),env,context())).headers.get('Content-Security-Policy');
  assert.match(csp,/script-src 'self'/);assert.match(csp,/cdnjs\.cloudflare\.com/);
});

test('unsafe legacy KV execution is disabled by default without clearing the existing queue',async()=>{
 const {env,OFFICE_KV}=setup();
 OFFICE_KV.map.set('queue',JSON.stringify([{id:'old-pending',cmd:'print'}]));
 env.PC_KEY='pc-secret';
 // The laptop still polls (heartbeat only): it gets no commands and the old queue is neither read nor emptied.
 for(const path of ['/office/poll','/office/poll?beat=1']){
  const poll=await worker.fetch(await req(path,{pin:'owner-secret'}),env,context());
  assert.equal(poll.status,200);
  assert.deepEqual(await poll.json(),{cmds:[],legacy:false});
 }
 assert.ok(Number(OFFICE_KV.map.get('seen'))>0,'heartbeat still recorded');
 const command=await worker.fetch(await req('/pc/cmd',{method:'POST',headers:{'X-PC-Key':'pc-secret'},body:{op:'screenshot',args:{}}}),env,context());
 assert.equal((await command.json()).error,'LEGACY_KV_QUEUE_DISABLED');
 assert.equal(JSON.parse(OFFICE_KV.map.get('queue')).length,1,'pending commands are preserved, never silently deleted');
});


test('disabled legacy queue rejects ALL upload stages before any KV file writes',async()=>{
  const {env,OFFICE_KV}=setup();
  const before=[...OFFICE_KV.map.entries()];
  const base64=Buffer.from('small test document').toString('base64');
  const upload=await worker.fetch(await req('/office/upload',{method:'POST',pin:'owner-secret',
    body:{cmd:'printfile',name:'test.pdf',b64:base64}}),env,context());
  assert.equal(upload.status,503);
  assert.equal((await upload.json()).error,'LEGACY_KV_QUEUE_DISABLED');
  assert.deepEqual([...OFFICE_KV.map.entries()],before,'upload may not leave a partial file in KV');

  const part=await worker.fetch(new Request('https://nexus.example/office/part?id=fabcdefgh&n=0',{
    method:'POST',headers:{'X-Office-Pin':'owner-secret'},body:new Uint8Array([1,2,3])
  }),env,context());
  assert.equal(part.status,503);
  assert.equal((await part.json()).error,'LEGACY_KV_QUEUE_DISABLED');
  assert.deepEqual([...OFFICE_KV.map.entries()],before,'part endpoint must not write orphaned chunks');

  const commit=await worker.fetch(await req('/office/commit',{method:'POST',pin:'owner-secret',
    body:{cmd:'printfile',id:'fabcdefgh',parts:1,size:3,name:'test.pdf'}}),env,context());
  assert.equal(commit.status,503);
  assert.equal((await commit.json()).error,'LEGACY_KV_QUEUE_DISABLED');
  assert.deepEqual([...OFFICE_KV.map.entries()],before,'commit must not store orphaned metadata');
});

test('disabled legacy queue keeps pending Telegram approval and never claims it executed',async()=>{
  const {env,OFFICE_KV}=setup();env.TG_TOKEN='test-token';env.OWNER_ID='1';
  const id='pabc123';
  const command={id,cmd:'pc',op:'screenshot',args:{}};
  OFFICE_KV.map.set('ap:'+id,JSON.stringify(command));
  OFFICE_KV.map.set('ap:list',JSON.stringify([{id,op:'screenshot',who:'owner'}]));
  const beforeQueue=OFFICE_KV.map.get('queue');
  const beforeApproval=OFFICE_KV.map.get('ap:'+id);
  const beforeList=OFFICE_KV.map.get('ap:list');
  const beforeFeed=OFFICE_KV.map.get('feed');
  const outbound=stubFetch(async()=>new Response('{"ok":true}'));
  try {
    const callback={callback_query:{id:'callback1',data:'pcok:'+id,from:{id:1},
      message:{chat:{id:1},message_id:42,text:'approve'}}};
    const result=await worker.fetch(new Request('https://nexus.example/',{method:'POST',
      headers:{'X-Telegram-Bot-Api-Secret-Token':'telegram-secret'},
      body:JSON.stringify(callback)}),env,context());
    assert.equal(result.status,200);
    assert.equal(OFFICE_KV.map.get('ap:'+id),beforeApproval,'approval remains pending');
    assert.equal(OFFICE_KV.map.get('ap:list'),beforeList,'pending list unchanged');
    assert.equal(OFFICE_KV.map.get('queue'),beforeQueue,'no command queued');
    assert.equal(OFFICE_KV.map.get('feed'),beforeFeed,'no misleading success feed');
    assert.ok(outbound.calls.some(u=>u.includes('answerCallbackQuery')));
  } finally {outbound.restore()}
});
