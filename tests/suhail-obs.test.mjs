import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {observe,traceIdFor,safeRoute,logLine,obsSummary,OBS_ALERT_THRESHOLD} from '../bot/cloudflare/aqsa-integration/obs.mjs';
import {healthSnapshot} from '../bot/cloudflare/aqsa-integration/health.mjs';
import {renderErrors} from '../bot/cloudflare/suhail-app/src/health.mjs';

const SQL=readFileSync(new URL('../bot/cloudflare/aqsa-executor/aqsa_executor_013_obs_errors_REVIEW_ONLY.sql',import.meta.url),'utf8');
function d1({withTable=true}={}){
 const db=new DatabaseSync(':memory:');if(withTable)db.exec(SQL);
 const writes=[];
 return {db,writes,adapter:{prepare(sql){let p=[];const q=()=>db.prepare(sql);return {bind(...x){p=x;return this;},
  async first(){return q().get(...p)??null;},async all(){return {results:q().all(...p)};},
  async run(){writes.push(sql);const o=q().run(...p);return {meta:{changes:o.changes}};}};}}};
}
const ctxOf=()=>{const jobs=[];return {jobs,waitUntil:p=>jobs.push(p),done:()=>Promise.all(jobs)};};
const json=(v,status)=>new Response(JSON.stringify(v),{status,headers:{'content-type':'application/json'}});
const req=(url='https://x.test/api/aqsa/v1/session',headers={})=>new Request(url,{headers});
const ON=extra=>({SUHAIL_OBS_ENABLED:'1',...extra});
let logs=[];const origLog=console.log;
test.beforeEach(()=>{logs=[];console.log=(...a)=>logs.push(a.join(' '));});
test.afterEach(()=>{console.log=origLog;});

