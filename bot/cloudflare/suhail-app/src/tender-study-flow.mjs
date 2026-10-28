/** A study requires a confirmed, fingerprinted inbox receipt; it grants no build authority. */
export function studyReference(name,receipt){
 if(typeof name!=='string'||!name.toLowerCase().endsWith('.pdf')||receipt?.saved!==true||receipt.printed!==false||
    !/^[a-f0-9]{32}$/.test(receipt.file_ref||'')||!/^[a-f0-9]{64}$/.test(receipt.sha256||''))return null;
 return {file_ref:receipt.file_ref,sha256:receipt.sha256};
}
export async function queueStudy(receipt,api){
 const ref=studyReference('inbox.pdf',receipt);
 if(!ref)throw Error('STUDY_RECEIPT_REQUIRED');
 const result=await api('/office/pc',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({op:'tender_study',args:ref})});
 if(result?.ok!==true||typeof result.id!=='string')throw Error('STUDY_JOB_NOT_CONFIRMED');
 return result;
}
