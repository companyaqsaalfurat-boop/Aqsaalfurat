// Rule-based prefilter only. Green is NOT an eligibility or manager decision.
export const GOVERNORATES=['كركوك','نينوى','صلاح الدين','بغداد'];
const norm=s=>String(s??'').normalize('NFKC').replace(/[أإآ]/g,'ا').replace(/ى/g,'ي').replace(/ة/g,'ه').toLowerCase().trim();
const money=x=>{
 if(typeof x==='number')return Number.isSafeInteger(x)&&x>=0?x:null;
 if(typeof x!=='string')return null;
 const s=x.replace(/[,\s٬]/g,'');if(!/^\d{1,16}$/.test(s))return null;
 const v=Number(s);return Number.isSafeInteger(v)?v:null;
};
export function ratingConfig(env={}){
 let skipIds=[];try{const x=JSON.parse(env.ITP_SKIP||'[]');if(Array.isArray(x))skipIds=x.map(String);}catch{}
 return {gradeCapIqd:env.AQSA_GRADE_CAP_IQD??null,skipIds,skipKeywords:String(env.ITP_SKIP_WORDS||'').split(',').map(x=>x.trim()).filter(Boolean)};
}
export function rateTender(t,facts={},cfg={}){
 const gov=String(t?.gov??t?.governorate??''),id=String(t?.id??''),reasons=[];
 if(gov&&gov!=='مركزي'&&!GOVERNORATES.includes(gov))return {color:'red',reasons:['المحافظة خارج نطاق العمل']};
 if((cfg.skipIds||[]).map(String).includes(id))return {color:'red',reasons:['مستبعد من قائمة المنصة']};
 const content=norm([t?.title,t?.subject,t?.type,(t?.tags||[]).join(' ')].join(' '));
 if((cfg.skipKeywords||[]).some(x=>norm(x)&&content.includes(norm(x))))return {color:'red',reasons:['الصنف مستبعد من الاهتمام']};
 const cap=money(cfg.gradeCapIqd),cost=money(t?.cost??t?.estimated_cost);
 if(gov==='مركزي'||!gov)reasons.push('المحافظة غير محددة');
 if(cap===null||cap===0)reasons.push('سقف الدرجة الخامسة غير مضبوط');
 if(cost===null)reasons.push('الكلفة التخمينية غير معروفة');
 if(t?.cur&&t.cur!=='IQD')reasons.push('العملة ليست الدينار العراقي؛ تحتاج تحويل موثّق');
 if(cap!==null&&cap>0&&cost!==null&&(!t?.cur||t.cur==='IQD')&&cost>cap)return {color:'red',reasons:['الكلفة أعلى من سقف الدرجة الخامسة']};
 if(facts.completedSimilarWork!==true)reasons.push('ماكو عمل مماثل منجز مسجّل');
 const caution=['المحافظة غير محددة','سقف الدرجة الخامسة غير مضبوط','الكلفة التخمينية غير معروفة','العملة ليست الدينار العراقي؛ تحتاج تحويل موثّق'];
 return {color:reasons.some(r=>caution.includes(r))?'yellow':'green',reasons};
}
