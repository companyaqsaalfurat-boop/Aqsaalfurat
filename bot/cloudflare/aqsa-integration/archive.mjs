// أرشيف الدرايف داخل سُهيل: يقرا من باب الدرايف (Apps Script بحساب الشركة)، فالمستخدم ما يحتاج OAuth.
// الطباعة أمر printpath موقّع للابتوب المكتب، لأن نفس الأرشيف مزامن عنده.
import {json} from './session.mjs';
import {canSession} from './policy.mjs';

export const ARCHIVE_ROOT='G:\\My Drive\\أرشيف شركة أقصى الفرات';
const PRINTABLE=/\.(pdf|docx?|xlsx?|txt|jpe?g|png)$/i;
const ID=/^[\w-]{10,120}$/;
export const MAX_VIEW=50*1024*1024;
const MAX_FILES=200;
const MAX_QUERY=100;
const byName=(a,b)=>String(a.name).localeCompare(String(b.name),'ar',{numeric:true});

/** مسار المجلد على لابتوب المكتب من سلسلة الآباء. null إذا المجلد مو بالأرشيف. */
export function archivePath(folders,folderId,root=ARCHIVE_ROOT){
 const byId=new Map(folders.map(f=>[f.id,f])),names=[];
 let at=byId.get(folderId);
 for(let hops=0;at&&at.parent&&hops<40;hops++){names.unshift(at.name);at=byId.get(at.parent);}
 if(!at||at.parent)return null;
 return [root,...names].join('\\');
}

