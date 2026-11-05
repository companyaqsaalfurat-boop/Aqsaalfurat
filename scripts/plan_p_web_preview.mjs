// Isolated localhost integration harness. No production bindings, prices or secrets.
import http from 'node:http';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {createLiveService} from '../bot/cloudflare/aqsa-integration/service.mjs';
import {createPricingApi} from '../bot/cloudflare/suhail-pricing/api.mjs';
import {createIraqiCatalogueSearch} from '../bot/cloudflare/suhail-pricing/sources.mjs';
import {D1Store} from '../bot/cloudflare/aqsa-executor/d1-store.mjs';
import {sqliteD1} from '../tests/helpers/d1.mjs';
export async function startPricingPreview({port=0,liveSources=false,seedRecordedProbe=false,webPriceFinder=null}={}){
 const {db,adapter}=sqliteD1();
 db.exec(readFileSync(new URL('../bot/cloudflare/suhail-pricing/001_pricing_versions.sql',import.meta.url),'utf8'));
 const assets=JSON.parse(readFileSync(new URL('../bot/cloudflare/aqsa-integration/dev-assets.json',import.meta.url),'utf8'));
 let service;
 const server=http.createServer(async(req,res)=>{
  try{
   if(req.headers.host!==new URL(origin).host){res.writeHead(403);res.end();return;}
   const chunks=[];let size=0;for await(const chunk of req){size+=chunk.length;if(size>131072){res.writeHead(413);res.end();return;}chunks.push(chunk);}
   const request=new Request(origin+req.url,{method:req.method,headers:req.headers,...(!['GET','HEAD'].includes(req.method)?{body:Buffer.concat(chunks)}:{})});
   const path=new URL(request.url).pathname;
   let response;
   if(path.startsWith('/api/'))response=await service.fetch(request);
   else if(assets[path])response=new Response(assets[path].body,{headers:{'content-type':assets[path].type,
    'cache-control':'no-store','content-security-policy':"default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'self'"}});
   else response=new Response('Not found',{status:404});
   res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()));
  }catch{res.writeHead(500);res.end('Preview failed');}
 });
 await new Promise(resolve=>server.listen(port,'127.0.0.1',resolve));
 const origin='http://127.0.0.1:'+server.address().port;
 service=createLiveService({store:new D1Store(adapter),businessPorts:{},secret:crypto.randomUUID()+crypto.randomUUID(),origin,
  secure:false,development:true,companies:['TEST_COMPANY'],resolvePin:async pin=>pin==='DEV-ONLY'?{userId:'test-owner',role:'owner',companyId:'TEST_COMPANY',secretFp:'test-only'}:null,
  currentFp:async()=> 'test-only',pricingFactory:({auth})=>createPricingApi({db:adapter,enabled:true,verifySession:auth.verify,
   searchPricesFactory:liveSources?()=>createIraqiCatalogueSearch():null,webPriceFinder})});
 if(seedRecordedProbe){
  const probe=JSON.parse(readFileSync(new URL('../docs/plan-p-integration/LIVE_SOURCE_PROBE_2026-11-05.json',import.meta.url),'utf8'));
  const input=JSON.parse(readFileSync(new URL('../examples/plan-p-web-LMD17-review.json',import.meta.url),'utf8'));
  if(probe.result.can_submit!==false||probe.result.official_document_allowed!==false)throw Error('non_authorizing_fixture_required');
  input.market_results_by_boq=probe.result.market_results_by_boq;
  db.prepare('INSERT INTO suhail_pricing_versions (company_id,tender_id,revision,pricing_version,input_json,result_json,actor_id,action,reason,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
   .run('TEST_COMPANY',probe.result.tender_id,1,probe.result.version,JSON.stringify(input),JSON.stringify(probe.result),
    'recorded-probe','test-fixture','Recorded public price observation; not a fresh lookup',new Date().toISOString());
 }
 return {origin,service,db,async close(){await new Promise(r=>server.close(r));db.close();}};
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 const app=await startPricingPreview({port:Number(process.env.SUHAIL_PRICING_PREVIEW_PORT??4186),liveSources:process.env.SUHAIL_PRICING_SOURCES_ENABLED==='1',seedRecordedProbe:process.env.SUHAIL_PRICING_PREVIEW_RECORDED==='1'});
 console.log('Isolated pricing preview: '+app.origin+'/suhail-app/pricing.html — test PIN DEV-ONLY');
}
