import {readFile} from 'node:fs/promises';
import {runBusinessTool,createMemoryPorts,suggestIntent} from '../src/index.mjs';
const fixture=JSON.parse(await readFile(new URL('../fixtures/synthetic-data.json',import.meta.url),'utf8'));
const ports=createMemoryPorts(fixture);
const ctx={user_id:'DEMO_USER',request_id:'DEMO_REQUEST',company_id:'DEMO_CO_A'};
const clock=()=>new Date('2026-10-20T12:00:00.000Z');
const calls=[
  ['search_tenders',{governorate:'Kirkuk'}],
  ['get_tender_details',{tender_id:'T-123'}],
  ['analyze_tender',{tender_id:'T-123'}],
  ['estimate_cost',{tender_id:'T-123'}],
  ['get_document_requirements',{tender_id:'T-123'}],
  ['search_suppliers',{item_id:'MAT-1',spec:'Copper cable DEMO 10 mm2',country:'Turkey'}],
  ['prepare_document_draft_spec',{tender_id:'T-123',company_id:'DEMO_CO_A',
    document_type:'authorization_letter',fields:{authorized_person:'شخص افتراضي',
      signatory_name:'موقّع افتراضي',subject:'اختبار فقط'}}]
];
for(const [tool,args] of calls) {
  const result=await runBusinessTool({tool,args,context:ctx},ports,{clock});
  if(!result.success)throw new Error(`Demo failed ${tool}: ${result.error.code}`);
  console.log(JSON.stringify({tool,success:result.success,
    summary:tool==='estimate_cost'?
      {complete:result.data.completeness,total:result.data.estimated_bid_total,currency:result.data.currency}:
      tool==='analyze_tender'?{flags:result.data.flags.map(f=>f.code),entry_decision:result.data.entry_decision}:
      tool==='prepare_document_draft_spec'?result.data.preview_metadata:
      {result_count:result.data.items?.length??result.data.results?.length??undefined}},null,2));
}
console.log(JSON.stringify(suggestIntent('سويلي تخويل للمناقصة',{trusted_session:{trusted:true,
  authorized_tender_ids:['T-123'],selected_tender_id:'T-123'}}),null,2));
console.log('DEMO_ONLY_NO_LIVE_ACTIONS');
