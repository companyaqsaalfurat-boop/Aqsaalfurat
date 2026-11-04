import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { rateTender } from '../bot/cloudflare/itp-rating/rating.mjs';
const cfg = { cap: 1000, skip: ['9'], skipWords: ['أدوية'] };
test('rates eligible, incomplete and excluded tenders', () => {
  assert.equal(rateTender({ id: '1', gov: 'كركوك', cost: 500 }, {}, cfg).color, 'green');
  assert.equal(rateTender({ id: '2', gov: 'كركوك' }, {}, cfg).color, 'yellow');
  assert.equal(rateTender({ id: '3', gov: 'البصرة', cost: 500 }, {}, cfg).color, 'red');
  assert.equal(rateTender({ id: '4', gov: 'بغداد', cost: 1001 }, {}, cfg).color, 'red');
  assert.equal(rateTender({ id: '9', gov: 'بغداد', cost: 500 }, {}, cfg).color, 'red');
  assert.equal(rateTender({ id: '5', gov: 'بغداد', title: 'تجهيز أدوية', cost: 500 }, {}, cfg).color, 'red');
  assert.equal(rateTender({ id: '6', gov: 'بغداد', cost: 500 }, {}, {}).color, 'yellow');
});

test('green warns when there is no completed similar work', () => {
  const r = rateTender({ gov: 'كركوك', cost: 500 }, { similar_works: [{ note: 'قيد التنفيذ' }] }, cfg);
  assert.equal(r.color, 'green');
  assert.ok(r.reasons.includes('ماكو عمل مماثل منجز مسجّل'));
});

test('notification selection is unchanged when disabled and green-only when enabled', async () => {
  const { selectRatedAlerts } = await import('../bot/cloudflare/itp-rating/rating.mjs');
  const items = [{ id: 1, rating: {color: 'green'} }, {id: 2, rating: {color: 'yellow'}}, {id: 3, rating: {color: 'red'}}];
  assert.deepEqual(selectRatedAlerts(items, false), items);
  assert.deepEqual(selectRatedAlerts(items, true).map(t => t.id), [1]);
});

test('fixtures explain every rating decision', () => {
 const cases=[
  [{id:1,gov:'كركوك',title:'تجهيز كيبلات كهربائية',cost:800},cfg,'green','ماكو عمل مماثل منجز مسجّل'],
  [{id:2,gov:'نينوى',title:'إنشاء مدرسة',cost:''},cfg,'yellow','الكلفة غير متوفرة'],
  [{id:3,gov:'بغداد',title:'صيانة بناية',cost:500},{},'yellow','سقف الدرجة الخامسة غير مضبوط'],
  [{id:4,gov:'البصرة',title:'تأهيل طريق',cost:500},cfg,'red','المحافظة خارج نطاق الاهتمام'],
  [{id:5,gov:'صلاح الدين',title:'تأهيل شبكة',cost:1001},cfg,'red','الكلفة فوق سقف الدرجة الخامسة'],
  [{id:'9',gov:'بغداد',title:'أعمال كهربائية',cost:500},cfg,'red','الصنف أو المناقصة خارج الاهتمام'],
  [{id:7,gov:'بغداد',title:'تجهيز أدوية',cost:500},cfg,'red','الصنف أو المناقصة خارج الاهتمام']
 ];
 for(const [t,c,color,reason] of cases){const result=rateTender(t,{},c);assert.equal(result.color,color);assert.ok(result.reasons.includes(reason));}
});

test('real scheduled worker keeps legacy sending when disabled and filters rated alerts when enabled', async () => {
 const {default:worker}=await import('../bot/single/worker.js');
 const previousFetch=globalThis.fetch;
 async function run(enabled){
  const store=new Map([['itp:seen','["old"]']]); const sent=[]; const pending=[];
  const kv={get:async k=>store.get(k)??null,put:async(k,v)=>{store.set(k,v)}};
  const rows=[{tenderId:'a',title:'تجهيز كيبلات كركوك',status:'Published',estimatedCost:500,closeDate:'2099-01-01T00:00:00Z',publishDate:'2026-11-04T00:00:00Z',organization:{name:'كهرباء كركوك'}},{tenderId:'b',title:'صيانة بغداد',status:'Published',closeDate:'2099-01-01T00:00:00Z',publishDate:'2026-11-04T00:00:00Z',organization:{name:'بغداد'}}];
  globalThis.fetch=async(url,options)=>{url=String(url);if(url.includes('api.itp.iq'))return Response.json({data:rows});if(url==='https://gas.example')return Response.json({ok:true,skip:[]});if(url.includes('api.telegram.org')){sent.push(JSON.parse(options.body));return Response.json({ok:true});}throw Error('unexpected fetch');};
  const env={OFFICE_KV:kv,TG_TOKEN:'dummy',OWNER_ID:'1',ITP_ALERTS_MANAGER:'0',GAS_URL:'https://gas.example',API_KEY:'dummy',AQSA_GRADE_CAP_IQD:'1000',ITP_RATING_ENABLED:enabled?'1':'0'};
  await worker.scheduled({},env,{waitUntil:p=>pending.push(p)});await Promise.all(pending);return {sent,cache:JSON.parse(store.get('itp'))};
 }
 try {const old=await run(false), rated=await run(true);assert.equal(old.sent.length,1);assert.match(old.sent[0].text,/صيانة بغداد/);assert.equal(rated.sent.length,1);assert.doesNotMatch(rated.sent[0].text,/صيانة بغداد/);assert.match(rated.sent[0].text,/🟡 تحتاج معلومات: 1/);assert.equal(rated.cache.items.find(t=>t.id==='b').rating.color,'yellow');} finally {globalThis.fetch=previousFetch;}
});

test('a non-IQD estimate is unknown until converted',()=>{
 const r=rateTender({gov:'بغداد',cost:500,cur:'USD'}, {}, cfg);
 assert.equal(r.color,'yellow');assert.ok(r.reasons.includes('عملة الكلفة تحتاج تحويل للدينار'));
});

test('construction and electrical interests reject known unrelated categories and flag unclear subjects',()=>{
 const interest={...cfg,interestOnly:true};
 assert.equal(rateTender({gov:'كركوك',title:'تجهيز كيبلات كهربائية',cost:500}, {}, interest).color,'green');
 assert.equal(rateTender({gov:'نينوى',title:'إنشاء مدرسة',cost:500}, {}, interest).color,'green');
 assert.equal(rateTender({gov:'بغداد',title:'تجهيز مواد غذائية',cost:500}, {}, interest).color,'red');
 assert.equal(rateTender({gov:'بغداد',title:'تجهيز مواد عامة',cost:500}, {}, interest).color,'yellow');
});
