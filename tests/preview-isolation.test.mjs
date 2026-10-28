import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const config=JSON.parse(readFileSync(new URL('../wrangler.jsonc',import.meta.url),'utf8')
  .split(/\r?\n/).filter(line=>!/^\s*\/\//.test(line)).join('\n'));
test('preview uses isolated storage and keeps live and paid features disabled',()=>{
  const preview=config.previews;
  assert.ok(preview);
  assert.equal(preview.kv_namespaces[0].binding,'OFFICE_KV');
  assert.notEqual(preview.kv_namespaces[0].id,config.kv_namespaces[0].id);
  assert.equal(preview.d1_databases[0].binding,'AQSA_LIVE_DB');
  assert.notEqual(preview.d1_databases[0].database_id,config.d1_databases[0].database_id);
  assert.equal(preview.vars.AQSA_LIVE_ENABLED,'0');
  assert.equal(preview.vars.SUHAIL_PAID_ROUTINE_ENABLED,'0');
  assert.equal(preview.vars.SUHAIL_PAID_EXPERT_ENABLED,'0');
  assert.equal(preview.durable_objects.bindings[0].class_name,'SuhailDecisionGate');
});
