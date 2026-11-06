/**
 * Owner pricing workbook: the real-data path of Plan P.
 * A price enters the cost only after the owner accepts it for a BOQ line. That human
 * acceptance is the technical match; no text similarity can stand in for it. Unknown
 * inputs stay unknown, so a missing rate, landing percent or margin withholds the total
 * instead of reading as zero. Output is internal: never a submission or official price.
 */
import {ensure, id, isoDate, plain} from '../../shared.mjs';
import {decimal, add, multiply, divide, roundPlaces, format, HUNDRED} from '../../costing/decimal.mjs';
import {assertNotLegacyMarketEvidence} from '../legacy/guard.mjs';

export const OFFER_REGIONS=Object.freeze(['iraq','regional','global']);
export const OFFER_TYPES=Object.freeze(['supplier_quote','documented_invoice','owner_reference','catalog_price','market_reference']);
export const QUOTE_BASES=Object.freeze(['delivered','ex_store','EXW','FOB','CFR','CIF','DAP','DDP','unknown']);
export const MATCH_STATES=Object.freeze(['pending','accepted','rejected']);
export const STALE_AFTER_DAYS=90;
export const EXPIRED_AFTER_DAYS=365;
export const FX_STALE_AFTER_DAYS=30;
const LANDING_KEYS=Object.freeze(['freight_pct','insurance_pct','customs_pct','inland_pct']);
// Which landing parts a quote still owes before the goods reach the site.
const OWED=Object.freeze({delivered:[],DDP:[],ex_store:['inland_pct'],DAP:['customs_pct'],
 CIF:['customs_pct','inland_pct'],CFR:['insurance_pct','customs_pct','inland_pct'],
 FOB:LANDING_KEYS,EXW:LANDING_KEYS});

const money=x=>format(roundPlaces(x,0),0);
const uniq=a=>[...new Set(a)];
const ageDays=(from,to)=>Math.floor((Date.parse(to+'T00:00:00Z')-Date.parse(from+'T00:00:00Z'))/86400000);
const pct=(v,field)=>{const n=decimal(String(v),field);ensure(n>=0n&&n<HUNDRED,'invalid_'+field);return n;};
const share=(value,percent)=>divide(multiply(value,percent),HUNDRED);
const median=values=>{
 const a=[...values].sort((x,y)=>x<y?-1:x>y?1:0);
 return a.length%2?a[(a.length-1)/2]:divide(add(a[a.length/2-1],a[a.length/2]),decimal('2'));
};

function fxFor(currency,rates,asOf){
 if(currency==='IQD')return {rate:decimal('1'),warnings:[]};
 const found=rates.filter(r=>r?.currency===currency&&r.as_of<=asOf);
 if(!found.length)return {rate:null,reason:'fx_rate_missing:'+currency};
 const latest=found.reduce((d,r)=>r.as_of>d?r.as_of:d,found[0].as_of);
 const same=found.filter(r=>r.as_of===latest);
 if(new Set(same.map(r=>String(r.rate))).size>1)return {rate:null,reason:'fx_rate_conflict:'+currency};
 // The company rate is a standing owner decision, so age warns instead of blocking.
 return {rate:decimal(String(same[0].rate),'fx_rate'),
  warnings:ageDays(latest,asOf)>FX_STALE_AFTER_DAYS?['fx_rate_old:'+currency]:[]};
}

/** Cost of one offer per BOQ unit, delivered to the site, in IQD. */
export function landedUnitIqd(offer,{fxRates=[],landing={},asOf}={}){
 isoDate(asOf,'as_of');
 const basis=offer.quote_basis;
 if(!Object.hasOwn(OWED,basis))return {value:null,reason:'quote_basis_unknown'};
 const fx=fxFor(offer.currency,fxRates,asOf);
 if(fx.rate===null)return {value:null,reason:fx.reason};
 const factor=decimal(String(offer.boq_units_per_price_unit??'1'),'boq_units_per_price_unit');
 ensure(factor>0n,'invalid_boq_units_per_price_unit');
 const goods=divide(multiply(decimal(offer.amount,'offer_amount'),fx.rate),factor);
 const owed=OWED[basis],rates=landing[offer.region]??{};
 const parts={goods_iqd:money(goods)};
 const rate=k=>{const v=rates[k];return v===null||v===undefined||v===''?null:pct(v,k);};
 for(const k of owed)if(rate(k)===null)return {value:null,reason:'landing_missing:'+offer.region+':'+k};
 const freight=owed.includes('freight_pct')?share(goods,rate('freight_pct')):0n;
 const insurance=owed.includes('insurance_pct')?share(goods,rate('insurance_pct')):0n;
 // Customs is charged on the value at the border, not on the bare goods price.
 const customs=owed.includes('customs_pct')?share(add(add(goods,freight),insurance),rate('customs_pct')):0n;
 const inland=owed.includes('inland_pct')?share(goods,rate('inland_pct')):0n;
 parts.freight_iqd=money(freight);parts.insurance_iqd=money(insurance);
 parts.customs_iqd=money(customs);parts.inland_iqd=money(inland);
 return {value:add(add(add(add(goods,freight),insurance),customs),inland),parts,warnings:fx.warnings};
}

