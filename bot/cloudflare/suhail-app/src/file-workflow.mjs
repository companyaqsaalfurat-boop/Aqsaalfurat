/** Office file transfer. Never print without a distinct affirmative user action. */
export const MAX_FILE_BYTES=150*1024*1024;
export const CHUNK_BYTES=16*1024*1024;
const EXTENSIONS={
  inboxfile:new Set(['pdf','doc','docx','xls','xlsx','txt','jpg','jpeg','png','zip']),
  printfile:new Set(['pdf','doc','docx','xls','xlsx','txt','jpg','jpeg','png'])
};
export function fileProblem(file,mode){
 if(!EXTENSIONS[mode])return 'INVALID_TRANSFER_MODE';
 if(!file||typeof file.name!=='string'||typeof file.size!=='number')return 'INVALID_FILE';
 if(file.size<=0)return 'EMPTY_FILE';
 if(file.size>MAX_FILE_BYTES)return 'FILE_EXCEEDS_150MB';
 if(file.name.length>160||/[\\/\u0000-\u001f\u007f]/.test(file.name))return 'UNSAFE_FILENAME';
 const ext=file.name.toLowerCase().split('.').pop();
 if(!EXTENSIONS[mode].has(ext))return 'UNSUPPORTED_FILE_TYPE';
 return null;
}
export const partCount=size=>Math.ceil(size/CHUNK_BYTES);
export function transferId(bytes){
 const rand=bytes??globalThis.crypto.getRandomValues(new Uint8Array(12));
 return 'f'+Array.from(rand,n=>n.toString(16).padStart(2,'0')).join('');
}
/** api must attach X-Office-Pin per request; never save that credential on disk. */
export async function sendOfficeFile(file,mode,api,{onProgress=()=>{}}={}){
 const problem=fileProblem(file,mode);
 if(problem)throw new Error(problem);
 const id=transferId(),parts=partCount(file.size);
 for(let n=0;n<parts;n++){
  const chunk=file.slice(n*CHUNK_BYTES,Math.min(file.size,(n+1)*CHUNK_BYTES));
  let sent=false;
  for(let attempt=0;attempt<3&&!sent;attempt++){
   try{
    await api(`/office/part?id=${encodeURIComponent(id)}&n=${n}`,{
      method:'POST',headers:{'Content-Type':'application/octet-stream'},body:chunk
    });
    sent=true;
   }catch(e){
    if(e.status===401||e.status===403||e.status===413||e.status===429||attempt===2)throw e;
    await new Promise(resolve=>setTimeout(resolve,350*(attempt+1)));
   }
  }
  onProgress(Math.round(((n+1)/parts)*95));
 }
 // Do not retry commit automatically: a second commit might enqueue a second print.
 const result=await api('/office/commit',{
  method:'POST',headers:{'Content-Type':'application/json'},
  body:JSON.stringify({id,parts,size:file.size,name:file.name,cmd:mode})
 });
 onProgress(100);
 return {id,jobId:result.id??null,awaitingApproval:!!result.awaiting_approval,
    accepted:result.ok===true};
}
