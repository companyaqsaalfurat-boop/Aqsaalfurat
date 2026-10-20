// Local integration fixture only. No real credentials, external fetch or legacy queue.
import http from 'node:http';
import worker from '../../bot/single/worker.js';
import {sqliteD1} from './d1-sqlite.mjs';
const db=sqliteD1(),map=new Map();
const env={LIVE_PREVIEW_ENABLED:'1',LIVE_JOBS_ENABLED:'1',LIVE_JOBS_DB:db,
  LIVE_JOBS_DEVICE_TOKEN:'fixture-only-independent-token-00000001',LIVE_JOBS_DEVICE_ID:'fixture-device',
  OFFICE_PIN:'fixture-owner',MANAGER_PIN:'fixture-manager',
  OFFICE_KV:{get:async k=>map.get(k)??null,put:async(k,v)=>{map.set(k,v)}}};
globalThis.fetch=async()=>{throw Error('external requests forbidden in fixture')};
const server=http.createServer(async(req,res)=>{
  try{
    if(!/^\/live\/jobs(?:[/?]|$)/.test(req.url)){res.writeHead(404);res.end();return}
    const chunks=[];let size=0;
    for await(const part of req){size+=part.length;if(size>4096){res.writeHead(413);res.end();return}chunks.push(part)}
    const address=server.address();
    const response=await worker.fetch(new Request(`http://127.0.0.1:${address.port}${req.url}`,{
      method:req.method,headers:req.headers,...(chunks.length?{body:Buffer.concat(chunks)}:{})}),env,{});
    res.writeHead(response.status,Object.fromEntries(response.headers));res.end(await response.text());
  }catch{res.writeHead(500);res.end('fixture failure')}
});
server.listen(0,'127.0.0.1',()=>console.log(JSON.stringify({port:server.address().port})));
process.on('SIGTERM',()=>server.close(()=>{db.close();process.exit(0)}));
