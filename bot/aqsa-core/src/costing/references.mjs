import {ensure} from '../shared.mjs';
import {normalizeArabic} from '../knowledge/iraqi.mjs';
import {decimal,format,multiply,divide,roundPlaces,HUNDRED} from './decimal.mjs';
// Reference look-ups only. A match is a pointer to a recorded price, never a quotation or a bid price.
const STOP=new Set(['تجهيز','توريد','اعمال','مشروع','مناقصه','مناقصة','دعوه','عامه','مع','في','من','الى','على','لل','عدد','نوع','حسب']);
const words=t=>normalizeArabic(t).split(' ').map(w=>w.replace(/^(?:وال|بال|لل|ال|و)(?=..)/,'')).filter(w=>w.length>=3&&!STOP.has(w));
export function referencePriceMatches(tender,prices,limit=8){
  ensure(Array.isArray(prices),'invalid_prices');
  const want=new Set(words(`${tender.title||''} ${tender.subject||''}`));
  if(!want.size)return [];
  return prices.map(p=>{const hit=words(p.spec).filter(w=>want.has(w));return {p,score:hit.length,hit};})
    .filter(x=>x.score>=1).sort((a,b)=>b.score-a.score||a.p.id.localeCompare(b.p.id)).slice(0,limit)
    .map(({p,hit})=>({price_id:p.id,item_id:p.item_id,spec:p.spec,unit:p.unit_label||p.unit,unit_price:p.unit_price,
      currency:p.currency,context:p.context??null,observation_date:p.observation_date,source:p.provenance.source,
      validation_status:p.provenance.validation_status,matched_words:hit,use:'reference_only_not_a_quote'}));
}
/** Tax on the announced estimated cost, using the documented reference rate. Other deductions stay unknown. */
export function deductionsOnEstimate(cost,currency,facts){
  const known=typeof cost==='string'&&/^\d+(?:\.\d+)?$/.test(cost.trim());
  const rate=facts?.tax_percent;
  const out={basis:'announced_estimated_cost',estimated_cost:known?cost.trim():null,currency:currency||null,lines:[],
    unknown:['stamps_rate_not_documented','other_deductions_not_documented'],final_total:null};
  if(!known||!rate)return {...out,unknown:out.unknown.concat(known?['tax_rate_not_documented']:['estimated_cost_missing'])};
  const tax=roundPlaces(divide(multiply(decimal(cost.trim()),decimal(rate)),HUNDRED),0);
  out.lines.push({code:'income_tax',percent:rate,amount:format(tax,0),source:facts.source||'reference'});
  return out;
}
