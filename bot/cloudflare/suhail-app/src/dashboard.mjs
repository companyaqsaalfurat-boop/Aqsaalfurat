// Suhail 2 home screen: pure summaries of the authenticated tender feed. No network, no AI.
import {normalizeTenderList,deadline} from '../../aqsa-live/src/model.mjs';

/** Baghdad hour of a date (0–23); the office keeps Iraqi time on any device clock. */
export function baghdadHour(now=new Date()){
 const h=Number(new Intl.DateTimeFormat('en-US',{hour:'numeric',hourCycle:'h23',timeZone:'Asia/Baghdad'}).format(now));
 return Number.isFinite(h)?h%24:12;
}
/** Iraqi greeting by time of day and account: owner is Harith, director is the manager. */
export function greeting(role,now=new Date()){
 const h=baghdadHour(now);
 const part=h>=4&&h<12?'صباح الخير':h<17&&h>=12?'نهارك سعيد':'مساء الخير';
 const who=role==='owner'?'حارث':role==='director'?'أستاذ حسين':'';
 return who?part+' '+who:part;
}
/** Counts for the home tiles, computed from server items only. */
export function summarize(items,now=new Date()){
 const all=normalizeTenderList(items);
 let open=0,urgent=0,week=0;
 const byGov=new Map();
 for(const t of all){
  const d=deadline(t,now).days;
  if(d!==null&&d<0)continue; // Expired tenders are not opportunities.
  open++;
  if(d!==null&&d<=3)urgent++;
  if(d!==null&&d<=7)week++;
  const g=String(t.governorate||'غير محدد');
  byGov.set(g,(byGov.get(g)||0)+1);
 }
 const governorates=[...byGov].map(([name,count])=>({name,count}))
  .sort((a,b)=>b.count-a.count||a.name.localeCompare(b.name,'ar'));
 return {total:all.length,open,urgent,week,governorates};
}
/** Soonest still-open tenders, nearest first; unknown dates are left out. */
export function closingSoon(items,limit=6,now=new Date()){
 return normalizeTenderList(items)
  .map((t,i)=>({t,i,d:deadline(t,now).days}))
  .filter(x=>x.d!==null&&x.d>=0)
  .sort((a,b)=>a.d-b.d||a.i-b.i)
  .slice(0,Math.max(0,limit)).map(x=>x.t);
}
/** CSS width share for a governorate bar (never zero for a non-empty bucket). */
export function barShare(count,max){
 if(!(max>0)||!(count>0))return 0;
 return Math.max(6,Math.round(count/max*100));
}
