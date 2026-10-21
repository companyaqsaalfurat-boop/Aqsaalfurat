import {ApiError,safeError} from '../aqsa-executor/validation.mjs';
const json=(obj,status=200)=>new Response(JSON.stringify(obj),{status,headers:{
 'content-type':'application/json; charset=utf-8','cache-control':'private, no-store','x-content-type-options':'nosniff'}});
export function createMemoryApi({store,verifySession}){
 if(!store||typeof verifySession!=='function')throw new Error('MEMORY_AUTH_REQUIRED');
 return Object.freeze({async fetch(request){
  const path=new URL(request.url).pathname;
  if(path!=='/api/aqsa/v1/suhail/memory/preference')return null;
  if(!['GET','PUT','DELETE'].includes(request.method))return json({error:'METHOD_NOT_ALLOWED'},405);
  try{
   const identity=await verifySession(request,{mutation:request.method!=='GET'});
   if(request.method==='GET')return json({preference:await store.getPreference(identity)});
   if(request.method==='DELETE')return json(await store.deletePreference(identity));
   if(request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase()!=='application/json')
    throw new ApiError('JSON_REQUIRED',415);
   const raw=await request.text();
   if(new TextEncoder().encode(raw).byteLength>256)throw new ApiError('PAYLOAD_TOO_LARGE',413);
   let value;try{value=JSON.parse(raw);}catch{throw new ApiError('BAD_JSON',400);}
   if(!value||Array.isArray(value)||typeof value!=='object'||Object.keys(value).length!==1||
     !Object.hasOwn(value,'governorate'))throw new ApiError('MEMORY_FIELD_NOT_ALLOWED',400);
   return json({preference:await store.setPreference(identity,value.governorate)});
  }catch(error){const {code,status}=safeError(error);return json({error:code},status);}
 }});
}
