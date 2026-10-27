/** Bounded upload-envelope checks only. Every accepted file MUST still pass the
 * local Python validation gate before parsing, editing, rendering or extraction.
 * Deflated XML, PDF streams and document semantics are not sanitized here. */
import {ApiError} from '../aqsa-executor/validation.mjs';
const MAX=8*1024*1024,MAX_JSON=3*1024*1024,MAX_MEMBER=16*1024*1024,MAX_EXPANDED=32*1024*1024;
const bad=()=>{throw new ApiError('INVALID_REVIEW_FILE',422)};
const tooLarge=()=>{throw new ApiError('REVIEW_FILE_TOO_LARGE',413)};
const decode=bytes=>new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);
function crc32(bytes){let n=0xffffffff;for(const b of bytes){n^=b;for(let i=0;i<8;i++)n=(n>>>1)^((n&1)?0xedb88320:0)}return (n^0xffffffff)>>>0}
function memberName(bytes){
 const name=decode(bytes);
 if(!name||name.length>240||/[^A-Za-z0-9_./\[\]-]/.test(name)||name.startsWith('/')||name.includes('\\'))bad();
 const segments=name.replace(/\/$/,'').split('/');
 if(segments.some(s=>!s||s==='.'||s==='..'||/[. ]$/.test(s)||/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(s)))bad();
 if(/[\[\]]/.test(name)&&name!=='[Content_Types].xml')bad();
 if(/(?:^|\/)(?:activex|embeddings|customui)(?:\/|$)|vbaproject|(?:^|\/)vba(?:\/|\.)|\.(?:exe|dll|com|js|vbs|ps1|bat|cmd|hta|html?|mht)$/i.test(name))bad();
 return name;
}
function xmlRisk(bytes,name){
 const text=decode(bytes);
 if(text.includes('\0')||/<!\s*(?:DOCTYPE|ENTITY)|macroEnabled|vbaProject|activeX|oleObject/i.test(text))bad();
 if(name.toLowerCase().endsWith('.rels')&&(/TargetMode\s*=|&#|\bTarget\s*=\s*["']\s*(?:[A-Za-z][A-Za-z0-9+.-]*:|[\/\\]{2})/i.test(text)))bad();
}
function checkZip(bytes,kind){
 const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),n=bytes.length;
 const u16=p=>{if(p<0||p+2>n)bad();return v.getUint16(p,true)};
 const u32=p=>{if(p<0||p+4>n)bad();return v.getUint32(p,true)};
 if(n<22||u32(0)!==0x04034b50)bad();
 let end=-1;
 for(let p=n-22;p>=Math.max(0,n-65557);p--)if(u32(p)===0x06054b50&&p+22+u16(p+20)===n){end=p;break}
 if(end<0||u16(end+4)!==0||u16(end+6)!==0)bad();
 const count=u16(end+10),cdSize=u32(end+12),cdOffset=u32(end+16);
 if(count===0||count>256||u16(end+8)!==count||cdOffset===0xffffffff||cdSize===0xffffffff||cdOffset+cdSize!==end)bad();
 const extra=(start,length)=>{
  const stop=start+length;if(stop>n)bad();
  for(let p=start;p<stop;){if(p+4>stop)bad();const tag=u16(p),len=u16(p+2);if(tag===1||p+4+len>stop)bad();p+=4+len}
 };
 const names=new Set(),exactNames=new Set(),files=new Set(),ranges=[];
 const required=['[Content_Types].xml','_rels/.rels',kind==='docx'?'word/document.xml':'xl/workbook.xml'];
 let p=cdOffset,total=0;
 for(let i=0;i<count;i++){
  if(p+46>end||u32(p)!==0x02014b50)bad();
  const flags=u16(p+8),method=u16(p+10),crc=u32(p+16),packed=u32(p+20),expanded=u32(p+24);
  const nameLen=u16(p+28),extraLen=u16(p+30),commentLen=u16(p+32),disk=u16(p+34),attrs=u32(p+38),offset=u32(p+42);
  if(!nameLen||p+46+nameLen+extraLen+commentLen>end||disk!==0||u16(p+6)>20||
   (flags&~0x080e)!==0||![0,8].includes(method)||(method===0&&(flags&6)!==0)||
   packed===0xffffffff||expanded===0xffffffff||offset===0xffffffff||expanded>MAX_MEMBER||
   expanded>Math.max(packed,1)*100||(method===0&&expanded!==packed))bad();
  const fileType=(attrs>>>16)&0xf000;if(fileType!==0&&fileType!==0x8000&&fileType!==0x4000)bad();
  const name=memberName(bytes.subarray(p+46,p+46+nameLen)),folded=name.toLowerCase();
  if(names.has(folded))bad();names.add(folded);exactNames.add(name);
  if(!name.endsWith('/'))files.add(folded);
  if(required.includes(name)&&expanded===0)bad();
  total+=expanded;if(total>MAX_EXPANDED)bad();
  if(name.endsWith('/')&&(expanded!==0||packed!==0))bad();
  extra(p+46+nameLen,extraLen);
  if(offset+30>cdOffset||u32(offset)!==0x04034b50||u16(offset+4)>20||u16(offset+6)!==flags||u16(offset+8)!==method||u16(offset+26)!==nameLen)bad();
  const localExtra=u16(offset+28),start=offset+30+nameLen+localExtra,stop=start+packed;
  if(start>cdOffset||stop>cdOffset)bad();
  for(let k=0;k<nameLen;k++)if(bytes[offset+30+k]!==bytes[p+46+k])bad();
  extra(offset+30+nameLen,localExtra);
  let rangeEnd=stop;
  if(flags&8){
   if(![0,crc].includes(u32(offset+14))||![0,packed].includes(u32(offset+18))||![0,expanded].includes(u32(offset+22)))bad();
   let descriptor=stop;if(u32(descriptor)===0x08074b50)descriptor+=4;
   if(descriptor+12>cdOffset||u32(descriptor)!==crc||u32(descriptor+4)!==packed||u32(descriptor+8)!==expanded)bad();
   rangeEnd=descriptor+12;
  }else if(u32(offset+14)!==crc||u32(offset+18)!==packed||u32(offset+22)!==expanded)bad();
  if(method===0){
   const data=bytes.subarray(start,stop);if(crc32(data)!==crc)bad();
   if(/\.(?:xml|rels)$/i.test(name))xmlRisk(data,name);
  }
  ranges.push([offset,rangeEnd]);p+=46+nameLen+extraLen+commentLen;
 }
 if(p!==end)bad();
 ranges.sort((a,b)=>a[0]-b[0]);let boundary=0;
 for(const [start,stop] of ranges){if(start!==boundary||stop<start)bad();boundary=stop}
 for(const name of names){
  const segments=name.replace(/\/$/,'').split('/');
  for(let k=1;k<segments.length;k++)if(files.has(segments.slice(0,k).join('/')))bad();
  if(name.endsWith('/')&&files.has(name.slice(0,-1)))bad();
 }
 if(boundary!==cdOffset||required.some(name=>!exactNames.has(name))||
  names.has(kind==='docx'?'xl/workbook.xml':'word/document.xml'))bad();
}
export function validateReviewFile(bytes,name){
 if(!(bytes instanceof Uint8Array)||!bytes.length||typeof name!=='string'||name.length>128||
  !/^[A-Za-z0-9][A-Za-z0-9_.-]*\.(?:pdf|docx|xlsx|json)$/i.test(name)||name.includes('..')||
  /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])\./i.test(name))bad();
 if(bytes.length>MAX)tooLarge();
 const kind=name.slice(name.lastIndexOf('.')+1).toLowerCase();
 if(kind==='json'&&bytes.length>MAX_JSON)tooLarge();
 try{
  if(kind==='json'){
   const value=JSON.parse(decode(bytes));if(!value||typeof value!=='object'||Array.isArray(value))bad();
  }else if(kind==='pdf'){
   const header=new TextDecoder().decode(bytes.subarray(0,16));
   const tail=new TextDecoder().decode(bytes.subarray(Math.max(0,bytes.length-1024)));
   if(!/^%PDF-(?:1\.[0-7]|2\.0)[\r\n\t ]/.test(header)||!/%%EOF[\t\r\n ]*$/.test(tail))bad();
  }else checkZip(bytes,kind);
 }catch(e){if(e instanceof ApiError)throw e;bad()}
 return {name,kind,size:bytes.length,requires_local_validation:true};
}
