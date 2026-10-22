import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

test('Worker source rejects disabled uploads before all KV writes',()=>{
  const worker=readFileSync(new URL('../bot/cloudflare/worker.js',import.meta.url),'utf8');
  for(const name of ['officeUpload','officePart','officeCommit']){
    const i=worker.indexOf('async function '+name+'(');
    assert.ok(i>=0,name+' exists');
    const start=worker.slice(i,i+600);
    // Nothing is written unless the old queue is on or a signed AQSA LIVE laptop job can carry the file.
    assert.match(start,/if \(!legacyKvQueueEnabled\(env\) && !liveOn\(env\)\) return legacyQueueUnavailable\(\)/);
  }
});
