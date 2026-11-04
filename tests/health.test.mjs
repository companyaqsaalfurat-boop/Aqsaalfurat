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
 const env={OFFICE_KV:{get:async k=>map[k]??null},AQSA_LIVE_DB:{prepare(sql){return {bind(...args){this.args=args;return this},async first(){if(sql.includes('last_seen'))return {last_seen:Math.floor((now-60000)/1000)};if(sql.includes('aqex_budget'))return {limit_micros:5000000,reserved_micros:1000000};return {one:1}},async all(){return {results:[{name:'aqex_devices'},{name:'aqex_budget'}]}}}}}};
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
