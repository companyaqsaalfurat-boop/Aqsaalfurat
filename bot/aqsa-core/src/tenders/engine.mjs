import {ensure,id,isoDate,provenance,evidence,uniq,protectedText} from '../shared.mjs';
import {validateTender, validateCompany} from '../knowledge/records.mjs';

export function deduplicateTenders(items) {
  ensure(Array.isArray(items) && items.length<=10000,'invalid_tender_list');
  const ids=new Set(); const fingerprints=new Map(); const result=[];const duplicates=[];
  for(const tender of items) {
    validateTender(tender);
    if(ids.has(tender.id)) {duplicates.push({id:tender.id, reason:'same_id'});continue;}
    ids.add(tender.id);
    const key=[tender.issuer,tender.title,tender.deadline].map(x=>x.trim().toLocaleLowerCase()).join('|');
    if(fingerprints.has(key)) {duplicates.push({id:tender.id, reason:'probable_duplicate', canonical_id:fingerprints.get(key)});continue;}
    fingerprints.set(key,tender.id);
    result.push(tender);
  }
  return {records:result,duplicates};
}
// حقول عرض اختيارية من خزنة المنصة (شاشة المناقصات): تمر كما هي إذا موجودة، وما تتولّد من عندنا. التقييم والتحجيم بالخادم (shownTender).
const EXTRA_KEYS=['number','subject','estimated_cost','currency','ministry','place','document_price','publish_date','pdf_url','rating'];
const displayExtras=t=>Object.fromEntries(EXTRA_KEYS.filter(k=>t[k]!==undefined&&t[k]!==null&&t[k]!=='').map(k=>[k,t[k]]));
export function searchTenders(items,{governorate=null,sector=null,query=null,include_expired=false,as_of}={}) {
  isoDate(as_of,'as_of');
  ensure(governorate===null || (typeof governorate==='string'&&governorate.trim().length>0&&governorate.length<=80&&!/[\u0000-\u001f]/u.test(governorate)),'invalid_governorate');
  ensure(sector===null || (typeof sector==='string'&&sector.trim().length>0&&sector.length<=80&&!/[\u0000-\u001f]/u.test(sector)),'invalid_sector');
  ensure(query===null || (typeof query==='string'&&query.trim().length>0&&query.length<=200&&!/[\u0000-\u001f]/u.test(query)),'invalid_query');
  const norm=s=>s.normalize('NFKC').replace(/[أإآ]/g,'ا').replace(/ى/g,'ي').toLowerCase();
  const electricity=s=>/(?:كهرباء|كهربائي|electricity|electrical|\bpower\b)/iu.test(norm(s));
  const hay=t=>[t.title,t.sector,t.issuer].join(' ');
  const queryHay=t=>[hay(t),t.number??''].join(' ');
  ensure(typeof include_expired==='boolean','invalid_include_expired');
  const {records,duplicates}=deduplicateTenders(items);
  const results=records.filter(t=>(!governorate||norm(t.governorate)===norm(governorate)||(typeof t.sub==='string'&&norm(t.sub)===norm(governorate)))&&
    (!sector||(electricity(sector)?electricity(hay(t)):norm(t.sector)===norm(sector)))&&
    (!query||norm(queryHay(t)).includes(norm(query)))&&(include_expired||t.deadline>=as_of))
    .sort((a,b)=>a.deadline.localeCompare(b.deadline)||a.id.localeCompare(b.id))
    .map(t=>({id:t.id,title:t.title,issuer:t.issuer,governorate:t.governorate,
      sector:t.sector,sub:t.sub??null,deadline:t.deadline,source:t.provenance.source,observed_at:t.provenance.observed_at,
      validation_status:t.provenance.validation_status,...displayExtras(t)}));
  return {items:results,duplicate_warnings:duplicates, as_of, count:results.length};
}
export function documentRequirements(tender,company,asOf) {
  validateTender(tender);validateCompany(company);isoDate(asOf);
  const inventory=new Map(company.documents.map(x=>[x.code,x]));
  const checklist=tender.requirements.map(r=>{
    const doc=inventory.get(r.code);
    const present=Boolean(doc && doc.provenance.validation_status==='verified' &&
      (!doc.expires_at || doc.expires_at>=asOf));
    return {code:r.code,label:r.label,mandatory:r.mandatory,present,
      status:!doc?'missing':doc.provenance.validation_status!=='verified'?'unverified':
        (doc.expires_at && doc.expires_at<asOf)?'expired':'available',
      provenance:r.provenance};
  });
  return {tender_id:tender.id,company_id:company.id,as_of:asOf,checklist,
    missing_mandatory:checklist.filter(x=>x.mandatory&&!x.present).map(x=>x.code)};
}
const STUDY_ITEMS=['similar_work','liquidity','manufacturer_authorization','certificates','grade_cost_ceiling',
  'payment_terms','penalties','duration','guarantees','document_contradictions'];
