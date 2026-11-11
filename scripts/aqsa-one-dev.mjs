// معاينة محلية للتطبيق الموحّد (أقصى ون + سُهيل + المكتب 3D) على الوسيط المولّد الحقيقي bot/single/worker.js.
// بيانات تجريبية بس (مناقصات وتحليل مكتوب عليها «تجريبي»)، قاعدة SQLite محلية بدل D1، KV بالذاكرة، وماكو أي اتصال خارجي
// (تلغرام وApps Script والمنصة محجوبة). الرموز: DEV-OWNER (حارث) وDEV-MANAGER (المدير).
//   npm run build && node scripts/aqsa-one-dev.mjs          ← http://127.0.0.1:4180/
//   AQSA_ONE_PORT=0 لمنفذ عشوائي، AQSA_ONE_LAPTOP=0 بدون لابتوب وهمي.
import http from 'node:http';
import {fileURLToPath} from 'node:url';
import worker from '../bot/single/worker.js';
import {sqliteD1,MemoryKV} from '../tests/helpers/d1.mjs';
import {signDevice} from '../bot/cloudflare/aqsa-executor/crypto.mjs';
const DEVICE_SECRET='dev-only-device-secret-0123456789abcdefgh';
const day=n=>new Date(Date.now()+n*86400000).toISOString().slice(0,10)+' 12:00';
const TENDERS=[
 ['D1','تجريبي — تجهيز كيبل نحاس 1×95 ملم² وحافظة قابلو','مديرية توزيع كهرباء كركوك (تجريبي)','كركوك',9,'450000000'],
 ['D2','تجريبي — صيانة شبكات 11 كف بحي الواسطي','دائرة كهرباء كركوك (تجريبي)','كركوك',4,'120000000'],
 ['D3','تجريبي — تنظيف وكنس مواقع حقل باي حسن','شركة غاز الشمال (تجريبي)','كركوك',14,''],
 ['D4','تجريبي — تجهيز هيدروكسيد الألمنيوم','مصفى تجريبي','صلاح الدين',21,'830000000'],
 ['D5','تجريبي — إنشاء سياج ومدخل مدرسة','مديرية تربية نينوى (تجريبي)','نينوى',2,'95000000'],
 ['D6','تجريبي — أعمال طرق فرعية','أمانة بغداد (تجريبي)','بغداد',30,'1500000000']
].map(([id,title,entity,gov,d,cost])=>({id,title,entity,gov,close:day(d),publish:day(-3),number:id+'/2026',cost,cur:'IQD',subject:''}));
export async function startUnifiedPreview({port=Number(process.env.AQSA_ONE_PORT??4180),laptop=process.env.AQSA_ONE_LAPTOP!=='0'}={}){
 const {db,adapter}=sqliteD1();
 const kv=new MemoryKV({itp:JSON.stringify({at:Date.now(),items:TENDERS}),'itp:at':String(Date.now()),seen:String(Date.now()),
  feed:JSON.stringify([{k:'done',t:Date.now(),x:'تجريبي: اللابتوب الوهمي اشتغل'}]),
  'ai:jobs':JSON.stringify([{id:'a1',to:'claude',title:'قيّم D1 (تجريبي)',ref:{tender:'D1'},status:'done',result:'تجريبي — الحكم: ندخل بشرط تخويل المصنع.',at:Date.now()-9e5,upd:Date.now()-6e5}])});
 const env={OFFICE_KV:kv,OFFICE_PIN:'DEV-OWNER',MANAGER_PIN:'DEV-MANAGER',TG_SECRET:'dev-only',AQSA_LIVE_ENABLED:'1',AQSA_LIVE_DB:adapter,
  AQSA_SESSION_SECRET:'dev-only-session-secret-0123456789abcdefgh',AQSA_COMPANY_ID:'aqsa-alfurat',AQSA_DEVICE_ID:'dev-laptop',AQSA_DEVICE_SECRET:DEVICE_SECRET,
  AQSA_DEVICE_OPS:'device_status,printer_list,draft_tender_request'};
 const realFetch=globalThis.fetch;
 globalThis.fetch=async(u,o)=>{const s=String(u?.url||u);if(s.startsWith('http://127.0.0.1'))return realFetch(u,o);return new Response('{"ok":true}',{headers:{'content-type':'application/json'}});};
 const server=http.createServer(async(req,res)=>{
  try{const chunks=[];for await(const c of req)chunks.push(c);
   const r=await worker.fetch(new Request(env.AQSA_LIVE_ORIGIN+req.url,{method:req.method,headers:req.headers,...(chunks.length?{body:Buffer.concat(chunks)}:{})}),env,{waitUntil(){}});
   const h=Object.fromEntries(r.headers);const cookies=r.headers.getSetCookie();if(cookies.length)h['set-cookie']=cookies; // أكثر من Set-Cookie (جلسة + جهاز) لازم ينرسلن كلهن
   res.writeHead(r.status,h);res.end(Buffer.from(await r.arrayBuffer()));}
  catch(e){res.writeHead(500,{'content-type':'text/plain'});res.end('preview error');}
 });
 await new Promise(r=>server.listen(port,'127.0.0.1',r));
 env.AQSA_LIVE_ORIGIN='http://127.0.0.1:'+server.address().port;
 let timer=null,busy=false;
 // لابتوب وهمي موقّع: يجاوب بحالة وطابعة ومسودة «تجريبية» حتى تبين دورة المهمة. مو اللابتوب الحقيقي.
 const signed=async(action,data={})=>{const path='/api/aqsa/v1/agent/'+action,raw=JSON.stringify(data),ts=String(Math.floor(Date.now()/1000)),nonce=crypto.randomUUID();
  const sig=await signDevice({secret:DEVICE_SECRET,method:'POST',path,body:raw,timestamp:ts,nonce});
  return (await realFetch(env.AQSA_LIVE_ORIGIN+path,{method:'POST',headers:{'x-aqsa-device-id':'dev-laptop','x-aqsa-timestamp':ts,'x-aqsa-nonce':nonce,'x-aqsa-signature':sig},body:raw})).json();};
 const RESULTS={device_status:{computer:'لابتوب تجريبي',version:'1.9',battery:'100%',charger:'مركّب',default_printer:'EPSON (تجريبي)',word:true,python:true,disks:[{drive:'C',free_gb:40}]},
  printer_list:{printers:[{name:'EPSON WF-5620 (تجريبي)',default:true,status:'Normal',jobs:0}]},
  draft_tender_request:{kind:'draft_request',file:'مسودة طلب - تجريبي.xlsx',folder:'مسودات',numbered:false,printed:false,missing:['items','prices_or_percent']}};
 if(laptop)timer=setInterval(async()=>{if(busy)return;busy=true;try{const c=await signed('claim');const j=c.job;if(!j)return;
  await signed('ack',{job_id:j.job_id,lease_token:j.lease_token});
  await signed('result',{job_id:j.job_id,lease_token:j.lease_token,state:RESULTS[j.type]?'completed':'failed',result:RESULTS[j.type]??{code:'OPERATION_NOT_INSTALLED'}});
  await kv.put('seen',String(Date.now()));}catch{}finally{busy=false}},1500);
 return {origin:env.AQSA_LIVE_ORIGIN,env,kv,db,async close(){clearInterval(timer);globalThis.fetch=realFetch;await new Promise(r=>server.close(r));db.close();}};
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 const p=await startUnifiedPreview();
 console.log('معاينة تجريبية (بيانات وهمية): '+p.origin+'/  — حارث DEV-OWNER، المدير DEV-MANAGER');
}
