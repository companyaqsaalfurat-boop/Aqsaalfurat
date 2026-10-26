/**
 * Google Drive search WITHOUT calling a language model or downloading document content.
 * OAuth access token is kept in memory by the caller, never persisted on Suhail servers.
 */
export const DRIVE_SCOPE='https://www.googleapis.com/auth/drive.readonly';
export const MAX_DRIVE_IMPORT_BYTES=25*1024*1024; // browser memory guard; larger files stay on Drive
const API='https://www.googleapis.com/drive/v3/files';
const FIELDS='nextPageToken,files(id,name,mimeType,size,modifiedTime,webViewLink,trashed)';
const MIME_DOC='application/vnd.google-apps.document';
const MIME_SHEET='application/vnd.google-apps.spreadsheet';
const MIME_FOLDER='application/vnd.google-apps.folder';

export function driveQuery(term,filter='all'){
 const value=String(term??'').trim();
 if(value.length>100)throw new Error('SEARCH_TOO_LONG');
 if(!['all','pdf','word','excel','folder'].includes(filter))throw new Error('INVALID_FILTER');
 // Escape both backslash and apostrophe in the Drive v3 q language, not HTML.
 const q=["trashed = false"];
 if(value)q.push("name contains '"+value.replace(/\\/g,'\\\\').replace(/'/g,"\\'")+"'");
 if(filter==='pdf')q.push("mimeType = 'application/pdf'");
 if(filter==='word')q.push("(mimeType = '"+MIME_DOC+"' or mimeType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' or mimeType = 'application/msword')");
 if(filter==='excel')q.push("(mimeType = '"+MIME_SHEET+"' or mimeType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' or mimeType = 'application/vnd.ms-excel')");
 if(filter==='folder')q.push("mimeType = '"+MIME_FOLDER+"'");
 return q.join(' and ');
}

export function driveSearchUrl(term,filter='all',pageToken=''){
 const url=new URL(API);
 url.searchParams.set('q',driveQuery(term,filter));
 url.searchParams.set('fields',FIELDS);
 url.searchParams.set('pageSize','25');
 url.searchParams.set('orderBy','modifiedTime desc');
 url.searchParams.set('spaces','drive');
 if(pageToken){
  if(typeof pageToken!=='string'||pageToken.length>2048)throw new Error('INVALID_PAGE_TOKEN');
  url.searchParams.set('pageToken',pageToken);
 }
 return url.toString();
}
export function driveLink(item){
 if(!item||typeof item.id!=='string'||!(/^[a-zA-Z0-9_-]{5,200}$/).test(item.id))throw new Error('BAD_DRIVE_FILE_ID');
 const url=item.webViewLink||`https://drive.google.com/file/d/${encodeURIComponent(item.id)}/view`;
 try{
  const u=new URL(url);
  if(u.protocol!=='https:'||!['drive.google.com','docs.google.com'].includes(u.hostname))throw Error();
  return u.href;
 }catch{throw new Error('UNTRUSTED_DRIVE_LINK');}
}
export function normalizeDriveItem(raw){
 if(!raw||typeof raw!=='object'||raw.trashed===true)return null;
 const item={id:String(raw.id||''),name:String(raw.name||'').slice(0,250),
  mimeType:String(raw.mimeType||''),size:raw.size==null?null:Number(raw.size),
  modifiedTime:String(raw.modifiedTime||''),webViewLink:raw.webViewLink};
 if(!item.name||!(/^[a-zA-Z0-9_-]{5,200}$/).test(item.id))return null;
 if(item.size!==null&&(!Number.isSafeInteger(item.size)||item.size<0))return null;
 try{item.webViewLink=driveLink(item);}catch{return null;}
 return item;
}
export function importPlan(item){
 if(!item)throw new Error('INVALID_FILE');
 if(item.mimeType===MIME_FOLDER)throw new Error('FOLDER_NOT_IMPORTABLE');
 let mime=null,extension='',url=API+'/'+encodeURIComponent(item.id)+'?alt=media';
 if(item.mimeType===MIME_DOC){
  mime='application/vnd.openxmlformats-officedocument.wordprocessingml.document';extension='.docx';
  url=API+'/'+encodeURIComponent(item.id)+'/export?mimeType='+encodeURIComponent(mime);
 }else if(item.mimeType===MIME_SHEET){
  mime='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';extension='.xlsx';
  url=API+'/'+encodeURIComponent(item.id)+'/export?mimeType='+encodeURIComponent(mime);
 }else if(/\.(docx?|pdf|xlsx?|txt|jpe?g|png|zip)$/i.test(item.name)){
  mime=item.mimeType||'application/octet-stream';
 }else throw new Error('FORMAT_NOT_SUPPORTED');
 const filename=item.name+(extension&&!item.name.toLowerCase().endsWith(extension)?extension:'');
 if(item.size!==null&&item.size>MAX_DRIVE_IMPORT_BYTES)throw new Error('LARGE_DRIVE_FILE');
 return {url,filename,mime};
}
/** Authenticated calls go straight from the browser to Google, never through Claude or Suhail AI. */
export async function driveApiFetch(url,token,{fetchFn=fetch}={}){
 const endpoint=new URL(url);
 if(endpoint.protocol!=='https:'||endpoint.hostname!=='www.googleapis.com'||
    !/^\/drive\/v3\/files(?:\/|$)/.test(endpoint.pathname))throw new Error('UNSAFE_DRIVE_ENDPOINT');
 if(typeof token!=='string'||token.length<12)throw new Error('DRIVE_DISCONNECTED');
 const r=await fetchFn(url,{method:'GET',headers:{authorization:'Bearer '+token},cache:'no-store'});
 if(r.status===401)throw new Error('DRIVE_TOKEN_EXPIRED');
 if(r.status===403)throw new Error('DRIVE_ACCESS_DENIED');
 if(!r.ok)throw new Error('DRIVE_REQUEST_FAILED_'+r.status);
 return r;
}
export async function searchDrive({term='',filter='all',pageToken='',token,fetchFn=fetch}){
 const r=await driveApiFetch(driveSearchUrl(term,filter,pageToken),token,{fetchFn});
 const response=await r.json();
 if(!Array.isArray(response.files))throw new Error('INVALID_DRIVE_RESPONSE');
 return {files:response.files.map(normalizeDriveItem).filter(Boolean),
  nextPageToken:typeof response.nextPageToken==='string'&&response.nextPageToken.length<=2048?response.nextPageToken:''};
}
export async function fetchDriveFile(item,token,{fetchFn=fetch}={}){
 const plan=importPlan(item);
 // Re-fetch metadata to avoid importing a file changed/trashed since search.
 const metaURL=API+'/'+encodeURIComponent(item.id)+'?fields=id,name,mimeType,size,modifiedTime,trashed';
 const meta=await (await driveApiFetch(metaURL,token,{fetchFn})).json();
 const fresh=normalizeDriveItem({...meta,webViewLink:item.webViewLink});
 if(!fresh||fresh.name!==item.name||fresh.mimeType!==item.mimeType||
    fresh.modifiedTime!==item.modifiedTime)throw new Error('FILE_CHANGED_REFRESH_SEARCH');
 if(fresh.size!==null&&fresh.size>MAX_DRIVE_IMPORT_BYTES)throw new Error('LARGE_DRIVE_FILE');
 const res=await driveApiFetch(plan.url,token,{fetchFn});
 const length=Number(res.headers?.get('content-length'));
 if(Number.isFinite(length)&&length>MAX_DRIVE_IMPORT_BYTES)throw new Error('LARGE_DRIVE_FILE');
 const data=await res.blob();
 if(!data.size||data.size>MAX_DRIVE_IMPORT_BYTES)throw new Error('EMPTY_OR_LARGE_DRIVE_FILE');
 return new File([data],plan.filename,{type:plan.mime,lastModified:Date.parse(fresh.modifiedTime)||Date.now()});
}
