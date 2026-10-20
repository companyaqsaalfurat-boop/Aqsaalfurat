import test from 'node:test';
import assert from 'node:assert/strict';
import * as model from '../src/model.mjs';
const turn=(data,actions)=>({status:'ok',screen:'assistant',data,actions});
test('display instructions reject unknown types, mismatched kinds and IDs',()=>{
 assert.throws(()=>model.normalizeTurn(turn({kind:'tender_list',items:[]},[{type:'run_tool'}])));
 assert.throws(()=>model.normalizeTurn(turn({kind:'estimate_cost'},[{type:'show_tenders'}])));
 assert.throws(()=>model.normalizeTurn(turn({kind:'get_tender_details',tender_id:'a'},[{type:'open_tender',tender_id:'b'}])));
 assert.deepEqual(model.normalizeTurn(turn({kind:'idle'},[{type:'return_to_idle'}])).actions,[{type:'return_to_idle'}]);
});
test('result state preserves ordered search on feed refresh and idle, resetting selection on search',()=>{
 assert.equal(typeof model.updateTenderView,'function');
 let s={idleTenders:[],activeResults:[],selectedId:'',view:'idle'};
 s=model.updateTenderView(s,{type:'search',items:Array.from({length:25},(_,i)=>({id:String(i),title:String(i)}))});
 assert.equal(s.activeResults.length,20); assert.equal(s.selectedId,'');
 s=model.updateTenderView(s,{type:'select',id:'1'});assert.equal(s.selectedId,'1');
 s=model.updateTenderView(s,{type:'feed',items:[{id:'new'}]});assert.equal(s.activeResults[1].id,'1');assert.equal(s.selectedId,'1');
 s=model.updateTenderView(s,{type:'idle'});assert.equal(s.activeResults[1].id,'1');
 assert.throws(()=>model.updateTenderView(s,{type:'select',id:'new'}));
 s=model.updateTenderView(s,{type:'search',items:[{id:'other'}]});assert.equal(s.selectedId,'');
});
test('idle preference accepts finite 20–600 second values with 80 second default',()=>{
 assert.equal(typeof model.idleSeconds,'function');
 for(const v of [undefined,null,'',-1,0,Infinity,'x',601,19])assert.equal(model.idleSeconds(v),80);
 assert.equal(model.idleSeconds('120'),120);
});
test('display instruction rejects conflicting embedded tender identity',()=>{
 assert.throws(()=>model.normalizeTurn(turn({kind:'get_tender_details',tender_id:'a',details:{tender:{id:'b'}}},[{type:'open_tender',tender_id:'a'}])));
});
test('typed selection sends conversation and ID while arbitrary outgoing actions never reach fetch',async()=>{
 const {createApi}=await import('../src/api.mjs');const calls=[];
 const api=createApi({fetchImpl:async(url,opts)=>{calls.push({url,body:JSON.parse(opts.body)});return {ok:true,status:200,headers:{get:()=> 'application/json'},json:async()=>({status:'ok',screen:'assistant'})};}});
 const request={request_id:'req',conversation_id:'conversation',text:'افتح المناقصة المحددة',client:'aqsa-live',action:{type:'open_tender',tender_id:'selected-2'}};
 await api.turn(request);assert.deepEqual(calls[0].body,request);
 await assert.rejects(()=>api.turn({...request,action:{type:'print_document',tender_id:'selected-2'}}));
 assert.equal(calls.length,1);
});
test('abandoning an in-flight turn clears uncertain conversation selection and keeps background job',()=>{
 assert.equal(typeof model.abandonPendingView,'function');
 const job={job_id:'already-sent',state:'running'};
 const next=model.abandonPendingView({conversationId:'old',activeResults:[{id:'old'}],selectedId:'old',view:'analysis',idleTenders:[{id:'feed'}],job},'fresh');
 assert.equal(next.conversationId,'fresh');assert.deepEqual(next.activeResults,[]);assert.equal(next.selectedId,'');assert.equal(next.view,'idle');assert.equal(next.job,job);assert.equal(next.idleTenders[0].id,'feed');
});
