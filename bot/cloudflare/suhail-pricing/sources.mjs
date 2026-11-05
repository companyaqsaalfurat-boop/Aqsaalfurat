// A public, read-only WooCommerce Store API, verified by direct access on 2026-11-05.
// Product discovery is not technical equivalence or a bulk supplier quotation.
import {createPermittedApiPriceConnector} from '../../aqsa-core/src/pricing/search/adapters.mjs';
import {createPricingSearch} from '../../aqsa-core/src/pricing/search/index.mjs';
const HOST='almadarelectric.com';
function skuFor(item){
 const name=String(item.original_description??item.spec??'');
 if(!/ثمبل|ثنبل|تيرمنل/.test(name))return null;
 return /(?:^|\D)150(?:\D|$)/.test(name)?'0200760':/(?:^|\D)95(?:\D|$)/.test(name)?'021093':null;
}
async function smallJson(response){
 if(!response.ok||!response.headers.get('content-type')?.includes('application/json'))throw Error('source_unavailable');
 if(!response.body)throw Error('source_empty');
 const reader=response.body.getReader(),chunks=[];let length=0;
 while(true){const {done,value}=await reader.read();if(done)break;length+=value.length;
  if(length>524288){await reader.cancel();throw Error('source_response_too_large');}chunks.push(value);}
 const bytes=new Uint8Array(length);let at=0;for(const c of chunks){bytes.set(c,at);at+=c.length;}
 const data=JSON.parse(new TextDecoder().decode(bytes));if(!Array.isArray(data)||data.length>5)throw Error('invalid_catalogue');return data;
}
function productOffer(p,sku,at){
 if(p?.sku!==sku||!Number.isSafeInteger(p.id)||typeof p.name!=='string'||p.name.length>400)return null;
 let url;try{url=new URL(p.permalink);}catch{return null;}
 if(url.protocol!=='https:'||url.hostname!==HOST||url.username||url.password||url.search||url.hash)return null;
 const price=p.prices;
 if(price?.currency_code!=='IQD'||price.currency_minor_unit!==0||!/^\d{1,15}$/.test(price.price)||BigInt(price.price)<=0n)return null;
 const description=String(p.short_description??'').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim();
 if(!/يباع بالقطعة/.test(description))return null;
 return {id:'ALMADAR-'+p.id,amount:price.price,currency:'IQD',price_unit:'piece',
  price_kind:'supply',offer_type:'catalog_price',geography:'كربلاء',
  observed_at:at,version:at,source_url:url.href,description:p.name,
  class:'electrical',scope_type:'supply',spec:p.name,
  availability:p.is_in_stock===true?'available':p.is_in_stock===false?'unavailable':'unknown',is_estimate:false};
}
export function createIraqiCatalogueSearch({fetchImpl=fetch,clock=()=>new Date()}={}){
 // Freeze one run's observation time so P3 cannot reject a response as being
 // milliseconds in the future relative to the request's own start timestamp.
 const observed=clock(),frozen=()=>observed;
 const productsBySku=new Map();
 const connector=createPermittedApiPriceConnector({id:'ALMADAR-PUBLIC-STORE',region:'iraq',
  fetchOffers:async({item,signal})=>{
   const sku=skuFor(item);if(!sku)return {offers:[]};
   const url=new URL('/wp-json/wc/store/v1/products','https://'+HOST);
   url.searchParams.set('sku',sku);url.searchParams.set('per_page','5');
   if(!productsBySku.has(sku)){
    const response=await fetchImpl(url.href,{method:'GET',redirect:'error',signal,headers:{accept:'application/json'}});
    productsBySku.set(sku,await smallJson(response));
   }
   const products=productsBySku.get(sku);
   return {offers:products.map(p=>productOffer(p,sku,observed.toISOString())).filter(Boolean)};
  }});
 const search=createPricingSearch({connectors:[connector],clock:frozen,timeout_ms:15000,per_source_limit:100});
 return async item=>skuFor(item)?search(item):{
  kind:'suhail_price_search_result',boq_id:item.boq_id,tender_id:item.tender_id,
  generated_at:observed.toISOString(),status:'draft',observations:[],
  sources:[{source_id:'ALMADAR-PUBLIC-STORE',region:'iraq',call_status:'not_supported',observations:0}],
  evidence_status:'insufficient_evidence',real_market_verified:false,live_network_connectors_queried:0,price_decision:null};
}
