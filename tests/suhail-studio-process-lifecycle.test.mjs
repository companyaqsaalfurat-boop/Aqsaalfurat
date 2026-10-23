import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn,fork} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,readFile,writeFile,rm,access} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createStudioServer} from '../bot/local-studio/server.mjs';

async function alive(pid){
 if(!pid)return false;
 try{
  process.kill(pid,0);
  if(process.platform==='linux'){
   const stat=await readFile(`/proc/${pid}/stat`,'utf8');
   return stat.slice(stat.lastIndexOf(')')+2,stat.lastIndexOf(')')+3)!=='Z';
  }
  return true;
 }catch{return false;}
}
async function waitFor(fn){
 for(let i=0;i<150;i++){
  const value=await fn();if(value)return value;
  await new Promise(resolve=>setTimeout(resolve,50));
 }
 throw Error('PROCESS_TEST_TIMEOUT');
}

test('killing studio cannot leave a live pipeline or descendant behind a restarted service',
 {skip:process.platform==='win32'?'POSIX SIGKILL test; Windows requires an OS-specific run':false},async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'suhail-process-crash-'));
 const workspace=path.join(dir,'data'),pidFile=path.join(dir,'pids.json');
 const python=path.join(dir,'synthetic-python');
 await writeFile(python,`#!${process.execPath}
const {spawn}=require('node:child_process');const fs=require('node:fs');
const child=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'});
fs.writeFileSync(${JSON.stringify(pidFile)},JSON.stringify([process.pid,child.pid]));
setInterval(()=>{},1000);
`,{mode:0o700});
 const module=new URL('../bot/local-studio/server.mjs',import.meta.url).href;
 const code=`import {createStudioServer} from ${JSON.stringify(module)};
const studio=createStudioServer({workspace:${JSON.stringify(workspace)},python:${JSON.stringify(python)}});
console.log(JSON.stringify(await studio.start()));`;
 const service=spawn(process.execPath,['--input-type=module','-e',code],{stdio:['ignore','pipe','pipe']});
 let pids=[],restored;
 try{
  let output='';service.stdout.on('data',b=>output+=b);
  const running=await waitFor(async()=>{try{return JSON.parse(output);}catch{return null;}});
  const origin=`http://127.0.0.1:${running.port}`;
  const response=await fetch(origin+'/api/reviews',{method:'POST',headers:{
   origin,'content-type':'application/json','x-suhail-local-token':running.token
  },body:JSON.stringify({input:{tender:{id:'DEMO'},company:{id:'DEMO'},source_files:[]},
   files:[],template:'UEsAAA==',form_type:'works_boq',pricing:null})});
  assert.equal(response.status,202);
  pids=await waitFor(async()=>{try{return JSON.parse(await readFile(pidFile,'utf8'));}catch{return null;}});
  assert.equal(await alive(pids[0]),true);assert.equal(await alive(pids[1]),true);
  const exit=once(service,'exit');service.kill('SIGKILL');await exit;
  restored=createStudioServer({workspace,python});
  try{
   await restored.start();
   assert.equal(await alive(pids[0]),false,'restart must not accept work while the old pipeline runs');
   assert.equal(await alive(pids[1]),false,'restart must not accept work while its descendants run');
  }catch(e){
   if(e.code==='ERR_ASSERTION')throw e;
   assert.match(e.message,/STUDIO_PIPELINE_NEEDS_RECONCILIATION/);
   restored=null;
  }
  await waitFor(async()=>!(await alive(pids[0]))&&!(await alive(pids[1])));
  if(!restored){
   restored=createStudioServer({workspace,python});
   await waitFor(async()=>{
    try{await restored.start();return true;}
    catch(e){assert.match(e.message,/STUDIO_PIPELINE_NEEDS_RECONCILIATION/);return false;}
   });
  }
 }finally{
  if(restored?.server.listening)await restored.close();
  if(service.exitCode===null&&service.signalCode===null)service.kill('SIGKILL');
  if(pids[0])try{process.kill(-pids[0],'SIGKILL');}catch{}
  for(const pid of pids)try{process.kill(pid,'SIGKILL');}catch{}
  await rm(dir,{recursive:true,force:true});
 }
});

test('an unreconciled pipeline marker prevents startup and preserves its inputs',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'suhail-unreconciled-'));
 let studio;
 try{
  const input=path.join(dir,'PRIVATE_SYNTHETIC_INPUT');await writeFile(input,'preserve');
  await writeFile(path.join(dir,'.suhail-studio-pipeline-active-v1.json'),'unreconciled');
  studio=createStudioServer({workspace:dir});
  await assert.rejects(()=>studio.start(),/STUDIO_PIPELINE_NEEDS_RECONCILIATION/);
  await access(input);
 }finally{if(studio?.server.listening)await studio.close();await rm(dir,{recursive:true,force:true});}
});

test('cancellation queued before runner setup never launches the pipeline',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'suhail-cancel-before-start-'));
 const marker=path.join(dir,'active.json'),started=path.join(dir,'started');
 await writeFile(marker,JSON.stringify({token:'synthetic-test-token'}));
 const runner=fork(new URL('../bot/local-studio/pipeline-runner.mjs',import.meta.url),[],{
  execArgv:[],stdio:['ignore','ignore','ignore','ipc']});
 try{
  runner.send({type:'cancel'});
  runner.send({type:'start',command:process.execPath,cwd:dir,marker,token:'synthetic-test-token',
   args:['-e',`require('node:fs').writeFileSync(${JSON.stringify(started)},'started');setInterval(()=>{},1000)`]});
  await waitFor(async()=>runner.exitCode!==null||await access(started).then(()=>true,()=>false));
  await assert.rejects(()=>access(started),{code:'ENOENT'});
  await assert.rejects(()=>access(marker),{code:'ENOENT'});
 }finally{
  if(runner.connected)runner.send({type:'cancel'});
  if(runner.exitCode===null&&runner.signalCode===null)await once(runner,'exit');
  await rm(dir,{recursive:true,force:true});
 }
});
