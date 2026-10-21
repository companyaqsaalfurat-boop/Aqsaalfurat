import {ensure,id,isoDate,provenance,evidence} from '../shared.mjs';
import {validateSupplier} from '../knowledge/records.mjs';
import {decimal} from '../costing/decimal.mjs';
function norm(v) {
  return (v??'').toLocaleLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
}
export function supplierShortlist(records,{item_id=null,spec=null,country=null,as_of}={}) {
  isoDate(as_of,'as_of');
  ensure(Array.isArray(records) && records.length<=10000,'invalid_suppliers');
  const seen=new Map();const duplicates=[];const hits=[];
  for(const s of records) {
    validateSupplier(s);
    const signature=s.website?norm(s.website.replace(/^https?:\/\//,'').replace(/\/$/,'')):norm(s.name)+'|'+norm(s.location);
    if(seen.has(signature)) duplicates.push({id:s.id,possible_duplicate_of:seen.get(signature)});
    else seen.set(signature,s.id);
    if(country && norm(s.country)!==norm(country))continue;
    const matched=s.products.filter(p=>(!item_id||p.item_id===item_id)&&
      (!spec||norm(p.spec)===norm(spec)));
    if(!matched.length)continue;
    const last=s.last_contact_checked_at;
    const days=last?(Date.parse(as_of+'T00:00:00Z')-Date.parse(last+'T00:00:00Z'))/86400000:null;
    const warnings=[];
    if(!last||days>180)warnings.push('contact_not_recently_verified');
    if(!s.certifications?.length)warnings.push('certifications_missing');
    if(s.provenance.validation_status!=='verified')warnings.push('supplier_unverified');
    if(!s.website)warnings.push('website_missing');
    hits.push({id:s.id,name:s.name,location:s.location,country:s.country,
      website:s.website??null,contacts:s.contacts??null,matched_products:matched,
      warnings,verification:s.provenance.validation_status,
      evidence:evidence(s,'supplier_database_record')});
  }
  return {as_of,results:hits,possible_duplicates:duplicates,
    search_mode:'stored_records_only',external_search_performed:false};
}
export function compareSupplierQuotes(quotes,request) {
  ensure(Array.isArray(quotes),'invalid_quotes');
  const matches=quotes.filter(q=>q.item_id===request.item_id&&q.spec===request.spec);
  const mapped=matches.map(q=>{
    id(q.id,'quote_id');id(q.supplier_id,'supplier_id');provenance(q.provenance);
    if(q.quote_date)isoDate(q.quote_date,'quote_date');
    const hasPrice=q.unit_price!==null && q.unit_price!==undefined;
    if(hasPrice)ensure(decimal(q.unit_price,'quote_unit_price')>=0n,'negative_quote_unit_price');
    return {id:q.id,supplier_id:q.supplier_id,unit_price:hasPrice?q.unit_price:null,
      currency:q.currency??null,unit:q.unit??null,quote_date:q.quote_date??null,
      status:!hasPrice?'missing_quote':q.provenance.validation_status,
      comparable:hasPrice && q.unit===request.unit && q.currency===request.currency,
      comparable_rank:null,
      // This compares only equal-price-unit/exchange-currency bases, not freight/taxes.
      caveat:'not_a_landed_cost_comparison'};
  });
  const comparable=mapped.filter(q=>q.comparable)
    .sort((a,b)=>decimal(a.unit_price)>decimal(b.unit_price)?1:
      decimal(a.unit_price)<decimal(b.unit_price)?-1:0);
  comparable.forEach((q,i)=>q.comparable_rank=i+1);
  return mapped;
}
