// منطق شاشة «كلفة الذكاء» (دوال صافية بدون DOM). كل المبالغ micro-USD (دولار × 10⁶) وكلها تقدير، مو فاتورة.
export const ESTIMATE_NOTE='تقدير، مو فاتورة';
export const WARN_RATIO=0.8;
const num=v=>Number.isFinite(v)&&v>=0?v:0;
export function usd(micros){return '$'+(num(micros)/1e6).toFixed(2);}
export function usd4(micros){return '$'+(num(micros)/1e6).toFixed(4);}
/**
 * نسبة استهلاك السقف، أو null إذا السقف مو معروف. «المحجوز» يشمل أصلاً كلفة الاستدعاءات المنتهية (ومع مطابقة السقف
 * يصير = الكلفة الفعلية + الشغّال هسة)، وهو اللي يوكف الدفع عند السقف؛ فما ينجمع ويه «الفعلي» (چان يطلع مضاعف).
 */
export function budgetState(b){
 const limit=num(b?.limit_micros);
 if(!limit)return {limit,used:0,ratio:null,level:'unknown'};
 const used=Math.max(num(b.reserved_micros),num(b.estimated_actual_micros));
 const ratio=used/limit;
 const level=ratio>=1?'over':(ratio>=WARN_RATIO||b.near_limit===true)?'alert':'ok';
 return {limit,used,ratio,level};
}
/** نسب الطبقات حسب عدد التشغيلات: rules/haiku/sonnet من سجل الكلفة، وcache من إصابات ذاكرة النتائج. */
export function tierShares(report,budget){
 const t=report?.by_tier??{};
 const runs={rules:num(t.rules?.runs),haiku:num(t.haiku?.runs),sonnet:num(t.sonnet?.runs),cache:num(budget?.result_cache?.hits)};
 const total=runs.rules+runs.haiku+runs.sonnet+runs.cache;
 const out={};
 for(const k of Object.keys(runs))out[k]={runs:runs[k],pct:total?Math.round(runs[k]/total*1000)/10:0,
  cost_micros:k==='cache'?0:num(t[k]?.cost_micros)};
 return {total,tiers:out};
}
export function currentMonth(d=new Date()){return d.toISOString().slice(0,7);}
export function validMonth(m){return /^20[2-9][0-9]-(0[1-9]|1[0-2])$/.test(m??'');}
