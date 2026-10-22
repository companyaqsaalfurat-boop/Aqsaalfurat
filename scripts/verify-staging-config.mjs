// Read-only staging guard. Does not call Cloudflare or deploy.
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
const path=process.argv[2] || 'wrangler.staging.jsonc';
const parse=file=>JSON.parse(readFileSync(resolve(file),'utf8').replace(/^\s*\/\/[^\n]*$/gm,''));
function check(){
 if(/template/i.test(path))throw new Error('TEMPLATE_IS_NOT_DEPLOYABLE');
 const prod=parse('wrangler.jsonc'),stage=parse(path);
 const eq=(a,b)=>String(a??'')===String(b??'');
 if(!/staging/i.test(stage.name||'')||eq(prod.name,stage.name)||/REPLACE/i.test(stage.name||''))
  throw new Error('STAGING_WORKER_NAME_REQUIRED');
 const kv=stage.kv_namespaces?.find(x=>x.binding==='OFFICE_KV')?.id;
 const d1=stage.d1_databases?.find(x=>x.binding==='AQSA_LIVE_DB');
 if(!/^[0-9a-f]{32}$/i.test(kv||'')||eq(kv,prod.kv_namespaces?.[0]?.id))
  throw new Error('DEDICATED_STAGING_KV_REQUIRED');
 if(!/^[0-9a-f-]{36}$/i.test(d1?.database_id||'')||
    eq(d1?.database_id,prod.d1_databases?.[0]?.database_id)||
    eq(d1?.database_name,prod.d1_databases?.[0]?.database_name))
  throw new Error('DEDICATED_STAGING_D1_REQUIRED');
 const origins=String(stage.vars?.AQSA_LIVE_ORIGIN||'').split(',').map(x=>x.trim());
 const prodOrigins=String(prod.vars?.AQSA_LIVE_ORIGIN||'').split(',').map(x=>x.trim());
 if(origins.length!==1||!origins[0].startsWith('https://')||
   origins[0].includes('REPLACE')||prodOrigins.includes(origins[0]))
  throw new Error('DEDICATED_STAGING_ORIGIN_REQUIRED');
 if(stage.vars?.AQSA_LIVE_ENABLED!=='0'&&stage.vars?.AQSA_LIVE_ENABLED!=='1')
  throw new Error('EXPLICIT_LIVE_FLAG_REQUIRED');
 if(stage.vars?.AQSA_LIVE_ENABLED==='1'&&!stage.durable_objects?.bindings?.some(x=>x.name==='AQSA_DECISION_GATE'))
  throw new Error('DECISION_GATE_REQUIRED');
 if((stage.triggers?.crons||[]).length)throw new Error('NO_STAGING_CRONS_ALLOWED');
 console.log('PASS: distinct staging worker, KV, D1 and origin. NO deployment performed.');
}
try{check();}catch(e){console.error('STAGING_BLOCKED:',e.message);process.exitCode=1;}
