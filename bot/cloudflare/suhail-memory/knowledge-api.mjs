import {ApiError,safeError} from '../aqsa-executor/validation.mjs';
const prefix='/api/aqsa/v1/suhail/knowledge';
const json=(data,status=200)=>Response.json(data,{status,headers:{'cache-control':'private, no-store','x-content-type-options':'nosniff'}});
export function createKnowledgeApi({knowledge,verifySession}){
 if(!knowledge||typeof verifySession!=='function')throw new Error('KNOWLEDGE_AUTH_REQUIRED');
 return Object.freeze({async fetch(request){
  const url=new URL(request.url),path=url.pathname;
  if(path!==prefix&&!path.startsWith(prefix+'/'))return null;
  try{
   const mutation=request.method!=='GET';
   const identity=await verifySession(request,{mutation});
   if(path===prefix && request.method==='GET'){
    if([...url.searchParams.keys()].some(k=>k!=='q'))throw new ApiError('INVALID_FILTER',400);
    return json({items:await knowledge.search(identity,url.searchParams.get('q'))});
   }
   if(path===prefix && request.method==='POST'){
    if(request.headers.get('content-type')?.split(';')[0]?.trim()!=='application/json')throw new ApiError('JSON_REQUIRED',415);
    const raw=await request.text();
    if(new TextEncoder().encode(raw).length>2400)throw new ApiError('PAYLOAD_TOO_LARGE',413);
    let obj;try{obj=JSON.parse(raw)}catch{throw new ApiError('BAD_JSON',400);}
    return json(await knowledge.add(identity,obj),201);
   }
   const remove=path.slice(prefix.length+1);
   if(path.startsWith(prefix+'/')&&request.method==='DELETE'&&/^[A-Za-z0-9_-]{1,128}$/.test(remove))
    return json(await knowledge.remove(identity,remove));
   return json({error:'NOT_FOUND'},404);
  }catch(e){const {code,status}=safeError(e);return json({error:code},status);}
 }});
}
