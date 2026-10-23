/**
 * سُهيل — local, consent-driven tender review studio.
 * Does not expose a Cloudflare route or dispatch a Windows job.
 * Loopback only, ephemeral bearer token, no outbound network, NO official actions.
 */
import http from 'node:http';
import os from 'node:os';
import fs from 'node:fs';
import {readFile, writeFile, mkdir, mkdtemp, readdir, rm, stat, realpath} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomBytes,randomUUID,createHash,timingSafeEqual} from 'node:crypto';
import {spawn} from 'node:child_process';

const REPO=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const ASSETS=path.dirname(fileURLToPath(import.meta.url));
const SOURCES_EXT=new Set(['.xlsx','.docx','.pdf']);
const RESULTS=new Set([
 'STAGE1_REVIEW.json','STAGE2_EVIDENCE.json','STAGE2_RECONCILED.json',
 'SUMMARY_REVIEW_ONLY.json','PROPOSED_PRICING_TEMPLATE_UNAPPROVED.json',
 'PART4_PRICE_PROPOSAL_DRAFT.docx','PART4_PRICE_PROPOSAL_AUDIT.json',
 'FACTORY_HANDOFF_REVIEW_ONLY.json','API_ROUTER_BOUNDARY_DISABLED.json'
]);
const MAX_POST=38*1024*1024,MAX_SOURCE=25*1024*1024,MAX_ALL=27*1024*1024;
const json=(res,status,obj)=>send(res,status,Buffer.from(JSON.stringify(obj)), 'application/json; charset=utf-8');
function send(res,status,body,type='text/plain; charset=utf-8',headers={}){
 res.writeHead(status,{'content-type':type,'cache-control':'no-store','x-content-type-options':'nosniff',
 'referrer-policy':'no-referrer','x-frame-options':'DENY','cross-origin-resource-policy':'same-origin',
 'content-security-policy':"default-src 'none'; frame-ancestors 'none'; form-action 'self'; base-uri 'none';",...headers});res.end(body);
}
function invalid(message='INVALID_REQUEST',status=400){return Object.assign(new Error(message),{status});}
function safeFilename(value){
 return typeof value==='string' && value.length<=180 && value.length>0 &&
 !value.startsWith('.')&&!value.includes('/')&&!value.includes('\\') &&
 !/[\u0000-\u001f<>:"|?*]/.test(value) && !value.endsWith(' ') &&
 !value.endsWith('.') &&
  !/^(?:CON|PRN|AUX|NUL|CLOCK\$|CONIN\$|CONOUT\$|COM[1-9\u00b9\u00b2\u00b3]|LPT[1-9\u00b9\u00b2\u00b3])(?:\.|$)/i.test(value);
}
function validSource(item){
 return item&&typeof item==='object'&&!Array.isArray(item)&&
 /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}$/.test(item.ref)&&
 safeFilename(item.path)&&SOURCES_EXT.has(path.extname(item.path).toLowerCase())&&
 (item.expected_sha256===undefined||/^[0-9a-f]{64}$/i.test(item.expected_sha256));
}
function decode64(value,cap){
 if(typeof value!=='string'||value.length<4||value.length>Math.ceil(cap/3)*4+4||
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value))
   throw invalid('INVALID_FILE_ENCODING');
 const decoded=Buffer.from(value,'base64');
 if(!decoded.length||decoded.length>cap||decoded.toString('base64')!==value)
   throw invalid('INVALID_FILE_BYTES');
 return decoded;
}
async function readJson(req){
 if(req.headers['content-type']?.split(';')[0].trim()!=='application/json')throw invalid('JSON_REQUIRED',415);
 if(Number(req.headers['content-length'])>MAX_POST)throw invalid('PAYLOAD_TOO_LARGE',413);
 let size=0;const parts=[];
 for await(const piece of req){
  size+=piece.length;if(size>MAX_POST)throw invalid('PAYLOAD_TOO_LARGE',413);
  parts.push(piece);
 }
 if(!size)throw invalid('BODY_REQUIRED');
 try{return JSON.parse(Buffer.concat(parts).toString('utf8'));}
 catch{throw invalid('INVALID_JSON');}
}
function validate(body){
 if(!body||typeof body!=='object'||Array.isArray(body)||
    !body.input||typeof body.input!=='object'||Array.isArray(body.input)||
    !Array.isArray(body.files)||body.files.length>20||
    typeof body.template!=='string'||!['works_boq','goods_supply'].includes(body.form_type)||
    (body.pricing!==null&&body.pricing!==undefined&&typeof body.pricing!=='object'))
  throw invalid('INVALID_REVIEW_PACKAGE');
 const config=body.input, sources=config.source_files;
 if(!config.tender||typeof config.tender.id!=='string'||!config.company||typeof config.company.id!=='string'||
    !Array.isArray(sources)||sources.length!==body.files.length||sources.length>20||
    !sources.every(validSource))throw invalid('INVALID_INPUT_MANIFEST');
 const distinct=new Set(),refs=new Set();
 for(const source of sources){
  if(distinct.has(source.path)||refs.has(source.ref))throw invalid('DUPLICATE_SOURCE');
  distinct.add(source.path);refs.add(source.ref);
 }
 const uploaded=new Map();let total=0;
 for(const f of body.files){
  if(!f||!safeFilename(f.name)||!distinct.has(f.name)||uploaded.has(f.name))
   throw invalid('UNEXPECTED_SOURCE_FILE');
  const bytes=decode64(f.base64,MAX_SOURCE);
  total+=bytes.byteLength;if(total>MAX_ALL)throw invalid('SOURCE_BUDGET_EXCEEDED',413);
  const spec=sources.find(x=>x.path===f.name);
  if(spec.expected_sha256&&createHash('sha256').update(bytes).digest('hex')!==spec.expected_sha256.toLowerCase())
   throw invalid('SOURCE_DIGEST_MISMATCH');
  uploaded.set(f.name,bytes);
 }
 if(uploaded.size!==sources.length)throw invalid('MISSING_SOURCE');
 if([...uploaded.keys()].some(name=>['TEMPLATE_REVIEW.docx','INPUT.json','PRICES_UNAPPROVED.json'].includes(name)))
   throw invalid('RESERVED_INPUT_FILENAME');
 const template=decode64(body.template,5*1024*1024);
 if(template.subarray(0,2).toString()!=='PK')throw invalid('NOT_A_DOCX_TEMPLATE');
 const pricing=body.pricing??null;
 if(pricing!==null && (Array.isArray(pricing)||
    pricing.kind!=='suhail_proposed_bid_prices'||pricing.schema_version!==1||
    pricing.tender_id!==config.tender.id||pricing.company_id!==config.company.id||
    pricing.currency!=='IQD'||!Array.isArray(pricing.items)||pricing.items.length>400))
    throw invalid('INVALID_PRICE_SCHEDULE');
 const inputText=JSON.stringify(config);
 if(Buffer.byteLength(inputText)>3*1024*1024)throw invalid('INPUT_TOO_LARGE',413);
 if(pricing && Buffer.byteLength(JSON.stringify(pricing))>256*1024)throw invalid('PRICES_TOO_LARGE');
 return {config,uploaded,template,pricing,inputText};
}
function runCommand(command,args,{cwd,timeout=150000}){
 return new Promise((resolve,reject)=>{
  const child=spawn(command,args,{cwd,windowsHide:true,env:{...process.env,PYTHONDONTWRITEBYTECODE:'1'},stdio:['ignore','pipe','pipe']});
  let err='',out='',settled=false;
  const timer=setTimeout(()=>{child.kill('SIGKILL');if(!settled){settled=true;reject(invalid('PIPELINE_TIMEOUT',504));}},timeout);
  const record=(field,buf)=>{
   if(field==='err')err=(err+buf.toString('utf8')).slice(-4000);
   else out=(out+buf.toString('utf8')).slice(-4000);
  };
  child.stderr.on('data',b=>record('err',b));
  child.stdout.on('data',b=>record('out',b));
  child.on('error',e=>{clearTimeout(timer);if(!settled){settled=true;reject(invalid(e.code==='ENOENT'?'PYTHON_NOT_INSTALLED':'PIPELINE_FAILED',503));}});
  child.on('close',code=>{
   clearTimeout(timer);if(settled)return;settled=true;
   if(code!==0)reject(invalid('PIPELINE_REFUSED',422));
   else resolve(out);
  });
 });
}
export function createStudioServer({port=0,workspace=null,python=process.env.SUHAIL_PYTHON||'python'}={}){
 const token=randomBytes(32).toString('hex'),jobs=new Map();
 let base,createdBase=false,server;
 async function runReview(id,body,p){
  const job=jobs.get(id);
  try{
   const parent=await mkdtemp(path.join(base,'run-'));
   job.dir=parent;job.state='running';
   await mkdir(path.join(parent,'in'),{mode:0o700});
   const input=path.join(parent,'in','INPUT.json');
   await writeFile(input,p.inputText,{mode:0o600});
   for(const [name,bytes] of p.uploaded)await writeFile(path.join(parent,'in',name),bytes,{flag:'wx',mode:0o600});
   const template=path.join(parent,'in','TEMPLATE_REVIEW.docx');
   // Reserved input filename cannot replace uploaded source.
   if(p.uploaded.has('TEMPLATE_REVIEW.docx')||p.uploaded.has('INPUT.json'))
    throw invalid('RESERVED_INPUT_FILENAME');
   await writeFile(template,p.template,{flag:'wx',mode:0o600});
   let prices;
   if(p.pricing){prices=path.join(parent,'in','PRICES_UNAPPROVED.json');
    await writeFile(prices,JSON.stringify(p.pricing),{mode:0o600});}
   const output=path.join(parent,'review');
   const args=[path.join(REPO,'scripts/suhail_tender_offline_pipeline.py'),
     '--input',input,'--template',template,'--form-type',body.form_type,'--output-dir',output,
     ...(prices?['--pricing',prices]:[])];
   await runCommand(python,args,{cwd:REPO});
   const summary=JSON.parse(await readFile(path.join(output,'SUMMARY_REVIEW_ONLY.json'),'utf8'));
   const names=(await readdir(output)).filter(x=>RESULTS.has(x));
   job.state='completed';job.summary=summary;job.files=names;
  }catch(e){
   job.state='refused';job.error=e.status===422?'PIPELINE_REFUSED_NEEDS_LOCAL_REVIEW':e.message||'LOCAL_REVIEW_FAILED';
  }finally{job.finished=Date.now();}
 }
 async function handler(req,res){
  try{
   const address=server.address(),expectedHost=`127.0.0.1:${address.port}`;
   if(req.headers.host!==expectedHost)return json(res,403,{error:'HOST_REFUSED'});
   const url=new URL(req.url,'http://'+expectedHost);
   if(url.pathname==='/'&&req.method==='GET'){
    const html=await readFile(path.join(ASSETS,'index.html'));
    return send(res,200,html,'text/html; charset=utf-8',{'content-security-policy':"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none';"});
   }
   if(url.pathname==='/studio.js'&&req.method==='GET')
    return send(res,200,await readFile(path.join(ASSETS,'studio.js')),'application/javascript; charset=utf-8');
   if(url.pathname==='/style.css'&&req.method==='GET')
    return send(res,200,await readFile(path.join(ASSETS,'style.css')),'text/css; charset=utf-8');
   if(url.pathname==='/favicon.ico')return send(res,404,'');
   const auth=String(req.headers['x-suhail-local-token']??'');
   if(auth.length!==token.length||!timingSafeEqual(Buffer.from(auth),Buffer.from(token)))
    return json(res,401,{error:'LOCAL_TOKEN_REQUIRED'});
   const origin=req.headers.origin;
   if(req.method!=='GET'&&origin!=='http://'+expectedHost)
    return json(res,403,{error:'LOCAL_ORIGIN_REQUIRED'});
   if(url.pathname==='/api/reviews'&&req.method==='POST'){
    if([...jobs.values()].some(j=>['queued','running'].includes(j.state)))
      return json(res,429,{error:'REVIEW_ALREADY_RUNNING'});
    if(jobs.size>=10)return json(res,429,{error:'REVIEW_SESSION_LIMIT'});
    const body=await readJson(req);
    const payload=validate(body);
    // A second request can pass the initial guard while this request still streams.
    // Reserve only after repeating the guard synchronously following the last await.
    if([...jobs.values()].some(j=>['queued','running'].includes(j.state)))
      return json(res,429,{error:'REVIEW_ALREADY_RUNNING'});
    if(jobs.size>=10)return json(res,429,{error:'REVIEW_SESSION_LIMIT'});
    // No side effects on validation error. Keep source bytes only long enough to write local files.
    const id=randomUUID(),job={id,state:'queued',created:Date.now()};
    jobs.set(id,job);
    void runReview(id,body,payload);
    return json(res,202,{id,state:'queued'});
   }
   if(url.pathname==='/api/reviews'&&req.method==='GET')
    return json(res,200,{items:[...jobs.values()].map(({id,state,created,finished})=>({id,state,created,finished}))});
   const get=/^\/api\/reviews\/([a-f0-9-]{36})$/.exec(url.pathname);
   if(get&&req.method==='GET'){
    const job=jobs.get(get[1]);if(!job)return json(res,404,{error:'NOT_FOUND'});
    return json(res,200,{id:job.id,state:job.state,summary:job.summary??null,
      files:job.files??[],error:job.error??null,created:job.created,finished:job.finished??null});
   }
   if(get&&req.method==='DELETE'){
    const job=jobs.get(get[1]);if(!job)return json(res,404,{error:'NOT_FOUND'});
    if(['running','queued'].includes(job.state))return json(res,409,{error:'REVIEW_RUNNING'});
    if(job.dir)await rm(job.dir,{recursive:true,force:true});
    jobs.delete(job.id);
    return json(res,200,{deleted:true});
   }
   const file=/^\/api\/reviews\/([a-f0-9-]{36})\/files\/([A-Za-z0-9_.]+)$/.exec(url.pathname);
   if(file&&req.method==='GET'){
    const job=jobs.get(file[1]),filename=file[2];
    if(!job||job.state!=='completed'||!job.files.includes(filename)||!RESULTS.has(filename))
     return json(res,404,{error:'FILE_NOT_FOUND'});
    const f=path.join(job.dir,'review',filename);
    const info=await stat(f);
    if(!info.isFile()||info.size>30*1024*1024)return json(res,409,{error:'INVALID_ARTIFACT'});
    const bytes=await readFile(f);
    const hash=createHash('sha256').update(bytes).digest('hex');
    return send(res,200,bytes,filename.endsWith('.docx')?
       'application/vnd.openxmlformats-officedocument.wordprocessingml.document':'application/json; charset=utf-8',
       {'content-disposition':`attachment; filename="${filename}"`,'x-suhail-sha256':hash});
   }
   return json(res,404,{error:'NOT_FOUND'});
  }catch(e){return json(res,e.status||500,{error:e.status?e.message:'STUDIO_INTERNAL_ERROR'});}
 }
 server=http.createServer((req,res)=>{void handler(req,res);});
 return {
  token,server,
  async start(){
   base=workspace?path.resolve(workspace):await mkdtemp(path.join(os.tmpdir(),'suhail-review-studio-'));
   createdBase=!workspace;
   if(workspace)await mkdir(base,{recursive:true,mode:0o700});
   await new Promise((resolve,reject)=>server.once('error',reject).listen(port,'127.0.0.1',resolve));
   return {port:server.address().port,token,workspace:base};
  },
  async close({deleteWorkspace=false}={}){
   await new Promise((resolve,reject)=>server.close(e=>e?reject(e):resolve()));
   if(deleteWorkspace&&createdBase)await rm(base,{recursive:true,force:true});
  }
 };
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const studio=createStudioServer({port:Number(process.env.SUHAIL_STUDIO_PORT||8765),
  workspace:process.env.SUHAIL_STUDIO_DATA||undefined});
 try{
  const running=await studio.start();
  console.log('\nسُهيل — مرسم مراجعة المناقصات المحلي');
  console.log(`افتح: http://127.0.0.1:${running.port}/#token=${running.token}`);
  console.log('المعالجة محلية فقط. لا إرسال ولا طباعة ولا موافقة رسمية.');
  console.log('المجلد المحلي: '+running.workspace);
  console.log('لإنهاء الخدمة Ctrl+C. احذف الملفات من واجهة المراجعات عندما تنتهي.');
 }catch(e){console.error('تعذر تشغيل خادم المراجعة المحلي:',e.code||e.message);process.exitCode=1;}
}
