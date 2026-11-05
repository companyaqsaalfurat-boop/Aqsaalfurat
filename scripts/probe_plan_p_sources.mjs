// Opt-in read-only live source probe. Sends only fixed public SKUs to the store.
import fs from 'node:fs';
import {startPricingPreview} from './plan_p_web_preview.mjs';
const app=await startPricingPreview({liveSources:true});
try{
 const origin=app.origin;
 const login=await app.service.fetch(new Request(origin+'/api/aqsa/v1/session/login',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({pin:'DEV-ONLY'})}));
 if(!login.ok)throw Error('test_login_failed');
 const cookie=login.headers.get('set-cookie').split(';')[0],csrf=(await login.json()).csrf_token;
 const input=JSON.parse(fs.readFileSync(new URL('../examples/plan-p-web-LMD17-review.json',import.meta.url),'utf8'));
 const post=(path,body)=>app.service.fetch(new Request(origin+'/api/aqsa/v1/pricing'+path,{method:'POST',headers:{origin,cookie,'content-type':'application/json','x-aqsa-csrf':csrf},body:JSON.stringify(body)}));
 const created=await post('/drafts',{input,expected_version:null});if(!created.ok)throw Error(await created.text());
 const first=await created.json();
 const searched=await post('/tenders/LMD17-2026/search',{expected_version:first.result.version});
 if(!searched.ok)throw Error(await searched.text());
 const saved=await searched.json(),r=saved.result;
 const observed=Object.entries(r.market_results_by_boq).flatMap(([boq,x])=>x.observations.map(o=>({boq_id:boq,amount:o.amount,currency:o.currency,price_unit:o.price_unit,source_url:o.source_url,vendor_description:o.description,specification_match:o.specification_match,observed_at:o.observed_at})));
 const summary={test:'actual public source API + nine actual BOQ rows + server computation + local D1-compatible storage',
  production_data_used:false,revision:saved.revision,source_candidates:observed,indicative_coverage:r.indicative_preview.summary.coverage,
  can_submit:r.can_submit,official_document_allowed:r.official_document_allowed};
 fs.writeFileSync(new URL('../docs/plan-p-integration/LIVE_SOURCE_PROBE_2026-11-05.json',import.meta.url),JSON.stringify({summary,result:r},null,2));
 console.log(JSON.stringify(summary,null,2));
}finally{await app.close();}