test('flag off: same Response object, no log, no D1 write',async()=>{
 const {adapter,writes}=d1(),res=json({error:'BOOM'},500),ctx=ctxOf();
 const out=await observe(async()=>res,req(),{AQSA_LIVE_DB:adapter},ctx);
 assert.equal(out,res);assert.deepEqual(await out.json(),{error:'BOOM'});
 await ctx.done();assert.equal(writes.length,0);assert.equal(logs.length,0);
 await assert.rejects(observe(async()=>{throw new Error('x');},req(),{AQSA_LIVE_DB:adapter},ctx),/x/);
});
test('flag on: trace_id from cf-ray, random fallback, success replies untouched',async()=>{
 const a=await observe(async()=>json({error:'NOT_FOUND'},404),req('https://x.test/a',{'cf-ray':'8a1b2c3d4e5f-FRA'}),ON(),ctxOf());
 assert.equal((await a.json()).trace_id,'8a1b2c3d4e5f-FRA');
 const b=await observe(async()=>json({error:'NOT_FOUND'},404),req(),ON(),ctxOf());
 assert.match((await b.json()).trace_id,/^r-[0-9a-f]{12}$/);
 assert.notEqual(traceIdFor(req()),traceIdFor(req()));
 const ok=json({fine:true},200);
 assert.equal(await observe(async()=>ok,req(),ON(),ctxOf()),ok);
});
test('only 5xx are counted; 401 and thrown errors behave',async()=>{
 const {adapter,db}=d1(),ctx=ctxOf(),env=ON({AQSA_LIVE_DB:adapter});
 await observe(async()=>json({error:'UNAUTHENTICATED'},401),req(),env,ctx);
 await observe(async()=>json({error:'LIVE_NOT_CONFIGURED'},503),req(),env,ctx);
 const t=await observe(async()=>{throw new Error('secret detail');},req(),env,ctx);
 await ctx.done();
 assert.equal(t.status,500);const body=await t.json();assert.equal(body.error,'INTERNAL_ERROR');assert.ok(body.trace_id);assert.ok(!JSON.stringify(body).includes('secret detail'));
 const rows=db.prepare('SELECT code,count FROM suhail_obs_errors ORDER BY code').all().map(r=>({...r}));
 assert.deepEqual(rows,[{code:'INTERNAL_ERROR',count:1},{code:'LIVE_NOT_CONFIGURED',count:1}]);
});
test('log lines carry no secrets, query, headers or bodies',async()=>{
 const secrets=['BOT_KEY_SECRET_123',['sk','ant','api03','ABCDEFGHIJKLMNOP'].join('-'),'123456:ABC-TELEGRAM-TOKEN'];
 const env=ON({BOT_KEY:secrets[0],ANTHROPIC_API_KEY:secrets[1],TG_TOKEN:secrets[2]});
 const r=new Request(`https://x.test/api/aqsa/v1/device/${secrets[1]}/resume?token=${secrets[0]}&k=${secrets[2]}`,
  {method:'POST',headers:{authorization:'Bearer '+secrets[0],cookie:'sid='+secrets[2]},body:JSON.stringify({pin:secrets[0]})});
 await observe(async()=>json({error:'D1_DOWN',detail:secrets[1]},500),r,env,ctxOf());
 assert.equal(logs.length,1);
 for(const s of secrets)assert.ok(!logs[0].includes(s),'leaked '+s);
 const line=JSON.parse(logs[0]);
 assert.deepEqual(Object.keys(line).sort(),['code','level','method','ms','route','status','trace_id']);
 assert.equal(line.route,'/api/aqsa/v1/device/:id/resume');assert.equal(line.code,'D1_DOWN');assert.equal(line.status,500);
 assert.ok(!logLine({level:'error',trace_id:'t',route:'/x',method:'GET',status:500,code:secrets[1],ms:1}).includes(secrets[1]));
 assert.equal(safeRoute('https://x.test/a/12345?x=1'),'/a/:id');
});
test('missing table or missing AQSA_LIVE_DB never breaks the reply',async()=>{
 const {adapter}=d1({withTable:false}),ctx=ctxOf();
 const a=await observe(async()=>json({error:'X'},500),req(),ON({AQSA_LIVE_DB:adapter}),ctx);
 const b=await observe(async()=>json({error:'X'},500),req(),ON(),ctx);
 await ctx.done();assert.equal(a.status,500);assert.equal(b.status,500);
 assert.equal((await obsSummary({env:ON({AQSA_LIVE_DB:adapter}),db:adapter})).state,'no_table');
});
test('5 repeats in an hour alert once per hour; D1 holds the dedupe',async()=>{
 const {adapter,db}=d1(),sent=[];let now=Date.UTC(2026,10,11,10,5);
 const env=ON({AQSA_LIVE_DB:adapter}),opts={notify:async m=>{sent.push(m);},now:()=>now};
 const hit=async()=>{const c=ctxOf();await observe(async()=>json({error:'BOOM'},500),req('https://x.test/api/aqsa/v1/x',{'cf-ray':'ray-'+sent.length+'-'+Math.random().toString(36).slice(2,6)}),env,c,opts);await c.done();};
 for(let i=0;i<OBS_ALERT_THRESHOLD-1;i++)await hit();
 assert.equal(sent.length,0);
 await hit();assert.equal(sent.length,1);
 await hit();await hit();assert.equal(sent.length,1);
 assert.match(sent[0],/\/api\/aqsa\/v1\/x/);assert.match(sent[0],/BOOM/);assert.match(sent[0],/5/);assert.match(sent[0],/ray-/);
 now+=3600000;for(let i=0;i<OBS_ALERT_THRESHOLD;i++)await hit();
 assert.equal(sent.length,2);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM suhail_obs_errors').get().n,2);
});
test('summary: totals, top 5, 24h window; health snapshot only has errors when on',async()=>{
 const {adapter,db}=d1(),now=Date.UTC(2026,10,11,12,0);
 const ins=db.prepare('INSERT INTO suhail_obs_errors(hour,route,code,count) VALUES(?,?,?,?)');
 for(let i=0;i<7;i++)ins.run('2026-11-11T10','/r'+i,'E'+i,i+1);
 ins.run('2026-11-09T10','/old','OLD',99);
 const s=await obsSummary({env:ON(),db:adapter,now:()=>now});
 assert.equal(s.state,'ok');assert.equal(s.total,28);assert.equal(s.top.length,5);assert.deepEqual(s.top[0],{route:'/r6',code:'E6',count:7});
 assert.equal((await obsSummary({env:{},db:adapter})).state,'off');
 db.exec('DELETE FROM suhail_obs_errors');assert.equal((await obsSummary({env:ON(),db:adapter,now:()=>now})).state,'empty');
 assert.ok(!('errors' in await healthSnapshot({env:{},db:adapter,kv:null})));
 assert.equal((await healthSnapshot({env:ON(),db:adapter,kv:null})).errors.state,'empty');
});
test('health screen renders the three honest states with textContent',()=>{
 const els={};const mk=id=>els[id]??={id,textContent:'',children:[],replaceChildren(){this.children=[];},append(...c){this.children.push(...c);}};
 const doc={getElementById:mk,createElement:()=>({textContent:'',children:[],append(...c){this.children.push(...c);}})};
 renderErrors(undefined,doc);assert.equal(els['errors-state'].textContent,'التتبع مطفي');
 renderErrors({state:'no_table'},doc);assert.equal(els['errors-state'].textContent,'الجدول ما انضاف بعد');
 renderErrors({state:'empty',total:0,top:[]},doc);assert.equal(els['errors-state'].textContent,'ماكو أخطاء');
 renderErrors({state:'ok',total:3,top:[{route:'<img onerror=1>',code:'E',count:3}]},doc);
 assert.equal(els['errors-total'].textContent,'المجموع: 3');assert.equal(els['errors-top'].children[0].children[0].textContent,'<img onerror=1>');
});
