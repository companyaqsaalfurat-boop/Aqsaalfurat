/**
 * طابور «ادرسها الليلة»: مناقصات المنصة تنحط بطابور D1، وcron الوسيط يرسلها مرة بالليلة لمسار Batch (نص السعر)
 * ويجمع النتائج. الكل ورا SUHAIL_BATCH_ENABLED=1 (يتحكم بيه الوسيط؛ هذا الملف ما يقرا العلم بنفسه).
 *
 * Rules: the table may be absent (migration 014 not applied) -> BATCH_NOT_READY, never a 500 and never a crash of the cron.
 * The submit lock is an INSERT OR IGNORE on suhail_batch_runs(night_key): two cron ticks in the same window cannot both send.
 * A budget refusal leaves the rows queued for the next night. Only public announcement fields ever leave the Worker.
 */
import {ApiError} from '../aqsa-executor/validation.mjs';
import {sha256,stable} from '../aqsa-executor/crypto.mjs';
import {resultCacheKey,promptVersion} from './result-cache.mjs';
import {SYSTEM,BATCH_LIMITS} from './batch-lane.mjs';

export const BATCH_TASK='batch_triage';
export const DEFAULT_WINDOW_HOUR_UTC=20;      // 20:00-20:59 UTC = 23:00 Baghdad
export const MIN_POLL_MINUTES=30;
const KEY=/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/;
const HISTORY_SECONDS=30*24*3600;
const missing=e=>/no such table|no such column/i.test(String(e?.message??e));

/** Window hour and poll interval from SUHAIL_BATCH_CONFIG (extra keys of the existing config; defaults if absent/bad). */
export function batchSchedule(env={}){
 let cfg={};try{cfg=JSON.parse(env.SUHAIL_BATCH_CONFIG)??{};}catch{}
 const h=Number.isInteger(cfg.windowHourUtc)&&cfg.windowHourUtc>=0&&cfg.windowHourUtc<=23?cfg.windowHourUtc:DEFAULT_WINDOW_HOUR_UTC;
 const p=Number.isInteger(cfg.pollMinutes)&&cfg.pollMinutes>=MIN_POLL_MINUTES&&cfg.pollMinutes<=720?cfg.pollMinutes:MIN_POLL_MINUTES;
 return {windowHourUtc:h,pollMinutes:p};
}
const ymd=d=>d.toISOString().slice(0,10).replaceAll('-','');
export const nightKeyOf=(nowSec,windowHourUtc)=>{
 const d=new Date(nowSec*1000);
 if(d.getUTCHours()>windowHourUtc)d.setUTCDate(d.getUTCDate()+1);
 return 'n'+ymd(d);
};
const nextNight=key=>{
 const d=new Date(Date.UTC(+key.slice(1,5),+key.slice(5,7)-1,+key.slice(7,9)));d.setUTCDate(d.getUTCDate()+1);
 return 'n'+ymd(d);
};

/** The only fields that are sent (and hashed for the cache): public announcement data. */
export function publicMeta(t){
 const s=(v,n)=>String(v??'').replace(/[\u0000-\u001f]/g,' ').trim().slice(0,n);
 return {key:s(t?.key??t?.id,80),title:s(t?.title,300),entity:s(t?.entity??t?.issuer,200),gov:s(t?.gov??t?.governorate,60),
  category:s(t?.category??t?.sector,80),cost:s(t?.cost??t?.estimated_cost,40),closing:s(t?.closing??t?.deadline,20)};
}

