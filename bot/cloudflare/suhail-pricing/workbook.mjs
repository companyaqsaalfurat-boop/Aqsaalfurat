// Owner edits to the pricing workbook. Everything arriving here is checked, because a
// web page or a pasted file can reach it through a search result or a browser form.
import {ApiError} from '../aqsa-executor/validation.mjs';
import {normalizeUnit} from '../../aqsa-core/src/pricing/boq/index.mjs';
import {OFFER_REGIONS,OFFER_TYPES,QUOTE_BASES,MATCH_STATES} from '../../aqsa-core/src/pricing/workbook/engine.mjs';
import {AQSA_REFERENCE} from '../../aqsa-core/reference/aqsa-reference.mjs';

const fail=code=>{throw new ApiError(code,400);};
const DECIMAL=/^\d{1,15}(?:\.\d{1,6})?$/;
const MAX_OFFERS_PER_LINE=30;
const text=(v,max,code)=>{if(typeof v!=='string'||!v.trim()||v.length>max||/[\u0000-\u001f]/.test(v))fail(code);return v.trim();};
const optional=(v,max,code)=>v===null||v===undefined||v===''?null:text(v,max,code);
const blank=v=>v===null||v===undefined||v==='';
const amount=(v,code)=>{const s=String(v??'').trim();if(!DECIMAL.test(s)||Number(s)<=0)fail(code);return s;};
const percent=(v,code)=>{if(blank(v))return null;const s=String(v).trim();
 if(!DECIMAL.test(s)||Number(s)>=100)fail(code);return s;};
const day=(v,code)=>{const s=String(v??'').slice(0,10);if(!/^\d{4}-\d{2}-\d{2}$/.test(s)||Number.isNaN(Date.parse(s)))fail(code);return s;};
function safeUrl(v){
 const raw=optional(v,500,'INVALID_OFFER_URL');if(raw===null)return null;
 let url;try{url=new URL(raw);}catch{fail('INVALID_OFFER_URL');}
 if(url.protocol!=='https:'||url.username||url.password||url.hash||!url.hostname.includes('.')||
  [...url.searchParams.keys()].some(k=>/api[_-]?key|secret|token|auth|signature|password/i.test(k)))fail('INVALID_OFFER_URL');
 return raw;
}
const unitOf=v=>{const u=normalizeUnit(text(v,40,'INVALID_OFFER_UNIT')).normalized;if(!u)fail('INVALID_OFFER_UNIT');return u;};
const oneOf=(v,list,code)=>{if(!list.includes(v))fail(code);return v;};
const currencyOf=(v,code)=>/^[A-Z]{3}$/.test(v??'')?v:fail(code);

