// SKILLS-REGISTRY مرحلة 1: السجل وصفي فقط؛ هذا الاختبار يمنع تقادمه (docs/SKILLS_REGISTRY_DESIGN_AR.md §4).
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync,readdirSync,statSync} from 'node:fs';
import {join,relative} from 'node:path';
import {SKILLS} from '../bot/cloudflare/aqsa-integration/skills.mjs';
import {CAPABILITIES} from '../bot/cloudflare/aqsa-integration/policy.mjs';
import * as validation from '../bot/cloudflare/aqsa-executor/validation.mjs';
import {parseIntent,LLM_ALLOWED_INTENTS} from '../bot/cloudflare/aqsa-executor/intents.mjs';
import {TOOL_NAMES} from '../bot/cloudflare/suhail-brain/registry.mjs';
import {COMMAND_GROUPS,QUICK} from '../bot/cloudflare/suhail-app/src/commands.mjs';
import {classifyOfficeCommand} from '../bot/cloudflare/suhail-app/src/office-intents.mjs';
import {stageCommand} from '../bot/cloudflare/suhail-app/src/board.mjs';

const ROOT=new URL('..',import.meta.url).pathname;
const CF='bot/cloudflare/';
const src=p=>readFileSync(join(ROOT,p),'utf8');
const skills=Object.entries(SKILLS);
const entries=key=>new Set(skills.flatMap(([,s])=>s.entry[key]||[]));
const setOf=names=>new Set(names.flatMap(n=>[...(validation[n] instanceof Set?validation[n]:Object.keys(validation[n]))]));

// ---- استثناءات معلنة (كل وحدة تصغر مع الوقت؛ الاختبار يفشل إذا صارت قديمة) ----
// 1) مهارات بلا قدرة خاصة (واجهة/تحويل/وحدات تفحص نفسها).
const NO_CAPABILITY=new Set(['ui.local','ui.screen','chat.clarify','chat.approval','chat.turn','suhail.channels','mcp.nexus','mcp.r0']);
// 2) today.check فارغ = ماكو فحص هوية/قدرة فعلي اليوم (فجوات §2.3 بالتصميم).
const EMPTY_TODAY_CHECK=new Set(['laptop.status','laptop.command','factory.command','mcp.nexus']);
// 3) effect من print|send|device بلا confirm. كل واحد فجوة أو سبب معلن.
const NO_CONFIRM_EXCEPTIONS={
 'archive.print':'فجوة §2.4: printpath من الأرشيف بدون موافقة تلغرام',
 'laptop.print':'فجوة §2.4: print/printfile/printpath بـ PC_KEY بدون موافقة',
 'laptop.command':'بوابة PC_KEY/PIN؛ الحساس منها بـ laptop.sensitive',
 'factory.command':'بوابة PC_KEY؛ الحساس منها بـ factory.sensitive',
 'notification.create':'إشعار داخلي بالتطبيق، مو رسالة خارجية'
};
// 4) مسارات HTTP بقناة الأجهزة (توقيع الجهاز، مو جلسة مستخدم)، خارج نطاق السجل.
const DEVICE_CHANNEL_PREFIXES=['/api/aqsa/v1/agent/'];
// 5) أدوات/قوائم داخل worker.js: تُقرا بـ regex من المصدر الحالي. تنتظر بطاقة تصدير (export) تنقلها لوحدة قابلة للاستيراد.
const WORKER_SRC='bot/cloudflare/worker.js'; // تنتظر بطاقة تصدير
// 6) تباعد حقيقي بين القوائم المكررة (يُسجَّل ما يُصلَّح بالكود). فاضي = ماكو تباعد.
const KNOWN_DIVERGENCE={laptopOps:[],factoryOps:[]};

