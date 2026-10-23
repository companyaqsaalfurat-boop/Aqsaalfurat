// Own the local pipeline independently of the HTTP service. A closed parent IPC
// channel means the service died: stop the entire pipeline before clearing its marker.
import fs from 'node:fs';
import {spawn} from 'node:child_process';

let child,config,finishing=false,stopping=null,stopRequested=false;
let output='';
function stop(){
 if(stopping)return stopping;
 if(!child?.pid)return Promise.resolve(true);
 if(process.platform!=='win32'){
  try{process.kill(-child.pid,'SIGKILL');}
  catch(e){if(e.code!=='ESRCH')return Promise.resolve(false);}
  stopping=Promise.resolve(true);
 }else{
  stopping=new Promise(resolve=>{
   const killer=spawn('taskkill',['/PID',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'});
   killer.once('error',()=>resolve(false));
   killer.once('close',code=>resolve(code===0));
  });
 }
 return stopping;
}
async function finish(code){
 if(finishing)return;finishing=true;
 let stopped=stopping?await stopping:true;
 // The POSIX process group belongs only to this pipeline. Reap descendants even
 // if its leader exited before an abort/disconnect event reached this runner.
 if(child?.pid&&process.platform!=='win32')stopped=await stop();
 if(stopped){
  try{
   const marker=JSON.parse(fs.readFileSync(config.marker,'utf8'));
   if(marker.token!==config.token)throw Error('marker changed');
   fs.unlinkSync(config.marker);
  }catch{stopped=false;}
 }
 if(process.connected){
  process.send({type:'complete',code,output,stopped},()=>{
   if(process.connected)process.disconnect();
  });
 }
}
process.on('disconnect',()=>{
 if(!config){process.exitCode=1;return;}
 if(!finishing)void stop();
});
process.on('message',message=>{
 if(message?.type==='cancel'){stopRequested=true;void stop();return;}
 if(message?.type!=='start'||config)return;
 config=message;
 if(!process.connected||stopRequested){void finish(null);return;}
 try{
  child=spawn(config.command,config.args,{cwd:config.cwd,windowsHide:true,
   detached:process.platform!=='win32',env:{...process.env,PYTHONDONTWRITEBYTECODE:'1'},
   stdio:['ignore','pipe','pipe']});
  child.stdout.on('data',b=>{output=(output+b.toString('utf8')).slice(-4000);});
  child.stderr.on('data',()=>{});
  child.once('error',()=>void finish(null));
  child.once('close',code=>void finish(code));
 }catch{void finish(null);}
});