/** Starting values are facts the owner already gave; anything unknown stays empty. */
export function defaultSettings(asOf){
 const {usd_iqd:usd,tax_percent:tax}=AQSA_REFERENCE.facts;
 return {estimate_iqd:null,
  fx_rates:[{currency:'USD',rate:usd,as_of:asOf,source:'السعر الرسمي حسب حارث'}],
  landing:{iraq:{inland_pct:null},
   regional:{freight_pct:null,insurance_pct:null,customs_pct:null,inland_pct:null},
   global:{freight_pct:null,insurance_pct:null,customs_pct:null,inland_pct:null}},
  cost_lines:[{label:'الضريبة',mode:'percent_of_sale',value:tax,source:'أسعار مرجعية'},
   {label:'الطوابع والاستقطاعات الأخرى',mode:'percent_of_sale',value:null,source:''},
   {label:'كلفة الكفالات',mode:'amount',value:null,source:''},
   {label:'نفقات إدارية وتنفيذ',mode:'amount',value:null,source:''}],
  margin:{mode:'margin_on_sale',rate_percent:null}};
}
export function validateSettings(raw){
 if(!raw||typeof raw!=='object'||Array.isArray(raw))fail('INVALID_PRICING_SETTINGS');
 const rates=Array.isArray(raw.fx_rates)?raw.fx_rates:fail('INVALID_FX_RATES');
 if(rates.length>12)fail('INVALID_FX_RATES');
 const landing={};
 for(const region of OFFER_REGIONS){
  const r=raw.landing?.[region]??{};
  landing[region]=region==='iraq'?{inland_pct:percent(r.inland_pct,'INVALID_LANDING')}:
   Object.fromEntries(['freight_pct','insurance_pct','customs_pct','inland_pct'].map(k=>[k,percent(r[k],'INVALID_LANDING')]));
 }
 const costs=Array.isArray(raw.cost_lines)?raw.cost_lines:fail('INVALID_COST_LINES');
 if(costs.length>20)fail('INVALID_COST_LINES');
 return {estimate_iqd:blank(raw.estimate_iqd)?null:amount(raw.estimate_iqd,'INVALID_ESTIMATE'),
  fx_rates:rates.map(r=>({currency:currencyOf(r?.currency,'INVALID_FX_RATES'),rate:amount(r.rate,'INVALID_FX_RATES'),
   as_of:day(r.as_of,'INVALID_FX_RATES'),source:text(r.source,120,'INVALID_FX_RATES')})),
  landing,
  cost_lines:costs.map(c=>{
   const mode=oneOf(c?.mode,['amount','percent_of_sale'],'INVALID_COST_LINES');
   const value=blank(c.value)?null:mode==='percent_of_sale'?percent(c.value,'INVALID_COST_LINES'):
    String(c.value).trim()==='0'?'0':amount(c.value,'INVALID_COST_LINES');
   return {label:text(c.label,80,'INVALID_COST_LINES'),mode,value,source:optional(c.source,120,'INVALID_COST_LINES')??''};}),
  margin:{mode:oneOf(raw.margin?.mode??'margin_on_sale',['margin_on_sale','markup_on_cost'],'INVALID_MARGIN'),
   rate_percent:percent(raw.margin?.rate_percent,'INVALID_MARGIN')}};
}
export function validateOffer(raw,{origin,match,at}){
 if(!raw||typeof raw!=='object'||Array.isArray(raw))fail('INVALID_OFFER');
 return {id:'OF-'+crypto.randomUUID(),origin,match,
  region:oneOf(raw.region,OFFER_REGIONS,'INVALID_OFFER_REGION'),
  supplier:text(raw.supplier,120,'INVALID_OFFER_SUPPLIER'),
  product_title:optional(raw.product_title,300,'INVALID_OFFER_TITLE'),
  amount:amount(raw.amount,'INVALID_OFFER_AMOUNT'),
  currency:currencyOf(raw.currency,'INVALID_OFFER_CURRENCY'),
  price_unit:unitOf(raw.price_unit),
  boq_units_per_price_unit:blank(raw.boq_units_per_price_unit)?null:amount(raw.boq_units_per_price_unit,'INVALID_OFFER_FACTOR'),
  quote_basis:oneOf(raw.quote_basis,QUOTE_BASES,'INVALID_QUOTE_BASIS'),
  offer_type:oneOf(raw.offer_type,OFFER_TYPES,'INVALID_OFFER_TYPE'),
  observed_at:day(raw.observed_at??at,'INVALID_OFFER_DATE'),
  source_url:safeUrl(raw.source_url),note:optional(raw.note,300,'INVALID_OFFER_NOTE')};
}
function addTo(workbook,boq,offer){
 const list=workbook.offers_by_boq[boq]??=[];
 if(list.length>=MAX_OFFERS_PER_LINE)fail('TOO_MANY_OFFERS');
 list.push(offer);
}
/** Search results join as pending. The same page and price is not offered to the owner twice. */
export function addCandidates(workbook,boq,candidates,at){
 let added=0;
 for(const raw of candidates){
  let offer;try{offer=validateOffer(raw,{origin:'search',match:'pending',at});}catch{continue;}
  const list=workbook.offers_by_boq[boq]??[];
  if(list.length>=MAX_OFFERS_PER_LINE)break;
  if(list.some(o=>o.source_url===offer.source_url&&o.amount===offer.amount))continue;
  addTo(workbook,boq,offer);added++;
 }
 return added;
}
/** Offers are never deleted: a rejected price stays on record with who rejected it. */
export function applyWorkbookEdit(workbook,body,{boqIds,actor,at}){
 if(body.op==='settings'){workbook.settings=validateSettings(body.settings);return;}
 if(!boqIds.has(body.boq_id))fail('INVALID_BOQ_ID');
 if(body.op==='add_offer'){
  const offer=validateOffer(body.offer,{origin:'manual',match:'accepted',at});
  addTo(workbook,body.boq_id,{...offer,decided_by:actor,decided_at:at});return;
 }
 if(body.op!=='decide_offer')fail('INVALID_WORKBOOK_OP');
 const offer=(workbook.offers_by_boq[body.boq_id]??[]).find(o=>o.id===body.offer_id);
 if(!offer)fail('INVALID_OFFER_ID');
 offer.match=oneOf(body.match,MATCH_STATES,'INVALID_OFFER_MATCH');
 if(body.quote_basis!==undefined)offer.quote_basis=oneOf(body.quote_basis,QUOTE_BASES,'INVALID_QUOTE_BASIS');
 if(body.boq_units_per_price_unit!==undefined)offer.boq_units_per_price_unit=blank(body.boq_units_per_price_unit)?
  null:amount(body.boq_units_per_price_unit,'INVALID_OFFER_FACTOR');
 offer.decided_by=actor;offer.decided_at=at;
}
