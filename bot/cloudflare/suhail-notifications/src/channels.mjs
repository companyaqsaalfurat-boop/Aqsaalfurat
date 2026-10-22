import {requireIdentity,invariant,validId,discreetText} from './model.mjs';
const digest=async data=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(data))),x=>x.toString(16).padStart(2,'0')).join('');
function nextDelay(attempt){return Math.min(3600000,30000*2**Math.min(attempt-1,6));}
export function quietNow(prefs,nowMs){
 if(!prefs.quietStart||!prefs.quietEnd||prefs.quietStart===prefs.quietEnd)return false;
 const s=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Baghdad',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(nowMs));
 return prefs.quietStart<prefs.quietEnd?s>=prefs.quietStart&&s<prefs.quietEnd:s>=prefs.quietStart||s<prefs.quietEnd;
}
async function dispatch(engine,identity,eventId,channel,target,invoke){
 requireIdentity(identity);invariant(validId(eventId)&&validId(target),'INVALID_DELIVERY_TARGET');
 const notification=await engine.getNotificationForDelivery(identity,eventId);
 if(!notification)return {status:'not_authorized'};
 const prefs=await engine.getPreferences(identity);
 if(prefs.mute||!prefs[channel]||quietNow(prefs,engine.now()))return {status:'muted_or_disabled'};
 const key='delivery_'+(await digest([identity.companyId,eventId,identity.userId,channel,target].join('|'))).slice(0,48);
 const nowMs=engine.now();
 const claim=await engine.store.claimDelivery({key,eventId,userId:identity.userId,channel,target,nowMs});
 if(!claim)return {status:'already_processed_or_not_due'};
 let result;
 try{result=await invoke(notification.publicText);}catch{
  // Could have succeeded remotely: no automatic resend after an ambiguous transport exception.
  await engine.store.finishDelivery(key,'uncertain',engine.now());
  return {status:'uncertain'};
 }
 if(result?.confirmed===true){
  await engine.store.finishDelivery(key,'sent',engine.now(),0,result.receipt??null);
  return {status:'sent'};
 }
 if(result?.definitivelyNotSent===true&&result?.retryable===true){
  if(claim.attempts>=5){
   await engine.store.finishDelivery(key,'failed',engine.now());return {status:'failed'};
  }
  const retry=engine.now()+Math.max(nextDelay(claim.attempts),Math.min(Number(result.retryAfterMs)||0,3600000));
  await engine.store.finishDelivery(key,'retryable',engine.now(),retry);
  return {status:'retryable',retry_at:retry};
 }
 // 4xx rejection is definitive; unclear 5xx/network is uncertain.
 await engine.store.finishDelivery(key,result?.definitivelyNotSent===true?'failed':'uncertain',engine.now());
 return {status:result?.definitivelyNotSent===true?'failed':'uncertain'};
}
/**
 * Adapter invokes existing Telegram transport. No new bot, token or public recipient mapping.
 * sendViaExistingBot: verified transport e.g. existing Apps Script send_ function.
 */
