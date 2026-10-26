/**
 * Suhail document round-trip (browser working set only).
 * Files are kept as File objects in memory. Do not silently persist confidential data.
 * Send copies to Windows review inbox using the existing authorized office pipeline.
 */
import {fileProblem} from './file-workflow.mjs';

const SUPPORTED=new Set(['doc','docx','pdf']);
export function documentProblem(file){
  if(!file||typeof file.name!=='string')return 'INVALID_FILE';
  const problem=fileProblem(file,'inboxfile');
  if(problem)return problem;
  return SUPPORTED.has(file.name.toLowerCase().split('.').pop())?null:'UNSUPPORTED_DOCUMENT_TYPE';
}
export function documentFormat(file){
  return file.name.toLowerCase().split('.').pop();
}
export function hexOf(buffer){
  return [...new Uint8Array(buffer)].map(x=>x.toString(16).padStart(2,'0')).join('');
}
export async function documentFingerprint(file,digest=globalThis.crypto?.subtle?.digest?.bind(globalThis.crypto.subtle)){
  const problem=documentProblem(file);
  if(problem)throw new Error(problem);
  if(typeof digest!=='function')throw new Error('CRYPTO_UNAVAILABLE');
  // WebCrypto digest is buffered: warn in UI for unusually large documents.
  const data=await file.arrayBuffer();
  return hexOf(await digest('SHA-256',data));
}
export function makeRoundtripRecord(file,hash,revision,now=new Date()){
  return Object.freeze({
    version:revision, name:file.name, size:file.size, format:documentFormat(file),
    sha256:hash, time:now.toISOString()
  });
}
export function roundtripComparison(original,revision){
  if(!original||!revision)return null;
  return {
    identical:original.sha256===revision.sha256,
    formatChanged:original.format!==revision.format,
    sizeDelta:revision.size-original.size,
    // Different hashes do NOT prove correct edits or matching legal meaning.
  };
}
export function roundtripReceipt(entries,actions=[]){
  if(!Array.isArray(entries)||!entries.length)throw new Error('NO_DOCUMENT');
  const safeActions=actions.map(a=>({
    version:a.version, operation:a.operation, jobId:a.jobId??null, at:a.at
  }));
  return {
    schema:'suhail.document-roundtrip.v1',
    warning:'Metadata receipt only; not proof of print or authenticity. Verify the actual file and Windows result.',
    versions:entries.map(e=>({...e.record})),actions:safeActions
  };
}
