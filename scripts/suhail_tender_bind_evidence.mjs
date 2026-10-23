#!/usr/bin/env node
/**
 * Stage 2 offline binder. ALWAYS rehashes source files from input's directory
 * before trusting any client-supplied manifest and Stage 1 review JSON.
 */
import {readFile, realpath, stat, open, mkdir} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {reconcileTenderEvidence} from '../bot/aqsa-core/src/tenders/source-evidence.mjs';
import {compileTenderReview} from '../bot/aqsa-core/src/tenders/compiler.mjs';

const MAX_JSON=3*1024*1024;
async function readJson(file) {
  const st=await stat(file);
  if(!st.isFile() || st.size>MAX_JSON)throw new Error('invalid_json_size');
  return JSON.parse(await readFile(file,'utf8'));
}
function args() {
  const a=process.argv.slice(2), opts={};
  if(a.length!==8)throw new Error('usage: --input INPUT --review STAGE1 --evidence MANIFEST --output OUTPUT');
  for(let i=0;i<a.length;i+=2){
    if(!['--input','--review','--evidence','--output'].includes(a[i]) ||
       Object.hasOwn(opts,a[i]))throw new Error('invalid_arg');
    opts[a[i]]=a[i+1];
  }
  if(Object.keys(opts).length!==4)throw new Error('missing_arg');
  return opts;
}
async function digest(file) {
  const h=createHash('sha256');
  for await(const chunk of createReadStream(file)) h.update(chunk);
  return h.digest('hex');
}
async function verifyLocal(inputPath,payload,review,evidence) {
  if(!Array.isArray(payload.source_files) || payload.source_files.length>20)
    throw new Error('invalid_source_file_list');
  if(review.tender_id!==payload.tender?.id || review.company_id!==payload.company?.id)
    throw new Error('review_tender_company_mismatch');
  if(!Array.isArray(review.verified_file_digests) || !Array.isArray(evidence.documents))
    throw new Error('missing_document_proofs');
  const root=path.dirname(inputPath), seen=new Set(), verified=[];
  for(const source of payload.source_files) {
    if(!source || typeof source.ref!=='string' || !/^[a-zA-Z0-9][\w.:-]{0,119}$/.test(source.ref) ||
       typeof source.path!=='string' || !source.path || path.isAbsolute(source.path) ||
       source.path.includes('\\') || source.path.split('/').some(part=>!part || part==='.' || part==='..') ||
       seen.has(source.ref)) throw new Error('invalid_input_source');
    seen.add(source.ref);
    const file=await realpath(path.join(root,source.path));
    if(!file.startsWith(root+path.sep))throw new Error('source_escape');
    const s=await stat(file);
    if(!s.isFile() || s.size<=0 || s.size>25*1024*1024)throw new Error('invalid_source_size');
    const hash=await digest(file);
    const matchReview=review.verified_file_digests.filter(x=>x.ref===source.ref);
    const matchEvidence=evidence.documents.filter(x=>x.ref===source.ref);
    verified.push({ref:source.ref,sha256:hash,bytes:s.size,integrity_checked:true});
    if(matchReview.length!==1 || matchEvidence.length!==1 ||
       matchReview[0].sha256!==hash || matchReview[0].bytes!==s.size ||
       matchEvidence[0].sha256!==hash || matchEvidence[0].bytes!==s.size ||
       (source.expected_sha256 && source.expected_sha256.toLowerCase()!==hash))
      throw new Error('file_proof_mismatch:'+source.ref);
  }
  if(seen.size!==review.verified_file_digests.length ||
     seen.size!==evidence.documents.length)throw new Error('missing_or_extra_source_file');
  // Prevent a modified Stage 1 review JSON from silently changing quantities,
  // prices, missing requirements, or company scope between the two stages.
  const recomputed=compileTenderReview({
    tender:payload.tender, company:payload.company, prices:payload.prices??[],
    costInputs:payload.cost_inputs??{}, asOf:payload.as_of,
    verifiedDocuments:verified,
  });
  if(JSON.stringify(recomputed)!==JSON.stringify(review))
    throw new Error('stage1_review_changed_since_compilation');
}
async function main() {
  const opts=args();
  const input=await realpath(opts['--input']);
  const out=path.resolve(opts['--output']);
  if([input,path.resolve(opts['--review']),path.resolve(opts['--evidence'])].includes(out))
    throw new Error('output_overwrites_source');
  const [payload,review,evidence]=await Promise.all([
    readJson(input),readJson(opts['--review']),readJson(opts['--evidence'])]);
  await verifyLocal(input,payload,review,evidence);
  const result=reconcileTenderEvidence({review,evidence});
  await mkdir(path.dirname(out),{recursive:true});
  const h=await open(out,'wx',0o600);
  try {await h.writeFile(JSON.stringify(result,null,2)+'\n');}
  finally {await h.close();}
  console.log(JSON.stringify({status:'draft_needs_human_review',
    matched:result.source_reconciliation.matched_rows,
    total:result.source_reconciliation.total_rows, paid_model_tokens:0}));
}
main().catch(err=>{console.error('Tender evidence binding refused:',err.message);process.exitCode=1;});
