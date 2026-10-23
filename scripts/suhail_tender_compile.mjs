#!/usr/bin/env node
/**
 * Standalone offline tender review. NO external APIs, printing or real file builds.
 * Input is a normalized trusted-company record bundle (see synthetic example).
 * The attachment paths are checked for confinement and hashed, not parsed.
 */
import {readFile, realpath, stat, open, mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {compileTenderReview} from '../bot/aqsa-core/src/tenders/compiler.mjs';

const MAX_INPUT_BYTES=2*1024*1024, MAX_SOURCE_BYTES=25*1024*1024;

async function verifiedAttachments(sourceFiles,root) {
  if (!Array.isArray(sourceFiles) || sourceFiles.length>100)
    throw new Error('invalid_source_files');
  const results=[], names=new Set();
  for(const source of sourceFiles) {
    if(!source || typeof source!=='object' || Array.isArray(source) ||
       typeof source.ref!=='string' || !/^[\w.:-]{1,120}$/.test(source.ref) ||
       typeof source.path!=='string' || source.path.length>255 ||
       path.isAbsolute(source.path) || source.path.includes('\\') ||
       source.path.split('/').some(x=>x==='..'||x==='.'||!x) ||
       names.has(source.ref)) throw new Error('invalid_source_ref_or_path');
    names.add(source.ref);
    const pathOnDisk=await realpath(path.join(root,source.path));
    if(!pathOnDisk.startsWith(root+path.sep)) throw new Error('source_outside_input_directory');
    const info=await stat(pathOnDisk);
    if(!info.isFile() || info.size<1 || info.size>MAX_SOURCE_BYTES)
      throw new Error('invalid_source_size');
    const handle=await open(pathOnDisk,'r');
    const hasher=createHash('sha256');
    try {
      for await (const chunk of handle.createReadStream({autoClose:false})) hasher.update(chunk);
    } finally {await handle.close();}
    const sha256=hasher.digest('hex');
    if(source.expected_sha256 && source.expected_sha256.toLowerCase()!==sha256)
      throw new Error('document_digest_mismatch:'+source.ref);
    results.push({ref:source.ref,sha256,bytes:info.size,integrity_checked:true});
  }
  return results;
}

async function main() {
  const args=process.argv.slice(2);
  if(args.length!==4 || args[0]!=='--input' || args[2]!=='--output')
    throw new Error('usage: node scripts/suhail_tender_compile.mjs --input INPUT.json --output REVIEW.json');
  const inputPath=await realpath(args[1]),out=path.resolve(args[3]);
  if(inputPath===out) throw new Error('cannot_overwrite_input');
  const st=await stat(inputPath);
  if(!st.isFile() || st.size>MAX_INPUT_BYTES) throw new Error('invalid_input_size');
  const payload=JSON.parse(await readFile(inputPath,'utf8'));
  if(!payload || typeof payload!=='object' || Array.isArray(payload))
    throw new Error('invalid_payload');
  const root=path.dirname(inputPath);
  const sourceFiles=await verifiedAttachments(payload.source_files??[],root);
  // The caller cannot assert a digest has been verified. ONLY local hashing does.
  const result=compileTenderReview({
    tender:payload.tender,company:payload.company,prices:payload.prices??[],
    costInputs:payload.cost_inputs??{},asOf:payload.as_of,verifiedDocuments:sourceFiles
  });
  await mkdir(path.dirname(out),{recursive:true});
  const handle=await open(out,'wx',0o600); // no accidental overwrite of prior reviews
  try {await handle.writeFile(JSON.stringify(result,null,2)+'\n','utf8');}
  finally {await handle.close();}
  console.log('Saved offline, unnumbered review:',out);
}
main().catch(error=>{console.error('Tender compiler refused:',error.message); process.exitCode=1;});
