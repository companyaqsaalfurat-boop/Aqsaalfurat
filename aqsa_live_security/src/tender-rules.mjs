// Source-neutral, read-only tender projection and preliminary checklist.
// Never interprets legal eligibility, verifies a tender document, or executes a job.
import { GateError } from './validation.mjs';

const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}$/;
const GOVERNORATES = new Set(['Kirkuk','Baghdad','Basra','Nineveh','Erbil',
  'Anbar','Diyala','Saladin','Najaf','Karbala','Dhi Qar','Maysan','Wasit',
  'Babil','Qadisiyah','Muthanna','Sulaymaniyah','Duhok']);
const SECTORS = new Set(['electricity','construction','water','oil_gas',
  'equipment','medical','it','other']);
const text = (x,max=240) => typeof x === 'string' && x.trim().length>0 &&
  x.length<=max && !/[\u0000-\u001f\u007f]/.test(x);
function dateValue(value) {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(value)) {
    throw new GateError('invalid_tender_deadline');
  }
  const millis=Date.parse(`${value}T00:00:00Z`);
  if (!Number.isFinite(millis) || new Date(millis).toISOString().slice(0,10)!==value) {
    throw new GateError('invalid_tender_deadline');
  }
  return value;
}
function textList(values, label, max=60) {
  if (values === null || values === undefined) return null;
  if (!Array.isArray(values) || values.length>max ||
      values.some(v=>!text(v,160))) throw new GateError(`invalid_${label}`);
  return [...new Set(values.map(v=>v.trim()))];
}
export function projectTender(raw) {
  if (!raw || typeof raw!=='object' || Array.isArray(raw) || !ID.test(raw.id??'') ||
    !text(raw.title,400)) throw new GateError('invalid_tender');
  const governorate=raw.governorate ?? null;
  const sector=raw.sector ?? null;
  if (governorate!==null && !GOVERNORATES.has(governorate)) {
    throw new GateError('invalid_tender_governorate');
  }
  if (sector!==null && !SECTORS.has(sector)) throw new GateError('invalid_tender_sector');
  const deadline=dateValue(raw.deadline);
  let sourceUrl=null;
  if (raw.sourceUrl!==null && raw.sourceUrl!==undefined) {
    if (typeof raw.sourceUrl!=='string' || raw.sourceUrl.length>2000) throw new GateError('invalid_source');
    try {
      const u=new URL(raw.sourceUrl);
      if (u.protocol!=='https:' || u.username || u.password ||
        !u.hostname.includes('.') || u.hostname==='localhost') throw new Error('url');
      sourceUrl=u.href;
    } catch {throw new GateError('invalid_source');}
  }
  return Object.freeze({
    id:raw.id, title:raw.title.trim(), governorate,sector,deadline,
    sourceUrl, requirements:textList(raw.requirements,'requirements'),
    // `null` means unexamined, [] means checked and no listed requirements.
    estimatedBudget:null, eligibilityVerified:false,
  });
}
export function filterTenders(records,{governorate=null,sector=null}={}) {
  if (!Array.isArray(records) || records.length>5000) throw new GateError('invalid_tender_list');
  if (governorate!==null && !GOVERNORATES.has(governorate)) throw new GateError('invalid_filter');
  if (sector!==null && !SECTORS.has(sector)) throw new GateError('invalid_filter');
  const byId=new Map();
  for (const raw of records) {
    const t=projectTender(raw);
    if (byId.has(t.id)) throw new GateError('duplicate_tender_id');
    byId.set(t.id,t);
  }
  return [...byId.values()].filter(t=>(!governorate || t.governorate===governorate) &&
    (!sector || t.sector===sector)).sort((a,b) =>
      (a.deadline??'9999-12-31').localeCompare(b.deadline??'9999-12-31') ||
      a.id.localeCompare(b.id));
}
export function preliminaryTenderCheck(tender,company,asOf='2026-01-01') {
  const t=projectTender(tender);
  dateValue(asOf);
  if (!company || typeof company!=='object' ||
    !Array.isArray(company.sectors) || company.sectors.some(s=>!SECTORS.has(s)) ||
    !Array.isArray(company.documents) ||
    company.documents.some(x=>!text(x,160))) throw new GateError('invalid_company_capabilities');
  const missing=[];
  if (!t.governorate) missing.push('governorate');
  if (!t.deadline) missing.push('deadline');
  if (t.requirements===null) missing.push('requirements_not_extracted');
  if (!t.sourceUrl) missing.push('source_url');
  const deadlineStatus=t.deadline===null ? 'unknown' :
    t.deadline<asOf ? 'past' : 'not_yet_past';
  const sectorStatus=t.sector===null ? 'unknown' :
    company.sectors.includes(t.sector) ? 'matching_declared_sector' : 'sector_not_listed';
  const docs=t.requirements===null ? null :
    t.requirements.map(name=>({name, available: company.documents.includes(name)}));
  return {
    tenderId:t.id, assessment:'preliminary_only_not_legal_or_technical_eligibility',
    deadlineStatus, sectorStatus, documentChecklist:docs,
    missingInputs:missing,
    requiresOwnerDecision:true, estimatedBidAmount:null, canSubmit:false,
    requiresOriginalDocumentsReview:true,
  };
}
