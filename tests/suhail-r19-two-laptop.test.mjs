import test from 'node:test';
import assert from 'node:assert/strict';
import {createR19Routes} from '../bot/cloudflare/suhail-r19/routes.mjs';
import {signDevice,sha256} from '../bot/cloudflare/aqsa-executor/crypto.mjs';
const secretR='r'.repeat(40),secretP='p'.repeat(40),clock={t:1700000000};
class Store {
 constructor(){this.jobs=new Map();this.requests=new Map();this.nonces=new Set();}
 async nonce(d,n){const x=d+':'+n;if(this.nonces.has(x))return false;this.nonces.add(x);return true;}
 async create(a){
  const k=a.userId+':'+a.requestId;if(this.requests.has(k))return this.get(this.requests.get(k));
  const j={...a,state:'queued',artifactSha:null,artifactSize:null,objectKey:null,leaseHash:null,leaseDevice:null,leaseUntil:null,createdAt:a.at,updatedAt:a.at};
  this.jobs.set(j.id,j);this.requests.set(k,j.id);return {...j};
 }
 async get(id){const j=this.jobs.get(id);return j?{...j}:null;}
 async markExpired(t){for(const j of this.jobs.values()){if(j.leaseUntil<t&&['review_leased','printer_leased'].includes(j.state)){j.state=j.state==='review_leased'?'review_uncertain':'printer_uncertain';j.error='LEASE_EXPIRED_RECONCILE';}}}
 async claim(role,device,token,t,companyId){
  const from=role==='review'?'queued':'print_authorized',to=role==='review'?'review_leased':'printer_leased';
  const j=[...this.jobs.values()].find(x=>x.state===from&&x.companyId===companyId);
  if(!j)return null;
  Object.assign(j,{state:to,leaseDevice:device,leaseHash:await sha256(token),leaseUntil:t+300,updatedAt:t});return {...j};
 }
 async reviewed(id,d,h,s,size,key,t){
  const j=this.jobs.get(id);if(j?.state!=='review_leased'||j.leaseDevice!==d||j.leaseHash!==h||j.leaseUntil<t)return null;
  Object.assign(j,{state:'review_ready',artifactSha:s,artifactSize:size,objectKey:key,updatedAt:t,leaseDevice:null,leaseHash:null,leaseUntil:null});return {...j};
 }
 async approve(id,u,hash,t){
  const j=this.jobs.get(id);if(j?.state!=='review_ready'||j.userId!==u||j.artifactSha!==hash)return null;
  Object.assign(j,{state:'print_authorized',approvedAt:t,updatedAt:t});return {...j};
 }
 async staged(id,d,h,sha,t){
  const j=this.jobs.get(id);if(j?.state!=='printer_leased'||j.leaseDevice!==d||j.leaseHash!==h||j.leaseUntil<t||j.artifactSha!==sha)return null;
  Object.assign(j,{state:'printer_staged',updatedAt:t,leaseDevice:null,leaseHash:null,leaseUntil:null});return {...j};
 }
 async fail(id,d,h,role,reason,t){
  const j=this.jobs.get(id);
  if(j?.state!==(role==='review'?'review_leased':'printer_leased')||j.leaseDevice!==d||j.leaseHash!==h||j.leaseUntil<t)return null;
  Object.assign(j,{state:role==='review'?'review_failed':'staging_failed',error:reason,updatedAt:t});return {...j};
 }
}
class Bucket {
 constructor(){this.objects=new Map();}
 async put(key,bytes){this.objects.set(key,new Uint8Array(bytes));}
 async head(key){return this.objects.has(key)?{key}:null;}
 async get(key){const bytes=this.objects.get(key);return bytes?{arrayBuffer:async()=>bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)}:null;}
}
const origin='https://localhost',prefix='/api/aqsa/v1/r19';
function kit(){
 const store=new Store(),bucket=new Bucket();
 const routes=createR19Routes({store,bucket,devices:{'manager-pc':{role:'review',secret:secretR,companyId:'aqsa'},'printer-pc':{role:'printer',secret:secretP,companyId:'aqsa'}},
  auth:async(_req,{mutation})=>({role:_req.headers.get('x-test-role')||'owner',userId:'harith',companyId:'aqsa',csrfVerified:!mutation||_req.headers.get('x-aqsa-csrf')==='ok'}),
  now:()=>clock.t});
 const req=(path,method='POST',body={},headers={})=>new Request(origin+path,{method,headers:{'x-aqsa-csrf':'ok',...headers},...(method!=='GET'?{body:JSON.stringify(body)}:{})});
 const human=(path,method='POST',body={},headers={})=>routes.fetch(req(prefix+path,method,body,headers));
 let counter=0;
 const device=async(role,action,data={},headers={},nonce)=>{const id=role==='review'?'manager-pc':'printer-pc',secret=role==='review'?secretR:secretP;
  const raw=data instanceof Uint8Array?data:JSON.stringify(data),path=prefix+'/device/'+action;
  const ts=String(clock.t);nonce ||= 'nonce'+String(++counter).padStart(12,'0');
  const sig=await signDevice({secret,method:'POST',path,body:raw,timestamp:ts,nonce});
  return routes.fetch(new Request(origin+path,{method:'POST',headers:{
   'x-aqsa-device-id':id,'x-aqsa-timestamp':ts,'x-aqsa-nonce':nonce,'x-aqsa-signature':sig,...headers},body:raw}));
 };
 return {store,bucket,device,human};
}
const parse=async x=>({status:x.status,...await x.json()});
const letter=()=>({request_id:crypto.randomUUID(),recipient:'مديرية المياه',subject:'طلب معلومات',body:'نرجو بيان المتطلبات اللازمة للمراجعة قبل اتخاذ القرار.'});
test('R19: two-device journey with exact approved content, no print side effect',async()=>{
 clock.t=1700000000;const k=kit(),data=letter();
 const first=await parse(await k.human('/jobs','POST',data));
 assert.equal(first.status,202);assert.equal(first.state,'queued');const id=first.job_id;
 assert.equal((await parse(await k.human('/jobs','POST',data))).job_id,id);
 assert.equal((await parse(await k.human('/jobs','POST',{...data,body:'a different letter'}))).error,'IDEMPOTENCY_CONFLICT');
 assert.equal((await parse(await k.device('printer','claim'))).job,null);
 const claimed=await parse(await k.device('review','claim'));
 assert.equal(claimed.job.recipient,data.recipient);
 assert.equal((await parse(await k.device('review','claim'))).job,null);
 const word=new Uint8Array([0x50,0x4b,0x03,0x04,...Array(128).fill(42)]);
 const hdr={'x-r19-job-id':id,'x-r19-lease-token':claimed.job.lease_token};
 assert.equal((await parse(await k.device('printer','upload',word,hdr))).error,'REVIEW_DEVICE_REQUIRED');
 const ready=await parse(await k.device('review','upload',word,hdr));
 assert.equal(ready.state,'review_ready');
 assert.equal((await parse(await k.device('review','upload',word,hdr))).error,'INVALID_LEASE');
 const digest=await sha256(word);
 assert.equal((await parse(await k.human('/jobs/'+id+'/approve','POST',{sha256:'f'.repeat(64)}))).error,'SHA256_APPROVAL_MISMATCH');
 assert.equal((await parse(await k.human('/jobs/'+id,'GET'))).state,'review_ready');
 const downloaded=await k.human('/jobs/'+id+'/download','GET');
 assert.deepEqual(new Uint8Array(await downloaded.arrayBuffer()),word);
 const approved=await parse(await k.human('/jobs/'+id+'/approve','POST',{sha256:digest}));
 assert.equal(approved.state,'print_authorized');
 assert.equal((await parse(await k.human('/jobs/'+id+'/approve','POST',{sha256:digest}))).error,'INVALID_APPROVAL_STATE');
 assert.equal((await parse(await k.device('review','claim'))).job,null);
 const printer=await parse(await k.device('printer','claim'));
 assert.equal(printer.job.sha256,digest);
 assert.equal((await parse(await k.device('review','fetch',{job_id:id,lease_token:printer.job.lease_token}))).error,'INVALID_LEASE');
 const file=await k.device('printer','fetch',{job_id:id,lease_token:printer.job.lease_token});
 assert.equal(file.headers.get('x-content-sha256'),digest);
 assert.deepEqual(new Uint8Array(await file.arrayBuffer()),word);
 assert.equal((await parse(await k.device('printer','staged',{job_id:id,lease_token:printer.job.lease_token,sha256:'a'.repeat(64)}))).error,'SHA256_MISMATCH');
 const stage=await parse(await k.device('printer','staged',{job_id:id,lease_token:printer.job.lease_token,sha256:digest}));
 assert.equal(stage.state,'printer_staged');
 assert.equal((await parse(await k.device('printer','claim'))).job,null);
});
test('R19 security: role, nonce replay, signature, CSRF, content binding',async()=>{
 clock.t=1700000000;const k=kit(),data=letter();
 assert.equal((await parse(await k.human('/jobs','POST',data,{'x-test-role':'director'}))).error,'OWNER_REQUIRED');
 assert.equal((await parse(await k.human('/jobs','POST',data,{'x-aqsa-csrf':'bad'}))).error,'CSRF_REQUIRED');
 const j=await parse(await k.human('/jobs','POST',data));
 const c=await parse(await k.device('review','claim',{}, {},'duplicate-nonce'));
 assert.ok(c.job);
 assert.equal((await parse(await k.device('review','claim',{}, {},'duplicate-nonce'))).error,'DEVICE_REPLAY');
 const word=new Uint8Array([0x50,0x4b,0x03,0x04,...Array(110).fill(23)]);
 const bad=await k.device('review','upload',word,{'x-r19-job-id':j.job_id,'x-r19-lease-token':crypto.randomUUID()});
 assert.equal((await parse(bad)).error,'INVALID_LEASE');
 k.bucket.objects.set('corrupted',new Uint8Array([1,2,3]));
 const result=await parse(await k.device('review','upload',word,{'x-r19-job-id':j.job_id,'x-r19-lease-token':c.job.lease_token}));
 const key=k.store.jobs.get(j.job_id).objectKey;
 k.bucket.objects.set(key,new Uint8Array([1,2,3]));
 assert.equal((await parse(await k.human('/jobs/'+j.job_id+'/approve','POST',{sha256:result.artifact_sha256}))).error,'ARTIFACT_MISMATCH');
 assert.equal((await k.human('/jobs/'+j.job_id+'/download','GET')).status,409);
});
test('R19: expired review lease stays uncertain, never auto re-runs',async()=>{
 clock.t=1700000000;const k=kit(),data=letter();
 const j=await parse(await k.human('/jobs','POST',data));
 const claimed=await parse(await k.device('review','claim'));
 clock.t+=310;
 assert.equal((await parse(await k.device('review','claim'))).job,null);
 assert.equal((await parse(await k.human('/jobs/'+j.job_id,'GET'))).state,'review_uncertain');
 assert.equal((await parse(await k.device('review','fail',{job_id:j.job_id,lease_token:claimed.job.lease_token,code:'NETWORK_ISSUE'}))).error,'INVALID_LEASE');
});
