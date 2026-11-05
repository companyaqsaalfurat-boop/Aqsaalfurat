/**
 * Local owner-provided records or explicitly synthetic fixtures.
 * Never performs network access or scrapes a marketplace.
 */
import {ensure,plain,id} from '../../shared.mjs';
export function createRecordPriceConnector({id:sourceId,records=[],region='iraq',
  synthetic=false,permission='owner_provided'}={}) {
  id(sourceId,'source_id');
  ensure(Array.isArray(records) && records.length<=2000 && records.every(plain),
    'invalid_source_records');
  ensure(['iraq','international'].includes(region),'invalid_source_region');
  // Return copies. A caller cannot modify original evidence by mutating a response.
  const snapshot=structuredClone(records);
  return {
    id:sourceId,region,synthetic,permission,cost:'free',
    kind:'approved_local_records',uses_network:false,
    async search({item,signal}) {
      if(signal?.aborted) throw new Error('aborted');
      return {observations:snapshot.filter(row=>row.boq_id_or_catalog_id===item.boq_id)
        .map(row=>structuredClone(row))};
    },
  };
}

/**
 * Adapter for an API that the integration owner has already authorized.
 * The caller supplies the actual API request and credentials; this module
 * never fetches an untrusted URL, stores tokens or fabricates live prices.
 *
 * fetchOffers({item,signal}) -> {offers:[{id,amount,currency,price_unit,
 * source_url,description,spec,brand,model,size,class,scope_type,price_kind,
 * offer_type,availability,geography,observed_at,version,quote_basis}]}.
 * Unknown fields (such as API tokens or supplier private data) are discarded.
 */
export function createPermittedApiPriceConnector({
  id:sourceId,region='international',fetchOffers,
}={}) {
  id(sourceId,'source_id');
  ensure(['iraq','international'].includes(region),'invalid_source_region');
  ensure(typeof fetchOffers==='function','api_fetch_function_required');
  const fields=['id','boq_id_or_catalog_id','amount','currency','price_unit','source_url',
    'description','spec','brand','model','size','class','scope_type','price_kind',
    'offer_type','availability','geography','observed_at','version','quote_basis',
    'is_estimate'];
  return {
    id:sourceId,region,synthetic:false,permission:'permitted_api',cost:'free',
    kind:'permitted_api',uses_network:true,
    async search({item,signal}){
      if(signal?.aborted)throw new Error('aborted');
      const payload=await fetchOffers({item:structuredClone(item),signal});
      ensure(plain(payload)&&Array.isArray(payload.offers)&&payload.offers.length<=500,
        'invalid_api_price_response');
      return {observations:payload.offers.map(raw=>{
        ensure(plain(raw),'invalid_api_price_record');
        const result={source_id:sourceId};
        for(const field of fields) if(Object.hasOwn(raw,field))
          result[field]=structuredClone(raw[field]);
        return result;
      })};
    },
  };
}
