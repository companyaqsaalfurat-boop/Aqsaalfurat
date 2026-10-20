import {cloned,id,ensure} from '../shared.mjs';
// Read-only ports over the GENERATED repository reference (scripts/build_core_reference.py):
// real company identity from the factory seed and Harith's reference prices. No synthetic rows.
// Missing data (company documents, qualifications, saved quotes, cost inputs) stays missing.
export function createReferencePorts(reference) {
  ensure(reference && reference.schema_version===1 && Array.isArray(reference.companies),'invalid_reference');
  const all=key=>cloned(reference[key]??[]);
  for(const key of ['companies','prices','suppliers','quotes','templates'])
    ensure(all(key).every(x=>x?.provenance?.validation_status!=='synthetic'),'synthetic_reference_rejected');
  return Object.freeze({
    async getCompany(companyId){id(companyId);return all('companies').find(c=>c.id===companyId)??null;},
    async listCompanies(){return all('companies').map(c=>({id:c.id,legal_name:c.legal_name}));},
    async listPrices(itemIds){ensure(Array.isArray(itemIds),'invalid_item_ids');return all('prices').filter(p=>itemIds.includes(p.item_id));},
    async listReferencePrices(){return all('prices');},
    async listSuppliers(){return all('suppliers');},
    async listQuotes(){return all('quotes');},
    async getTemplate(type,companyId){return all('templates').find(t=>t.document_type===type&&t.company_id===companyId)??null;},
    async getCostInputs(){return null;},
    async referenceFacts(){return cloned(reference.facts??{});}
  });
}
