/**
 * سجل كلفة المناقصات (المرحلة 2): كلفة كل مناقصة، ومعدل كل جهة، والمصروف بالشهر.
 * Rows come from aqsa_tender_costs (see aqsa_executor_003_REVIEW_ONLY.sql). Money is integer micro-USD.
 */
import {ApiError} from './validation.mjs';
const int=n=>Number.isSafeInteger(n)&&n>=0;
const TIERS=['rules','haiku','sonnet'];

export function normalizeCostRecord(r){
 const bad=()=>{throw new ApiError('INVALID_COST_RECORD',400);};
 if(!r||typeof r!=='object')bad();
 if(!/^[A-Za-z0-9_.:-]{8,120}$/.test(r.requestId??'')||!/^20[2-9][0-9]-(0[1-9]|1[0-2])$/.test(r.month??''))bad();
 if(!/^[A-Za-z0-9_.:-]{1,80}$/.test(r.tenderId??'')||!TIERS.includes(r.tier))bad();
 if(r.recipeId!==null&&r.recipeId!==undefined&&!/^[a-z0-9][a-z0-9-]{2,39}$/.test(r.recipeId))bad();
 if(r.entity!==null&&r.entity!==undefined&&(typeof r.entity!=='string'||r.entity.length>200))bad();
 if(typeof r.task!=='string'||r.task.length>40||(r.model!==null&&r.model!==undefined&&typeof r.model!=='string'))bad();
 const nums=['inputTokens','outputTokens','cacheReadTokens','cacheWriteTokens','estimatedCostMicros','createdAt'];
 if(!nums.every(k=>int(r[k])))bad();
 if(r.tier==='rules'&&r.estimatedCostMicros!==0)bad();
 return {requestId:r.requestId,month:r.month,tenderId:r.tenderId,recipeId:r.recipeId??null,entity:r.entity??null,
  tier:r.tier,task:r.task,model:r.model??null,inputTokens:r.inputTokens,outputTokens:r.outputTokens,
  cacheReadTokens:r.cacheReadTokens,cacheWriteTokens:r.cacheWriteTokens,estimatedCostMicros:r.estimatedCostMicros,
  batch:r.batch===true,createdAt:r.createdAt};
}

/** rows: normalized records of ONE month (oldest first is not required). */
export function summarizeCosts(rows,month){
 const byTender=new Map(),byEntity=new Map(),byTier={};
 let total=0;
 for(const r of [...rows].sort((a,b)=>a.createdAt-b.createdAt)){
  total+=r.estimatedCostMicros;
  const t=byTender.get(r.tenderId)??{tender_id:r.tenderId,recipe_id:null,entity:null,cost_micros:0,runs:0,last_tier:null};
  t.cost_micros+=r.estimatedCostMicros;t.runs+=1;t.last_tier=r.tier;
  t.recipe_id=r.recipeId??t.recipe_id;t.entity=r.entity??t.entity;
  byTender.set(r.tenderId,t);
  const k=byTier[r.tier]??(byTier[r.tier]={runs:0,cost_micros:0});
  k.runs+=1;k.cost_micros+=r.estimatedCostMicros;
 }
 // Entity averages are per TENDER (all runs of a tender summed), in the order tenders were first costed.
 for(const t of byTender.values()){
  const key=t.entity??'غير معروفة';
  const e=byEntity.get(key)??{entity:key,tenders:0,total_micros:0,average_micros:0,costs_in_order:[]};
  e.tenders+=1;e.total_micros+=t.cost_micros;e.costs_in_order.push(t.cost_micros);
  byEntity.set(key,e);
 }
 for(const e of byEntity.values())e.average_micros=Math.ceil(e.total_micros/e.tenders);
 return {month,total_micros:total,tenders:[...byTender.values()].sort((a,b)=>b.cost_micros-a.cost_micros),
  entities:[...byEntity.values()].sort((a,b)=>b.total_micros-a.total_micros),by_tier:byTier,
  note:'Estimates from provider usage; verify against the provider invoice. Rules runs cost 0.'};
}
