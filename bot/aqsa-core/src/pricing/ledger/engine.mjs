// Append-only observation history with source-version idempotency and a SHA-256 audit chain.
// This is an isolated P1 module; integration and session authentication belong to the integrator.
import {ensure, id, plain} from '../../shared.mjs';
import {OBSERVATION_FIELDS, safeId, validateObservation, validateReason,
  validateRevisionPatch, validateSource} from './schema.mjs';
import {createMemoryLedgerStore,sha256} from './store.mjs';

const clone=structuredClone;
const latest=entries=>entries[entries.length-1];
const INVALID_STATUSES=new Set(['legacy_not_verified']);
const fingerprint=record=>sha256(Object.fromEntries(
  Object.entries(record).filter(([k])=>k!=='id')));
function dateFrom(clock) {
  const now=clock();
  ensure(now instanceof Date && !Number.isNaN(+now),'invalid_clock');
  return now.toISOString().slice(0,10);
}
function timestamp(clock) {
  const now=clock();
  ensure(now instanceof Date && !Number.isNaN(+now),'invalid_clock');
  return now.toISOString();
}
function noteFor(actor,at,value) {return {actor_id:actor.id,at,text:value};}
function audit(state,{actor,kind,id:entityId,record,action,reason,at}) {
  const last=state.audit.at(-1);
  state.revision+=1;
  const event={
    seq:state.revision, at, actor_id:actor.id, action,
    entity_kind:kind,entity_id:entityId,
    record_version:record.version??1,record_hash:sha256(record),
    reason,prev_hash:last?.hash??null,
  };
  event.hash=sha256(event);
  state.audit.push(event);
}
function revisionInput(record,patch) {
  const obj={};
  for(const k of OBSERVATION_FIELDS) if(k!=='note' && k in record) obj[k]=record[k];
  return {...obj,...patch,status:patch.status??'draft'};
}
function allowReadQuery(query) {
  ensure(plain(query),'invalid_search_query');
  const keys=['boq_id_or_catalog_id','source_id','currency','validation_status',
    'status','geography','price_kind','text','limit'];
  for (const k of Object.keys(query)) ensure(keys.includes(k),'invalid_search_filter');
  if (query.limit!==undefined) ensure(Number.isSafeInteger(query.limit) &&
    query.limit>=1 && query.limit<=100,'invalid_search_limit');
  for (const [k,v] of Object.entries(query)) {
    if(k!=='limit') ensure(typeof v==='string' && v.length<=500,'invalid_search_filter');
  }
}
export function createPriceLedger({
  store=createMemoryLedgerStore(),
  authorize=()=>false,
  clock=()=>new Date(),
}={}) {
  ensure(store && typeof store.read==='function' && typeof store.write==='function','ledger_store_required');
  ensure(typeof authorize==='function','authorization_callback_required');
  let writes=Promise.resolve();
  const auth=async(actor,action,resource)=>{
    ensure(plain(actor),'trusted_actor_required');
    id(actor.id,'actor_id');
    ensure(await authorize(actor,action,resource)===true,'ledger_access_denied');
  };
  const write=callback=>{
    const result=writes.then(async()=>{
      const state=await store.read();
      const out=await callback(state);
      if(out.changed) await store.write(state.revision-1,state);
      return clone(out.value);
    });
    writes=result.then(()=>undefined,()=>undefined);
    return result;
  };
  return {
    async registerSource(actor,source) {
      await auth(actor,'write_source',source?.id);
      const safe=validateSource(source);
      return write(state=>{
        const existing=state.sources[safe.id];
        if (existing) {
          ensure(sha256(existing)===sha256(safe),'source_id_collision');
          return {changed:false,value:{created:false,source:existing}};
        }
        state.sources[safe.id]=safe;
        audit(state,{actor,kind:'source',id:safe.id,record:safe,action:'source_registered',
          reason:'source_reference_added',at:timestamp(clock)});
        return {changed:true,value:{created:true,source:safe}};
      });
    },
    async addObservation(actor,input) {
      await auth(actor,'write_observation',input?.boq_id_or_catalog_id);
      if(input?.validation_status==='verified') await auth(actor,'review_observation',input?.boq_id_or_catalog_id);
      return write(state=>{
        const today=dateFrom(clock);
        const safe=validateObservation(input,state.sources[input?.source_id],today);
        if(safe.validation_status==='verified') ensure(safe.reviewed_by===actor.id,'reviewer_mismatch');
        const ingest=fingerprint(safe);
        for (const hist of Object.values(state.observations)) {
          const original=hist[0];
          if(original.source_id===safe.source_id &&
              original.source_version===safe.source_version &&
              original.boq_id_or_catalog_id===safe.boq_id_or_catalog_id) {
            ensure(original.ingest_fingerprint===ingest,'source_revision_conflict');
            return {changed:false,value:{created:false,observation:latest(hist)}};
          }
        }
        ensure(!state.observations[safe.id],'observation_id_collision');
        const at=timestamp(clock);
        const notes=safe.note?[noteFor(actor,at,safe.note)]:[];
        delete safe.note;
        const record={...safe,version:1,created_at:at,updated_at:at,notes,ingest_fingerprint:ingest};
        state.observations[safe.id]=[record];
        audit(state,{actor,kind:'observation',id:safe.id,record,
          action:'observation_added',reason:'initial_ingest',at});
        return {changed:true,value:{created:true,observation:record}};
      });
    },
    async reviseObservation(actor,observationId,patch,{expectedVersion,reason}={}) {
      safeId(observationId,'observation_id');
      validateReason(reason);
      ensure(Number.isSafeInteger(expectedVersion)&&expectedVersion>0,'expected_version_required');
      validateRevisionPatch(patch);
      await auth(actor,'write_observation',observationId);
      return write(async state=>{
        const hist=state.observations[observationId];
        ensure(hist,'observation_not_found');
        const old=latest(hist);
        ensure(old.version===expectedVersion,'observation_version_conflict');
        if (old.validation_status==='verified' || patch.validation_status==='verified') {
          await auth(actor,'review_observation',observationId);
        }
        const candidate=revisionInput(old,patch);
        // Every edit revokes workflow approval. Reviewed data is re-signed by a reviewer.
        if(candidate.validation_status==='verified') {
          candidate.reviewed_at=dateFrom(clock);
          candidate.reviewed_by=actor.id;
        }
        if(candidate.validation_status!=='verified') {
          candidate.reviewed_at=null;candidate.reviewed_by=null;
        }
        const safe=validateObservation(candidate,state.sources[candidate.source_id],dateFrom(clock));
        const at=timestamp(clock);
        const notes=[...old.notes];
        if(safe.note)notes.push(noteFor(actor,at,safe.note));
        delete safe.note;
        const record={...safe,version:old.version+1,created_at:old.created_at,
          updated_at:at,notes,ingest_fingerprint:old.ingest_fingerprint};
        hist.push(record);
        audit(state,{actor,kind:'observation',id:observationId,record,
          action:'observation_revised',reason,at});
        return {changed:true,value:record};
      });
    },
    async approveForInternalUse(actor,observationId,{expectedVersion,reason}={}) {
      safeId(observationId,'observation_id');
      validateReason(reason);
      ensure(Number.isSafeInteger(expectedVersion)&&expectedVersion>0,'expected_version_required');
      await auth(actor,'review_observation',observationId);
      return write(state=>{
        const hist=state.observations[observationId];
        ensure(hist,'observation_not_found');
        const old=latest(hist);
        ensure(old.version===expectedVersion,'observation_version_conflict');
        ensure(old.status!=='approved_for_internal_use' &&
          old.validation_status==='verified' &&
          old.specification_match==='exact' &&
          !old.condition_flags.some(f=>['foreign','needs_local_landed_cost',
          'unavailable','requires_review','spec_incomplete','unit_conversion_needed',
          'location_uncertain','historical'].includes(f)),
        'evidence_not_approvable');
        ensure(!INVALID_STATUSES.has(old.pricing_status),'legacy_price_not_market_evidence');
        const at=timestamp(clock),today=dateFrom(clock);
        const record={...old,status:'approved_for_internal_use',reviewed_at:today,
          reviewed_by:actor.id,version:old.version+1,updated_at:at,
          notes:[...old.notes]};
        hist.push(record);
        audit(state,{actor,kind:'observation',id:observationId,record,
          action:'internal_review_approved',reason,at});
        return {changed:true,value:record};
      });
    },
    async getObservation(actor,observationId) {
      safeId(observationId,'observation_id');await auth(actor,'read_observation',observationId);
      const state=await store.read();
      return clone(state.observations[observationId]?.at(-1)??null);
    },
    async getHistory(actor,observationId) {
      safeId(observationId,'observation_id');await auth(actor,'read_observation',observationId);
      const state=await store.read();
      return clone(state.observations[observationId]??[]);
    },
    async getSource(actor,sourceId) {
      safeId(sourceId,'source_id');await auth(actor,'read_source',sourceId);
      const state=await store.read();
      return clone(state.sources[sourceId]??null);
    },
    async searchObservations(actor,query={}) {
      allowReadQuery(query);
      await auth(actor,'search_observations','ledger');
      const state=await store.read();
      const {text,limit=100,...filters}=query;
      let records=Object.values(state.observations).map(latest);
      records=records.filter(p=>Object.entries(filters).every(([k,v])=>{
        return k==='geography'?p.geography.toLocaleLowerCase().includes(v.toLocaleLowerCase())
          :p[k]===v;
      }));
      if(text) {
        const needle=text.toLocaleLowerCase();
        records=records.filter(p=>[p.specification,p.brand,p.model,p.size,p.geography]
          .some(value=>typeof value==='string'&&value.toLocaleLowerCase().includes(needle)));
      }
      return clone(records.sort((a,b)=>a.id.localeCompare(b.id)).slice(0,limit));
    },
    async getAudit(actor,{since=0,limit=100}={}) {
      await auth(actor,'read_audit','ledger');
      ensure(Number.isSafeInteger(since)&&since>=0 &&
        Number.isSafeInteger(limit)&&limit>=1&&limit<=500,'invalid_audit_query');
      const state=await store.read();
      return clone(state.audit.filter(e=>e.seq>since).slice(0,limit));
    },
  };
}
