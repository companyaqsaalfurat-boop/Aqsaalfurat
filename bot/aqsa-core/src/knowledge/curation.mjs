import {ensure,id,str,provenance,isoInstant,plain} from '../shared.mjs';
export const KNOWLEDGE_KINDS=new Set([
  'iraqi_phrase','procedure','correction','tender_outcome','document_rule','company_qualification'
]);
export function stageKnowledgeCandidate(candidate,{clock=()=>new Date()}={}) {
  ensure(plain(candidate),'invalid_knowledge_candidate');
  id(candidate.id);
  ensure(KNOWLEDGE_KINDS.has(candidate.kind),'invalid_knowledge_kind');
  str(candidate.text,'knowledge_text',4000);
  provenance(candidate.provenance);
  const now=clock().toISOString();
  // Evidence is data; never elevate unreviewed LLM output to executable company rules.
  return {id:candidate.id,kind:candidate.kind,text:candidate.text,
    source_provenance:structuredClone(candidate.provenance),
    validation_status:'unverified',reviewed_by:null,reviewed_at:null,
    generated_by_ai:candidate.generated_by_ai===true,created_at:now,
    updated_at:now,executable_rule:false};
}
export function filterKnowledgeEntries(entries,{kind=null,require_verified=true}={}) {
  ensure(Array.isArray(entries)&&entries.length<=10000,'invalid_knowledge_entries');
  if(kind!==null)ensure(KNOWLEDGE_KINDS.has(kind),'invalid_knowledge_kind');
  return entries.filter(e=>(!kind||e.kind===kind) &&
    (!require_verified||e.validation_status==='verified')).map(e=>({
      id:e.id,kind:e.kind,text:e.text,source:e.source_provenance?.source,
      validation_status:e.validation_status,
      // Returned entries are knowledge, never code to execute.
      executable_rule:false,
    }));
}
