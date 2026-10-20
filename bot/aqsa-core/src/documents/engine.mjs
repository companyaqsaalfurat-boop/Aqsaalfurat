import {ensure,id,str,isoDate,evidence,provenance} from '../shared.mjs';
import {validateCompany,validateTender,validateTemplate} from '../knowledge/records.mjs';
import {documentRequirements} from '../tenders/engine.mjs';
const TYPES=new Set(['authorization_letter','extension_request','official_correspondence','tender_package']);
export function draftDocumentSpec({type,template,company,tender=null,fields={},authorization=null,asOf}) {
  ensure(TYPES.has(type),'unsupported_document_type');isoDate(asOf);
  validateTemplate(template);validateCompany(company);
  ensure(template.document_type===type,'template_type_mismatch');
  if(tender)validateTender(tender);
  ensure(fields && typeof fields==='object' && !Array.isArray(fields),'invalid_document_fields');
  ensure(!('official_number' in fields)||fields.official_number===null,'official_number_must_be_assigned_externally');
  const known=new Set(template.required_fields.concat(template.optional_fields??[]));
  for(const [key,value] of Object.entries(fields)){
    ensure(known.has(key),'unexpected_document_field');
    ensure(typeof value==='string' && value.length<=3000 && !/[\u0000-\u0008\u000e-\u001f]/.test(value),'invalid_document_field_value');
  }
  const prefill={
    company_legal_name:company.legal_name,
    tender_id:tender?.id??null,
    tender_title:tender?.title??null,
  };
  const completed={...prefill,...fields};
  const missing=template.required_fields.filter(k=>!completed[k]?.trim?.());
  const warnings=[];
  if(completed.signatory_name && !company.authorized_representatives?.some(
    r=>r.name===completed.signatory_name && r.provenance?.validation_status==='verified'))
    warnings.push('signatory_not_verified');
  if(tender && tender.company_id && tender.company_id!==company.id)warnings.push('company_identity_mismatch');
  const docs=tender?documentRequirements(tender,company,asOf):null;
  if(docs?.missing_mandatory.length)warnings.push('missing_mandatory_documents');
  if(type==='tender_package'&&(!authorization||authorization.authorized!==true ||
      authorization.company_id!==company.id || authorization.tender_id!==tender?.id ||
      authorization.action!=='prepare_package')) {
    warnings.push('entry_and_package_authorization_required');
  }
  if(type==='tender_package'&&!tender)warnings.push('tender_required');
  return {
    document_type:type,company_id:company.id,tender_id:tender?.id??null,as_of:asOf,
    template_id:template.id,template_storage_ref:template.storage_ref??null,
    fields:completed,missing_fields:missing,warnings,
    document_checklist:docs?.checklist??null,
    preview_metadata:{language:'ar-IQ',direction:'rtl',stage:'draft_spec_only',
      official_number:null,final_file_created:false,print_dispatched:false},
    ready_to_route_to_factory:missing.length===0 && warnings.length===0,
    requires_human_review:true,requires_authenticated_approval:true,
    evidence:[evidence(template,'reviewed_template_metadata'),evidence(company,'company_identity')].concat(
      tender?[evidence(tender,'tender_reference')]:[]),
  };
}
