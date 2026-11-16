// عامل خدمة تطبيق أقصى الفرات (V3): يخلي التطبيق ينزل على الموبايل ويفتح مثل تطبيق،
// ويطلع شاشة «ماكو نت» بدل صفحة بيضة. ما يخزن بيانات الشركة أبداً: طلبات /api/ تروح للخادم مباشرة.
// سكربت عادي (مو module) حتى يشتغل على كل المتصفحات.
const FONTS='aqsa-fonts-v1';
const OFFLINE_HTML='<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
 '<title>أقصى الفرات</title><style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#f5f3ee;color:#14212f;'+
 'font:18px/1.7 system-ui,Tahoma,sans-serif;text-align:center;padding:24px}b{display:block;font-size:22px;margin-bottom:6px}'+
 'button{margin-top:18px;min-height:56px;padding:0 28px;border:0;border-radius:16px;background:#0e1e2d;color:#fff;font:inherit;font-weight:600}</style></head>'+
 '<body><div><b>ماكو نت هسة</b>التطبيق يحتاج إنترنت حتى يجيب المناقصات والقرارات.<br><button onclick="location.reload()">جرّب مرة ثانية</button></div></body></html>';

self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
self.addEventListener('fetch',e=>{
 const req=e.request;
 if(req.method!=='GET')return;
 const url=new URL(req.url);
 if(url.origin!==self.location.origin||url.pathname.startsWith('/api/'))return;
 // الخطوط ما تتغير: من الذاكرة أول، حتى التطبيق يفتح بسرعة.
 if(url.pathname.startsWith('/app/fonts/')){
  e.respondWith(caches.open(FONTS).then(async c=>{
   const hit=await c.match(req);if(hit)return hit;
   const res=await fetch(req);if(res.ok)c.put(req,res.clone());return res;
  }));
  return;
 }
 // فتح الصفحة: من الخادم دائماً (حتى التحديثات توصل فوراً)، وبدون نت شاشة واضحة.
 if(req.mode==='navigate'){
  e.respondWith(fetch(req).catch(()=>new Response(OFFLINE_HTML,{headers:{'content-type':'text/html; charset=utf-8'}})));
 }
});

// ---------- الإشعارات (TG-4): «تكّة» فاضية من الخادم؛ النص نجيبه بكوكي الجلسة. بدون جلسة يطلع نص عام. ----------
const GENERIC_PUSH={title:'أقصى الفرات',body:'عندك إشعار جديد',link:'#/'};
self.addEventListener('push',e=>{
 e.waitUntil((async()=>{
  let n=GENERIC_PUSH;
  try{
   const r=await fetch('/api/aqsa/v1/app/push/latest',{credentials:'same-origin',cache:'no-store'});
   if(r.ok){const d=await r.json();if(d&&typeof d.title==='string')n={title:d.title,body:String(d.body||GENERIC_PUSH.body),link:typeof d.link==='string'?d.link:'#/'};}
  }catch{/* نص عام */}
  // userVisibleOnly: لازم نعرض إشعار دائماً حتى لو فشل الجلب.
  await self.registration.showNotification(n.title,{body:n.body,icon:'/suhail-app/icon-192.png',tag:'aqsa-push',renotify:true,dir:'rtl',lang:'ar',data:{link:n.link}});
 })());
});
self.addEventListener('notificationclick',e=>{
 e.notification.close();
 const link=e.notification.data&&typeof e.notification.data.link==='string'&&/^#\//.test(e.notification.data.link)?e.notification.data.link:'#/';
 const url='/app/'+link;
 e.waitUntil((async()=>{
  const all=await self.clients.matchAll({type:'window',includeUncontrolled:true});
  const open=all.find(c=>new URL(c.url).pathname.startsWith('/app/'));
  if(open){try{await open.focus();if('navigate' in open)await open.navigate(url);}catch{/* نفتح نافذة جديدة */}return;}
  await self.clients.openWindow(url);
 })());
});
