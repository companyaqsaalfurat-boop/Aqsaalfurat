// R17: immutable, local-only DOCX review history.
// No AI, network calls, approval, printer or Cloudflare access.
import fs from 'node:fs';
import path from 'node:path';
import {mkdir,readFile,writeFile,rename,lstat,readdir,rm,mkdtemp} from 'node:fs/promises';
import os from 'node:os';
import {randomUUID,createHash} from 'node:crypto';
import {execFile} from 'node:child_process';

const UUID=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const HEX=/^[0-9a-f]{64}$/;
const MAX_BYTES=8*1024*1024;
const MAX_DOCS=20,MAX_VERSIONS=7;
const SHA=b=>createHash('sha256').update(b).digest('hex');
const fail=(name,status=400)=>Object.assign(new Error(name),{status});
const noControls=s=>typeof s==='string'&&!/[\x00-\x1f\x7f<>:"|?*\/\\]/.test(s)&&s.length>=5&&s.length<=140&&!s.startsWith('.')&&!s.endsWith('.')&&!s.endsWith(' ');
const strict=(obj,keys)=>obj&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).sort().join(',')===keys.slice().sort().join(',');
async function exec(python,args,repo,timeout=18000){
 return await new Promise((ok,bad)=>execFile(python,args,{cwd:repo,timeout,maxBuffer:8192,windowsHide:true},
  (e,stdout,stderr)=>e?bad(fail('DOCUMENT_VALIDATION_FAILED',422)):ok(stdout)));
}
function from64(s){
 if(typeof s!=='string'||s.length<16||s.length>Math.ceil(MAX_BYTES/3)*4+4||
 !/^[A-Za-z0-9+/]+={0,2}$/.test(s)||s.length%4!==0)throw fail('VAULT_BAD_UPLOAD',422);
 const bytes=Buffer.from(s,'base64');
 if(bytes.length<100||bytes.length>MAX_BYTES||bytes.toString('base64')!==s)throw fail('VAULT_BAD_UPLOAD',422);
 return bytes;
}
function publicItem(manifest){
 return {id:manifest.id,name:manifest.name,source:manifest.source,created:manifest.created,
  versions:manifest.versions.map(v=>({number:v.number,sha256:v.sha256,bytes:v.bytes,
   created:v.created,preview_available:!!v.preview})),
  current:manifest.versions.at(-1)?.number??0,review_only:true,approved:false,printed:false,submitted:false,ai_calls:0};
}
export class DocumentVault{
 constructor({python,repo}){this.python=python;this.repo=repo;this.folder=null;this.busy=new Set();}
 async init(base){
  this.folder=path.join(base,'office-document-vault-r17');
  await mkdir(this.folder,{recursive:true,mode:0o700});
  const st=await lstat(this.folder);
  if(!st.isDirectory()||st.isSymbolicLink())throw fail('VAULT_UNSAFE_FOLDER',409);
 }
 location(id){if(!UUID.test(id))throw fail('VAULT_NOT_FOUND',404);return path.join(this.folder,id.toLowerCase());}
 async manifest(id){
  const folder=this.location(id);let info,raw;
  try{
   info=await lstat(folder);
   if(!info.isDirectory()||info.isSymbolicLink())throw Error('UNSAFE');
   const meta=path.join(folder,'manifest.json');
   const st=await lstat(meta);
   if(!st.isFile()||st.isSymbolicLink()||st.size>12000)throw Error('UNSAFE');
   raw=JSON.parse(await readFile(meta,'utf8'));
  }catch{throw fail('VAULT_NOT_FOUND_OR_CORRUPT',409);}
  if(raw?.schema!=='suhail_document_vault_v1'||raw.id!==id.toLowerCase()||
   !noControls(raw.name)||!['upload','command','formatted'].includes(raw.source)||
   !Array.isArray(raw.versions)||raw.versions.length<1||raw.versions.length>MAX_VERSIONS)
   throw fail('VAULT_CORRUPT',409);
  for(let i=0;i<raw.versions.length;i++){
   const v=raw.versions[i];
   if(v.number!==i||!HEX.test(v.sha256)||!Number.isSafeInteger(v.bytes)||
      v.bytes<100||v.bytes>MAX_BYTES||!Number.isFinite(v.created)||
      (v.request_id!==null&&v.request_id!==undefined&&!UUID.test(v.request_id))||
      (v.request_id&&!HEX.test(v.request_sha256))||
      (v.preview!==undefined&&v.preview!==null&&
        (!HEX.test(v.preview.sha256)||!Number.isSafeInteger(v.preview.bytes)||v.preview.bytes<100||v.preview.bytes>MAX_BYTES*2)))
    throw fail('VAULT_CORRUPT',409);
  }
  return raw;
 }
 async all(){
  const names=await readdir(this.folder);const items=[];
  for(const id of names){
   if(!UUID.test(id))continue;
   try{items.push(publicItem(await this.manifest(id)));}
   catch{items.push({id,damaged:true,review_only:true});}
  }
  return {items:items.sort((a,b)=>(b.created||0)-(a.created||0)),scope:'local_only',printer_connected:false};
 }
 async get(id){return publicItem(await this.manifest(id));}
 async validated(bytes){
  const work=await mkdtemp(path.join(os.tmpdir(),'suhail-docx-preflight-'));
  try{
   const file=path.join(work,'input.docx');await writeFile(file,bytes,{flag:'wx',mode:0o600});
   await exec(this.python,[path.join(this.repo,'scripts/suhail_docx_validate.py'),file],this.repo);
  }finally{await rm(work,{recursive:true,force:true});}
 }
 async create(body,{commandWord}={}){
  if(!strict(body,['name','base64','source'])&&!strict(body,['command_id']))
   throw fail('VAULT_BAD_REQUEST',422);
  let bytes,name,source;
  if(body.command_id){
   if(!UUID.test(body.command_id)||typeof commandWord!=='function')throw fail('VAULT_BAD_REQUEST',422);
   bytes=await commandWord(body.command_id);
   name='LETTER_DRAFT_REVIEW_ONLY.docx';source='command';
  }else{
   if(!noControls(body.name)||!body.name.toLowerCase().endsWith('.docx')||
     !['upload','formatted'].includes(body.source))throw fail('VAULT_BAD_REQUEST',422);
   bytes=from64(body.base64);name=body.name;source=body.source;
  }
  const folderNames=(await readdir(this.folder)).filter(x=>UUID.test(x));
  if(folderNames.length>=MAX_DOCS)throw fail('VAULT_DOCUMENT_LIMIT',429);
  await this.validated(bytes);
  const id=randomUUID(),folder=this.location(id),created=Date.now();
  const item={schema:'suhail_document_vault_v1',id,name,source,created,
    versions:[{number:0,sha256:SHA(bytes),bytes:bytes.length,created,request_id:null,preview:null}]};
  await mkdir(folder,{mode:0o700});
  try{
   await writeFile(path.join(folder,'v0.docx'),bytes,{mode:0o600,flag:'wx'});
   await this.persist(folder,item);
  }catch(e){await rm(folder,{recursive:true,force:true});throw e;}
  return publicItem(item);
 }
 async persist(folder,manifest){
  const tmp=path.join(folder,`.manifest-${randomUUID()}.tmp`);
  try{
   await writeFile(tmp,JSON.stringify(manifest)+'\n',{flag:'wx',mode:0o600});
   await rename(tmp,path.join(folder,'manifest.json'));
  }finally{await rm(tmp,{force:true});}
 }
 async word(id,number){
  const item=await this.manifest(id);
  const v=item.versions[number];
  if(!Number.isSafeInteger(number)||!v)throw fail('VAULT_VERSION_NOT_FOUND',404);
  const file=path.join(this.location(id),`v${number}.docx`);
  let bytes;
  try{
   const st=await lstat(file);
   if(!st.isFile()||st.isSymbolicLink()||st.size!==v.bytes)throw Error('CHANGED');
   bytes=await readFile(file);
  }catch{throw fail('VAULT_ARTIFACT_CHANGED',409);}
  if(SHA(bytes)!==v.sha256)throw fail('VAULT_ARTIFACT_CHANGED',409);
  return {bytes,item,version:v};
 }
 async revision(id,body){
  if(!strict(body,['name','base64','expected_sha256','request_id']))throw fail('VAULT_BAD_REQUEST',422);
  if(!noControls(body.name)||!body.name.toLowerCase().endsWith('.docx')||
    !HEX.test(body.expected_sha256)||!UUID.test(body.request_id))throw fail('VAULT_BAD_REQUEST',422);
  const bytes=from64(body.base64),folder=this.location(id);
  if(this.busy.has(id))throw fail('VAULT_BUSY',429);
  this.busy.add(id);
  try{
   const item=await this.manifest(id);
   const requestDigest=SHA(Buffer.from(JSON.stringify({
    name:body.name,expected_sha256:body.expected_sha256,sha256:SHA(bytes)})));
   const repeated=item.versions.find(v=>v.request_id===body.request_id);
   if(repeated){
    if(repeated.request_sha256!==requestDigest)throw fail('VAULT_REQUEST_CONFLICT',409);
    return {...publicItem(item),replayed:true};
   }
   if(item.versions.length>=MAX_VERSIONS)throw fail('VAULT_VERSION_LIMIT',429);
   const latest=item.versions.at(-1);
   if(latest.sha256!==body.expected_sha256)throw fail('VAULT_OUTDATED_REVISION',409);
   await this.word(id,latest.number); // refuse if the existing original was modified on disk.
   if(latest.sha256===SHA(bytes))throw fail('VAULT_UNCHANGED_REVISION',409);
   await this.validated(bytes);
   const next=item.versions.length;
   const file=path.join(folder,`v${next}.docx`);
   await writeFile(file,bytes,{flag:'wx',mode:0o600});
   item.versions.push({number:next,sha256:SHA(bytes),bytes:bytes.length,created:Date.now(),request_id:body.request_id,request_sha256:requestDigest,preview:null});
   await this.persist(folder,item);
   return {...publicItem(item),replayed:false};
  }finally{this.busy.delete(id);}
 }
 async preview(id,number){
  const {bytes,item,version}=await this.word(id,number);
  if(version.preview){
   const file=path.join(this.location(id),`v${number}.pdf`);
   try{
    const st=await lstat(file);
    if(!st.isFile()||st.isSymbolicLink()||st.size!==version.preview.bytes)throw Error('BAD');
    const pdf=await readFile(file);
    if(SHA(pdf)!==version.preview.sha256)throw Error('BAD');
    return {bytes:pdf,pages:version.preview.pages};
   }catch{throw fail('VAULT_PREVIEW_CHANGED',409);}
  }
  if(this.busy.has(id))throw fail('VAULT_BUSY',429);
  this.busy.add(id);
  let work;
  try{
   work=await mkdtemp(path.join(os.tmpdir(),'suhail-docx-preview-'));
   const input=path.join(work,'review.docx');
   await writeFile(input,bytes,{flag:'wx',mode:0o600});
   let raw;
   try{raw=await exec(this.python,[path.join(this.repo,'scripts/suhail_docx_preview.py'),input,work],this.repo,50000);}
   catch{throw fail('VAULT_PDF_PREVIEW_UNAVAILABLE',503);}
   let summary;
   try{summary=JSON.parse(raw.trim());}catch{throw fail('VAULT_PDF_PREVIEW_UNAVAILABLE',503);}
   if(summary?.success!==true||!Number.isInteger(summary.pages)||summary.pages<1||summary.pages>150)
    throw fail('VAULT_PDF_PREVIEW_UNAVAILABLE',503);
   const pdf=await readFile(path.join(work,'review.pdf'));
   if(pdf.length>MAX_BYTES*2||!pdf.subarray(0,5).equals(Buffer.from('%PDF-')))throw fail('VAULT_PDF_PREVIEW_UNAVAILABLE',503);
   // Recheck original + newest metadata immediately before creating preview.
   await this.word(id,number);
   const current=await this.manifest(id);
   if(current.versions[number].sha256!==version.sha256)throw fail('VAULT_ARTIFACT_CHANGED',409);
   const output=path.join(this.location(id),`v${number}.pdf`);
   await writeFile(output,pdf,{flag:'wx',mode:0o600});
   current.versions[number].preview={sha256:SHA(pdf),bytes:pdf.length,pages:summary.pages};
   await this.persist(this.location(id),current);
   return {bytes:pdf,pages:summary.pages};
  }finally{this.busy.delete(id);if(work)await rm(work,{recursive:true,force:true});}
 }
}
