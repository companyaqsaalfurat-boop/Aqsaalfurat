import test from 'node:test';
import assert from 'node:assert/strict';
import {weeklyBackup, exportD1, BACKUP_TABLES} from '../bot/cloudflare/aqsa-bot/backup.mjs';

function fixture({databaseError, rows = []} = {}) {
  const store = new Map();
  const writes = [];
  const env = {
    OFFICE_KV: {
      get: async key => store.get(key) ?? null,
      put: async (key, value) => {store.set(key,value);writes.push(key);}
    },
    AQSA_LIVE_DB: {
      prepare(sql) {
        if (!sql.startsWith('SELECT * FROM ') || !sql.endsWith(' LIMIT 20001')) throw Error('query is not bounded');
        return {all: async () => {
          if (databaseError) throw databaseError;
          return {results: rows};
        }};
      }
    }
  };
  return {env,store,writes};
}

const ms=Date.parse('2026-11-06T00:10:00.000Z'); // Friday 03:10 in Baghdad

test('R1: weekly D1 backup retries after a transient Drive failure and marks completion only on success',async()=>{
  const {env,store,writes}=fixture({rows:[{id:'synthetic'}]});
  const records=[];
  const drive={call:async(action,body)=>{
    assert.equal(action,'backup');
    records.push(JSON.parse(body.json));
    if(records.length===1) throw new Error('temporary Drive outage');
    return {id:'backup-confirmed'};
  }};
  await assert.rejects(weeklyBackup(env,drive,ms),/temporary Drive outage/);
  assert.equal(store.has('bot:backup_day'),false);
  assert.deepEqual(writes,[]);
  const restored=await weeklyBackup(env,drive,ms);
  assert.equal(restored.id,'backup-confirmed');
  assert.equal(restored.rows,BACKUP_TABLES.length);
  assert.equal(records.length,2);
  assert.ok(store.has('bot:backup_day'));
  assert.equal(await weeklyBackup(env,drive,ms),null);
  assert.equal(records.length,2);
});

test('R1: transient D1 errors are not silently recorded as absent tables or successful backups',async()=>{
  const {env,store}=fixture({databaseError:new Error('D1 temporarily unavailable')});
  let driveCalls=0;
  await assert.rejects(weeklyBackup(env,{call:async()=>{driveCalls++;return {id:'bad'};}},ms),
    /D1 temporarily unavailable/);
  assert.equal(driveCalls,0);
  assert.equal(store.has('bot:backup_day'),false);
});

test('R1: optional missing migration tables are still skipped',async()=>{
  const {env}=fixture({databaseError:new Error('D1_ERROR: no such table: aqsa_tender_events')});
  const data=await exportD1(env);
  assert.deepEqual(data.missing,BACKUP_TABLES);
  assert.deepEqual(data.tables,{});
});

test('R1: an over-limit table is rejected rather than backed up incompletely',async()=>{
  const {env,store}=fixture({rows:new Array(20001).fill({id:'synthetic'})});
  await assert.rejects(weeklyBackup(env,{call:async()=>({id:'unexpected'})},ms),
    /BACKUP_ROW_LIMIT_EXCEEDED/);
  assert.equal(store.has('bot:backup_day'),false);
});

test('R1: Drive responses without a file id cannot mark a successful backup',async()=>{
  const {env,store}=fixture();
  await assert.rejects(weeklyBackup(env,{call:async()=>({ok:true})},ms),/BACKUP_UNCONFIRMED/);
  assert.equal(store.has('bot:backup_day'),false);
});
