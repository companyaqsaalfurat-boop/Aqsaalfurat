/**
 * Offline handoff context between the authenticated tender screen and the local studio.
 * NOT a cryptographic credential or official evidence. No remote execution permission.
 */
const SCHEMA='suhail_tender_handoff_v1';
const FIELDS=['schema','review_only','authority','exported_at','company_id','tender'];
const TENDER_FIELDS=['id','title','issuer','governorate','closing_date','source_name','source_url'];
const plain=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.getPrototypeOf(x)===Object.prototype;
const matches=(value,fields)=>plain(value)&&Object.keys(value).length===fields.length&&
  fields.every(x=>Object.hasOwn(value,x));
const string=(v,max,required=false)=>typeof v==='string'&&v.length<=max&&
  !/[\u0000-\u001f\u007f]/u.test(v)&&(!required||v.trim().length>0);
const ref=v=>string(v,128,true)&&/^[A-Za-z0-9_-]+(?:[.][A-Za-z0-9_-]+)*$/.test(v);
const clean=(value,max)=>String(value??'').replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,max);
const https=value=>{
 if(value===null)return true;
 if(!string(value,2048,true))return false;
 try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password&&u.href===value;}
 catch{return false;}
};
export function validateTenderHandoff(value){
 if(!matches(value,FIELDS)||value.schema!==SCHEMA||value.review_only!==true||
    value.authority!=='unverified_context_only'||typeof value.exported_at!=='string'||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value.exported_at)||
    !Number.isFinite(Date.parse(value.exported_at))||!ref(value.company_id)||
    !matches(value.tender,TENDER_FIELDS))return false;
 const t=value.tender;
 return ref(t.id)&&string(t.title,300,true)&&
   string(t.issuer,300)&&string(t.governorate,80)&&string(t.closing_date,60)&&
   string(t.source_name,140)&&https(t.source_url);
}
export function buildTenderHandoff(tender,companyId,at=new Date()){
 if(!plain(tender)||!ref(companyId)||!ref(tender.id)||!string(tender.title,300,true)||
    !(at instanceof Date)||!Number.isFinite(at.getTime()))throw new Error('INVALID_HANDOFF_CONTEXT');
 const result={
  schema:SCHEMA,review_only:true,authority:'unverified_context_only',
  exported_at:at.toISOString(),company_id:companyId,
  tender:{
   id:tender.id,title:clean(tender.title,300),issuer:clean(tender.issuer,300),
   governorate:clean(tender.governorate,80),closing_date:clean(tender.closing_date,60),
   source_name:clean(tender.source_name,140),
   source_url:https(tender.source_url??null)?tender.source_url??null:null
  }
 };
 if(!validateTenderHandoff(result))throw new Error('INVALID_HANDOFF_CONTEXT');
 return result;
}
