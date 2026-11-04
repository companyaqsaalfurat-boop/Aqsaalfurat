// بطاقة D: تلغرام وهمي + باب درايف وهمي + D1 (sqlite) لفحص البوت بالوسيط. ماكو مفاتيح حقيقية.
import {readFileSync} from 'node:fs';
import {sqliteD1,MemoryKV} from './d1.mjs';
const sql=n=>readFileSync(new URL('../../bot/cloudflare/aqsa-executor/'+n,import.meta.url),'utf8');
export const ARCHIVE='18ypIMmqpsXTlMFNFN0LtX64V0ipAUXSY';
export const OWNER='111',MANAGER='222',STAFF='333',WATCHER='444',STRANGER='999';

/** باب درايف بالذاكرة بنفس أوامر bot/apps-script-drive. */
export function fakeDrive(){
 const folders=[{id:ARCHIVE,name:'',parent:''},{id:'fA',name:'03_مناقصات_مقدمة',parent:ARCHIVE},{id:'fB',name:'LMD-16 كهرباء الوسط',parent:'fA'},{id:'fH',name:'99_قديم_ومكرر',parent:ARCHIVE}];
 const files=new Map();let n=0;const reqRoot='fREQ';
 const add=(f)=>{const id=f.id||('d'+(++n));files.set(id,{mime:'application/pdf',...f,id,url:'https://drive.test/'+id});return files.get(id);};
 add({id:'a1',name:'LMD-16 دعوة 16 - عرض تجاري (228) - أقصى الفرات.pdf',parent:'fB',b64:btoa('pdf-a1')});
 add({id:'a2',name:'هوية غرفة التجارة.pdf',parent:'fA',b64:btoa('pdf-a2')});
 add({id:'x1',name:'سري برّا الأرشيف.pdf',parent:'elsewhere',b64:btoa('secret')});
 add({id:'form',name:'طلب مناقصة.xlsx',parent:'factory',mime:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',b64:btoa('xlsx')});
 const inArchive=f=>folders.some(x=>x.id===f.parent);
 const inRequests=f=>String(f.parent).startsWith('req:')||f.parent==='temp'||f.parent==='receipts';
 const calls=[];const receipts=[];
 const view=f=>({id:f.id,name:f.name,mime:f.mime,size:atob(f.b64||'').length,url:f.url});
 function handle(d){
  calls.push(d.action);
  switch(d.action){
   case 'folders':return {folders};
   case 'search':{const out=[],seen=new Set();for(const v of d.variants){let got=0;for(const f of files.values()){if(got>=d.limit)break;if(seen.has(f.id)||!inArchive(f))continue;if(v.every(w=>f.name.toLowerCase().includes(String(w).toLowerCase()))){seen.add(f.id);got++;out.push({id:f.id,name:f.name,folder:(folders.find(x=>x.id===f.parent)||{}).name||''});}}}return {files:out};}
   case 'ls':return {files:[...files.values()].filter(f=>f.parent===d.folder).map(f=>({id:f.id,name:f.name}))};
   case 'get':{const f=files.get(d.file);if(!f||f.trashed)return {ok:false,error:'not_found'};
    if(!(inArchive(f)||(d.scope==='any'&&inRequests(f))))return {ok:false,error:'not_in_archive'};
    const v=view(f);if(d.max&&v.size>d.max)return {...v,too_big:true};return {...v,b64:f.b64,in_archive:inArchive(f)};}
   case 'byname':{const f=[...files.values()].find(x=>x.name===d.name&&!x.trashed);return f?{found:true,...view(f),b64:f.b64}:{found:false};}
   case 'put':{const parent=d.where==='temp'?'temp':d.where==='receipts'?'receipts':d.where==='backup'?'backup':d.where.folder;
    const f=add({name:d.name,mime:d.mime,b64:d.b64,parent});return view(f);}
   case 'mkreq':{const id=d.req.id;const moved=[];for(const fid of d.files||[]){const f=files.get(fid);if(f&&f.parent==='temp'){f.parent='req:'+id+':att';moved.push(view(f));}}
    return {folder_id:'req:'+id,results_folder_id:'req:'+id+':res',attachments_folder_id:'req:'+id+':att',files:moved};}
   case 'trash_temp':{for(const fid of d.files){const f=files.get(fid);if(f&&f.parent==='temp')f.trashed=true;}return {trashed:d.files.length};}
   case 'receipt':{const f=files.get(d.file);f.parent='receipts';receipts.push(d);return {id:f.id,url:f.url};}
   case 'backup':{const f=add({name:d.name,mime:'application/json',b64:btoa(unescape(encodeURIComponent(d.json))),parent:'backup'});return {id:f.id};}
   default:return {ok:false,error:'unknown '+d.action};
  }
 }
 return {folders,files,calls,receipts,reqRoot,handle(d){const r=handle(d);return r.ok===false?r:{ok:true,...r};}};
}

export function itpItems(){
 const close=new Date(Date.now()+5*86400000).toISOString().slice(0,10)+' 12:00';
 const pub=new Date(Date.now()+3*3600000).toISOString().slice(0,10);
 return [
  {id:'t1',title:'تجهيز محولات',entity:'مديرية توزيع كهرباء كركوك',ministry:'وزارة الكهرباء',place:'كركوك',subject:'سلع',number:'3/2026',gov:'كركوك',cost:500000000,doc:100000,close,publish:pub,pdf:'https://itp.test/a.pdf'},
  {id:'t2',title:'صيانة طرق',entity:'بلدية الموصل',ministry:'',place:'',subject:'أشغال',number:'',gov:'نينوى',cost:0,doc:0,close,publish:'2020-01-01',pdf:''},
  {id:'t3',title:'مناقصة البصرة',entity:'نفط الجنوب',gov:'المتبقي',close,publish:pub}
 ];
}

/** env + fetch وهمي. يرجّع أدوات: tg (رسائل تلغرام)، update/press/text، api. */
export async function botHarness({worker,extra={},cfg}={}){
 const {db,adapter}=sqliteD1();
 db.exec(sql('aqsa_executor_005_bot_requests_REVIEW_ONLY.sql'));
 const kv=new MemoryKV({});
 await kv.put('itp',JSON.stringify({at:Date.now(),items:itpItems()}));
 await kv.put('itp:at',String(Date.now()));
 await kv.put('bot:cfg',JSON.stringify(cfg||{allowed:[STAFF],manager:MANAGER,watch:[WATCHER]}));
 const drive=fakeDrive();
 const env={BOT_IN_WORKER:'1',AQSA_LIVE_DB:adapter,OFFICE_KV:kv,TG_SECRET:'tg-secret',TG_TOKEN:'tok',OWNER_ID:OWNER,API_KEY:'api-key-test',
  DRIVE_GATE_URL:'https://gate.test/exec',GAS_URL:'https://gas.test/exec',...extra};
 const sent=[],pushes=[],gas=[];
 const realFetch=globalThis.fetch;
 globalThis.fetch=async(u,o={})=>{
  u=String(u);
  if(u.startsWith('https://gate.test/')){const d=JSON.parse(o.body);if(d.api_key!=='api-key-test')return new Response('{"ok":false,"error":"unauthorized"}');return new Response(JSON.stringify(drive.handle(d)));}
  if(u.startsWith('https://gas.test/')){gas.push(o.body);return new Response('{"ok":true}');}
  if(u.startsWith('https://api.telegram.org/file/')){return new Response(new TextEncoder().encode('tg-file-bytes'));}
  if(u.startsWith('https://api.telegram.org/bot')){
   const method=u.split('/').pop();let body;
   if(o.body instanceof FormData){body={};for(const [k,v] of o.body.entries())body[k]=typeof v==='string'?v:{name:v.name,size:v.size};}
   else body=o.body?JSON.parse(o.body):{};
   sent.push({method,...body});
   if(method==='getFile')return new Response(JSON.stringify({ok:true,result:{file_path:'documents/file_1.pdf'}}));
   return new Response('{"ok":true,"result":{}}');
  }
  throw new Error('unexpected fetch '+u);
 };
 const deps={origin:'https://office.test',itp:async e=>JSON.parse(await e.OFFICE_KV.get('itp')),
  laptopPush:async(e,p)=>{pushes.push(p);return {ok:true,seen:Date.now(),now:Date.now()};},laptopSeen:async()=>Date.now()};
 let uid=1;
 async function update(u){
  u.update_id=u.update_id||uid++;
  if(worker){
   const waits=[];
   const r=await worker.fetch(new Request('https://office.test/',{method:'POST',headers:{'X-Telegram-Bot-Api-Secret-Token':'tg-secret','content-type':'application/json'},body:JSON.stringify(u)}),env,{waitUntil(p){waits.push(p);}});
   await Promise.all(waits);return r;
  }
  const {handleBotUpdate}=await import('../../bot/cloudflare/aqsa-bot/index.mjs');
  return handleBotUpdate(env,u,deps);
 }
 const user=id=>({id:Number(id),first_name:'اسم'+id});
 const text=(from,t)=>update({message:{message_id:uid,from:user(from),chat:{id:Number(from)},text:t}});
 const doc=(from,name,caption)=>update({message:{message_id:uid,from:user(from),chat:{id:Number(from)},document:{file_id:'F'+uid,file_name:name},caption}});
 const photo=(from)=>update({message:{message_id:uid,from:user(from),chat:{id:Number(from)},photo:[{file_id:'P1'},{file_id:'P2'}]}});
 const press=(from,data,mid=50)=>update({callback_query:{id:'cb'+uid,from:user(from),data,message:{message_id:mid,chat:{id:Number(from)},text:'old'}}});
 async function api(body){
  const {botApiRoute}=await import('../../bot/cloudflare/aqsa-bot/index.mjs');
  const r=worker?await worker.fetch(new Request('https://office.test/bot/api',{method:'POST',body:JSON.stringify({api_key:'api-key-test',...body})}),env,{waitUntil(){}})
   :await botApiRoute(new Request('https://office.test/bot/api',{method:'POST',body:JSON.stringify({api_key:'api-key-test',...body})}),env,deps);
  return r.json();
 }
 const messages=to=>sent.filter(m=>m.method==='sendMessage'&&(to===undefined||m.chat_id===String(to)));
 const last=to=>messages(to).at(-1);
 const docs=to=>sent.filter(m=>m.method==='sendDocument'&&(to===undefined||m.chat_id===String(to)));
 const buttons=m=>(m.reply_markup?.inline_keyboard||[]).flat().map(x=>x.callback_data||x.url);
 return {db,env,kv,drive,sent,pushes,gas,deps,update,text,doc,photo,press,api,messages,last,docs,buttons,
  rows:()=>db.prepare('SELECT * FROM aqsa_bot_requests ORDER BY seq').all(),
  done(){globalThis.fetch=realFetch;db.close();}};
}
