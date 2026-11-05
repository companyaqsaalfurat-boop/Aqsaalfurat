/**
 * P3: replaceable, permission-gated search orchestrator.
 * No embedded HTTP scraping, credentials, API keys, FX, landed costs, or pricing decisions.
 * A connector is an authorized dependency supplied by the integrator:
 * {id,region,permission,cost,kind,uses_network?,synthetic?,search({item,signal})}.
 */
import {ensure, id, isoInstant, plain} from '../../shared.mjs';
import {decimal} from '../../costing/decimal.mjs';
import {normalizeUnit} from '../boq/index.mjs';

const permissions=new Set(['owner_provided','permitted_api','quoted_with_permission']);
const kinds=new Set(['approved_local_records','permitted_api','consented_quote']);
const flags=new Set(['source_unreviewed','stale_cache','source_old','synthetic_fixture',
  'different_model','different_brand','different_size','different_spec','spec_unconfirmed',
  'unit_mismatch','geography_not_local','foreign_landing_unverified',
  'geography_needs_localization','governorate_unknown','scope_mismatch','fx_required',
  'conflicting_source_version','price_unavailable','source_url_missing']);
const safeString=(v,max=160)=>{
  ensure(typeof v==='string' && v.trim().length>0 && v.length<=max &&
    !/[\u0000-\u001f]/u.test(v),'invalid_search_field');
  return v.trim();
};
const textOpt=(v,max=400)=>v===null||v===undefined||v===''?null:safeString(v,max);
const normal=s=>String(s??'').normalize('NFKC').replace(/\s+/gu,' ').trim().toLocaleLowerCase('en');
const unique=a=>[...new Set(a)];
function safeSourceUrl(value) {
  const sourceUrl=safeString(value,500);
  let url;
  try {url=new URL(sourceUrl);} catch {throw new Error('invalid_price_source_url');}
  ensure(url.protocol==='https:' && url.hostname.includes('.') &&
    !url.username && !url.password && !url.hash &&
    !['localhost','127.0.0.1','0.0.0.0'].includes(url.hostname) &&
    !url.hostname.endsWith('.local') &&
    [...url.searchParams.keys()].every(k=>
      !/(?:api[_-]?key|secret|token|auth|signature|sig|password|credential)/i.test(k)),
    'invalid_price_source_url');
  return sourceUrl;
}

function compareSpec(item,row) {
  const differences=[],unknown=[];
  for(const f of ['spec','brand','model','size']) {
    if(item[f]===null || item[f]===undefined || !String(item[f]).trim()) continue;
    if(!row[f]) unknown.push(f);
    else if(normal(item[f])!==normal(row[f])) differences.push(f);
  }
  return {match:differences.length?'mismatch':unknown.length?'unverified':'exact',
    differences,unknown};
}
function approvedConnector(c) {
  ensure(plain(c) && typeof c.search==='function' && c.cost==='free' &&
    (c.uses_network===undefined || typeof c.uses_network==='boolean') &&
    permissions.has(c.permission) && kinds.has(c.kind) &&
    ['iraq','international'].includes(c.region) &&
    (!c.uses_network || c.permission==='permitted_api') &&
    typeof c.synthetic==='boolean','connector_not_authorized');
  id(c.id,'source_id');
}
const allowedRecordFields=['id','boq_id_or_catalog_id','amount','currency','price_unit',
  'source_id','price_kind','geography','observed_at','reviewed_at','version',
  'spec','brand','model','size','is_estimate','source_url','description',
  'class','scope_type','offer_type','availability','quote_basis'];
