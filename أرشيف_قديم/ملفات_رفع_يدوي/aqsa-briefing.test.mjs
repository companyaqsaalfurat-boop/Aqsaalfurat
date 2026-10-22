import test from 'node:test';
import assert from 'node:assert/strict';
import {buildBriefing,daysToDeadline,briefingFetch} from '../bot/cloudflare/aqsa-integration/briefing.mjs';
const NOW=Date.parse('2026-10-20T09:00:00Z');
test('Baghdad deadlines never turn invalid or overdue tenders into alerts',()=>{
 assert.equal(daysToDeadline('2026-10-20',NOW),0);
 assert.equal(daysToDeadline('2026-10-22',NOW),2);
 assert.equal(daysToDeadline('2026-10-19',NOW),-1);
 assert.equal(daysToDeadline('2026-02-30',NOW),null);
 assert.equal(daysToDeadline('unknown',NOW),null);
});
test('briefing reports only available data and no fabricated completed tasks',()=>{
 const b=buildBriefing({identity:{role:'owner'},jobs:[{job_id:'1',title:'مهمة',state:'offline',updated_at:123}],tenders:[
  {id:'A',title:'مناقصة قريبة',deadline:'2026-10-21'},
  {id:'B',title:'مناقصة قديمة',deadline:'2026-10-01'}
 ],approvals:2,now:NOW});
 assert.equal(b.counts.active_jobs,1);
 assert.equal(b.counts.attention_jobs,1);
 assert.equal(b.counts.pending_approvals,2);
 assert.equal(b.counts.urgent_tenders,1);
 assert.equal(b.events.length,2);
 assert.equal(b.sources.telegram,'not_configured');
 const employee=buildBriefing({identity:{role:'director'},jobs:[],now:NOW,tendersAvailable:false});
 assert.equal(employee.counts.pending_approvals,null);
 assert.equal(employee.sources.tenders,false);
 assert.match(employee.morning,/جزئي/);
});
test('briefing requires verified session and scopes second person to own jobs',async()=>{
 const rows=[];
 const db={prepare(sql){rows.push(sql);return {
  bind(id){assert.equal(id,'second-person');return this;},
  async all(){return {results:[]};},
  async first(){return {count:0};}
 };}};
 const auth={async verify(req){assert.equal(req.method,'GET');return {verified:true,role:'director',userId:'second-person'};}};
 const req=new Request('https://example.com/api/aqsa/v1/briefing');
 const res=await briefingFetch(req,{auth,store:{db},businessPorts:{async listTenders(){return [];}},now:()=>NOW});
 assert.equal(res.status,200);
 assert.equal((await res.json()).audience,'own_jobs');
 assert.ok(rows.length);
 assert.ok(rows.every(s=>s.includes('WHERE user_id=?')));
});
test('briefing returns no data when auth fails',async()=>{
 await assert.rejects(()=>briefingFetch(new Request('https://example.com/api/aqsa/v1/briefing'),{
  auth:{async verify(){throw Error('UNAUTHENTICATED');}},
  store:{db:{prepare(){throw Error('should not read');}}},
  businessPorts:{async listTenders(){throw Error('should not read');}}
 }),/UNAUTHENTICATED/);
});
