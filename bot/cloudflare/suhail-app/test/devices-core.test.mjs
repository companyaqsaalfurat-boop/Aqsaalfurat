import test from 'node:test';
import assert from 'node:assert/strict';
import {relativeAr,untilAr,deviceView,devicesView,auditView,eventLabel,eventSeverity,canSeeAllDevices,canSeeAudit,canSeeOwnDevices,errorText} from '../src/devices-core.mjs';
const NOW=1_800_000_000;
test('relative and remaining times read naturally in Arabic and survive bad input',()=>{
 assert.equal(relativeAr(NOW-5,NOW),'هسة');
 assert.equal(relativeAr(NOW-60,NOW),'قبل دقيقة');
 assert.equal(relativeAr(NOW-5*60,NOW),'قبل 5 دقايق');
 assert.equal(relativeAr(NOW-2*3600,NOW),'قبل ساعتين');
 assert.equal(relativeAr(NOW-3*86400,NOW),'قبل 3 أيام');
 assert.equal(relativeAr(NOW-30*86400,NOW),'قبل 30 يوم');
 assert.equal(relativeAr(NOW*1000-120_000,NOW*1000),'قبل دقيقتين','millisecond timestamps are understood');
 assert.equal(relativeAr(null,NOW),'—');assert.equal(relativeAr('x',NOW),'—');
 assert.equal(untilAr(NOW+30*86400,NOW),'بعد 30 يوم');
 assert.equal(untilAr(NOW-1,NOW),'انتهى');
});
const dev=o=>({device_id:'dev_'+'a'.repeat(24),user:'harith',user_name:'حارث',role:'owner',label:'موبايل',created_at:NOW-9,last_used_at:NOW-600,expires_at:NOW+86400*20,revoked_at:null,revoked_reason:null,active:true,current:false,...o});
test('device rows show state, current marker and only whitelisted fields (no hash or fingerprint)',()=>{
 const v=deviceView({...dev(),token_hash:'SECRET',pin_fingerprint:'SECRET2',sid_hash:'SECRET3'},NOW);
 assert.deepEqual(Object.keys(v).sort(),['canRevoke','current','expires','id','label','lastUsed','reason','role','state','stateLabel','who']);
 assert.ok(!JSON.stringify(v).includes('SECRET'));
 assert.equal(v.state,'active');assert.equal(v.stateLabel,'فعّال');assert.equal(v.canRevoke,true);assert.equal(v.lastUsed,'قبل 10 دقايق');
 const revoked=deviceView(dev({revoked_at:NOW-5,revoked_reason:'revoked_by_harith',active:false}),NOW);
 assert.equal(revoked.state,'revoked');assert.equal(revoked.canRevoke,false);assert.equal(revoked.reason,'ألغاه حارث');
 const expired=deviceView(dev({expires_at:NOW-5,active:false}),NOW);
 assert.equal(expired.state,'expired');assert.equal(expired.canRevoke,false);
 assert.equal(deviceView(dev({label:''}),NOW).label,'جهاز بدون اسم');
});
test('the current device is listed first and active ones come before ended ones',()=>{
 const rows=devicesView([dev({device_id:'dev_'+'1'.repeat(24),revoked_at:1,active:false}),dev({device_id:'dev_'+'2'.repeat(24)}),dev({device_id:'dev_'+'3'.repeat(24),current:true})],NOW);
 assert.deepEqual(rows.map(r=>r.id.slice(4,5)),['3','2','1']);
 assert.deepEqual(devicesView(null,NOW),[]);
});
test('audit events are translated; token reuse is flagged as danger; unknown types stay readable and bounded',()=>{
 assert.equal(eventLabel('session_login'),'دخول');
 assert.equal(eventLabel('device_enrolled'),'تذكّر جهاز');
 assert.equal(eventLabel('device_resume'),'رجوع بدون رمز');
 assert.equal(eventLabel('device_revoked'),'إلغاء جهاز');
 assert.match(eventLabel('device_token_reuse'),/محاولة استعمال رمز مسروق/);
 assert.equal(eventSeverity('device_token_reuse'),'danger');
 assert.equal(eventSeverity('device_revoked'),'warn');
 assert.equal(eventLabel('x'.repeat(200)).length,40);
 const v=auditView({id:7,type:'session_login',entity:'abc',actor:'harith',actor_name:'حارث',at:NOW-120,code:null},NOW);
 assert.equal(v.label,'دخول');assert.equal(v.who,'حارث');assert.equal(v.when,'قبل دقيقتين');assert.equal(v.detail,'','session ids (sid fingerprints) are never shown');
 assert.equal(auditView({id:8,type:'device_revoked',entity:'dev_x',actor:'harith',at:NOW,code:'revoked_by_harith'},NOW).detail,'dev_x · revoked_by_harith');
});
test('capability hints follow session.capabilities and fail closed',()=>{
 assert.equal(canSeeAllDevices(['admin.devices','op.devices.self']),true);
 assert.equal(canSeeAllDevices(['op.devices.self']),false);
 assert.equal(canSeeAudit(['admin.audit']),true);assert.equal(canSeeAudit(undefined),false);
 assert.equal(canSeeOwnDevices(['op.devices.self']),true);assert.equal(canSeeOwnDevices([]),false);
});
test('error text is Arabic for known codes and bounded for unknown ones',()=>{
 assert.match(errorText('STEP_UP_FAILED'),/الرمز غلط/);
 assert.match(errorText('TRUSTED_DEVICES_DISABLED'),/مو مفعلة/);
 assert.ok(errorText('<img onerror=1>'.repeat(20)).length<90);
});
