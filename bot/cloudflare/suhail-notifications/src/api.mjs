/** Standalone authenticated feed adapter. Agent 5 mounts it; never touches production entrypoints. */
import {EVENT_KIND,invariant} from './model.mjs';
import {subscribeWebPush,unsubscribeWebPush} from './channels.mjs';
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{
 'content-type':'application/json; charset=utf-8','cache-control':'private, no-store',
 'x-content-type-options':'nosniff','referrer-policy':'no-referrer'}});
async function body(req){
 const limit=4096;
 if(Number(req.headers.get('content-length'))>limit)throw Object.assign(new Error('TOO_LARGE'),{code:'TOO_LARGE'});
 const raw=await req.text();
 invariant(raw.length<=limit,'TOO_LARGE');
 let obj;try{obj=JSON.parse(raw);}catch{throw Object.assign(new Error('BAD_JSON'),{code:'BAD_JSON'});}
 invariant(obj&&typeof obj==='object'&&!Array.isArray(obj),'BAD_JSON');
 return obj;
}
export function createSuhailNotificationApi({engine,verifySession,allowPush=false}){
 invariant(engine&&typeof verifySession==='function','SESSION_VERIFIER_REQUIRED');
 async function fetch(request){
  const url=new URL(request.url),path=url.pathname;
  if(!path.startsWith('/api/aqsa/v1/suhail/notifications'))return null;
  try{
   const mutation=request.method!=='GET';
   // Existing session verifier enforces CSRF and Origin for mutation.
   const who=await verifySession(request,{mutation,requireCsrf:mutation});
   const exact='/api/aqsa/v1/suhail/notifications';
   if(path===exact&&request.method==='GET'){
    const params=url.searchParams;
    invariant([...params.keys()].every(k=>['type','unread','after','limit'].includes(k)),'INVALID_FILTER');
    const type=params.get('type'),unread=params.get('unread')==='1';
    invariant(params.get('unread')===null||['0','1'].includes(params.get('unread')),'INVALID_FILTER');
    const after=Number(params.get('after')??0),limit=Number(params.get('limit')??30);
    return json({items:await engine.listUserNotifications(who,{type,unread,after,limit}),poll_after_ms:30000});
   }
   if(path===exact+'/unread-count'&&request.method==='GET')return json(await engine.getUnreadCount(who));
   const read=/^\/api\/aqsa\/v1\/suhail\/notifications\/(suhn_[a-f0-9]{48})\/read$/.exec(path);
   if(read&&request.method==='POST')return json(await engine.markNotificationRead(who,read[1]));
   if(path===exact+'/preferences'&&request.method==='GET')return json(await engine.getPreferences(who));
   if(path===exact+'/preferences'&&request.method==='PATCH')return json(await engine.setPreferences(who,await body(request)));
   if(path===exact+'/push-subscriptions'&&request.method==='POST'){
    if(!allowPush)return json({error:'PUSH_DELIVERY_NOT_ENABLED'},503);
    const v=await body(request);
    invariant(Object.keys(v).every(k=>['subscription','permission'].includes(k)),'INVALID_BODY');
    return json(await subscribeWebPush({engine,identity:who,subscription:v.subscription,permission:v.permission}),201);
   }
   const unsub=/^\/api\/aqsa\/v1\/suhail\/notifications\/push-subscriptions\/(push_[a-f0-9]{48})$/.exec(path);
   if(unsub&&request.method==='DELETE'&&allowPush)return json(await unsubscribeWebPush({engine,identity:who,subscriptionId:unsub[1]}));
   return json({error:'NOT_FOUND'},404);
  }catch(e){
   const code=e?.code||e?.message;
   const deny=code==='UNAUTHENTICATED'||code==='SESSION_EXPIRED';
   const forbidden=['CSRF_VERIFICATION_REQUIRED','ORIGIN_REQUIRED','OWNER_CONTENT_TO_MANAGER'].includes(code);
   // Never return internal provider details, stack traces or subscription secrets.
   return json({error:deny?'UNAUTHENTICATED':forbidden?'FORBIDDEN':code?.startsWith?.('INVALID_')?'INVALID_REQUEST':'REQUEST_REJECTED'},
    deny?401:forbidden?403:400);
  }
 }
 return {fetch};
}
