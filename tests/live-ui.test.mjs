// DOM contract checks without a browser dependency. Visual/device checks are separate.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {understand} from '../bot/cloudflare/live-core.js';
function harness(fetcher,{clockOffset=0,voices=[]}={}){
  class Element {
    constructor(){this.children=[];this.textContent='';this.hidden=false;this.value='';this.checked=false;this.disabled=false;this.dataset={};this.attrs={};this.classes=new Set();this.classList={toggle:(key,force)=>{const on=force??!this.classes.has(key);on?this.classes.add(key):this.classes.delete(key);return on}}}
    append(...children){this.children.push(...children)}
    replaceChildren(...children){this.children=children}
    setAttribute(k,v){this.attrs[k]=v}
  }
  const html=readFileSync(new URL('../bot/cloudflare/live.html',import.meta.url),'utf8');
  const elements=Object.fromEntries([...html.matchAll(/id="([^"]+)"/g)].map(m=>[m[1],new Element()]));
  elements.workspace.hidden=true;elements.logout.hidden=true;elements['costing-panel'].hidden=true;elements['cost-result'].hidden=true;elements['idle-seconds'].value='120';
  const document={hidden:false,body:new Element(),getElementById:id=>elements[id],createElement:()=>new Element(),querySelectorAll:()=>[],addEventListener(){}};
  const recognizers=[];let aborted=0;
  const utterances=[];
  class Recognition {constructor(){recognizers.push(this)}start(){this.onstart?.()}abort(){aborted++}}
  class ClientDate extends Date {static now(){return Date.now()+clockOffset}}
  const sandbox={document,window:{SpeechRecognition:Recognition,speechSynthesis:{cancel(){},getVoices:()=>voices,speak:u=>utterances.push(u)},addEventListener(){}},understand,fetch:fetcher,AbortSignal,AbortController,Date:ClientDate,performance,Map,TextDecoder,SpeechSynthesisUtterance:class{},setInterval:()=>1,clearInterval(){},setTimeout:()=>1,clearTimeout(){}};
  vm.createContext(sandbox);vm.runInContext(readFileSync(new URL('../bot/cloudflare/live-app.js',import.meta.url),'utf8').replace(/^import .*\n/,''),sandbox);
  return {elements,recognizers,utterances,mode:()=>document.body.dataset.mode,aborted:()=>aborted,submit:()=>elements['login-form'].onsubmit({preventDefault(){}}),refresh:()=>vm.runInContext('refresh()',sandbox),run:command=>{elements.command.value=command;elements['command-form'].onsubmit({preventDefault(){}})}};
}
const payload={ok:true,demo:true,items:[{id:'a',title:'اختبار',gov:'كركوك'}],at:Date.now(),total:1,laptop:null};
test('locking while login is in flight never reopens the screen',async()=>{
  let resolve;const h=harness(()=>new Promise(r=>resolve=r));h.elements.pin.value='demo-preview-only';const pending=h.submit();
  h.elements.logout.onclick();resolve(Response.json(payload));await pending;
  assert.equal(h.elements.workspace.hidden,true);assert.equal(h.elements.logout.hidden,true);
});
test('manual microphone, mute, stale speech callbacks and side-effect requests stay safe',async()=>{
  const requests=[];const h=harness(async(...args)=>{requests.push(args);return Response.json(payload)});
  h.elements.pin.value='demo-preview-only';await h.submit();assert.equal(h.elements.workspace.hidden,false);
  assert.equal(h.recognizers.length,0,'no listening on load or login');
  h.elements['voice-consent'].checked=true;h.elements['voice-consent'].onchange();h.elements.mic.onclick();
  const rec=h.recognizers[0];assert.equal(rec.continuous,false);assert.equal(rec.lang,'ar-IQ');
  h.elements.mute.onclick();rec.onresult({results:[[{transcript:'مناقصات كركوك'}]]});
  assert.equal(h.elements.transcript.textContent,'','muted late results must be ignored');assert.ok(h.aborted()>0);
  h.elements.command.value='اطبع الثانية';h.elements['command-form'].onsubmit({preventDefault(){}});
  assert.match(h.elements.answer.textContent,/ما سجلت ولا أرسلت/);assert.equal(requests.length,1,'only cache GET; no job request');
  assert.equal(requests[0][0],'/live/data');h.elements.logout.onclick();assert.equal(h.elements.pin.value,'');assert.equal(h.elements.cards.children.length,0);
});
test('idle ordinal references follow visible cards rather than an old search',async()=>{
  const items=[{id:'a',title:'A',gov:'كركوك'},{id:'b',title:'B',gov:'كركوك'},{id:'c',title:'C',gov:'بغداد'},{id:'d',title:'D',gov:'كركوك'}];
  const h=harness(async()=>Response.json({...payload,items}));h.elements.pin.value='demo-preview-only';await h.submit();
  h.run('مناقصات كركوك');h.elements['return-idle'].onclick();h.run('شوف الثالثة');
  assert.equal(h.elements['detail-title'].textContent,'C');
});
test('refresh reconciles visible detail and removed tenders with updated cache metadata',async()=>{
  let current={...payload,items:[{id:'a',title:'old title',gov:'كركوك',close:'old close'}]};
  const h=harness(async()=>Response.json(current));h.elements.pin.value='demo-preview-only';await h.submit();h.elements.cards.children[0].onclick();
  assert.equal(h.elements['detail-title'].textContent,'old title');
  current={...current,at:Date.now(),items:[{id:'a',title:'NEW TITLE',gov:'كركوك',close:'NEW CLOSE'}]};await h.refresh();
  assert.equal(h.elements['detail-title'].textContent,'NEW TITLE');
  assert.ok(h.elements['detail-fields'].children.some(x=>x.textContent==='NEW CLOSE'));
  current={...current,items:[]};await h.refresh();assert.equal(h.elements.detail.hidden,true);assert.match(h.elements.answer.textContent,/ما عادت/);
});

test('status requests use cached, redacted metadata and never claim confirmed execution',async()=>{
  const requests=[];
  const current={...payload,laptop:{seen:Date.now(),online:true},tasks:{available:true,source:'nexus-reported',items:[
    {id:'a1',title:'<img src=x onerror=alert(1)>',status:'done',updated:Date.now()}
  ]}};
  const h=harness(async(...args)=>{requests.push(args);return Response.json(current)});
  h.elements.pin.value='demo-preview-only';await h.submit();
  h.run('وين وصلت المهمة اللي طلبتها؟');
  assert.equal(h.elements['status-panel'].hidden,false);assert.equal(h.elements.detail.hidden,true);
  assert.match(h.elements.answer.textContent,/مو تأكيد تنفيذ/);
  const row=h.elements['status-items'].children[0];assert.equal(row.children[0].textContent,current.tasks.items[0].title);
  assert.match(row.children[1].textContent,/مُبلّغ عنها منجزة/);
  h.run('الحاسبة متصلة؟');assert.match(h.elements.answer.textContent,/نبضة حديثة/);
  assert.equal(requests.length,1,'status intents do not enqueue or call an LLM');
  h.elements['return-idle'].onclick();assert.equal(h.elements['status-panel'].hidden,true);
  h.elements.logout.onclick();assert.equal(h.elements['status-items'].children.length,0);
});
test('status display distinguishes hidden, unavailable, empty and expired observations',async()=>{
  let current={...payload,tasks:null};const h=harness(async()=>Response.json(current));
  h.elements.pin.value='manager-test';await h.submit();h.run('حالة المهام');
  assert.match(h.elements.answer.textContent,/الصلاحية/);
  current={...payload,tasks:{available:false,source:'nexus-reported',items:[]}};await h.refresh();
  assert.match(h.elements.answer.textContent,/تعذّر/);
  current={...payload,tasks:{available:true,source:'nexus-reported',items:[]}};await h.refresh();
  assert.match(h.elements.answer.textContent,/ماكو مهام/);
  current={...current,laptop:{online:true,seen:Date.now()-11*60000}};await h.refresh();h.run('حالة الحاسبة');
  assert.match(h.elements.answer.textContent,/ماكو نبضة حديثة/);
  h.run('مناقصات كركوك');assert.equal(h.elements['status-panel'].hidden,true);
});

test('heartbeat age follows server observation time despite a wrong laptop browser clock',async()=>{
  const now=Date.now();
  for(const clockOffset of [-3600000,3600000]){
    const h=harness(async()=>Response.json({...payload,now,laptop:{seen:now-60000,online:true}}),{clockOffset});
    h.elements.pin.value='demo-preview-only';await h.submit();h.run('حالة الحاسبة');
    assert.match(h.elements.answer.textContent,/بيها نبضة حديثة/);
  }
});

test('late speech callbacks cannot mutate a locked screen or override a newer task view',async()=>{
  const h=harness(async()=>Response.json(payload),{voices:[{localService:true,lang:'ar-IQ'}]});
  h.elements.pin.value='demo-preview-only';await h.submit();h.elements.speak.checked=true;
  h.run('مرحبا');const old=h.utterances[0];old.onstart();assert.equal(h.mode(),'speaking');
  h.run('حالة المهام');old.onend();assert.equal(h.mode(),'work');
  const current=h.utterances[1];current.onstart();current.onend();assert.equal(h.mode(),'work');
  h.elements.logout.onclick();const label=h.elements.state.textContent;
  current.onstart();current.onend();current.onerror();assert.equal(h.elements.state.textContent,label);
});

const costReport={schemaVersion:1,currency:'IQD',as_of:'2026-10-20',complete:true,known_subtotal:'200',estimate_total:'200',target_price:'200',contract_profit:null,
  charges:{overhead:'0',risk:'0',tax:'0'},policy:{profit_mode:'markup',tax_basis:'no_tax_requested'},warnings:[],missing:[],
  lines:[{id:'row-1',material_id:'<img src=x onerror=alert(1)>',unit:'m',quantity:'2',amount:'200',historical:false,
    price:{amount:'100',currency:'IQD',source:'synthetic-only',observed_on:'2026-10-19',location:'fixture',verification:'verified'}}]};
test('cost calculator appears only for explicit local demo capability and displays real report',async()=>{
  const requests=[];const h=harness(async(path,options)=>{
    requests.push([path,options]);
    if(path==='/live/data')return Response.json({...payload,capabilities:{local_costing:true}});
    if(path==='/live/costing/example')return Response.json({fixture:'synthetic-only'});
    return Response.json({ok:true,preview:true,source:'local-python-calculator',report:costReport});
  });
  h.elements.pin.value='demo-preview-only';await h.submit();assert.equal(h.elements['costing-panel'].hidden,false);
  await h.elements['cost-example'].onclick();await h.elements['cost-calculate'].onclick();
  assert.equal(h.elements['cost-result'].hidden,false);assert.match(h.elements['cost-result-title'].textContent,/جاهزة/);
  assert.ok(h.elements['cost-summary'].children.some(el=>el.textContent==='200 دينار'));
  assert.equal(h.elements['cost-lines'].children[0].children[0].textContent,'<img src=x onerror=alert(1)>');
  assert.equal(requests[2][0],'/live/costing');assert.equal(requests[2][1].method,'POST');
  h.elements.logout.onclick();assert.equal(h.elements['costing-panel'].hidden,true);assert.equal(h.elements['cost-lines'].children.length,0);
});
test('non-demo and missing capability cannot invoke the local calculator',async()=>{
  for(const item of [payload,{...payload,demo:false,capabilities:{local_costing:true}}]){
    const requests=[];const h=harness(async(...args)=>{requests.push(args);return Response.json(item)});
    h.elements.pin.value='demo-preview-only';await h.submit();assert.equal(h.elements['costing-panel'].hidden,true);
    await h.elements['cost-calculate'].onclick();assert.equal(requests.length,1);
  }
});
test('locking or a newer request while costing is pending discards late results',async()=>{
  for(const cancel of ['lock','command']){
    let resolve;const h=harness(async(path)=>{
      if(path==='/live/data')return Response.json({...payload,capabilities:{local_costing:true}});
      if(path==='/live/costing/example')return Response.json({fixture:true});
      return new Promise(r=>resolve=r);
    });
    h.elements.pin.value='demo-preview-only';await h.submit();await h.elements['cost-example'].onclick();
    const pending=h.elements['cost-calculate'].onclick();
    if(cancel==='lock')h.elements.logout.onclick();else h.run('مناقصات كركوك');
    resolve(Response.json({ok:true,preview:true,source:'local-python-calculator',report:costReport}));await pending;
    assert.equal(h.elements['cost-result'].hidden,true);assert.equal(h.elements['cost-lines'].children.length,0);
  }
});
test('incomplete and failed calculations never keep an old complete total on screen',async()=>{
  let outcome=Response.json({ok:true,preview:true,source:'local-python-calculator',report:costReport});
  const h=harness(async(path)=>path==='/live/data'?Response.json({...payload,capabilities:{local_costing:true}}):path==='/live/costing/example'?Response.json({fixture:true}):outcome);
  h.elements.pin.value='demo-preview-only';await h.submit();await h.elements['cost-example'].onclick();await h.elements['cost-calculate'].onclick();
  outcome=Response.json({ok:true,preview:true,source:'local-python-calculator',report:{...costReport,complete:false,estimate_total:null,target_price:null,
    missing:[{line_id:'row-1',reason:'missing_price'}]}});
  await h.elements['cost-calculate'].onclick();assert.match(h.elements['cost-result-title'].textContent,/ناقصة/);
  assert.ok(h.elements['cost-summary'].children.some(el=>el.textContent==='غير مكتمل'));
  outcome=Response.json({ok:false},{status:503});await h.elements['cost-calculate'].onclick();
  assert.equal(h.elements['cost-result'].hidden,true);assert.equal(h.elements['cost-summary'].children.length,0);
});

test('a late file read after a new request cannot silently supply calculator input',async()=>{
  const requests=[];const h=harness(async(...args)=>{requests.push(args);return Response.json({...payload,capabilities:{local_costing:true}})});
  h.elements.pin.value='demo-preview-only';await h.submit();let resolve;
  h.elements['cost-file'].files=[{size:10,text:()=>new Promise(r=>resolve=r)}];
  const pending=h.elements['cost-file'].onchange();h.run('مناقصات كركوك');resolve('{"ignored":true}');await pending;
  await h.elements['cost-calculate'].onclick();assert.equal(requests.length,1);
});
test('capability revocation while calculating clears state and rejects the late response',async()=>{
  let enabled=true,resolve;const h=harness(async path=>{
    if(path==='/live/data')return Response.json({...payload,capabilities:{local_costing:enabled}});
    if(path==='/live/costing/example')return Response.json({fixture:true});
    return new Promise(r=>resolve=r);
  });
  h.elements.pin.value='demo-preview-only';await h.submit();await h.elements['cost-example'].onclick();
  const pending=h.elements['cost-calculate'].onclick();enabled=false;await h.refresh();
  resolve(Response.json({ok:true,preview:true,source:'local-python-calculator',report:costReport}));await pending;
  assert.equal(h.elements['costing-panel'].hidden,true);assert.equal(h.elements['cost-result'].hidden,true);
});
test('fractional contract input and profit method stay visible without being mislabelled incomplete',async()=>{
  const h=harness(async path=>path==='/live/data'?Response.json({...payload,capabilities:{local_costing:true}}):path==='/live/costing/example'?Response.json({fixture:true}):
    Response.json({ok:true,preview:true,source:'local-python-calculator',report:{...costReport,policy:{tax_basis:'provided_contract_value',contract_value:'1000.5',profit_mode:'margin',profit_pct:'20'}}}));
  h.elements.pin.value='demo-preview-only';await h.submit();await h.elements['cost-example'].onclick();await h.elements['cost-calculate'].onclick();
  assert.ok(h.elements['cost-summary'].children.some(el=>el.textContent.includes('1000.5 دينار')));
  assert.ok(h.elements['cost-summary'].children.some(el=>el.textContent.includes('هامش من سعر البيع')));
});

test('CSV selection imports only on calculate, renders source, and clears it on lock',async()=>{
  const calls=[];const h=harness(async(path,options)=>{
    calls.push([path,options]);
    if(path==='/live/data')return Response.json({...payload,capabilities:{local_costing:true}});
    return Response.json({ok:true,preview:true,source:'local-python-boq',report:{...costReport,complete:false,estimate_total:null,target_price:null,missing:[{line_id:'row-1',reason:'missing_price'}]},
      provenance:{filename:'synthetic.csv',sha256:'a'.repeat(64),rows:[{id:'row-1',line:2}]}});
  });
  h.elements.pin.value='demo-preview-only';await h.submit();
  h.elements['cost-file'].files=[{name:'synthetic.csv',size:80,arrayBuffer:async()=>new TextEncoder().encode('id,material_id,unit,quantity\nrow-1,test,m,2').buffer}];
  await h.elements['cost-file'].onchange();assert.equal(calls.length,1);
  await h.elements['cost-calculate'].onclick();
  assert.equal(calls[1][0],'/live/costing/import');
  const input=JSON.parse(calls[1][1].body);assert.equal(input.filename,'synthetic.csv');assert.equal(input.prices.length,0);
  assert.match(h.elements['cost-provenance'].textContent,/synthetic.csv/);
  assert.match(h.elements['cost-result-title'].textContent,/ناقصة/);
  h.elements.logout.onclick();assert.equal(h.elements['cost-provenance'].textContent,'');
});


test('invalid CSV shows a useful source row without keeping an old result',async()=>{
  const h=harness(async path=>path==='/live/data'?Response.json({...payload,capabilities:{local_costing:true}}):
    Response.json({ok:false,error:'invalid_quantity',row:2},{status:400}));
  h.elements.pin.value='demo-preview-only';await h.submit();
  h.elements['cost-file'].files=[{name:'test.csv',size:50,arrayBuffer:async()=>new TextEncoder().encode('invalid').buffer}];
  await h.elements['cost-file'].onchange();await h.elements['cost-calculate'].onclick();
  assert.match(h.elements['cost-message'].textContent,/الكمية/);
  assert.match(h.elements['cost-message'].textContent,/2/);
  assert.equal(h.elements['cost-result'].hidden,true);
});


test('CSV byte decoding preserves BOM for provenance and rejects corrupted UTF8',async()=>{
  const calls=[];const h=harness(async(path,options)=>{calls.push([path,options]);return Response.json({...payload,capabilities:{local_costing:true}})});
  h.elements.pin.value='demo-preview-only';await h.submit();
  h.elements['cost-file'].files=[{name:'bom.csv',size:10,text:async()=> 'silently stripped',arrayBuffer:async()=>new Uint8Array([239,187,191,97]).buffer}];
  await h.elements['cost-file'].onchange();await h.elements['cost-calculate'].onclick();
  assert.equal(JSON.parse(calls[1][1].body).csv,'\ufeffa');
  h.elements['cost-file'].files=[{name:'broken.csv',size:3,text:async()=> 'replacement',arrayBuffer:async()=>new Uint8Array([97,255,98]).buffer}];
  await h.elements['cost-file'].onchange();await h.elements['cost-calculate'].onclick();
  assert.equal(calls.length,2,'invalid source bytes never reach HTTP');
});

const comparison={schemaVersion:1,currency:'IQD',as_of:'2026-10-20',scope:'provided_lines_only_not_procurement_recommendation',quotes:[
  {id:'qa',supplier:'<img src=x onerror=alert(1)>',reference:'test-only',terms:{delivery:'unknown',tax:'excluded'},valid_until:'2026-10-25',validity:'current',comparison_total:'200',report:costReport},
  {id:'qb',supplier:'Expired test',reference:'old-only',terms:{delivery:'included',tax:'unknown'},valid_until:'2026-10-19',validity:'expired',comparison_total:null,report:costReport},
]};
test('explicit quotes JSON uses comparison route and displays expiry and supplied terms without a winner',async()=>{
  const calls=[];const h=harness(async(path,options)=>{calls.push([path,options]);return path==='/live/data'?Response.json({...payload,capabilities:{local_costing:true}}):Response.json({ok:true,preview:true,source:'local-python-quotation-comparison',comparison})});
  h.elements.pin.value='demo-preview-only';await h.submit();
  h.elements['cost-file'].files=[{name:'test.quotes.json',size:20,text:async()=>'{"synthetic":true}'}];
  await h.elements['cost-file'].onchange();await h.elements['cost-calculate'].onclick();
  assert.equal(calls[1][0],'/live/costing/compare');
  assert.match(h.elements['cost-result-title'].textContent,/مقارنة/);
  assert.equal(h.elements['cost-lines'].children[0].children[0].textContent,'<img src=x onerror=alert(1)>');
  const values=h.elements['cost-lines'].children.flatMap(el=>el.children.map(x=>x.textContent)).join(' ');
  assert.match(values,/منتهي/);assert.match(values,/الشحن: غير معروف/);assert.match(values,/الضريبة: مستبعد/);
  h.elements.logout.onclick();assert.equal(h.elements['cost-lines'].children.length,0);
});
test('locking a pending quotation comparison discards the late result',async()=>{
  let resolve;const h=harness(async path=>path==='/live/data'?Response.json({...payload,capabilities:{local_costing:true}}):new Promise(r=>resolve=r));
  h.elements.pin.value='demo-preview-only';await h.submit();
  h.elements['cost-file'].files=[{name:'test.quotes.json',size:2,text:async()=> '{}'}];await h.elements['cost-file'].onchange();
  const pending=h.elements['cost-calculate'].onclick();h.elements.logout.onclick();
  resolve(Response.json({ok:true,preview:true,source:'local-python-quotation-comparison',comparison}));await pending;
  assert.equal(h.elements['cost-result'].hidden,true);assert.equal(h.elements['cost-lines'].children.length,0);
});

test('large quotation output asks to split the batch without showing partial results',async()=>{
  const h=harness(async path=>path==='/live/data'?Response.json({...payload,capabilities:{local_costing:true}}):Response.json({ok:false,error:'comparison_output_too_large'},{status:422}));
  h.elements.pin.value='demo-preview-only';await h.submit();
  h.elements['cost-file'].files=[{name:'large.quotes.json',size:2,text:async()=> '{}'}];await h.elements['cost-file'].onchange();await h.elements['cost-calculate'].onclick();
  assert.match(h.elements['cost-message'].textContent,/دفعات أصغر/);
  assert.equal(h.elements['cost-result'].hidden,true);
});
