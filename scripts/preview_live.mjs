// Local fixture preview: no external network, deployment, storage writes or laptop actions.
import http from 'node:http';
import {readFile} from 'node:fs/promises';
import {Readable} from 'node:stream';
import {localCosting} from './local_costing.mjs';
import worker from '../bot/single/worker.js';
const cache={at:Date.now(),items:[
  {id:'demo-1',title:'تجهيز أسلاك كهربائية — مثال اختبار',gov:'كركوك',entity:'جهة افتراضية للاختبار',number:'DEMO-01',close:'2026-11-15',cost:'غير مسعّرة'},
  {id:'demo-2',title:'تأهيل محطة كهرباء — مثال اختبار',gov:'كركوك',entity:'جهة افتراضية للاختبار',number:'DEMO-02',close:'2026-11-20'},
  {id:'demo-3',title:'صيانة مبنى إداري — مثال اختبار',gov:'بغداد',entity:'جهة افتراضية للاختبار',close:'2026-11-25'},
  {id:'demo-4',title:'تجهيز محولات كهربائية — مثال اختبار',gov:'كركوك',entity:'جهة افتراضية للاختبار'},
  {id:'demo-5',title:'تأهيل شبكة مياه — مثال اختبار',gov:'نينوى',entity:'جهة افتراضية للاختبار',close:'2026-11-28'},
  {id:'demo-6',title:'تأهيل طرق — مثال اختبار',gov:'صلاح الدين',entity:'جهة افتراضية للاختبار',close:'2026-12-01'},
]};
const jobs=[
  {id:'ademo1',title:'مراجعة بيانات تجريبية — مثال اختبار',status:'working',upd:Date.now()},
  {id:'ademo2',title:'قراءة قائمة تجريبية — مثال اختبار',status:'done',upd:Date.now(),body:'PRIVATE-FIXTURE',result:'PRIVATE-FIXTURE'}
];
const map=new Map([['itp',JSON.stringify(cache)],['ai:jobs',JSON.stringify(jobs)],['seen',String(Date.now())]]);
const env={LIVE_PREVIEW_ENABLED:'1',OFFICE_PIN:'demo-preview-only',MANAGER_PIN:'demo-manager-preview-only',OFFICE_KV:{get:async key=>map.get(key)??null,put:async()=>{}}};
const port=Number(process.env.AQSA_PREVIEW_PORT||8788);
const server=http.createServer(async(req,res)=>{
  try{
    const base=`http://127.0.0.1:${server.address().port}`,url=new URL(req.url,base);
    if(url.origin!==base){res.writeHead(403);res.end();return}
    if(['/live/costing','/live/costing/import','/live/costing/compare'].includes(url.pathname)){
      const controller=new AbortController();req.once('aborted',()=>controller.abort());
      res.once('close',()=>{if(!res.writableEnded)controller.abort()});
      const request=new Request(url,{method:req.method,headers:req.headers,signal:controller.signal,
        ...(!['GET','HEAD'].includes(req.method)?{body:Readable.toWeb(req),duplex:'half'}:{})});
      const response=await localCosting(request,env.OFFICE_PIN);
      if(!res.destroyed){res.writeHead(response.status,Object.fromEntries(response.headers));res.end(await response.text())}return;
    }
    if(['/live/costing/example','/live/costing/quotes-example'].includes(url.pathname)){
      const sameOrigin=(!req.headers.origin||req.headers.origin===base)&&(!req.headers['sec-fetch-site']||['same-origin','none'].includes(req.headers['sec-fetch-site']));
      const status=req.method!=='GET'?405:!sameOrigin||req.headers['x-office-pin']!==env.OFFICE_PIN?403:200;
      res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store, private','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});
      res.end(status===200?await readFile(new URL(url.pathname==='/live/costing/quotes-example'?'../tests/fixtures/supplier-preview.quotes.json':'../tests/fixtures/costing-preview.json',import.meta.url),'utf8'):JSON.stringify({ok:false,error:'not_allowed'}));return;
    }
    if(req.method!=='GET'||!['/live','/live/','/live/data','/live/core.js','/live/app.js','/live/style.css'].includes(url.pathname)){res.writeHead(404);res.end();return}
    const response=await worker.fetch(new Request(url,{headers:req.headers}),env,{});
    let body=await response.text();
    if(url.pathname==='/live/data'&&response.ok)body=JSON.stringify({...JSON.parse(body),demo:true,source:'local-fixture',capabilities:{local_costing:req.headers['x-office-pin']===env.OFFICE_PIN}});
    res.writeHead(response.status,Object.fromEntries(response.headers));res.end(body);
  }catch{res.writeHead(500);res.end('preview error')}
}).listen(port,'127.0.0.1',()=>console.log(`Fixture preview http://127.0.0.1:${server.address().port}/live — login: demo-preview-only`));