function scrubRecord(raw) {
  ensure(plain(raw),'invalid_price_observation');
  const clean={};
  for(const field of allowedRecordFields) {
    if(!Object.hasOwn(raw,field)) continue;
    const value=raw[field];
    ensure(value===null || typeof value==='boolean' ||
      (typeof value==='string' && value.length<=500),
      'invalid_observation_field_type');
    clean[field]=field==='source_url' && value!==null?
      safeSourceUrl(value):value;
  }
  return clean;
}
function normalizeObservation(raw,item,c,now) {
  ensure(plain(raw), 'invalid_price_observation');
  id(raw.id,'observation_id');
  ensure(raw.source_id===c.id,'observation_source_mismatch');
  const amount=safeString(raw.amount,32);
  ensure(/^\d{1,18}(?:\.\d{1,9})?$/.test(amount) &&
    decimal(amount,'amount')>0n,'invalid_observation_amount');
  const currency=safeString(raw.currency,8).toUpperCase();
  ensure(/^[A-Z]{3}$/.test(currency), 'invalid_currency');
  const unit=normalizeUnit(safeString(raw.price_unit,40)).normalized;
  ensure(unit!==null,'invalid_price_unit');
  const observed=isoInstant(raw.observed_at,'observed_at');
  ensure(Date.parse(observed)<=now.getTime(), 'future_observation');
  const reviewed=raw.reviewed_at===null||raw.reviewed_at===undefined?
    null:isoInstant(raw.reviewed_at,'reviewed_at');
  if(reviewed) ensure(Date.parse(reviewed)<=now.getTime(),'future_reviewed_at');
  const version=safeString(raw.version,80);
  const geography=safeString(raw.geography,120);
  const kind=safeString(raw.price_kind,80);
  const availability=raw.availability===undefined?'unknown':
    safeString(raw.availability,24);
  ensure(['available','unknown','unavailable'].includes(availability),
    'invalid_price_availability');
  const sourceUrl=raw.source_url===undefined||raw.source_url===null?null:
    safeSourceUrl(raw.source_url);
  // A live network connector must provide a traceable record link.
  if(c.uses_network)ensure(sourceUrl!==null,'source_url_required');
  const offerType=raw.offer_type===undefined?'unspecified':
    safeString(raw.offer_type,40);
  ensure(['unspecified','catalog_price','supplier_quote','documented_invoice',
    'owner_reference','market_reference'].includes(offerType),'invalid_offer_type');
  const spec=compareSpec(item,raw);
  const issues=['source_unreviewed'];
  for(const f of spec.differences) issues.push('different_'+f);
  if(spec.unknown.length) issues.push('spec_unconfirmed');
  if(item.unit!==unit) issues.push('unit_mismatch');
  if(c.region==='international') issues.push('geography_not_local','foreign_landing_unverified');
  if(!item.governorate) issues.push('governorate_unknown');
  else if(normal(item.governorate)!==normal(geography)) issues.push('geography_needs_localization');
  if(item.scope_type!==kind) issues.push('scope_mismatch');
  if(currency!=='IQD') issues.push('fx_required');
  const ageDays=(now.getTime()-Date.parse(observed))/86400000;
  if(ageDays>90) issues.push('source_old');
  if(c.synthetic) issues.push('synthetic_fixture');
  if(availability==='unavailable')issues.push('price_unavailable');
  const conditions=unique(issues).filter(f=>flags.has(f));
  const comparable=spec.match==='exact' && item.unit===unit &&
    c.region==='iraq' && normal(item.governorate)===normal(geography) &&
    item.scope_type===kind && currency==='IQD' &&
    !c.synthetic && raw.is_estimate!==true && ageDays<=90 &&
    availability!=='unavailable';
  return {
    id:raw.id, boq_id_or_catalog_id:item.boq_id, amount, currency,
    price_unit:unit, source_id:c.id, price_kind:kind,
    geography,observed_at:observed,reviewed_at:reviewed,
    specification_match:spec.match,condition_flags:conditions,
    is_estimate:c.synthetic || raw.is_estimate === true,
    status:'draft', // Never accept an adapter's claimed verified/approved status.
    version, match_details:spec,
    source_url:sourceUrl,description:textOpt(raw.description,400),
    source_class:textOpt(raw.class,40),source_scope_type:textOpt(raw.scope_type,60),
    source_spec:textOpt(raw.spec,400),source_brand:textOpt(raw.brand,120),
    source_model:textOpt(raw.model,120),source_size:textOpt(raw.size,120),
    quote_basis:textOpt(raw.quote_basis,24),offer_type:offerType,
    availability,source_region:c.region,source_synthetic:c.synthetic,
    comparable_for_review:comparable,
  };
}
const cacheKey=(item,source)=>{
  // Private, in-memory cache only. Never log/export keys or include credentials.
  return [item.tender_id,item.boq_id,item.unit,item.spec,item.brand,item.model,item.size,
    item.governorate,item.scope_type,source].map(x=>encodeURIComponent(String(x??''))).join('|');
};
const validateItem=item=>{
  ensure(plain(item),'invalid_pricing_item');
  id(item.tender_id,'tender_id');id(item.boq_id,'boq_id');
  ensure(typeof item.spec==='string' && item.spec.trim().length>0 &&
    item.spec.length<=400,'invalid_item_spec');
  ensure(item.unit===null || normalizeUnit(item.unit).normalized===item.unit,'invalid_item_unit');
  for(const k of ['brand','model','size','governorate','scope_type']) {
    if(item[k]!==null&&item[k]!==undefined) textOpt(item[k],160);
  }
};
/**
 * In-memory session with real bounded timeout and per-source fixed-window rate limit.
 * A fresh cache hit needs no request. Stale entries NEVER become current evidence.
 */
