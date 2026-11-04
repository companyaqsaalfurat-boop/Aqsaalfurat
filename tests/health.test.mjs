import test from 'node:test';
import assert from 'node:assert/strict';
import {collectHealth} from '../bot/cloudflare/aqsa-executor/health.mjs';

test('health reports missing services without exposing credentials or errors', async () => {
 const env={TG_TOKEN:'unique-secret-token',AQSA_DEVICE_OPS:'laptop_command', OFFICE_KV:{get:async()=>{throw Error('unique-secret-token');}},AQSA_LIVE_DB:{prepare(){throw Error('unique-secret-token');}}};
 const checks=await collectHealth(env,Date.UTC(2026,10,4));
 assert.ok(checks.some(x=>x.id==='TG_TOKEN'&&x.ok));
 assert.ok(checks.some(x=>x.id==='D1'&&!x.ok));
 assert.ok(checks.some(x=>x.id==='KV'&&!x.ok));
 assert.ok(checks.every(x=>typeof x.id==='string'&&typeof x.ok==='boolean'&&typeof x.note==='string'));
 assert.ok(!JSON.stringify(checks).includes('unique-secret-token'));
});
test('health reads device, cron, tender and budget status', async () => {
 const now=Date.UTC(2026,10,4,12); const map={'health:cron':String(now-60000),itp:JSON.stringify({at:now-1000})};
 const env={OFFICE_KV:{get:async k=>map[k]??null},AQSA_LIVE_DB:{prepare(sql){return {bind(...args){this.args=args;return this},async first(){if(sql.includes('last_seen'))return {last_seen:Math.floor((now-60000)/1000)};if(sql.includes('aqex_budget'))return {limit_micros:5000000,reserved_micros:1000000};if(sql.includes('SUM(charged_micros)'))return {cost:1000000};return {one:1}},async all(){return {results:[{name:'aqex_devices'},{name:'aqex_budget'}]}}}}}};
 const checks=await collectHealth(env,now); for(const id of ['D1','KV','device:office-laptop','device:harith-laptop','cron','itp','budget']) assert.equal(checks.find(x=>x.id===id).ok,true,id);
});

test('health route rejects director and CODEX_KEY but allows owner and PC_KEY', async () => {
 const {healthRoute}=await import('../bot/cloudflare/aqsa-executor/health.mjs');
 const env={AQSA_HEALTH_ENABLED:'1',PC_KEY:'pc-demo-key',CODEX_KEY:'codex-demo-key'};
 const req=key=>new Request('https://example.invalid/api/aqsa/v1/health',{headers:key?{'X-PC-Key':key}:{}});
 assert.equal((await healthRoute(req(),env,async()=>({role:'director'}))).status,403);
 assert.equal((await healthRoute(req('codex-demo-key'),env,async()=>{throw Error()})).status,401);
 assert.equal((await healthRoute(req('pc-demo-key'),env,async()=>{throw Error()})).status,200);
 assert.equal((await healthRoute(req(),env,async()=>({role:'owner'}))).status,200);
});
test('health navigation is visible to owner only', async () => {
 const {appPages}=await import('../bot/cloudflare/suhail-app/src/commands.mjs');
 assert.ok(appPages('owner').some(x=>x.href==='/suhail-app/health.html'));
 assert.ok(!appPages('director').some(x=>x.href==='/suhail-app/health.html'));
});
test('alerts only on state changes and stay off by default', async () => {
 const {checkHealthAlerts}=await import('../bot/cloudflare/aqsa-executor/health.mjs');
 const state=new Map(),kv={get:async k=>state.get(k)??null,put:async(k,v)=>state.set(k,v)};
 const checks=[{id:'device:office-laptop',ok:false},{id:'device:harith-laptop',ok:true},{id:'cron',ok:true},{id:'budget',ok:true}];
 let sent=0;const send=async()=>{sent++;return true};
 await checkHealthAlerts({OFFICE_KV:kv},checks,send);assert.equal(sent,0);
 const env={OFFICE_KV:kv,AQSA_HEALTH_ALERTS:'1',OWNER_ID:'123',TG_TOKEN:'fake'};
 await checkHealthAlerts(env,checks,send);await checkHealthAlerts(env,checks,send);assert.equal(sent,1);
 checks[0].ok=true;await checkHealthAlerts(env,checks,send);assert.equal(sent,2);
});
test('cron checks previous heartbeat before recording current run', async () => {
 const {healthTick}=await import('../bot/cloudflare/aqsa-executor/health.mjs');
 const now=Date.UTC(2026,10,4,12),state=new Map([['health:cron',String(now-21*60000)]]),messages=[];
 const env={AQSA_HEALTH_ALERTS:'1',OWNER_ID:'1',TG_TOKEN:'fake',OFFICE_KV:{get:async k=>state.get(k)??null,put:async(k,v)=>state.set(k,v)}};
 await healthTick(env,async text=>{messages.push(text);return true},now);
 assert.ok(messages.some(x=>x.includes('المجدول')));assert.equal(state.get('health:cron'),String(now));
});
test('budget displays charged spend, not reserved estimates',async()=>{
 const now=Date.UTC(2026,10,4),db={prepare(sql){return {bind(){return this},async all(){return {results:[]}},async first(){if(sql.includes('SUM(charged_micros)'))return {cost:2000000};if(sql.includes('aqex_budget'))return {limit_micros:5000000,reserved_micros:4500000};return null}}}};
 const budget=(await collectHealth({AQSA_LIVE_DB:db},now)).find(x=>x.id==='budget');
 assert.equal(budget.note,'2.00 / 5.00 USD');assert.equal(budget.ok,true);
});