function priceLine(item,offers,settings,asOf){
 const accepted=[],blocked=[],warnings=[];
 for(const offer of offers){
  if(offer.match!=='accepted')continue;
  try{assertNotLegacyMarketEvidence(offer);}
  catch{blocked.push({id:offer.id,reason:'legacy_price_not_market_evidence'});continue;}
  const age=ageDays(offer.observed_at.slice(0,10),asOf);
  if(age<0){blocked.push({id:offer.id,reason:'offer_in_future'});continue;}
  if(age>EXPIRED_AFTER_DAYS){blocked.push({id:offer.id,reason:'offer_expired'});continue;}
  if(offer.price_unit!==item.unit&&!offer.boq_units_per_price_unit){
   blocked.push({id:offer.id,reason:'unit_conversion_required'});continue;}
  const landed=landedUnitIqd(offer,{fxRates:settings.fx_rates??[],landing:settings.landing??{},asOf});
  if(landed.value===null){blocked.push({id:offer.id,reason:landed.reason});continue;}
  if(age>STALE_AFTER_DAYS)warnings.push('offer_old');
  if(offer.offer_type==='catalog_price'||offer.offer_type==='market_reference')warnings.push('published_price_not_a_quote');
  warnings.push(...landed.warnings);
  accepted.push({id:offer.id,supplier:offer.supplier,region:offer.region,
   source_url:offer.source_url??null,observed_at:offer.observed_at,value:landed.value,
   landed_unit_iqd:money(landed.value),parts:landed.parts});
 }
 const base={boq_id:item.boq_id,description:item.original_description,quantity:item.quantity,
  unit:item.unit,offers_total:offers.length,
  offers_pending:offers.filter(o=>o.match==='pending').length,blocked};
 if(!accepted.length)return {...base,status:blocked.length?'blocked':'unpriced',
  low_iqd:null,point_iqd:null,high_iqd:null,line_point_iqd:null,evidence:[],warnings:uniq(warnings)};
 const vals=accepted.map(x=>x.value),q=decimal(item.quantity,'quantity');
 const low=vals.reduce((a,b)=>a<b?a:b),high=vals.reduce((a,b)=>a>b?a:b),point=median(vals);
 if(accepted.length===1)warnings.push('single_offer');
 return {...base,status:'priced',low_iqd:money(low),point_iqd:money(point),high_iqd:money(high),
  line_low_iqd:money(multiply(low,q)),line_point_iqd:money(multiply(point,q)),line_high_iqd:money(multiply(high,q)),
  evidence:accepted.map(({value,...x})=>x),warnings:uniq(warnings),_v:[low,point,high].map(v=>multiply(v,q))};
}

/**
 * Sale price solves for costs charged on the sale itself (the 2.7% tax, stamps):
 * sale = fixed cost / (1 - percent-of-sale costs - margin on sale). Adding them to the
 * cost first would understate the bid, because tax falls on the profit as well.
 */
function scenario(label,costIqd,fixedExtra,saleShare,margin){
 const fixed=add(costIqd,fixedExtra);
 if(!margin)return {scenario:label,cost_iqd:money(fixed),sale_iqd:null,sale_costs_iqd:null,profit_iqd:null};
 const remaining=margin.mode==='margin_on_sale'?HUNDRED-saleShare-margin.rate:HUNDRED-saleShare;
 ensure(remaining>0n,'sale_costs_and_margin_exceed_sale');
 const gross=margin.mode==='margin_on_sale'?fixed:add(fixed,share(fixed,margin.rate));
 const sale=roundPlaces(divide(multiply(gross,HUNDRED),remaining),0),onSale=share(sale,saleShare);
 return {scenario:label,cost_iqd:money(fixed),sale_iqd:money(sale),sale_costs_iqd:money(onSale),
  profit_iqd:money(sale-fixed-onSale)};
}

