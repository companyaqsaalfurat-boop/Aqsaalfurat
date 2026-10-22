import http from 'node:http';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {createLiveService} from '../bot/cloudflare/aqsa-integration/service.mjs';
import {createSuhailV2Routes} from '../bot/cloudflare/aqsa-integration/suhail-v2.mjs';
import {MemoryStore} from '../bot/cloudflare/aqsa-executor/memory-store.mjs';
import {createMemoryPorts} from '../bot/aqsa-core/src/index.mjs';
import {signDevice} from '../bot/cloudflare/aqsa-executor/crypto.mjs';
import {json} from '../bot/cloudflare/aqsa-integration/session.mjs';
export async function startDevelopmentServer({port=4173,mockLaptop=true,fixtureData=null}={}){
 const fixture=fixtureData?structuredClone(fixtureData):JSON.parse(await readFile(new URL('../bot/aqsa-core/fixtures/synthetic-data.json',import.meta.url)));
 const assets=JSON.parse(await readFile(new URL('../bot/cloudflare/aqsa-integration/dev-assets.json',import.meta.url)));
 const store=new MemoryStore();const deviceSecret=crypto.randomUUID()+crypto.randomUUID();
 let origin,service,busy=false,timer;
 const server=http.createServer(async(req,res)=>{
  try{
   if(req.headers.host!==new URL(origin).host){res.writeHead(403);res.end();return;}
   const chunks=[];let bytes=0;for await(const chunk of req){bytes+=chunk.length;if(bytes>32768){res.writeHead(413);res.end();return;}chunks.push(chunk);}
   const request=new Request(origin+req.url,{method:req.method,headers:req.headers,...(!['GET','HEAD'].includes(req.method)?{body:Buffer.concat(chunks)}:{})});
   const path=new URL(request.url).pathname;
   let response;
   if(path.startsWith('/api/aqsa/v1/'))response=await service.fetch(request);
   else if(path==='/')response=new Response(assets['/aqsa-live/'].body,{headers:{'content-type':'text/html; charset=utf-8','cache-control':'no-store','permissions-policy':'microphone=(self), camera=()','x-content-type-options':'nosniff','content-security-policy':"default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; manifest-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"}});
   else if(assets[path])response=new Response(assets[path].body,{headers:{'content-type':assets[path].type,'cache-control':'no-store','x-content-type-options':'nosniff','permissions-policy':'microphone=(self), camera=()','content-security-policy':"default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; manifest-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"}});
   else response=json({error:'NOT_FOUND'},404);
   res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()));
  }catch{res.writeHead(500,{'content-type':'application/json'});res.end('{"error":"DEV_SERVER_ERROR"}');}
 });
 await new Promise(resolve=>server.listen(port,'127.0.0.1',resolve));origin='http://127.0.0.1:'+server.address().port;
 service=createLiveService({store,businessPorts:createMemoryPorts(fixture),secret:crypto.randomUUID()+crypto.randomUUID(),origin,secure:false,development:true,deviceSecrets:{dev_mock:deviceSecret},resolvePin:async pin=>pin==='DEV-ONLY'?{userId:'dev-owner',role:'owner',companyId:'DEMO_CO_A',secretFp:'dev-only'}:pin==='DEV-DIRECTOR'?{userId:'dev-director',role:'director',companyId:'DEMO_CO_A',secretFp:'dev-only'}:null,currentFp:async()=> 'dev-only',companies:['DEMO_CO_A','DEMO_CO_B'],
  // Existing development harness stays backward-compatible by default.
  // Explicitly opt in: SUHAIL_DEV_BRAIN_V2=1 npm run live:dev
  addonFactory:process.env.SUHAIL_DEV_BRAIN_V2==='1'?({auth,store,businessPorts})=>createSuhailV2Routes({
   verifySession:auth.verify,store,businessPorts,enabledBrain:true,
   bridgeToExistingUi:true,enabledNotifications:false
  }):null});
 async function signed(action,data={}){
  const path='/api/aqsa/v1/agent/'+action,body=JSON.stringify(data),timestamp=String(Math.floor(Date.now()/1000)),nonce=crypto.randomUUID();
  const signature=await signDevice({secret:deviceSecret,method:'POST',path,body,timestamp,nonce});
  return service.fetch(new Request(origin+path,{method:'POST',headers:{'x-aqsa-device-id':'dev_mock','x-aqsa-timestamp':timestamp,'x-aqsa-nonce':nonce,'x-aqsa-signature':signature},body}));
 }
 async function tick(){
  if(busy)return;busy=true;
  try{const {job}=await(await signed('claim')).json();if(!job)return;
   if(job.type!=='mock_noop')throw Error('MOCK_DEVICE_ONLY');
   await signed('ack',{job_id:job.job_id,lease_token:job.lease_token});
   await signed('result',{job_id:job.job_id,lease_token:job.lease_token,state:'completed',result:{label:'MOCK_NOOP_ONLY',real_laptop_used:false}});
  }finally{busy=false;}
 }
 if(mockLaptop)timer=setInterval(()=>void tick().catch(()=>{}),1000);
 return {origin,deviceSecret,store,async close(){clearInterval(timer);await new Promise(resolve=>server.close(resolve));}};
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 const server=await startDevelopmentServer({mockLaptop:process.env.AQSA_DEV_MOCK_LAPTOP!=='0'});
 console.log('SYNTHETIC DEVELOPMENT ONLY: '+server.origin+'/aqsa-live/login.html — PIN: DEV-ONLY. No real device or paid AI.');
}