export async function deliverTelegramNotification({engine,identity,eventId,resolveExistingChat,sendViaExistingBot}){
 requireIdentity(identity);
 invariant(typeof resolveExistingChat==='function'&&typeof sendViaExistingBot==='function','EXISTING_TELEGRAM_BRIDGE_REQUIRED');
 const chat=await resolveExistingChat(identity);
 if(!chat||!/^-?[0-9]{1,20}$/.test(String(chat)))return {status:'no_verified_chat'};
 // A recipient's chat is resolved server-side; user request may never specify a chat ID.
 return dispatch(engine,identity,eventId,'telegram','telegram',async text=>{
  const answer=await sendViaExistingBot({chatId:String(chat),text,parseMode:'HTML'});
  if(answer?.ok===true&&Number.isSafeInteger(answer?.result?.message_id))
   return {confirmed:true,receipt:String(answer.result.message_id)};
  const code=answer?.error_code;
  if(code===429)return {definitivelyNotSent:true,retryable:true,retryAfterMs:Math.max(0,Number(answer?.parameters?.retry_after)||0)*1000};
  if([400,401,403,404].includes(code))return {definitivelyNotSent:true};
  return {}; // Unknown provider results are not logged as successful.
 });
}
/** Web Push is OPTIONAL: sendViaWebPush is a trusted provider adapter configured with VAPID on the server. */
export async function deliverWebPushNotification({engine,identity,eventId,subscriptionId,sendViaWebPush}){
 requireIdentity(identity);invariant(validId(subscriptionId)&&typeof sendViaWebPush==='function','WEB_PUSH_ADAPTER_REQUIRED');
 const sub=await engine.store.getSubscription(identity,subscriptionId);
 if(!sub)return {status:'unsubscribed'};
 return dispatch(engine,identity,eventId,'push',subscriptionId,async text=>{
  const response=await sendViaWebPush({endpoint:sub.endpoint,keys:{auth:sub.auth,p256dh:sub.p256dh},
   payload:JSON.stringify({title:'سهيل',body:text,tag:eventId})});
  const status=response?.statusCode;
  if([200,201,202].includes(status))return {confirmed:true,receipt:String(status)};
  if([404,410].includes(status)){
   await engine.store.revokeSubscription(identity,subscriptionId);
   return {definitivelyNotSent:true};
  }
  if(status===429)return {definitivelyNotSent:true,retryable:true,retryAfterMs:Number(response?.retryAfterMs)||0};
  if([400,401,403,413].includes(status))return {definitivelyNotSent:true};
  return {};
 });
}
const VALID_PUSH_HOST=/(^fcm\.googleapis\.com$|^updates\.push\.services\.mozilla\.com$|^web\.push\.apple\.com$|^api\.push\.apple\.com$|\.notify\.windows\.com$)/i;
export async function subscribeWebPush({engine,identity,subscription,permission}){
 requireIdentity(identity);
 invariant(permission==='granted','PUSH_PERMISSION_NOT_GRANTED');
 const {endpoint,keys}=subscription||{};
 let u;try{u=new URL(endpoint);}catch{throw Object.assign(new Error('INVALID_PUSH_ENDPOINT'),{code:'INVALID_PUSH_ENDPOINT'});}
 invariant(u.protocol==='https:'&&VALID_PUSH_HOST.test(u.hostname)&&!u.username&&!u.password&&u.port===''&&endpoint.length<=2048,'INVALID_PUSH_ENDPOINT');
 invariant(typeof keys?.p256dh==='string'&&/^[\w-]{40,200}$/.test(keys.p256dh)&&
  typeof keys?.auth==='string'&&/^[\w-]{12,100}$/.test(keys.auth),'INVALID_PUSH_KEYS');
 const id='push_'+(await digest(`${identity.companyId}:${identity.userId}:${endpoint}`)).slice(0,48);
 await engine.store.upsertSubscription(identity,{id,endpoint,p256dh:keys.p256dh,auth:keys.auth});
 await engine.setPreferences(identity,{push:true});
 return {id,subscribed:true};
}
export async function unsubscribeWebPush({engine,identity,subscriptionId}){
 requireIdentity(identity);invariant(validId(subscriptionId),'INVALID_SUBSCRIPTION_ID');
 return {revoked:await engine.store.revokeSubscription(identity,subscriptionId)};
}
export async function getSuhailAudioAlerts({engine,identity,limit=5}){
 requireIdentity(identity);
 const prefs=await engine.getPreferences(identity);
 if(prefs.mute||!prefs.audio||quietNow(prefs,engine.now()))return [];
 const items=await engine.listUserNotifications(identity,{unread:true,limit:Math.min(5,limit)});
 // On a shared speaker never mention subject IDs, tenders, documents or owner-only contents.
 return items.map(x=>({id:x.id,text:discreetText,requiresAuthorizedSession:true}));
}
