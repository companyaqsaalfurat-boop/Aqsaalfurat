// DOM contract checks without a browser dependency. Visual/device checks are separate.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {understand} from '../bot/cloudflare/live-core.js';
function harness(fetcher){
  class Element {
    constructor(){this.children=[];this.textContent='';this.hidden=false;this.value='';this.checked=false;this.disabled=false;this.dataset={};this.attrs={};this.classes=new Set();this.classList={toggle:(key,force)=>{const on=force??!this.classes.has(key);on?this.classes.add(key):this.classes.delete(key);return on}}}
    append(...children){this.children.push(...children)}
    replaceChildren(...children){this.children=children}
    setAttribute(k,v){this.attrs[k]=v}
  }
  const html=readFileSync(new URL('../bot/cloudflare/live.html',import.meta.url),'utf8');
  const elements=Object.fromEntries([...html.matchAll(/id="([^"]+)"/g)].map(m=>[m[1],new Element()]));
  elements.workspace.hidden=true;elements.logout.hidden=true;elements['idle-seconds'].value='120';
  const document={hidden:false,body:new Element(),getElementById:id=>elements[id],createElement:()=>new Element(),querySelectorAll:()=>[],addEventListener(){}};
  const recognizers=[];let aborted=0;
  class Recognition {constructor(){recognizers.push(this)}start(){this.onstart?.()}abort(){aborted++}}
  const sandbox={document,window:{SpeechRecognition:Recognition,speechSynthesis:{cancel(){},getVoices:()=>[]},addEventListener(){}},understand,fetch:fetcher,AbortSignal,Date,Map,SpeechSynthesisUtterance:class{},setInterval:()=>1,clearInterval(){},setTimeout:()=>1,clearTimeout(){}};
  vm.createContext(sandbox);vm.runInContext(readFileSync(new URL('../bot/cloudflare/live-app.js',import.meta.url),'utf8').replace(/^import .*\n/,''),sandbox);
  return {elements,recognizers,aborted:()=>aborted,submit:()=>elements['login-form'].onsubmit({preventDefault(){}}),refresh:()=>vm.runInContext('refresh()',sandbox),run:command=>{elements.command.value=command;elements['command-form'].onsubmit({preventDefault(){}})}};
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
