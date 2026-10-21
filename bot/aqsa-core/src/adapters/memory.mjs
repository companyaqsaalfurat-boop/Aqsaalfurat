import {cloned,id,ensure} from '../shared.mjs';
export function createMemoryPorts(data={}) {
  const store=cloned(data);
  const each=(key)=>cloned(store[key]??[]);
  const get=(key,recordId)=>each(key).find(v=>v.id===recordId)??null;
  return Object.freeze({
    async listTenders(){return each('tenders');},
    async getTender(recordId){id(recordId);return get('tenders',recordId);},
    async getCompany(recordId){id(recordId);return get('companies',recordId);},
    async listPrices(itemIds) {
      ensure(Array.isArray(itemIds),'invalid_item_ids');
      return each('prices').filter(v=>itemIds.includes(v.item_id));
    },
    async listSuppliers(){return each('suppliers');},
    async listQuotes(){return each('quotes');},
    async getTemplate(type,companyId) {
      return each('templates').find(t=>t.document_type===type&&t.company_id===companyId)??null;
    },
    async getCostInputs(recordId){id(recordId);return get('cost_inputs',recordId);},
    // Adapter returns copies. Never persist state or authorize an operation by this port.
  });
}