export function createBatchQueue({db,companyId,maxRequests=BATCH_LIMITS.maxRequests,schedule={windowHourUtc:DEFAULT_WINDOW_HOUR_UTC,pollMinutes:MIN_POLL_MINUTES},
  resultCache=null,now=()=>Math.floor(Date.now()/1000)}={}){
 if(!db?.prepare)throw Error('D1_BINDING_REQUIRED');
 if(!KEY.test(companyId??''))throw Error('BATCH_COMPANY_REQUIRED');
 const q=(sql,...v)=>db.prepare(sql).bind(...v);
 const guard=async fn=>{try{return await fn();}catch(e){if(missing(e))throw new ApiError('BATCH_NOT_READY',503);throw e;}};

 async function cacheKey(meta,model){
  const {key:_k,...content}=meta;
  const sourceSha=await sha256(stable(content));
  const key=await resultCacheKey({companyId,task:BATCH_TASK,model,promptVersion:await promptVersion({rules:SYSTEM}),
   sourceSha,documentMode:'condensed',condensedSha:sourceSha});
  return {key,sourceSha};
 }

 /** Put a tender in tonight's queue. Idempotent: the same tender is never queued twice. */
 async function add({tender,userId}){
  const meta=publicMeta(tender);
  if(!KEY.test(meta.key)||!meta.title)throw new ApiError('INVALID_TENDER',400);
  return guard(async()=>{
   const t=now();
   const last=await q(`SELECT night_key,status FROM suhail_batch_queue WHERE company_id=? AND tender_key=? ORDER BY added_at DESC, rowid DESC LIMIT 1`,
    companyId,meta.key).first();
   if(last&&['queued','sent','done'].includes(last.status))return {ok:true,already:true,state:last.status,nightKey:last.night_key};
   let night=nightKeyOf(t,schedule.windowHourUtc);
   // The window of tonight already submitted: this tender waits for the next night.
   if(await q('SELECT 1 AS x FROM suhail_batch_runs WHERE night_key=?',night).first())night=nextNight(night);
   const n=await q(`SELECT COUNT(*) AS n FROM suhail_batch_queue WHERE company_id=? AND status='queued' AND night_key<=?`,companyId,night).first();
   if((n?.n??0)>=maxRequests)throw new ApiError('BATCH_QUEUE_FULL',409);
   if(last){ // a failed attempt is re-queued in place (nothing is deleted)
    const r=await q(`UPDATE suhail_batch_queue SET night_key=?,status='queued',note=NULL,verdict_json=NULL,cost_micros=0,meta=?,added_by=?,added_at=?,updated_at=?
      WHERE night_key=? AND tender_key=? AND company_id=? AND status='failed'`,night,JSON.stringify(meta),String(userId).slice(0,60),t,t,last.night_key,meta.key,companyId).run();
    if(!r?.meta?.changes)return {ok:true,already:true,state:last.status,nightKey:last.night_key};
   }else{
    // Two presses at the same moment both see no row: the second insert is ignored (not a UNIQUE 500) and reads the winner.
    const r=await q(`INSERT INTO suhail_batch_queue(night_key,tender_key,company_id,meta,added_by,added_at,status,updated_at) VALUES(?,?,?,?,?,?, 'queued',?)
      ON CONFLICT(night_key,tender_key) DO NOTHING`,
     night,meta.key,companyId,JSON.stringify(meta),String(userId).slice(0,60),t,t).run();
    if(!r?.meta?.changes){
     const won=await q('SELECT night_key,status FROM suhail_batch_queue WHERE night_key=? AND tender_key=?',night,meta.key).first();
     return {ok:true,already:true,state:won?.status??'queued',nightKey:won?.night_key??night};
    }
   }
   return {ok:true,already:false,state:'queued',nightKey:night};
  });
 }

 /** Latest state per tender (last 30 days). */
 async function status(){
  return guard(async()=>{
   const rows=(await q(`SELECT tender_key,status,note,verdict_json,night_key FROM suhail_batch_queue WHERE company_id=? AND updated_at>? ORDER BY updated_at ASC, rowid ASC LIMIT 1000`,
    companyId,now()-HISTORY_SECONDS).all()).results??[];
   const out={};
   for(const r of rows){
    let verdict=null;try{verdict=r.verdict_json?JSON.parse(r.verdict_json):null;}catch{}
    out[r.tender_key]={state:r.status,note:r.note??null,night_key:r.night_key,
     ...(verdict?{fit:verdict.fit,needs_study:verdict.needs_study,reason:verdict.reason}:{})};
   }
   return out;
  });
 }

 async function settleRows(rows,nightKey,verdicts,failed,totalMicros,model,pv){
  const t=now(),answered=Object.keys(verdicts).length||1,share=Math.floor(totalMicros/answered);
  for(const row of rows){
   const v=verdicts[row.tender_key];
   if(v){
    await q(`UPDATE suhail_batch_queue SET status='done',verdict_json=?,cost_micros=?,note=NULL,updated_at=? WHERE night_key=? AND tender_key=? AND company_id=?`)
     .bind(JSON.stringify(v),share,t,nightKey,row.tender_key,companyId).run();
    if(resultCache){
     try{
      const meta=JSON.parse(row.meta),{key,sourceSha}=await cacheKey(meta,model);
      await resultCache.put({key,companyId,task:BATCH_TASK,model,sourceSha,promptVersion:pv,result:v,costMicros:share});
     }catch{/* a cache write failure never changes the stored verdict */}
    }
   }else{
    await q(`UPDATE suhail_batch_queue SET status='failed',note=?,updated_at=? WHERE night_key=? AND tender_key=? AND company_id=?`)
     .bind((failed.find(f=>f.key===row.tender_key)?.type??'no_result').slice(0,40),t,nightKey,row.tender_key,companyId).run();
   }
  }
 }

 /** Once per night inside the window: lock, answer from cache, send the rest. */
 async function submitTonight(lane,{log}){
  const t=now(),d=new Date(t*1000);
  if(d.getUTCHours()!==schedule.windowHourUtc)return {phase:'submit',skipped:'outside_window'};
  const night='n'+ymd(d);
  const lock=await q(`INSERT OR IGNORE INTO suhail_batch_runs(night_key,company_id,status,created_at,updated_at) VALUES(?,?, 'submitting',?,?)`,
   night,companyId,t,t).run();
  if(!lock?.meta?.changes)return {phase:'submit',skipped:'already_ran'};
  const setRun=(status,extra={})=>q(`UPDATE suhail_batch_runs SET status=?,batch_id=?,request_count=?,last_poll_at=?,updated_at=? WHERE night_key=?`)
   .bind(status,extra.batchId??null,extra.count??0,extra.pollAt??null,now(),night).run();
  const rows=((await q(`SELECT tender_key,meta,night_key FROM suhail_batch_queue WHERE company_id=? AND status='queued' AND night_key<=? ORDER BY added_at ASC, rowid ASC LIMIT ?`,
   companyId,night,maxRequests).all()).results)??[];
  if(!rows.length){await setRun('done');return {phase:'submit',sent:0};}
  // Carry-overs join tonight's batch; settle/collect always address rows by tonight's key.
  for(const r of rows){
   if(r.night_key!==night)await q('UPDATE suhail_batch_queue SET night_key=? WHERE night_key=? AND tender_key=? AND company_id=?')
    .bind(night,r.night_key,r.tender_key,companyId).run().catch(()=>{});
  }
  const toSend=[];
  for(const r of rows){
   const meta=JSON.parse(r.meta);
   if(resultCache){
    try{
     const hit=await resultCache.get((await cacheKey(meta,lane.model)).key,companyId);
     const v=hit?.result;
     if(v&&['high','medium','low'].includes(v.fit)&&typeof v.needs_study==='boolean'&&typeof v.reason==='string'){
      await q(`UPDATE suhail_batch_queue SET status='done',verdict_json=?,note='cache',updated_at=? WHERE night_key=? AND tender_key=? AND company_id=?`)
       .bind(JSON.stringify({fit:v.fit,needs_study:v.needs_study,reason:v.reason}),now(),night,r.tender_key,companyId).run();
      continue;
     }
    }catch{/* a cache failure is a miss */}
   }
   toSend.push(meta);
  }
  if(!toSend.length){await setRun('done');return {phase:'submit',sent:0,fromCache:rows.length};}
  let res;
  try{res=await lane.submit({nightKey:night,tenders:toSend});}
  catch(e){
   log?.('SUHAIL_BATCH_SUBMIT_FAILED',e?.code??e?.message);
   await setRun('failed');
   if(e?.uncertain===true){
    // The provider may already hold (and bill) this batch: never resend automatically. The rows are marked
    // failed/'uncertain'; a person pressing «ادرسها الليلة» again is the decision to resend (audit #6).
    await q(`UPDATE suhail_batch_queue SET status='failed',note='uncertain',updated_at=? WHERE company_id=? AND status='queued' AND night_key=?`).bind(now(),companyId,night).run();
    return {phase:'submit',error:e.code??'SUBMIT_UNCERTAIN',uncertain:true};
   }
   await q(`UPDATE suhail_batch_queue SET night_key=?,note='error',updated_at=? WHERE company_id=? AND status='queued' AND night_key=?`).bind(nextNight(night),now(),companyId,night).run();
   return {phase:'submit',error:e?.code??'SUBMIT_FAILED'};
  }
  if(!res.ok){ // budget refusal: the rows stay queued for the next night
   await setRun('skipped_budget');
   await q(`UPDATE suhail_batch_queue SET night_key=?,note='budget',updated_at=? WHERE company_id=? AND status='queued' AND night_key=?`).bind(nextNight(night),now(),companyId,night).run();
   return {phase:'submit',sent:0,skipped:'budget',reason:res.reason,notify:res.notify===true};
  }
  const sentKeys=toSend.map(m=>m.key);
  for(const k of sentKeys)await q(`UPDATE suhail_batch_queue SET status='sent',note=NULL,updated_at=? WHERE night_key=? AND tender_key=? AND company_id=? AND status='queued'`)
   .bind(now(),night,k,companyId).run();
  await setRun('submitted',{batchId:res.batchId,count:res.count,pollAt:t});
  return {phase:'submit',sent:res.count,batchId:res.batchId};
 }

 /** At most one poll per run per pollMinutes; stores verdicts when the batch ended. */
 async function collectDue(lane,{log}){
  const t=now(),due=t-schedule.pollMinutes*60;
  const runs=((await q(`SELECT night_key,batch_id,last_poll_at FROM suhail_batch_runs WHERE company_id=? AND status='submitted' AND (last_poll_at IS NULL OR last_poll_at<=?)`,companyId,due).all()).results)??[];
  const out=[];
  for(const run of runs){
   const claim=await q(`UPDATE suhail_batch_runs SET last_poll_at=?,updated_at=? WHERE night_key=? AND status='submitted' AND (last_poll_at IS NULL OR last_poll_at<=?)`)
    .bind(t,t,run.night_key,due).run();
   if(!claim?.meta?.changes)continue;
   const rows=((await q(`SELECT tender_key,meta FROM suhail_batch_queue WHERE night_key=? AND company_id=? AND status='sent'`,run.night_key,companyId).all()).results)??[];
   try{
    const tenderMeta=Object.fromEntries(rows.map(r=>[r.tender_key,{entity:JSON.parse(r.meta).entity}]));
    const res=await lane.collect({batchId:run.batch_id,nightKey:run.night_key,keys:rows.map(r=>r.tender_key),tenderMeta});
    if(!res.ready){out.push({phase:'collect',night:run.night_key,ready:false});continue;}
    await settleRows(rows,run.night_key,res.verdicts,res.failed,res.costMicros,lane.model,await promptVersion({rules:SYSTEM}));
    await q(`UPDATE suhail_batch_runs SET status='done',cost_micros=?,updated_at=? WHERE night_key=?`).bind(res.costMicros|0,now(),run.night_key).run();
    out.push({phase:'collect',night:run.night_key,ready:true,done:Object.keys(res.verdicts).length,failed:res.failed.length});
   }catch(e){log?.('SUHAIL_BATCH_COLLECT_FAILED',e?.code??e?.message);out.push({phase:'collect',night:run.night_key,error:e?.code??'COLLECT_FAILED'});}
  }
  return out;
 }

 /** One cron tick. Never throws: any error is logged and ignored so the rest of the cron keeps running. */
 async function tick(lane,{log=(...a)=>console.log(...a)}={}){
  if(!lane?.enabled)return {skipped:'disabled'};
  const result={};
  try{result.submit=await submitTonight(lane,{log});}
  catch(e){if(!missing(e))log('SUHAIL_BATCH_TICK_FAILED',e?.message);result.submit={error:missing(e)?'BATCH_NOT_READY':'TICK_FAILED'};}
  try{result.collect=await collectDue(lane,{log});}
  catch(e){if(!missing(e))log('SUHAIL_BATCH_COLLECT_TICK_FAILED',e?.message);result.collect=[{error:missing(e)?'BATCH_NOT_READY':'TICK_FAILED'}];}
  return result;
 }
 return Object.freeze({add,status,tick,nightKeyOf:t=>nightKeyOf(t,schedule.windowHourUtc)});
}