const sliceBlock=(text,startRe)=>{
 const m=startRe.exec(text);assert.ok(m,'block not found: '+startRe);
 const from=m.index+m[0].length;const end=text.slice(from).search(/\n\s*[\]}];/);
 return text.slice(from,end<0?undefined:from+end);
};
const workerText=src(WORKER_SRC);
const approveOps=new Set([...sliceBlock(workerText,/const APPROVE_OPS = \{/).matchAll(/^\s+(\w+):/gm)].map(m=>m[1]));
const factoryApprove=new Set([...sliceBlock(workerText,/const FACTORY_APPROVE = \{/).matchAll(/^\s+(\w+):/gm)].map(m=>m[1]));
const quoted=block=>new Set([...block.matchAll(/'(\w+)'/g)].map(m=>m[1]));
const workerFactoryFileOps=quoted(workerText.match(/const FACTORY_FILE_OPS = \[([^\]]*)\]/)[1]);
const workerFactoryOps=quoted(workerText.match(/const FACTORY_OPS = \[([^\]]*)\]/)[1]);
const workerPcOps=quoted(workerText.match(/const PC_OPS = \[([^\]]*)\]/)[1]);
const mcpTools=new Set([
 ...[...sliceBlock(workerText,/const MCP_TOOLS = \[/).matchAll(/\{ name: '(\w+)'/g)].map(m=>m[1]),
 ...[...sliceBlock(workerText,/const SUHAIL_R0_TOOL = \{/).matchAll(/name: '(\w+)'/g)].map(m=>m[1])
]);
const eq=(a,b,msg)=>assert.deepEqual([...a].sort(),[...b].sort(),msg);

test('كل مهارة مكتملة الحقول وملفات اختبارها موجودة',()=>{
 assert.ok(skills.length>=30);
 for(const [id,s] of skills){
  assert.match(id,/^[a-z0-9]+\.[a-z0-9_]+$/,id);
  for(const k of ['version','title','capability','stepUp','confirm','cost','effect','limits','entry','tests','today'])assert.ok(k in s,id+' missing '+k);
  assert.ok(Number.isInteger(s.version)&&s.version>=1,id);
  assert.ok(['read','draft','device','print','send','admin'].includes(s.effect),id+' effect');
  assert.ok([null,'telegram','decision','pin'].includes(s.confirm),id+' confirm');
  assert.ok(['none','ai_budget','web_search'].includes(s.cost),id+' cost');
  assert.equal(typeof s.today.check,'string',id);
  assert.ok(Object.keys(s.entry).length>0,id+' no entry');
  for(const t of s.tests)assert.ok(existsSync(join(ROOT,t)),id+' test missing: '+t);
 }
});

test('تغطية: أدوات المحادثة والنوايا وأوامر اللابتوب/المصنع وMCP والمسارات كلها إلها مهارة',()=>{
 const chat=entries('chat'),intent=entries('intent'),mcp=entries('mcp');
 for(const n of TOOL_NAMES)assert.ok(chat.has(n),'brain tool without skill: '+n);
 const intentNames=new Set([...LLM_ALLOWED_INTENTS,
  ...[...src(CF+'aqsa-integration/service.mjs').match(/CANONICAL_TURNS=new Set\(\[([^\]]*)\]/)[1].matchAll(/'(\w+)'/g)].map(m=>m[1]),
  ...[...src(CF+'aqsa-executor/executor.mjs').matchAll(/case '(\w+)':/g)].map(m=>m[1]),
  ...[...src(CF+'aqsa-executor/intents.mjs').matchAll(/intent:'(\w+)'/g)].map(m=>m[1]),
  ...[...src(CF+'suhail-brain/interpret.mjs').matchAll(/intent:'(\w+)'/g)].map(m=>m[1])]);
 for(const n of intentNames)assert.ok(intent.has(n),'intent without skill: '+n);
 const lap=new Set(),fac=new Set();
 for(const [,s] of skills){
  for(const n of s.entry.laptopSets||[])for(const op of setOf([n]))lap.add(op);
  for(const n of s.entry.factorySets||[])for(const op of setOf([n]))fac.add(op);
 }
 for(const op of Object.keys(validation.LAPTOP_COMMANDS))assert.ok(lap.has(op),'laptop op without skill: '+op);
 for(const op of Object.keys(validation.FACTORY_COMMANDS))assert.ok(fac.has(op),'factory op without skill: '+op);
 eq(mcpTools,[...mcp],'MCP tools (worker.js source) vs registry');
 assert.ok(mcpTools.size>=4);
 // local UI commands
 const localTypes=new Set([...src(CF+'suhail-app/src/office-intents.mjs').matchAll(/type:'(\w+)'/g),
  ...src(CF+'suhail-app/src/local-controls.mjs').matchAll(/type:'(\w+)'/g),
  ...src(CF+'suhail-app/src/board.mjs').matchAll(/type:'(\w+)'/g)].map(m=>m[1]));
 const local=entries('local');
 for(const t of localTypes)assert.ok(local.has(t),'local command without skill: '+t);
 // HTTP routes
 const files=['aqsa-integration/suhail-v2.mjs','aqsa-integration/archive.mjs','aqsa-integration/evidence-api.mjs',
  'aqsa-integration/devices-api.mjs','aqsa-executor/routes.mjs','suhail-pricing/api.mjs'];
 const apis=[...entries('api')];
 for(const f of files){
  for(const m of src(CF+f).matchAll(/'(\/api\/aqsa\/v1\/[A-Za-z0-9/_-]*)'/g)){
   const p=m[1].replace(/\/$/,'');
   if(DEVICE_CHANNEL_PREFIXES.some(d=>(p+'/').startsWith(d)))continue;
   assert.ok(apis.some(a=>p===a||p.startsWith(a+'/')||a.startsWith(p+'/')),`route without skill: ${p} (${f})`);
  }
 }
 // archive sub-paths are built from a table, so check them explicitly
 for(const sub of ['list','search','file','drive-search','drive-file','print','print-status'])
  assert.ok(apis.includes('/api/aqsa/v1/archive/'+sub),'archive/'+sub);
 assert.ok(apis.includes('/api/aqsa/v1/pricing'));
});

test('كل جملة say بأزرار commands.mjs تنحل لمهارة',()=>{
 const intent=entries('intent'),local=entries('local');
 const says=[...COMMAND_GROUPS.flatMap(g=>g.items),...QUICK].filter(i=>i.say).map(i=>i.say);
 assert.ok(says.length>=20);
 for(const say of says){
  const l=classifyOfficeCommand(say)||stageCommand(say);
  if(l){assert.ok(local.has(l.type),`say "${say}" -> local ${l.type} without skill`);continue;}
  const p=parseIntent(say,{selectedTenderId:'x'});
  assert.ok(intent.has(p.intent)&&p.intent!=='unknown',`say "${say}" -> ${p.intent} without skill`);
 }
});

test('كل capability بالسجل موجودة بـ CAPABILITIES، والفارغة بقائمة معلنة',()=>{
 for(const [id,s] of skills){
  if(s.capability===null){assert.ok(NO_CAPABILITY.has(id),id+' has null capability but is not declared');continue;}
  assert.ok(Object.hasOwn(CAPABILITIES,s.capability),id+' unknown capability '+s.capability);
  assert.ok(!NO_CAPABILITY.has(id),id+' declared no-capability but has one');
 }
 for(const id of NO_CAPABILITY)assert.equal(SKILLS[id]?.capability,null,id+' stale exception');
});

test('today.check مو فارغ إلا بقائمة معلنة (وتصغر مع الوقت)',()=>{
 for(const [id,s] of skills)assert.equal(s.today.check==='',EMPTY_TODAY_CHECK.has(id),id+' today.check vs declared list');
 for(const id of EMPTY_TODAY_CHECK)assert.ok(SKILLS[id],id+' stale exception');
});

test('القوائم الحساسة المكررة متطابقة',()=>{
 eq(validation.LAPTOP_SENSITIVE,approveOps,'LAPTOP_SENSITIVE vs APPROVE_OPS');
 eq(validation.FACTORY_SENSITIVE,factoryApprove,'FACTORY_SENSITIVE vs FACTORY_APPROVE');
 eq(validation.FACTORY_FILE_OPS,workerFactoryFileOps,'FACTORY_FILE_OPS');
 // أوامر مسموحة بـ worker.js مقابل المخطط (التباعد الحقيقي يُعلن بـ KNOWN_DIVERGENCE ولا يُصلح هنا)
 const lapWorker=new Set([...workerPcOps,...approveOps]);
 const lapSchema=new Set(Object.keys(validation.LAPTOP_COMMANDS));
 for(const op of lapWorker)if(!KNOWN_DIVERGENCE.laptopOps.includes(op))assert.ok(lapSchema.has(op),'worker.js op not in LAPTOP_COMMANDS: '+op);
 eq(workerFactoryOps,Object.keys(validation.FACTORY_COMMANDS),'FACTORY_OPS vs FACTORY_COMMANDS');
 for(const op of validation.PRINT_OPS)assert.ok(validation.LAPTOP_COMMANDS[op],'PRINT_OPS not in LAPTOP_COMMANDS: '+op);
 for(const op of validation.LAPTOP_SENSITIVE)assert.ok(validation.LAPTOP_COMMANDS[op],op);
});

test('كل effect من print|send|device إله confirm أو استثناء معلن',()=>{
 for(const [id,s] of skills){
  const needs=['print','send','device'].includes(s.effect);
  if(needs&&!s.confirm)assert.ok(NO_CONFIRM_EXCEPTIONS[id],id+' needs confirm or a declared exception');
  if(!needs||s.confirm)assert.ok(!NO_CONFIRM_EXCEPTIONS[id],id+' stale confirm exception');
 }
 for(const id of Object.keys(NO_CONFIRM_EXCEPTIONS))assert.ok(SKILLS[id],id+' stale exception');
});

test('skills.mjs وصفي: ما يستورده أي ملف تشغيل',()=>{
 const walk=d=>readdirSync(d).flatMap(n=>{
  if(['node_modules','.git','single','test','tests'].includes(n))return [];
  const p=join(d,n);return statSync(p).isDirectory()?walk(p):/\.(mjs|js)$/.test(n)?[p]:[];
 });
 for(const d of ['bot','scripts','src'])if(existsSync(join(ROOT,d)))
  for(const f of walk(join(ROOT,d))){
   if(f.endsWith('aqsa-integration/skills.mjs'))continue;
   assert.ok(!/skills\.mjs/.test(readFileSync(f,'utf8')),'runtime file imports skills.mjs: '+relative(ROOT,f));
  }
});
