import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {driveQuery,driveSearchUrl,driveLink,normalizeDriveItem,importPlan,
 searchDrive,fetchDriveFile,MAX_DRIVE_IMPORT_BYTES} from '../bot/cloudflare/suhail-app/src/drive-core.mjs';
import {createSuhailV2Routes} from '../bot/cloudflare/aqsa-integration/suhail-v2.mjs';
import {liveWorkerFetch} from '../bot/cloudflare/aqsa-integration/worker.mjs';
import {ApiError} from '../bot/cloudflare/aqsa-executor/validation.mjs';

const token='fake-google-access-token-for-test';
const item={id:'abcdefgh_1234',name:'كتاب رسمي.docx',mimeType:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
 size:10,modifiedTime:'2026-10-26T09:00:00.000Z',
 webViewLink:'https://drive.google.com/file/d/abcdefgh_1234/view'};
test('Drive query uses a bounded metadata-only search with escaped quotes',()=>{
 const u=new URL(driveSearchUrl("فلان's\\name",'word'));
 assert.match(u.searchParams.get('q'),/name contains 'فلان\\'s\\\\name'/);
 assert.equal(u.searchParams.get('pageSize'),'25');
 assert.equal(u.searchParams.get('fields').includes('description'),false);
 assert.equal(u.searchParams.get('fields').includes('contents'),false);
 assert.throws(()=>driveQuery('x'.repeat(101)),/SEARCH_TOO_LONG/);
 assert.throws(()=>driveQuery('test','weird'),/INVALID_FILTER/);
});
test('untrusted Drive links, invalid ids, deleted files refused',()=>{
 assert.throws(()=>driveLink({...item,webViewLink:'https://evil.example/' }),/UNTRUSTED/);
 assert.throws(()=>driveLink({...item,id:'../../user'}),/BAD_DRIVE_FILE_ID/);
 assert.equal(normalizeDriveItem({...item,trashed:true}),null);
 assert.ok(driveLink(item).startsWith('https://drive.google.com/'));
});
test('import allows docs and spreadsheets export, refuses folders, unsuitable types and huge downloads',()=>{
 const doc={...item,name:'تعهد',mimeType:'application/vnd.google-apps.document',size:null};
 assert.match(importPlan(doc).url,/\/export\?/);
 assert.match(importPlan(doc).filename,/\.docx$/);
 assert.match(importPlan({...doc,mimeType:'application/vnd.google-apps.spreadsheet'}).filename,/\.xlsx$/);
 assert.throws(()=>importPlan({...item,size:MAX_DRIVE_IMPORT_BYTES+1}),/LARGE_DRIVE_FILE/);
 assert.throws(()=>importPlan({...item,mimeType:'application/vnd.google-apps.folder'}),/FOLDER_NOT_IMPORTABLE/);
 assert.throws(()=>importPlan({...item,name:'report.pptx'}),/FORMAT_NOT_SUPPORTED/);
});
test('Google metadata search does not fetch document content or call an LLM',async()=>{
 let count=0;
 const fetchFn=async(url,opts)=>{
  count++;
  assert.equal(new URL(url).hostname,'www.googleapis.com');
  assert.equal(new URL(url).pathname,'/drive/v3/files');
  assert.match(opts.headers.authorization,/^Bearer /);
  assert.equal(opts.cache,'no-store');
  return new Response(JSON.stringify({files:[item],nextPageToken:'abc'}),{status:200});
 };
 const results=await searchDrive({term:'كتاب',token,fetchFn});
 assert.equal(count,1);
 assert.equal(results.files[0].name,item.name);
 assert.equal(results.nextPageToken,'abc');
});
test('Drive import revalidates metadata and caps content before constructing a local File',async()=>{
 let count=0;
 const fetchFn=async(url)=>{
  count++;
  if(new URL(url).searchParams.get('fields'))return new Response(JSON.stringify(item),{status:200});
  return new Response(new Blob(['test content']),{status:200});
 };
 const file=await fetchDriveFile(item,token,{fetchFn});
 assert.equal(count,2);
 assert.equal(file.name,item.name);
 assert.equal(file.size,12);
 const changed=async()=>new Response(JSON.stringify({...item,modifiedTime:'2026-10-27T09:00:00Z'}),{status:200});
 await assert.rejects(fetchDriveFile(item,token,{fetchFn:changed}),/FILE_CHANGED_REFRESH_SEARCH/);
});
test('Google 401 and provider errors fail visibly, no fallback to an AI provider',async()=>{
 await assert.rejects(searchDrive({token,fetchFn:async()=>new Response('',{status:401})}),/DRIVE_TOKEN_EXPIRED/);
 await assert.rejects(searchDrive({token,fetchFn:async()=>new Response('',{status:403})}),/DRIVE_ACCESS_DENIED/);
});
test('Worker OAuth configuration requires an authenticated owner or director; disabled without client id',async()=>{
 const url='https://example.test/api/aqsa/v1/suhail/drive/config';
 const request=new Request(url);
 const noAuth=createSuhailV2Routes({verifySession:async()=>{throw new ApiError('UNAUTHENTICATED',401);},store:{}});
 assert.equal((await noAuth.fetch(request)).status,401);
 const wrongRole=createSuhailV2Routes({verifySession:async()=>({role:'viewer'}),store:{}});
 assert.equal((await wrongRole.fetch(request)).status,403);
 const absent=createSuhailV2Routes({verifySession:async()=>({role:'owner'}),store:{}});
 assert.deepEqual(await (await absent.fetch(request)).json(),{enabled:false,reason:'GOOGLE_DRIVE_NOT_CONFIGURED'});
 const configured=createSuhailV2Routes({verifySession:async()=>({role:'director'}),store:{},
  driveClientId:'123456789123-demo-file-search.apps.googleusercontent.com'});
 const response=await configured.fetch(request);
 const body=await response.json();
 assert.equal(response.status,200);
 assert.equal(body.enabled,true);
 assert.equal(body.scope,'https://www.googleapis.com/auth/drive.readonly');
 assert.equal((await configured.fetch(new Request(url,{method:'POST'}))).status,405);
});
test('Cloudflare assets contain UI and narrowly scoped Google CSP only for files page',()=>{
 const worker=readFileSync(new URL('../bot/cloudflare/aqsa-integration/worker.mjs',import.meta.url),'utf8');
 const html=readFileSync(new URL('../bot/cloudflare/suhail-app/files.html',import.meta.url),'utf8');
 const script=readFileSync(new URL('../bot/cloudflare/suhail-app/src/files.mjs',import.meta.url),'utf8');
 assert.match(worker,/path==='\/suhail-app\/files.html'\?/);
 assert.match(worker,/frame-src https:\/\/accounts\.google\.com/);
 assert.match(html,/id="drivePanel"/);
 assert.match(html,/https:\/\/accounts\.google\.com\/gsi\/client/);
 assert.match(script,/mountDriveBrowser/);
 assert.doesNotMatch(script,/localStorage|sessionStorage/);
});

test('actual file-page response has Google-only CSP while other pages stay restricted',async()=>{
 const assets={
  '/suhail-app/files.html':{body:'<html>Files</html>',type:'text/html'},
  '/suhail-app/':{body:'<html>Home</html>',type:'text/html'}
 };
 const env={AQSA_LIVE_ENABLED:'1'};
 const filePage=await liveWorkerFetch(new Request('https://example.test/suhail-app/files.html'),env,assets);
 const home=await liveWorkerFetch(new Request('https://example.test/suhail-app/'),env,assets);
 assert.equal(filePage.status,200);
 assert.match(filePage.headers.get('content-security-policy'),/accounts\.google\.com/);
 assert.doesNotMatch(home.headers.get('content-security-policy'),/accounts\.google\.com/);
 assert.equal(filePage.headers.get('x-content-type-options'),'nosniff');
});
