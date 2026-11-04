#!/usr/bin/env node
/**
 * Safe, optional R0 staging smoke test. Does not establish Claude mobile compatibility.
 * SUHAIL_R0_URL must be a clean HTTPS URL (or HTTP loopback for local development).
 * SUHAIL_R0_TOKEN is read only from the environment and is never printed.
 */
const target=process.env.SUHAIL_R0_URL;
const secret=process.env.SUHAIL_R0_TOKEN;
function fail(message){throw new Error(message);}
try{
  if(!target || !secret)fail('Set SUHAIL_R0_URL and SUHAIL_R0_TOKEN in a private environment');
  if(secret.length < 32 || /^(?:test|demo|password|secret|changeme|12345)/i.test(secret))
    fail('R0 probe requires a non-default token with at least 32 characters');
  let endpoint;
  try{endpoint=new URL(target);}catch{fail('SUHAIL_R0_URL must be an absolute URL');}
  const local=endpoint.protocol==='http:' && ['localhost','127.0.0.1','[::1]'].includes(endpoint.hostname);
  if(endpoint.protocol!=='https:' && !local)fail('R0 probe requires HTTPS except for loopback');
  if(endpoint.pathname!=='/mcp/claude-r0' || endpoint.search || endpoint.hash ||
     endpoint.username || endpoint.password)fail('Use an exact /mcp/claude-r0 URL without parameters or credentials');
  if(!local && !process.argv.includes('--staging'))fail('External staging checks require --staging');
  async function rpc(id,method,params){
    let response;
    try{
      response=await fetch(endpoint,{
        method:'POST',
        redirect:'error', // A redirect must never forward bearer credentials to another host.
        headers:{
          'Authorization':'Bearer '+secret,
          'Content-Type':'application/json',
          'Accept':'application/json, text/event-stream'
        },
        body:JSON.stringify({jsonrpc:'2.0',id,method,...(params?{params}:{})}),
        signal:AbortSignal.timeout(10000)
      });
    }catch{fail('MCP request failed; check local connectivity, TLS and staging availability');}
    if(response.status!==200)fail('MCP request returned HTTP '+response.status);
    let payload;
    try{payload=await response.json();}catch{fail('MCP response was not JSON');}
    if(payload?.id!==id || payload?.jsonrpc!=='2.0' || payload.error)
      fail('MCP JSON-RPC reply failed for '+method);
    return payload.result;
  }
  const init=await rpc(1,'initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'r0-local-probe',version:'1.0.0'}});
  if(!init?.protocolVersion || !init?.serverInfo?.name)fail('MCP initialize reply is incomplete');
  const tools=await rpc(2,'tools/list');
  if(JSON.stringify(tools?.tools?.map(x=>x.name))!=='["suhail_health"]')
    fail('Staging endpoint does not isolate suhail_health');
  const result=await rpc(3,'tools/call',{name:'suhail_health',arguments:{}});
  let data;
  try{data=JSON.parse(result.content[0].text);}catch{fail('suhail_health did not return JSON text');}
  if(data.service!=='suhail' || data.probe!=='R0' || data.mcp_endpoint_reachable!==true ||
     data.mobile_claude_verified!==false || data.official_actions_enabled!==false)
    fail('suhail_health returned unexpected state');
  console.log('PASS: R0 staging MCP handshake, single-tool isolation, and read-only probe');
  console.log('NOT VERIFIED: OAuth support, Claude account, Claude mobile tool invocation');
}catch(err){
  console.error('FAIL: '+err.message);
  process.exitCode=1;
}
