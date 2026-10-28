import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,mkdtempSync,writeFileSync,readFileSync as readBytes,existsSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const execFileAsync=promisify(execFile);
import {R19D1Store} from '../bot/cloudflare/suhail-r19/store.mjs';
import {createR19Routes} from '../bot/cloudflare/suhail-r19/routes.mjs';
import {sha256} from '../bot/cloudflare/aqsa-executor/crypto.mjs';
const secretReview='local-review-secret-long-enough-for-r19-test',secretPrinter='local-printer-secret-long-enough-for-r19-test';
test('R19 HTTP: Python R16 Word review -> owner approval -> separate printer laptop stages identical artifact', {timeout:90_000},async()=>{
 const folder=mkdtempSync(path.join(tmpdir(),'suhail-r19-http-'));
 const db=new DatabaseSync(':memory:');
 let server=null;
 try{
  db.exec(readFileSync(new URL('../bot/cloudflare/suhail-r19/suhail_r19_001_REVIEW_ONLY.sql',import.meta.url),'utf8'));
  const adapter={prepare(sql){let params=[];return {bind(...args){params=args;return this;},
   async first(){return db.prepare(sql).get(...params)??null;},
   async run(){const out=db.prepare(sql).run(...params);return {meta:{changes:out.changes}};}}}};
  const bucket={items:new Map(),async put(k,v){this.items.set(k,new Uint8Array(v));},
   async head(k){return this.items.has(k)?{key:k}:null;},
   async get(k){const v=this.items.get(k);return v?{arrayBuffer:async()=>v.buffer.slice(v.byteOffset,v.byteOffset+v.length)}:null;}};
  const app=createR19Routes({store:new R19D1Store(adapter),bucket,devices:{
   'review-test':{role:'review',secret:secretReview,companyId:'aqsa'},'printer-test':{role:'printer',secret:secretPrinter,companyId:'aqsa'}},
   auth:async()=>({role:'owner',userId:'harith',companyId:'aqsa',csrfVerified:true})});
  server=createServer(async(req,res)=>{
   try{
    const chunks=[];for await(const x of req)chunks.push(x);
    const data=Buffer.concat(chunks);
    const response=await app.fetch(new Request('http://127.0.0.1'+req.url,
     {method:req.method,headers:req.headers,...(req.method!=='GET'?{body:data}:{})}));
    res.writeHead(response.status,Object.fromEntries(response.headers.entries()));
    res.end(Buffer.from(await response.arrayBuffer()));
   }catch(e){res.writeHead(500);res.end(JSON.stringify({error:'HTTP_TEST_FAILURE'}));}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  const api=(route,method='GET',body)=>fetch(origin+'/api/aqsa/v1/r19'+route,{method,
   headers:{'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
  const req={request_id:crypto.randomUUID(),recipient:'مديرية الكهرباء',subject:'طلب مستمسكات',
   body:'نرجو تزويدنا بالمستمسكات المطلوبة لأغراض المراجعة فقط.'};
  const created=await (await api('/jobs','POST',req)).json();
  assert.equal(created.state,'queued');
  const reviewSecret=path.join(folder,'review.secret'),printerSecret=path.join(folder,'printer.secret');
  writeFileSync(reviewSecret,secretReview);writeFileSync(printerSecret,secretPrinter);
  const agent=path.resolve('bot/laptop/r19_pilot_agent.py');
  async function launch(role,deviceId,secretFile){
   const result=await execFileAsync(process.env.SUHAIL_PYTHON_EXE||(process.platform==='win32'?'python':'python3'),[agent,'--role',role,'--server',origin,'--device-id',deviceId,
    '--secret-file',secretFile,'--out',folder,'--once'],{encoding:'utf8',timeout:35000});
   return result.stdout;
  }
  const review=await launch('review','review-test',reviewSecret);
  assert.match(review,/REVIEW_READY/);
  const before=await (await api('/jobs/'+created.job_id)).json();
  assert.equal(before.state,'review_ready');
  const approved=await (await api('/jobs/'+created.job_id+'/approve','POST',{sha256:before.artifact_sha256})).json();
  assert.equal(approved.state,'print_authorized');
  const printer=await launch('printer','printer-test',printerSecret);
  assert.match(printer,/PRINTER_STAGED_NOT_PRINTED/);
  const after=await (await api('/jobs/'+created.job_id)).json();
  assert.equal(after.state,'printer_staged');
  const a=readBytes(path.join(folder,'review',created.job_id+'.docx'));
  const b=readBytes(path.join(folder,'printer_staging',created.job_id+'.docx'));
  assert.equal(await sha256(a),await sha256(b));
  assert.equal(await sha256(b),after.artifact_sha256);
 }finally{
  if(server)await new Promise(resolve=>server.close(resolve));
  db.close();rmSync(folder,{recursive:true,force:true});
 }
});