export function createPricingSearch({connectors=[],clock=()=>new Date(),
  timeout_ms=3000,cache_ttl_ms=5*60*1000,per_source_limit=10,cache=new Map()}={}) {
  ensure(Array.isArray(connectors) && connectors.length<=20, 'invalid_connectors');
  ensure(typeof clock==='function' && cache instanceof Map,'invalid_search_runtime');
  ensure(Number.isSafeInteger(timeout_ms)&&timeout_ms>=10&&timeout_ms<=30000,'invalid_timeout');
  ensure(Number.isSafeInteger(cache_ttl_ms)&&cache_ttl_ms>=0&&cache_ttl_ms<=86400000,
    'invalid_cache_ttl');
  ensure(Number.isSafeInteger(per_source_limit)&&per_source_limit>=1&&per_source_limit<=100,
    'invalid_rate_limit');
  const sourceIds=new Set();
  for(const c of connectors) {
    id(c?.id,'source_id');
    ensure(!sourceIds.has(c.id),'duplicate_source_id');sourceIds.add(c.id);
  }
  const windows=new Map();
  return async function priceSearch(item) {
    validateItem(item);
    const now=clock();
    ensure(now instanceof Date&&!Number.isNaN(+now),'invalid_clock');
    const all=[],sources=[],seen=new Set(),byId=new Map();
    for(const c of [...connectors].sort((a,b)=>(a.region==='iraq'?0:1)-(b.region==='iraq'?0:1))) {
      const meta={source_id:c.id,region:c.region,call_status:null,observations:0};
      sources.push(meta);
      // An unapproved, paid or non-consented source must not be queried or replayed from cache.
      try { approvedConnector(c); } catch {
        meta.call_status='source_not_authorized';continue;
      }
      const key=cacheKey(item,c.id);
      const previous=cache.get(key);
      let records=null, stale=false;
      if(previous && previous.expires_at>now.getTime()) {
        records=previous.records;meta.call_status='fresh_cache';
        meta.cached_at=previous.captured_at;
      } else {
        const window=windows.get(c.id)??[];
        const recent=window.filter(ms=>ms>now.getTime()-60000);
        windows.set(c.id,recent);
        if(recent.length>=per_source_limit) {
          meta.call_status='rate_limited';
        } else {
          recent.push(now.getTime());
          const abort=new AbortController();
          let timer;
          try {
            const result=await Promise.race([
              Promise.resolve().then(()=>c.search({item:structuredClone(item),signal:abort.signal})),
              new Promise((_,reject)=>{timer=setTimeout(()=>{
                abort.abort();
                reject(new Error('search_timeout'));
              },timeout_ms);}),
            ]);
            ensure(plain(result) && Array.isArray(result.observations) &&
              result.observations.length<=500,'invalid_connector_result');
            // Cache only evidence fields: strip tokens, private notes and extra keys.
            records=result.observations.map(record=>{
              try {return scrubRecord(record);}catch{return null;}
            });
            cache.set(key,{expires_at:now.getTime()+cache_ttl_ms,
              records:structuredClone(records),captured_at:now.toISOString()});
            meta.call_status='queried';
          } catch(e) {
            meta.call_status=e?.message==='search_timeout'?'timeout':'source_unavailable';
          } finally {clearTimeout(timer);}
        }
        if(records===null && previous) {
          records=previous.records;stale=true;meta.call_status+='_stale_cache';
          meta.cached_at=previous.captured_at;
        }
      }
      if(records===null) continue;
      for(const raw of records) {
        let o;
        try {o=normalizeObservation(raw,item,c,now);}
        catch {meta.rejected_records=(meta.rejected_records??0)+1;continue;}
        // Same source/version/ID is a single observation, even across connectors.
        const dedup=[o.source_id,o.id,o.version].join('|');
        const sameValue=[o.source_id,o.version,o.amount,o.currency,o.price_unit,
          o.price_kind,o.geography,o.observed_at,o.specification_match,
          raw?.spec,raw?.brand,raw?.model,raw?.size].join('|');
        if(seen.has('id:'+dedup)||seen.has('content:'+sameValue)) {
          if(byId.has(dedup) && byId.get(dedup).amount!==o.amount) {
            const first=byId.get(dedup);
            first.condition_flags=unique([...first.condition_flags,'conflicting_source_version']);
            first.comparable_for_review=false;
            meta.conflicting_records=(meta.conflicting_records??0)+1;
          }
          meta.duplicate_records=(meta.duplicate_records??0)+1;continue;
        }
        seen.add('id:'+dedup);seen.add('content:'+sameValue);
        byId.set(dedup,o);
        if(stale) {
          o.condition_flags=unique([...o.condition_flags,'stale_cache']);
          o.comparable_for_review=false;
        }
        all.push(o);meta.observations++;
      }
    }
    return {
      kind:'suhail_price_search_result',boq_id:item.boq_id,tender_id:item.tender_id,
      generated_at:now.toISOString(),status:'draft',order:'iraq_then_international',
      observations:all,sources,
      evidence_status:all.some(x=>x.comparable_for_review)?'unreviewed_candidates':
        'insufficient_evidence',
      real_market_verified:false, // separate analyst/source verification required
      live_network_connectors_queried:sources.filter(s=>s.call_status==='queried' &&
        connectors.find(c=>c.id===s.source_id)?.uses_network===true).length,
      price_decision:null,
    };
  };
}
