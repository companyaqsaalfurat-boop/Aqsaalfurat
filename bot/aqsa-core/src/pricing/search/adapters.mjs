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
