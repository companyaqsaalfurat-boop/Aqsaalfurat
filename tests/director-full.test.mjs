/** SUHAIL_DIRECTOR_FULL (حارث 2026-11-16): المدير ياخذ كل الصلاحيات التشغيلية (op.*)؛ الإدارة (admin.*) لحارث بس. مطفي = السلوك القديم بالحرف. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {can,canSession,capabilitiesFor,isFullOperator,isAdmin,directorFull,CAPABILITIES} from '../bot/cloudflare/aqsa-integration/policy.mjs';
import {canRequest} from '../bot/cloudflare/aqsa-executor/policy.mjs';

const dir={verified:true,role:'director',userId:'hussein'},own={verified:true,role:'owner',userId:'harith'};
const MODES=[{},{SUHAIL_RBAC_V2:'1'}];
const ADMIN_CAPS=Object.keys(CAPABILITIES).filter(c=>c.startsWith('admin.'));
const OP_CAPS=Object.keys(CAPABILITIES).filter(c=>c.startsWith('op.'));

test('العلم مطفي: قدرات المدير ما تتغير بالنمطين',()=>{
 assert.equal(directorFull({}),false);
 assert.deepEqual(capabilitiesFor('director',{}),['op.devices.self','op.files','op.print','op.tenders.batch','op.tenders.decide','op.tenders.read']);
 assert.equal(capabilitiesFor('director',{SUHAIL_RBAC_V2:'1'}).some(c=>c.startsWith('admin.')),false);
 assert.equal(can(dir,'admin.health',{}),false);
 assert.equal(canSession(dir,'admin.ai.budget',{SUHAIL_RBAC_V2:'1',SUHAIL_DIRECTOR_FULL:'0'}),false);
 assert.equal(isFullOperator(dir,{}),false);assert.equal(isFullOperator(own,{}),true);
});

test('العلم مفعّل: المدير = كل op.* للمالك بالنمطين، وكل admin.* مرفوض',()=>{
 for(const m of MODES){
  const env={...m,SUHAIL_DIRECTOR_FULL:'1'};
  assert.deepEqual(capabilitiesFor('director',env),capabilitiesFor('owner',env).filter(c=>c.startsWith('op.')));
  for(const c of OP_CAPS){assert.equal(can(dir,c,env),true,c);assert.equal(canSession(dir,c,env),true,c);}
  for(const c of ADMIN_CAPS){assert.equal(can(dir,c,env),false,c);assert.equal(canSession(dir,c,env),false,c);assert.equal(can(own,c,env),true,c);}
  assert.equal(isFullOperator(dir,env),true);
  assert.equal(isAdmin(dir),false);assert.equal(isAdmin(own),true);
  assert.equal(can({...dir,verified:false},'op.files',env),false);
  assert.equal(can({...dir,role:'staff'},'op.files',env),false);
 }
});

test('إجراءات المنفّذ: التشغيلية للمدير مع العلم فقط، والحساسة/الإدارية للمالك دائماً',()=>{
 for(const a of ['finalize_document','send_email'])
  {assert.equal(canRequest({role:'director'},a,{}),false,a);assert.equal(canRequest({role:'director'},a,{SUHAIL_DIRECTOR_FULL:'1'}),true,a);}
 assert.equal(canRequest({role:'director'},'sensitive_laptop_operation',{SUHAIL_DIRECTOR_FULL:'1'}),false);
 assert.equal(canRequest({role:'owner'},'sensitive_laptop_operation',{SUHAIL_DIRECTOR_FULL:'1'}),true);
 assert.equal(canRequest({role:'staff'},'send_email',{SUHAIL_DIRECTOR_FULL:'1'}),false);
});

test('worker.js: /admin للمالك بس، والمسارات التشغيلية تعتمد العلم، والقرار يبقى للمدير بس',()=>{
 const w=readFileSync(new URL('../bot/cloudflare/worker.js',import.meta.url),'utf8');
 assert.match(w,/if \(!isAdmin\(identity\)\) return json\(\{error:'NOT_AUTHORIZED'\}, 403\)/);
 assert.match(w,/isFullOperator\(identity, env\) && !!identity\.csrf_token/);
 assert.doesNotMatch(w,/isFullAdmin/);
 assert.match(w,/r === 'manager' && directorFull\(env\)/);
 assert.match(w,/pinRole\(env, pin\) !== 'manager'\) return json\(\{ ok: false, error: 'القرار للمدير بس'/);
 assert.doesNotMatch(w,/identity\.role === 'owner'/);
 const cfg=readFileSync(new URL('../wrangler.jsonc',import.meta.url),'utf8');
 assert.match(cfg,/"SUHAIL_DIRECTOR_FULL": "1"/);
});

test('التطبيق الجديد: ctx.admin للمالك، وبلاطات الإدارة محجوبة عن المدير',()=>{
 const t=readFileSync(new URL('../bot/cloudflare/app/src/tools.mjs',import.meta.url),'utf8');
 const m=readFileSync(new URL('../bot/cloudflare/app/src/main.mjs',import.meta.url),'utf8');
 assert.match(m,/get admin\(\)\{return state\.session\?\.role==='owner'/);
 assert.doesNotMatch(t+m,/ctx\.full/);
 for(const href of ['costs.html','health.html','ai-providers.html',"'/hq'"]){
  const row=t.split('\n').find(l=>l.includes(href));assert.ok(row&&/admin:true/.test(row),href);
 }
 assert.match(t,/\(!t\.admin\|\|ctx\.admin\)/);
});
