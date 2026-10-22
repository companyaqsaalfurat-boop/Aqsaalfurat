/** Browser-side opt-in helper. Must be invoked only from explicit user button click. */
const api='/api/aqsa/v1/suhail/notifications';
async function apiCall(path,csrf,method,body){
 const r=await fetch(api+path,{method,credentials:'same-origin',
  headers:{'content-type':'application/json','x-aqsa-csrf':csrf},
  body:body?JSON.stringify(body):undefined});
 if(!r.ok)throw new Error('NOTIFICATION_REQUEST_FAILED');
 return r.json();
}
const keyToBytes=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
export async function optInSuhailPush({csrf,vapidPublicKey}){
 if(!globalThis.isSecureContext||!('serviceWorker' in navigator)||!('PushManager' in window)
   ||typeof Notification==='undefined')return {enabled:false,reason:'UNSUPPORTED'};
 // Permission request MUST originate from user gesture. Never run on page load.
 const permission=await Notification.requestPermission();
 if(permission!=='granted')return {enabled:false,reason:'PERMISSION_DENIED'};
 const registration=await navigator.serviceWorker.register('/suhail-notifications-sw.js',{scope:'/suhail-app/'});
 const existing=await registration.pushManager.getSubscription();
 const subscription=existing||await registration.pushManager.subscribe({
  userVisibleOnly:true,applicationServerKey:keyToBytes(vapidPublicKey)});
 const result=await apiCall('/push-subscriptions',csrf,'POST',{subscription:subscription.toJSON(),permission});
 return {enabled:true,subscriptionId:result.id};
}
export async function revokeSuhailPush({csrf,subscriptionId}){
 // Revoke server-side record first even if browser permissions have since been denied.
 const r=await apiCall('/push-subscriptions/'+encodeURIComponent(subscriptionId),csrf,'DELETE');
 if('serviceWorker' in navigator){
  const reg=await navigator.serviceWorker.getRegistration('/suhail-app/');
  const sub=await reg?.pushManager.getSubscription();
  if(sub)await sub.unsubscribe();
 }
 return r;
}
export async function pollSuhailNotifications(){
 const r=await fetch(api+'?limit=30',{credentials:'same-origin',cache:'no-store'});
 if(!r.ok)throw new Error('NOTIFICATION_FEED_UNAVAILABLE');
 return r.json(); // Poll no faster than every 30 seconds; pause on hidden tabs.
}
