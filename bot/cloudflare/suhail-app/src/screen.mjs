// Pure Screen V2 state transformations. No AI or network calls for visual operations.
import {normalizeTenderList,deadline,validIsoDate} from '../../aqsa-live/src/model.mjs';

// Paging is display-only: keep the complete authenticated feed in memory and render 25 cards at a time.
export const TENDERS_PAGE_SIZE=25;
export function paginateFeed(items,{page=1,pageSize=TENDERS_PAGE_SIZE}={}){
 const size=Number.isSafeInteger(pageSize)&&pageSize>=1&&pageSize<=100?pageSize:TENDERS_PAGE_SIZE;
 const total=Array.isArray(items)?items.length:0;
 const pages=Math.max(1,Math.ceil(total/size));
 const current=Number.isSafeInteger(page)?Math.max(1,Math.min(pages,page)):1;
 const from=total?(current-1)*size+1:0;
 const to=Math.min(total,current*size);
 return {items:Array.isArray(items)?items.slice(from?from-1:0,to):[],total,pages,page:current,from,to};
}
export function filterFeed(items,{governorate='',query=''}={}){
 const norm=normalizeTenderList(items);
 const q=String(query).trim().toLocaleLowerCase('ar');
 return norm.filter(t=>(!governorate||t.governorate===governorate) &&
   (!q||[t.title,t.id,t.governorate,t.sector,t.source_name].some(x=>
     String(x??'').toLocaleLowerCase('ar').includes(q))));
}
export function feedSummary(items,now=new Date()){
 const all=normalizeTenderList(items);
 return {total:all.length,urgent:all.filter(t=>{
  const days=deadline(t,now).days;return days!==null&&days>=0&&days<=3;
 }).length,governorates:[...new Set(all.map(x=>x.governorate))].sort((a,b)=>a.localeCompare(b,'ar'))};
}
export function presentationForTurn(turn){
 if(!turn||typeof turn!=='object')return {kind:'none'};
 const data=turn.data;
 const kind=data?.kind||'none';
 if(kind==='tender_list')return {kind,items:normalizeTenderList(data.items),
  total:Number.isSafeInteger(data.total)&&data.total>=0?data.total:normalizeTenderList(data.items).length,
  page:Number.isSafeInteger(data.page)&&data.page>=0?data.page:0,
  pageSize:Number.isSafeInteger(data.page_size)&&data.page_size>=1&&data.page_size<=100?data.page_size:20};
 if(['get_tender_details','analyze_tender','estimate_cost'].includes(kind))
  return {kind,tenderId:String(data.tender_id??'').slice(0,128),
    details:kind==='estimate_cost'?data.result:data.details,
    evidence:Array.isArray(data.evidence)?data.evidence.slice(0,10):[],
    needsReview:data.requires_human_review===true};
 if(kind==='idle')return {kind};
 if(['job_status','draft_job','requirements','draft_spec','package_blocked'].includes(kind))
  return {kind,details:data,job:turn.job??null};
 return {kind:'none'};
}
export function sourceLabel(item){
 return item?.is_mock===true?'بيانات تجريبية':
   item?.source_verified===true?'المصدر مؤشّر عليه كمتحقق':'المصدر غير مثبت';
}
export {deadline,validIsoDate};
