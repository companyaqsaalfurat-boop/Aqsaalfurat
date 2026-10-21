// Static same-origin worker. Agent 5 must mount at /suhail-notifications-sw.js on HTTPS.
self.addEventListener('push',event=>{
 event.waitUntil((async()=>{
  let safe={};
  try{safe=event.data?.json()||{};}catch{}
  // Server sends only short templates; never display IDs, raw document text, or credentials.
  const knownText=typeof safe.body==='string'&&safe.body.length<=140?safe.body:'عندك إشعار جديد داخل سهيل.';
  await self.registration.showNotification('سهيل',{body:knownText,tag:typeof safe.tag==='string'?safe.tag.slice(0,80):'suhail',
   data:{url:'/suhail-app/'},renotify:false});
 })());
});
self.addEventListener('notificationclick',event=>{
 event.notification.close();
 event.waitUntil(clients.openWindow('/suhail-app/'));
});
