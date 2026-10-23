import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {buildTenderHandoff} from '../bot/cloudflare/suhail-app/src/review-handoff.mjs';

// Execute the production download expression and parse its actual bytes.
// This catches corrupt trailers that object-only handoff tests cannot detect.
for(const [file,variable,value] of [
 ['../bot/cloudflare/suhail-app/src/app.mjs','handoff',buildTenderHandoff({id:'DEMO-1',title:'Synthetic tender'},'DEMO_CO_A')],
 ['../bot/local-studio/studio.js','result',{schema:'suhail_review_workflow_manifest_v1',approved:false}]
]){
 test(`${variable} download is valid JSON and retains its payload`,async()=>{
  const source=await readFile(new URL(file,import.meta.url),'utf8');
  const start=source.indexOf(`new Blob([JSON.stringify(${variable},null,2)`);
  assert.notEqual(start,-1,'production JSON download must exist');
  const expression=source.slice(start,source.indexOf(';',start));
  const blob=vm.runInNewContext(expression,{Blob,JSON,[variable]:value});
  assert.equal(blob.type,'application/json');
  assert.deepEqual(JSON.parse(await blob.text()),value);
 });
}
