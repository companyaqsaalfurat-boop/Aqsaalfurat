import {ensure,id} from '../shared.mjs';
// Read-only adapter for a reviewed Cloudflare D1 binding.
// Does NOT migrate, create resources, authenticate, crawl, or dispatch jobs.
export function createD1ReadPorts(db) {
  ensure(db && typeof db.prepare==='function','d1_binding_required');
  const readOne=async(sql,...params)=>{
    const row=await db.prepare(sql).bind(...params).first();
    return row?JSON.parse(row.payload_json):null;
  };
  const readMany=async(sql,...params)=>{
    const response=await db.prepare(sql).bind(...params).all();
    ensure(response&&Array.isArray(response.results),'invalid_d1_response');
    return response.results.map(row=>JSON.parse(row.payload_json));
  };
  return Object.freeze({
    async listTenders() {
      return readMany('SELECT payload_json FROM aqsa_core_tenders ORDER BY deadline, id');
    },
    async getTender(tenderId) {
      id(tenderId);return readOne('SELECT payload_json FROM aqsa_core_tenders WHERE id = ?',tenderId);
    },
    async getCompany(companyId) {
      id(companyId);return readOne('SELECT payload_json FROM aqsa_core_companies WHERE id = ?',companyId);
    },
    async listPrices(itemIds) {
      ensure(Array.isArray(itemIds)&&itemIds.length<=5000,'invalid_item_ids');
      if(!itemIds.length)return [];
      itemIds.forEach(x=>id(x,'item_id'));
      // bound parameters prevent SQL injection
      return readMany(`SELECT payload_json FROM aqsa_core_prices WHERE item_id IN (${
        itemIds.map(()=>'?').join(',')})`,...itemIds);
    },
    async listSuppliers() {
      return readMany('SELECT payload_json FROM aqsa_core_suppliers ORDER BY id');
    },
    async listQuotes() {
      return readMany('SELECT payload_json FROM aqsa_core_quotes ORDER BY id');
    },
    async getTemplate(type,companyId) {
      id(type,'document_type');id(companyId,'company_id');
      return readOne('SELECT payload_json FROM aqsa_core_templates WHERE document_type = ? AND company_id = ? LIMIT 1',type,companyId);
    },
    async getCostInputs(tenderId) {
      id(tenderId);return readOne('SELECT payload_json FROM aqsa_core_cost_inputs WHERE id = ?',tenderId);
    }
  });
}
