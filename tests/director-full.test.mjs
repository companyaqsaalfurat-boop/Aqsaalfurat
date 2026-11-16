/** SUHAIL_DIRECTOR_FULL (حارث 2026-11-16): المدير ياخذ كل صلاحيات المالك؛ مطفي = السلوك القديم بالحرف. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {can,canSession,capabilitiesFor,isFullAdmin,directorFull,CAPABILITIES} from '../bot/cloudflare/aqsa-integration/policy.mjs';
import {canRequest} from '../bot/cloudflare/aqsa-executor/policy.mjs';

const dir={verified:true,role:'director',userId:'hussein'},own={verified:true,role:'owner',userId:'harith'};
const MODES=[{},{SUHAIL_RBAC_V2:'1'}];

test('العلم مطفي: قدرات المدير ما تتغير بالنمطين',()=>{
 assert.equal(directorFull({}),false);
 assert.deepEqual(capabilitiesFor('director',{}),['op.devices.self','op.files','op.print','op.tenders.batch','op.tenders.decide','op.tenders.read']);
 assert.equal(capabilitiesFor('director',{SUHAIL_RBAC_V2:'1'}).some(c=>c.startsWith('admin.')),false);
 assert.equal(can(dir,'admin.health',{}),false);
 assert.equal(canSession(dir,'admin.ai.budget',{SUHAIL_RBAC_V2:'1',SUHAIL_DIRECTOR_FULL:'0'}),false);
 assert.equal(isFullAdmin(dir,{}),false);assert.equal(isFullAdmin(own,{}),true);
});

test('العلم مفعّل: قدرات المدير = المالك بالنمطين، وكل صلاحية تمر',()=>{
 for(const m of MODES){
  const env={...m,SUHAIL_DIRECTOR_FULL:'1'};
  assert.deepEqual(capabilitiesFor('director',env),capabilitiesFor('owner',env));
  for(const c of Object.keys(CAPABILITIES)){assert.equal(can(dir,c,env),true,c);assert.equal(canSession(dir,c,env),true,c);}
  assert.equal(isFullAdmin(dir,env),true);
  assert.equal(can({...dir,verified:false},'admin.health',env),false);
  assert.equal(can({...dir,role:'staff'},'admin.health',env),false);
 }
});

test('إجراءات المنفّذ: المدير ينرفض بدون العلم ويمر معه',()=>{
 for(const a of ['finalize_document','send_email','sensitive_laptop_operation'])
  {assert.equal(canRequest({role:'director'},a,{}),false,a);assert.equal(canRequest({role:'director'},a,{SUHAIL_DIRECTOR_FULL:'1'}),true,a);}
 assert.equal(canRequest({role:'staff'},'send_email',{SUHAIL_DIRECTOR_FULL:'1'}),false);
});

test('worker.js: بوابات الجلسة والرمز تعتمد العلم، والقرار يبقى للمدير بس',()=>{
 const w=readFileSync(new URL('../bot/cloudflare/worker.js',import.meta.url),'utf8');
 assert.match(w,/isFullAdmin\(identity, env\) && !!identity\.csrf_token/);
 assert.match(w,/r === 'manager' && directorFull\(env\)/);
 assert.match(w,/pinRole\(env, pin\) !== 'manager'\) return json\(\{ ok: false, error: 'القرار للمدير بس'/);
 assert.doesNotMatch(w,/identity\.role === 'owner'/);
 const cfg=readFileSync(new URL('../wrangler.jsonc',import.meta.url),'utf8');
 assert.match(cfg,/"SUHAIL_DIRECTOR_FULL": "1"/);
});
