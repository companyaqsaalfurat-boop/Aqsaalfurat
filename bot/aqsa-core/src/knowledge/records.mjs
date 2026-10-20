import {ensure,id,str,isoDate,isoInstant,provenance,plain} from '../shared.mjs';
import {decimal} from '../costing/decimal.mjs';
export const STATES = new Set(['verified','unverified','needs_review','synthetic']);
export function validateTender(t) {
  ensure(plain(t), 'invalid_tender');
  id(t.id); str(t.title,'title',400);
  str(t.issuer,'issuer',300);
  str(t.governorate,'governorate',80); str(t.sector,'sector',80);
  isoDate(t.deadline);
  provenance(t.provenance);
  ensure(Array.isArray(t.requirements) && t.requirements.length<=150,'invalid_tender_requirements');
  for(const r of t.requirements) {
    ensure(plain(r), 'invalid_requirement');
    id(r.code,'requirement_code'); str(r.label,'requirement_label',300);
    ensure(typeof r.mandatory==='boolean','invalid_mandatory');
    provenance(r.provenance);
  }
  ensure(Array.isArray(t.eligibility) && t.eligibility.length<=100,'invalid_eligibility');
  for(const x of t.eligibility) {
    ensure(plain(x) && ['qualification','sector','company_identity','unstructured'].includes(x.type),'invalid_eligibility_rule');
    str(x.value,'eligibility_value',2000); provenance(x.provenance);
  }
  ensure(Array.isArray(t.amendments),'invalid_amendments');
  for(const x of t.amendments) {id(x.id,'amendment_id');isoDate(x.date,'amendment_date');provenance(x.provenance);}
  return t;
}
export function validateCompany(c) {
  ensure(plain(c),'invalid_company');
  id(c.id); str(c.legal_name,'legal_name',300); provenance(c.provenance);
  ensure(Array.isArray(c.documents) && Array.isArray(c.qualifications),'invalid_company_inventory');
  for(const x of c.documents) {id(x.code,'document_code');provenance(x.provenance);if(x.expires_at!==null && x.expires_at!==undefined)isoDate(x.expires_at);}
  for(const x of c.qualifications) {id(x.code,'qualification_code');provenance(x.provenance);}
  return c;
}
export function validatePrice(p) {
  ensure(plain(p),'invalid_price');
  id(p.id);id(p.item_id,'item_id');
  str(p.spec,'spec',400);str(p.unit,'unit',40);str(p.currency,'currency',3);
  ensure(['commodity_indicator','iraqi_wholesale','supplier_quote','company_purchase','estimate'].includes(p.price_type),'invalid_price_type');
  str(p.location,'location',120);isoDate(p.observation_date);provenance(p.provenance);
  ensure(decimal(p.unit_price,'unit_price')>=0n,'negative_unit_price');
  return p;
}
export function validateSupplier(s) {
  ensure(plain(s),'invalid_supplier');
  id(s.id);str(s.name,'supplier_name',300);str(s.location,'location',200);provenance(s.provenance);
  ensure(Array.isArray(s.products),'invalid_supplier_products');
  if(s.website!==null && s.website!==undefined) {
    ensure(typeof s.website==='string'&&/^https:\/\/[a-z0-9.-]+(?:\/|$)/i.test(s.website),
      'invalid_supplier_website');
  }
  if(s.last_contact_checked_at!==null && s.last_contact_checked_at!==undefined)isoDate(s.last_contact_checked_at);
  return s;
}
export function validateTemplate(t) {
  ensure(plain(t),'invalid_template');
  id(t.id);str(t.document_type,'document_type',60);provenance(t.provenance);
  ensure(Array.isArray(t.required_fields) && t.required_fields.every(x=>typeof x==='string'),'invalid_template_fields');
  return t;
}
