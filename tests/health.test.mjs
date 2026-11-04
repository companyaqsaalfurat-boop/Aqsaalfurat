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

