// Simulated Durable Object namespace with a *single shared actor per company+tender*.
// This tests the source logic, not Cloudflare's cross-region consistency.
import {SuhailDecisionGate} from '../../bot/cloudflare/aqsa-integration/decision-gate.mjs';
export function memoryDecisionGate(env){
 const instances=new Map(),data=new Map();
 return {
  idFromName(name){return name;},
  get(name){
   if(!instances.has(name)){
     const memory=new Map();data.set(name,memory);
     const storage={async get(k){return memory.get(k);},async put(k,v){memory.set(k,v);}};
     const gate=new SuhailDecisionGate({storage},env);
     instances.set(name,{fetch:(req,init)=>gate.fetch(req instanceof Request?req:new Request(req,init))});
   }
   return instances.get(name);
  },
  // Test fixture only; never exposed by the production Worker.
  set(name,record){const ns=this.get(name);data.get(name).set('current',record);return ns;}
 };
}