export function buildPricingWorkbook({items,workbook={},asOf}={}){
 ensure(Array.isArray(items)&&items.length>0&&plain(workbook),'invalid_pricing_workbook');
 isoDate(asOf,'as_of');
 const settings=workbook.settings??{},byBoq=workbook.offers_by_boq??{};
 const lines=items.map(item=>{id(item.boq_id,'boq_id');
  return priceLine(item,Object.hasOwn(byBoq,item.boq_id)?byBoq[item.boq_id]:[],settings,asOf);});
 const missing=lines.filter(l=>l.status!=='priced').map(l=>l.boq_id);
 const reasons=[];
 let fixedExtra=0n,saleShare=0n;
 const costs=settings.cost_lines??[];
 for(const c of costs){
  if(c.value===null||c.value===undefined||c.value===''){reasons.push('cost_value_missing:'+c.label);continue;}
  if(c.mode==='percent_of_sale')saleShare=add(saleShare,pct(c.value,'cost_percent'));
  else fixedExtra=add(fixedExtra,decimal(String(c.value),'cost_amount'));
 }
 if(!costs.length)reasons.push('cost_lines_missing');
 const m=settings.margin;
 let margin=null;
 if(m&&m.rate_percent!==null&&m.rate_percent!==undefined&&m.rate_percent!==''){
  ensure(['margin_on_sale','markup_on_cost'].includes(m.mode),'invalid_margin_mode');
  margin={mode:m.mode,rate:pct(m.rate_percent,'margin_percent')};
 }else reasons.push('margin_missing');
 const priced=lines.filter(l=>l.status==='priced');
 const sums=[0,1,2].map(i=>priced.reduce((a,l)=>add(a,l._v[i]),0n));
 const complete=!missing.length&&!reasons.some(x=>x.startsWith('cost_'));
 const scenarios=complete?['optimistic','likely','conservative'].map((s,i)=>
  scenario(s,sums[i],fixedExtra,saleShare,margin)):[];
 // What the job earns at the entity's estimate. Comparison only, it never moves a unit cost.
 let at_estimate=null;
 if(complete&&settings.estimate_iqd){
  const sale=decimal(String(settings.estimate_iqd),'estimate_iqd'),onSale=share(sale,saleShare);
  const profit=sale-add(sums[1],fixedExtra)-onSale;
  at_estimate={estimate_iqd:money(sale),sale_costs_iqd:money(onSale),profit_iqd:money(profit),
   margin_on_sale_percent:format(roundPlaces(divide(multiply(profit,HUNDRED),sale),2),2)};
 }
 return {kind:'suhail_pricing_workbook',as_of:asOf,
  status:complete&&margin?'complete_requires_owner_review':'incomplete',
  coverage:{priced_lines:priced.length,total_lines:lines.length,missing},
  lines:lines.map(({_v,...l})=>l),goods_point_iqd:money(sums[1]),scenarios,at_estimate,
  reason_codes:uniq(reasons),can_submit:false,official_document_allowed:false};
}

const CELL=/^[=+\-@\t\r]/;
const csvCell=v=>{let s=v===null||v===undefined?'':String(v);if(CELL.test(s)&&!/^-?\d+(?:\.\d+)?$/.test(s))s="'"+s;
 return /[",\n]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s;};
/** Spreadsheet-safe sheet: Excel must not run a supplier's text as a formula. */
export function workbookCsv(w){
 const head=['البند','الوصف','الكمية','الوحدة','الحالة','سعر الوحدة الواصل IQD','الكلفة IQD','المجهز','الرابط'];
 const rows=w.lines.map(l=>[l.boq_id,l.description,l.quantity,l.unit,l.status,l.point_iqd,l.line_point_iqd,
  l.evidence.map(e=>e.supplier).join(' / '),l.evidence.map(e=>e.source_url??'').filter(Boolean).join(' ')]);
 const tail=w.scenarios.map(s=>[s.scenario,'','','','',s.cost_iqd,s.sale_iqd,s.profit_iqd,'']);
 return '﻿'+[head,...rows,[],['السيناريو','','','','','الكلفة','سعر البيع','الربح',''],...tail]
  .map(r=>r.map(csvCell).join(',')).join('\r\n');
}