export function analyzeTender(tender,company,asOf) {
  validateTender(tender);validateCompany(company);isoDate(asOf);
  const flags=[];const review=[];
  const docs=documentRequirements(tender,company,asOf);
  if(tender.deadline<asOf)flags.push({code:'expired_deadline',severity:'blocker',field:'deadline'});
  if(!tender.requirements.length) flags.push({code:'document_requirements_unknown',severity:'review',field:'requirements'});
  if(!tender.eligibility.length) flags.push({code:'eligibility_not_documented',severity:'review',field:'eligibility'});
  for(const code of docs.missing_mandatory)flags.push({code:'missing_mandatory_document',severity:'blocker',field:code});
  for(const rule of tender.eligibility) {
    if(rule.type==='qualification') {
      const qual=company.qualifications.find(x=>x.code===rule.value &&
        x.provenance.validation_status==='verified');
      if(!qual) flags.push({code:'qualification_not_verified',severity:'review',field:rule.value});
    } else if(rule.type==='company_identity') {
      if(rule.value!==company.id)flags.push({code:'company_identity_mismatch',severity:'blocker',field:'company_id'});
    } else if(rule.type==='sector') {
      const sectors=company.qualifications.filter(x=>x.category==='sector' && x.provenance.validation_status==='verified').map(x=>x.code);
      if(!sectors.includes(rule.value))flags.push({code:'sector_qualification_unverified',severity:'review',field:rule.value});
    } else {
      protectedText(rule.value);
      review.push({reason:'unstructured_legal_or_technical_language',source:rule.provenance.source,
        text_preview:rule.value.slice(0,180),interpretation:'not_performed'});
    }
    if(rule.provenance.validation_status!=='verified' && rule.provenance.validation_status!=='synthetic')
      review.push({reason:'eligibility_source_needs_verification',source:rule.provenance.source});
  }
  const historical=[];
  for(const outcome of tender.historic_outcomes??[]) {
    ensure(outcome && typeof outcome==='object','invalid_historical_outcome');
    provenance(outcome.provenance);
    if(outcome.company_id===company.id) {
      historical.push({outcome:outcome.outcome, date:outcome.date,
        validation_status:outcome.provenance.validation_status,
        source:outcome.provenance.source});
    }
  }
  for(const amendment of tender.amendments) {
    if(amendment.date>asOf)flags.push({code:'future_dated_amendment',severity:'review',field:amendment.id});
    if(amendment.requires_review!==false)review.push({reason:'amendment_review',id:amendment.id});
    if(amendment.new_deadline && amendment.new_deadline!==tender.deadline) {
      isoDate(amendment.new_deadline,'amendment_new_deadline');
      flags.push({code:'deadline_changed_in_amendment_requires_reconciliation',
        severity:'review',field:amendment.id});
    }
  }
  if(!tender.boq || tender.boq.length===0)flags.push({code:'missing_boq',severity:'review',field:'boq'});
  // The company's study list (CLAUDE.md «حللها أول»): each item needs the tender document, not the short announcement.
  const known=tender.conditions&&typeof tender.conditions==='object'?tender.conditions:{};
  const study_checklist=STUDY_ITEMS.map(code=>({code,status:Object.hasOwn(known,code)?'recorded_needs_review':'not_in_announcement'}));
  const companyMatch= !flags.some(f=>f.code==='company_identity_mismatch');
  return {tender_id:tender.id,tender_title:tender.title,company_id:company.id,as_of:asOf,assessment:'preliminary_structured_rules_only',
    deadline_status:tender.deadline<asOf?'expired':'not_expired_at_date',
    company_match:companyMatch,documents:docs,flags,needs_interpretation:review,
    historical_indicators:historical, // informational history, no inferred eligibility
    study_checklist,eligibility_verdict:'not_decidable_from_announcement',
    missing_information:uniq(flags.filter(x=>x.severity==='review').map(x=>x.code)),
    entry_decision:'management_required',package_authorized:false,
    can_submit:false,review_all_conditions:false,
    evidence:[evidence(tender,'tender_fields'), evidence(company,'company_inventory')]};
}
