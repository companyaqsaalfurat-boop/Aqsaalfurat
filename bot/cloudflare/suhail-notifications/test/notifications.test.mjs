import test from 'node:test';
import assert from 'node:assert/strict';
import {
 createSuhailNotificationEngine,MemoryNotificationStore,EVENT_TYPES,EVENT_KIND,
 daysUntilBaghdad,deadlineBucket,quietNow,deliverTelegramNotification,deliverWebPushNotification,
 subscribeWebPush,unsubscribeWebPush,getSuhailAudioAlerts,createSuhailNotificationApi
} from '../src/index.mjs';
const baseTime=Date.parse('2026-10-21T20:59:00Z'); // Oct 21 23:59 Asia/Baghdad
const owner={verified:true,userId:'harith',companyId:'aqsa',role:'owner'};
const manager={verified:true,userId:'hussein',companyId:'aqsa',role:'director'};
let nowMs=baseTime;
const state={
 tender:'open',participation:'decided',approval:'pending',job:'queued',device:'offline',
 document:'ready',printing:'confirmed',system:'active'
};
const fixture=(type,id='subject1',override={})=>({
 id,kind:EVENT_KIND[type],companyId:'aqsa',revision:'r1',state:state[EVENT_KIND[type]],
 classification:'company',
 source:{system:'d1',reference:'row1',verifiedAt:baseTime-1000},
 recipients:[{userId:'harith',role:'owner',companyId:'aqsa'},{userId:'hussein',role:'director',companyId:'aqsa'}],
 deadline:'2026-10-24',previousDeadline:'2026-10-23',deadlineChanged:true,priority:'high',
 lastHeartbeatAt:baseTime-300000,reconnectedAt:baseTime-1000,offlineSince:baseTime-180000,
 artifactConfirmed:true,printEvidence:{verified:true,actualState:'confirmed'},
 completionEvidence:{verified:true,actualState:'completed',reference:'receipt1'},
 requiresAttention:true,...override
});
function setup(source){
 const store=new MemoryNotificationStore();
 const engine=createSuhailNotificationEngine({store,resolveVerifiedRecord:async(type,id)=>source(type,id),
  now:()=>nowMs,importance:{governorates:['Kirkuk'],sectors:['construction']}});
 return {engine,store};
}
test('all fifteen event categories published from authoritative states only',async()=>{
 nowMs=baseTime;
 const {engine}=setup((t,id)=>fixture(t,id,{state:t==='job_completed'?'completed':
  t==='job_failed'?'failed':t==='laptop_reconnected'?'online':
  t==='tender_awaiting_manager_review'?'review_pending':state[EVENT_KIND[t]]}));
 for(const type of EVENT_TYPES){
  const result=await engine.publishSuhailEvent({type,subjectId:'event_'+type});
  assert.equal(result.inserted,true,type);
 }
 assert.equal((await engine.getUnreadCount(owner)).unread,15);
 assert.equal((await engine.getUnreadCount(manager)).unread,15);
 assert.equal((await engine.listUserNotifications(owner,{limit:50})).length,15);
});
test('duplicates and multiple parallel publish calls create one inbox event',async()=>{
 const {engine}=setup(fixture);
 const calls=await Promise.all(Array.from({length:12},()=>engine.publishSuhailEvent({type:'new_tender',subjectId:'id1'})));
 assert.equal(calls.filter(x=>x.inserted).length,1);
 assert.equal((await engine.getUnreadCount(owner)).unread,1);
 const repeated=await engine.publishSuhailEvent({type:'new_tender',subjectId:'id1'});
 assert.equal(repeated.inserted,false);
});
test('duplicate tender canonical reference suppressed',async()=>{
 const {engine}=setup((t,id)=>fixture(t,id,{duplicateOf:'canonical'}));
 assert.equal((await engine.publishSuhailEvent({type:'new_tender',subjectId:'alias'})).suppressed,'DUPLICATE_TENDER');
 assert.equal((await engine.getUnreadCount(owner)).unread,0);
});
test('deadline reminders use Baghdad local civil dates and milestones',async()=>{
 nowMs=baseTime;
 assert.equal(daysUntilBaghdad('2026-10-22',Date.parse('2026-10-21T20:59Z')),1);
 assert.equal(daysUntilBaghdad('2026-10-22',Date.parse('2026-10-21T21:01Z')),0);
 assert.equal(deadlineBucket(8),null);assert.equal(deadlineBucket(7),'7');
 assert.equal(deadlineBucket(3),'3');assert.equal(deadlineBucket(1),'1');
 let deadline='2026-10-28';
 const {engine}=setup((t,id)=>fixture(t,id,{deadline}));
 assert.equal((await engine.publishSuhailEvent({type:'tender_closing_soon',subjectId:'closing1'})).inserted,true);
 nowMs+=86400000;deadline='2026-10-28';
 assert.equal((await engine.publishSuhailEvent({type:'tender_closing_soon',subjectId:'closing1'})).inserted,false);
 nowMs+=3*86400000; // 3 days to deadline -> another milestone
 assert.equal((await engine.publishSuhailEvent({type:'tender_closing_soon',subjectId:'closing1'})).inserted,true);
 nowMs+=2*86400000;
 assert.equal((await engine.publishSuhailEvent({type:'tender_closing_soon',subjectId:'closing1'})).inserted,true);
 nowMs+=86400000;
 assert.equal((await engine.publishSuhailEvent({type:'tender_closing_soon',subjectId:'closing1'})).inserted,true);
 nowMs+=86400000;
 await assert.rejects(engine.publishSuhailEvent({type:'tender_closing_soon',subjectId:'closing1'}),/NOT_NEAR_DEADLINE/);
});
test('state guards reject queued fake completion, fake print and false offline',async()=>{
 const {engine}=setup((t,id)=>fixture(t,id,t==='job_completed'?{state:'queued'}:{}));
 await assert.rejects(engine.publishSuhailEvent({type:'job_completed',subjectId:'job1'}),/UNVERIFIED_EVENT_STATE/);
 const bad=setup((t,id)=>fixture(t,id,{state:'completed',mock:true}));
 await assert.rejects(bad.engine.publishSuhailEvent({type:'job_completed',subjectId:'job1'}),/JOB_COMPLETION_NOT_PROVEN/);
 const badPrint=setup((t,id)=>fixture(t,id,{printEvidence:{verified:false,actualState:'confirmed'}}));
 await assert.rejects(badPrint.engine.publishSuhailEvent({type:'printing_result_confirmed',subjectId:'print1'}),/PRINT_NOT_CONFIRMED/);
 nowMs=baseTime;
 const online=setup((t,id)=>fixture(t,id,{lastHeartbeatAt:baseTime-2000}));
 await assert.rejects(online.engine.publishSuhailEvent({type:'laptop_offline',subjectId:'device1'}),/DEVICE_NOT_PROVEN_OFFLINE/);
});
test('only verified source kind and role-specific recipient may publish',async()=>{
 const mock=setup((t,id)=>fixture(t,id,{source:{system:'fake-ai',reference:'n',verifiedAt:baseTime-1}}));
 await assert.rejects(mock.engine.publishSuhailEvent({type:'new_tender',subjectId:'x'}),/SOURCE_NOT_VERIFIED/);
 const leak=setup((t,id)=>fixture(t,id,{classification:'owner'}));
 await assert.rejects(leak.engine.publishSuhailEvent({type:'new_tender',subjectId:'x'}),/OWNER_CONTENT_TO_MANAGER/);
});
test('cross user/company isolation, sensitive classification and read state',async()=>{
 const {engine}=setup((t,id)=>fixture(t,id,{classification:'owner',recipients:[{userId:'harith',role:'owner',companyId:'aqsa'}]}));
 const pub=await engine.publishSuhailEvent({type:'approval_pending',subjectId:'approval1'});
 assert.equal((await engine.listUserNotifications(manager)).length,0);
 assert.equal((await engine.markNotificationRead(manager,pub.event_id)).read,false);
 assert.equal((await engine.getUnreadCount(manager)).unread,0);
 assert.equal((await engine.listUserNotifications({...owner,companyId:'other'})).length,0);
 assert.equal((await engine.markNotificationRead(owner,pub.event_id)).read,true);
 assert.equal((await engine.getUnreadCount(owner)).unread,0);
 assert.equal((await engine.listUserNotifications(owner))[0].subject_id,null);
});
test('filters and polling: server-side types, unread status, incremental after',async()=>{
 nowMs=baseTime;
 const {engine}=setup(fixture);
 const first=await engine.publishSuhailEvent({type:'new_tender',subjectId:'a'});
 nowMs++;
 await engine.publishSuhailEvent({type:'high_priority_tender',subjectId:'b'});
 assert.equal((await engine.listUserNotifications(owner,{type:'new_tender'})).length,1);
 assert.equal((await engine.listUserNotifications(owner,{after:baseTime,limit:5})).length,1);
 await engine.markNotificationRead(owner,first.event_id);
 assert.equal((await engine.listUserNotifications(owner,{unread:true})).length,1);
 await assert.rejects(engine.listUserNotifications(owner,{limit:999}),/INVALID_FILTER/);
});
test('telegram: successful delivery idempotent, provider error retry and ambiguous failure locked',async()=>{
 nowMs=baseTime;
 const {engine,store}=setup(fixture);
 const e=await engine.publishSuhailEvent({type:'new_tender',subjectId:'tg1'});
 await engine.setPreferences(owner,{telegram:true});
 let count=0;
 const args={engine,identity:owner,eventId:e.event_id,resolveExistingChat:async()=>12345,
  sendViaExistingBot:async()=>{count++;return {ok:true,result:{message_id:45}};}};
 assert.equal((await deliverTelegramNotification(args)).status,'sent');
 assert.equal((await deliverTelegramNotification(args)).status,'already_processed_or_not_due');
 assert.equal(count,1);
 assert.equal((await engine.listUserNotifications(owner))[0].delivery.telegram,'sent');
 const e2=await engine.publishSuhailEvent({type:'new_tender',subjectId:'tg2'});
 let n=0;args.eventId=e2.event_id;
 args.sendViaExistingBot=async()=>{n++;return n===1?{ok:false,error_code:429,parameters:{retry_after:1}}:{ok:true,result:{message_id:9}};};
 assert.equal((await deliverTelegramNotification(args)).status,'retryable');
 assert.equal((await deliverTelegramNotification(args)).status,'already_processed_or_not_due');
 nowMs+=31000;
 assert.equal((await deliverTelegramNotification(args)).status,'sent');
 assert.equal(n,2);
 const e3=await engine.publishSuhailEvent({type:'new_tender',subjectId:'tg3'});
 args.eventId=e3.event_id;args.sendViaExistingBot=async()=>{throw new Error('timeout');};
 assert.equal((await deliverTelegramNotification(args)).status,'uncertain');
 nowMs+=100000;
 assert.equal((await deliverTelegramNotification(args)).status,'already_processed_or_not_due');
});
test('offline user always has in-app feed and no unauthorized outbound send',async()=>{
 const {engine}=setup(fixture);
 const e=await engine.publishSuhailEvent({type:'job_queued',subjectId:'job2'});
 let called=0;
 assert.equal((await deliverTelegramNotification({engine,identity:manager,eventId:e.event_id,
  resolveExistingChat:async()=>{called++;return null;},sendViaExistingBot:async()=>{called++;}})).status,'no_verified_chat');
 assert.equal(called,1);
 assert.equal((await engine.getUnreadCount(manager)).unread,1);
});
test('web push explicit permission, subscription isolation and unsubscribe',async()=>{
 const {engine}=setup(fixture);
 const sub={endpoint:'https://fcm.googleapis.com/fcm/send/abc',keys:{p256dh:'A'.repeat(55),auth:'B'.repeat(22)}};
 await assert.rejects(subscribeWebPush({engine,identity:owner,subscription:sub,permission:'denied'}),/PUSH_PERMISSION_NOT_GRANTED/);
 await assert.rejects(subscribeWebPush({engine,identity:owner,subscription:{...sub,endpoint:'http://127.0.0.1/private'},permission:'granted'}),/INVALID_PUSH_ENDPOINT/);
 const registered=await subscribeWebPush({engine,identity:owner,subscription:sub,permission:'granted'});
 const e=await engine.publishSuhailEvent({type:'document_ready',subjectId:'doc1'});
 assert.equal((await deliverWebPushNotification({engine,identity:manager,eventId:e.event_id,subscriptionId:registered.id,
  sendViaWebPush:async()=>{throw Error('should not call');}})).status,'unsubscribed');
 let sent=0;
 const p={engine,identity:owner,eventId:e.event_id,subscriptionId:registered.id,
  sendViaWebPush:async()=>{sent++;return {statusCode:201};}};
 assert.equal((await deliverWebPushNotification(p)).status,'sent');
 assert.equal((await deliverWebPushNotification(p)).status,'already_processed_or_not_due');
 assert.equal(sent,1);
 assert.equal((await unsubscribeWebPush({engine,identity:manager,subscriptionId:registered.id})).revoked,false);
 assert.equal((await unsubscribeWebPush({engine,identity:owner,subscriptionId:registered.id})).revoked,true);
 assert.equal((await deliverWebPushNotification(p)).status,'unsubscribed');
});
test('Web Push 410 removes dead subscription, no false success',async()=>{
 const {engine}=setup(fixture);
 const sub={endpoint:'https://updates.push.services.mozilla.com/wpush/v2/abc',keys:{p256dh:'A'.repeat(55),auth:'B'.repeat(22)}};
 const x=await subscribeWebPush({engine,identity:owner,subscription:sub,permission:'granted'});
 const event=await engine.publishSuhailEvent({type:'new_tender',subjectId:'forPush'});
 assert.equal((await deliverWebPushNotification({engine,identity:owner,eventId:event.event_id,subscriptionId:x.id,
  sendViaWebPush:async()=>({statusCode:410})})).status,'failed');
 assert.equal((await engine.store.listSubscriptions(owner)).length,0);
});
test('audio quiet hours and generic safe text, no speech when muted',async()=>{
 nowMs=Date.parse('2026-10-21T22:30:00Z'); // 01:30 Baghdad
 const {engine}=setup(fixture);
 await engine.publishSuhailEvent({type:'approval_pending',subjectId:'p1'});
 await engine.setPreferences(owner,{audio:true,quietStart:'22:00',quietEnd:'06:00'});
 assert.equal(quietNow(await engine.getPreferences(owner),nowMs),true);
 assert.equal((await getSuhailAudioAlerts({engine,identity:owner})).length,0);
 nowMs=Date.parse('2026-10-22T10:30:00Z');
 const list=await getSuhailAudioAlerts({engine,identity:owner});
 assert.equal(list.length,1);
 assert.equal(list[0].text.includes('موافقة'),false);
 await engine.setPreferences(owner,{mute:true});
 assert.equal((await getSuhailAudioAlerts({engine,identity:owner})).length,0);
});
test('API requires session and prevents notification interactions approving jobs',async()=>{
 nowMs=baseTime;
 const {engine}=setup(fixture);
 const e=await engine.publishSuhailEvent({type:'approval_pending',subjectId:'apr1'});
 const verifySession=async(request,{mutation})=>{
  if(!request.headers.get('cookie'))throw Object.assign(new Error('UNAUTHENTICATED'),{code:'UNAUTHENTICATED'});
  if(mutation&&request.headers.get('x-aqsa-csrf')!=='abc')
   throw Object.assign(new Error('CSRF_VERIFICATION_REQUIRED'),{code:'CSRF_VERIFICATION_REQUIRED'});
  return owner;
 };
 const api=createSuhailNotificationApi({engine,verifySession});
 const url='https://example.test/api/aqsa/v1/suhail/notifications';
 assert.equal((await api.fetch(new Request(url))).status,401);
 const get=await api.fetch(new Request(url,{headers:{cookie:'session'}}));
 assert.equal((await get.json()).items.length,1);
 assert.equal((await api.fetch(new Request(url+'/'+e.event_id+'/read',{method:'POST',headers:{cookie:'session'}}))).status,403);
 const r=await api.fetch(new Request(url+'/'+e.event_id+'/read',{method:'POST',headers:{cookie:'session','x-aqsa-csrf':'abc'}}));
 assert.equal((await r.json()).read,true);
 assert.equal((await api.fetch(new Request(url+'/approve',{method:'POST',headers:{cookie:'session','x-aqsa-csrf':'abc'}}))).status,404);
});
test('high volume thousands of events: no provider or AI calls',async()=>{
 nowMs=baseTime;
 let lookedUp=0;
 const {engine}=setup((type,id)=>{lookedUp++;return fixture(type,id);});
 for(let i=0;i<1500;i++)await engine.publishSuhailEvent({type:'new_tender',subjectId:'bulk'+i});
 assert.equal((await engine.getUnreadCount(owner)).unread,1500);
 assert.equal((await engine.listUserNotifications(owner,{limit:50})).length,50);
 assert.equal(lookedUp,1500);
});

test('known provider throttle stops safely after five attempts',async()=>{
 nowMs=baseTime;
 const {engine}=setup(fixture);
 const e=await engine.publishSuhailEvent({type:'new_tender',subjectId:'ratelimit'});
 await engine.setPreferences(owner,{telegram:true});
 const a={engine,identity:owner,eventId:e.event_id,resolveExistingChat:async()=>12345,
  sendViaExistingBot:async()=>({error_code:429,ok:false,parameters:{retry_after:1}})};
 for(let n=1;n<=5;n++){
  assert.equal((await deliverTelegramNotification(a)).status,n===5?'failed':'retryable');
  nowMs+=4000000;
 }
 assert.equal((await deliverTelegramNotification(a)).status,'already_processed_or_not_due');
});
