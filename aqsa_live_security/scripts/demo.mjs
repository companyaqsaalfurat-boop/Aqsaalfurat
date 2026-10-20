// Entirely local harmless demo. Uses synthetic identities and in-memory SQLite.
// Do NOT copy the fake identity resolvers into any real Worker endpoint.
import { createLocalD1 } from '../test/local-d1.mjs';
import { createApprovalGate } from '../src/approval-gate.mjs';
import { suggestIraqiIntent } from '../src/iraqi-intents.mjs';
import { createReadOnlyLive } from '../src/live-readonly.mjs';
import { createUsageLedger } from '../src/budget-policy.mjs';

const db = createLocalD1();
const now = Math.floor(Date.now()/1000);
const harith = {type:'human',verified:true,userId:'test_harith',
  role:'owner',stepUpVerified:true,stepUpAt:now};
const hussein = {type:'human',verified:true,userId:'test_hussein',
  role:'director',stepUpVerified:true,stepUpAt:now};
const backend = {type:'service',verified:true,serviceId:'aqsa_internal_dispatcher'};
const agent = {type:'agent',verified:true,agentId:'test_agent',capability:'mock_noop_only'};
const gate = createApprovalGate({
  db, clock:()=>now,
  verifySession:async c=>c?.type==='human'?c:null,
  verifyService:async c=>c?.type==='service'?c:null,
  verifyMockAgent:async c=>c?.type==='agent'?c:null,
});
try {
  const spoken = 'يا أقصى، شوفلي مناقصات الكهرباء بكركوك';
  console.log('IQ', spoken, suggestIraqiIntent(spoken));
  const approval = await gate.requestApproval({context:harith,
    action:'mock_noop',targetRef:'test:noop',payload:{},
    requestKey:'demo_request_20261020'});
  console.log('REQUEST', approval);
  console.log('APPROVE', await gate.approve({context:hussein,
    approvalId:approval.approvalId}));
  const job = await gate.enqueueNoop({context:backend, approvalId:approval.approvalId,
    dispatchKey:'demo_dispatch_20261020'});
  console.log('QUEUED', job);
  const lease = await gate.leaseNoop({context:agent});
  console.log('LEASE', {job_id:lease.job_id,attempt:lease.attempt});
  console.log('RESULT',await gate.completeNoop({context:agent,
    jobId:lease.job_id,leaseToken:lease.lease_token,success:true}));
  console.log('STATUS',await gate.readJob({context:harith,jobId:job.job_id}));
  const sessions=new Map();
  const readonly=createReadOnlyLive({
    verifySession:async c=>c?.type==='human'?c:null,
    source:{
      async listTenders(){return {
        sourceLabel:'synthetic_demo_only',capturedAt:now,
        records:[
          {id:'TEST-T-1',title:'توريد معدات كهرباء - تجربة',governorate:'Kirkuk',
            sector:'electricity',deadline:'2027-02-10',requirements:null},
          {id:'TEST-T-2',title:'تأهيل محطة - تجربة',governorate:'Kirkuk',
            sector:'electricity',deadline:'2027-03-10',requirements:['وثيقة اختبار']}
        ],
      };},
      async getCompanyCapabilities(){return {sectors:['electricity'],documents:[]};},
    },
    sessionStore:{
      async load(k){return sessions.get(k)??null;},
      async save(k,v){sessions.set(k,v);},
    },
    clock:()=>now,
  });
  for(const phrase of ['شوفلي مناقصات الكهرباء بكركوك',
    'شوف الثانية','حلللي هاي المناقصة','اطبع الملف']) {
    const reply=await readonly.respond({context:hussein,utterance:phrase});
    console.log('READ-ONLY',phrase,reply.kind,reply.spoken);
    if(reply.executable!==false) throw new Error('demo_must_never_execute');
  }
  const period=new Date(now*1000).toISOString().slice(0,7);
  db.raw.prepare(`INSERT INTO aqsa_sec_usage_periods
    (period,cap_micro_usd,buffer_micro_usd) VALUES (?,?,?)`)
    .run(period,20_000_000,2_000_000);
  const ledger=createUsageLedger({
    db,verifyService:async c=>c?.type==='service'?c:null,clock:()=>now,
  });
  const reserved=await ledger.reserve({context:backend,
    requestKey:'demo_budget_20261020',forecastMicroUSD:50_000});
  if(!reserved.allow) throw new Error('simulation_allowance_failed');
  await ledger.abortBeforeStart({context:backend,reservationId:reserved.reservationId});
  console.log('COST RESERVATION ABORTED BEFORE ANY PROVIDER CALL',
    await ledger.summary({context:backend}));
  console.log('DEMO ONLY: no live identity, devices, D1, voice provider, document or printer was used.');
} finally {
  db.close();
}