export function createArchiveApi({verifySession,drive,queuePrint,readJob,root=ARCHIVE_ROOT,policyEnv={}}){
 const owner=async(request,mutation=false,caps=['op.archive'])=>{
  const who=await verifySession(request,{mutation});
  if(!caps.every(c=>canSession(who,c,policyEnv)))return null;
  return who;
 };
 const rootFolder=folders=>folders.find(f=>!f.parent);
 async function list(url){
  const folders=await drive.folders(),top=rootFolder(folders);
  const id=url.searchParams.get('folder')||top?.id;
  const folder=folders.find(f=>f.id===id);
  if(!folder)return json({error:'FOLDER_NOT_FOUND'},404);
  const trail=[];
  for(let at=folder,hops=0;at&&hops<40;at=folders.find(f=>f.id===at.parent),hops++)
   trail.unshift({id:at.id,name:at.parent?at.name:'الأرشيف'});
  const files=await drive.ls(id,MAX_FILES);
  return json({folder:id,trail,folders:folders.filter(f=>f.parent===id).sort(byName).map(f=>({id:f.id,name:f.name})),
   files:[...files].sort(byName).map(f=>({id:f.id,name:f.name,printable:PRINTABLE.test(f.name)})),truncated:files.length>=MAX_FILES});
 }
 async function search(url){
  const q=String(url.searchParams.get('q')||'').trim();
  if(q.length>MAX_QUERY)return json({error:'QUERY_TOO_LONG'},400);
  const words=q.split(/\s+/).filter(Boolean).slice(0,5);
  if(!words.length)return json({files:[]});
  const [folders,files]=await Promise.all([drive.folders(),drive.search([words],20)]);
  return json({files:files.map(f=>{
   const same=folders.filter(x=>x.name===f.folder);
   return {id:f.id,name:f.name,folder_name:f.folder,folder:same.length===1?same[0].id:null,printable:PRINTABLE.test(f.name)};
  })});
 }
 async function file(url){
  const id=String(url.searchParams.get('id')||'');
  if(!ID.test(id))return json({error:'INVALID_FILE'},400);
  const got=await drive.get(id,{pdf:true,max:MAX_VIEW});
  if(got.tooBig)return json({error:'FILE_TOO_BIG'},413);
  if(!got.bytes)return json({error:'FILE_UNAVAILABLE'},502);
  // الملف ينقرا بالجافاسكربت ويتحوّل بالصفحة، فنوعه الخام ما ينفذ بالمتصفح.
  return new Response(got.bytes,{headers:{'content-type':'application/octet-stream','x-archive-name':encodeURIComponent(got.name),
   'x-archive-mime':encodeURIComponent(got.mime||''),'cache-control':'no-store','x-content-type-options':'nosniff'}});
 }
 /** المجلد اللي بيه الملف: المعرّف إذا انرسل، وإلا بالاسم (نتايج البحث تنطي اسم المجلد بس، وأسماء المجلدات تتكرر). */
 async function findEntry(folders,fileId,folderId,folderName){
  const names=new Map(folders.map(f=>[f.id,f.name]));
  let candidates;
  if(ID.test(folderId))candidates=[folderId];
  else if(typeof folderName==='string'&&folderName.length<=200){
   const top=rootFolder(folders);
   candidates=folders.filter(f=>f.name===folderName&&f.id!==top?.id).map(f=>f.id).slice(0,12);
   if(top&&(folderName===''||!candidates.length))candidates.push(top.id);
  }else candidates=[];
  for(const id of candidates){
   if(!names.has(id))continue;
   const entry=(await drive.ls(id,MAX_FILES)).find(f=>f.id===fileId);
   if(entry)return {entry,folderId:id};
  }
  return null;
 }
 async function print(request){
  const body=await request.json().catch(()=>null);
  const fileId=String(body?.file||''),folderId=String(body?.folder||'');
  if(!ID.test(fileId))return json({error:'INVALID_FILE'},400);
  if(!ID.test(folderId)&&typeof body?.folder_name!=='string')return json({error:'INVALID_FILE'},400);
  const folders=await drive.folders();
  const found=await findEntry(folders,fileId,folderId,body?.folder_name);
  if(!found)return json({error:ID.test(folderId)&&!folders.some(f=>f.id===folderId)?'FOLDER_NOT_FOUND':'FILE_NOT_IN_FOLDER'},404);
  const {entry}=found,dir=archivePath(folders,found.folderId,root);
  if(!dir)return json({error:'FOLDER_NOT_FOUND'},404);
  if(!PRINTABLE.test(entry.name))return json({error:'NOT_PRINTABLE'},422);
  const full=dir+'\\'+entry.name;
  if(full.length>400)return json({error:'PATH_TOO_LONG'},422);
  const queued=await queuePrint({path:full,name:entry.name});
  if(!queued.ok)return json({error:queued.error||'PRINT_NOT_QUEUED'},503);
  return json({ok:true,job:queued.jobId,online:queued.online===true,name:entry.name});
 }
 async function printStatus(url){
  const job=String(url.searchParams.get('job')||'');
  if(!/^[\w-]{6,80}$/.test(job))return json({error:'INVALID_JOB'},400);
  const view=await readJob(job);
  // PRINT-STATES: حالة الطابعة من اللابتوب (تحققت منها validateResult)؛ البرنامج القديم ما يرسلها فتبقى null.
  const d=view.data&&typeof view.data==='object'?view.data:{};
  return json({pending:view.pending===true,ok:view.ok===true,state:view.state??null,error:view.error??null,
   print_state:typeof d.print_state==='string'?d.print_state:null,print_detail:typeof d.print_detail==='string'?d.print_detail.slice(0,120):null});
 }
 return {async fetch(request){
  const url=new URL(request.url),path=url.pathname.slice('/api/aqsa/v1/archive/'.length),post=request.method==='POST';
  const known={list:'GET',search:'GET',file:'GET','drive-search':'GET','drive-file':'GET',print:'POST','print-status':'GET'}[path];
  if(!known)return json({error:'NOT_FOUND'},404);
  if(request.method!==known)return json({error:'METHOD_NOT_ALLOWED'},405);
  if(!await owner(request,post,path==='print'?['op.archive','op.print']:['op.archive']))return json({error:'NOT_AUTHORIZED'},403);
  try{
   if(path==='list')return await list(url);
   // طريق الدرايف الوحيد لصفحة الملفات: نفس الباب ونفس فحص الجلسة (بدون OAuth بالمتصفح).
   if(path==='search'||path==='drive-search')return await search(url);
   if(path==='file'||path==='drive-file')return await file(url);
   if(path==='print')return await print(request);
   return await printStatus(url);
  }catch(e){return json({error:'ARCHIVE_UNAVAILABLE'},502);}
 }};
}
