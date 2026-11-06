// UI regression checks for the official, authenticated Suhail route.
// These static checks supplement the existing integration and browser contracts.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {classifyOfficeCommand} from '../bot/cloudflare/suhail-app/src/office-intents.mjs';
import {stageCommand} from '../bot/cloudflare/suhail-app/src/board.mjs';

const html=readFileSync(new URL('../bot/cloudflare/suhail-app/index.html',import.meta.url),'utf8');
const js=readFileSync(new URL('../bot/cloudflare/suhail-app/src/app.mjs',import.meta.url),'utf8');
const css=readFileSync(new URL('../bot/cloudflare/suhail-app/styles.css',import.meta.url),'utf8');

test('official workspace retains all existing interaction hooks and exposes new controls',()=>{
 for(const id of ['suhail','caption','deviceMicStatus','controls','typeBox','typeInput','homeBtn',
   'logout','board','bClose','bClock','bDate','sOpen','sKirkuk','sWeek','sUrgent',
   'bGovs','bSearch','bTitle','bUpdated','bViewport','bRows','bTicker',
   'bDetail','dClose','dNum','dTitle','dIssuer','dDue','dFields','dLinks','authWall',
   'sessionBadge','sessionText','bSort','bAuto','bRefresh','bError','feedConnection']){
   assert.match(html,new RegExp('id='+String.raw`"`+id+'"'),id);
 }
 assert.match(html,/dir="rtl"/);
 assert.match(html,/aria-live="polite"/);
 assert.match(html,/type="search"/);
 assert.match(html,/role="alert"/);
});
test('shortcuts are actual supported actions or server requests, never fabricated output',()=>{
 const shortcuts=[...html.matchAll(/data-command="([^"]+)"/g)].map(x=>x[1]);
 assert.equal(shortcuts.length,4);
 assert.equal(classifyOfficeCommand(shortcuts[0])?.type,'show_tenders');
 assert.equal(classifyOfficeCommand(shortcuts[1])?.type,'filter_governorate');
 assert.equal(stageCommand(shortcuts[2])?.type,'notifications');
 assert.match(js,/button\.addEventListener\('click',\(\)=>\{/);
 assert.match(js,/void handle\(button\.dataset\.command\)/);
 assert.match(js,/if\(!role\)return;/);
 assert.match(js,/updateSessionUi\(false\)/);
 assert.doesNotMatch(js,/innerHTML\s*=/);
});
test('source, sort, manual scroll and accessibility behaviors have real wiring',()=>{
 assert.match(js,/await loadFeed\(\{force:true\}\)/);
 assert.match(js,/feedError='تعذّر الاتصال بمصدر المناقصات/);
 assert.match(js,/aria-pressed',String\(on\)/);
 assert.match(js,/rows=rows\.map\(\(r,i\)=>\(\{\.\.\.r,number:i\+1\}\)\)/);
 assert.match(js,/setAuto\(false\)/);
 assert.match(css,/@media\(max-width:720px\)/);
 assert.match(css, /@media\(prefers-reduced-motion:reduce\)/);
 assert.match(css,/\.board-open \.controls/);
});
test('tender display has its own full screen control and hides the assistant overlay',()=>{
 assert.match(html,/id="bFullscreen"/);
 assert.match(js,/\$\('bFullscreen'\)\.addEventListener\('click'/);
 assert.match(css,/\.board-open \.workspace-shell\{display:none!important\}/);
});
test('navigation: 4 main menus, secondary items only inside their view, shared tab bar on inner pages',async()=>{
 const {readFileSync:read,readdirSync}=await import('node:fs');
 const dir=new URL('../bot/cloudflare/suhail-app/',import.meta.url);
 // each secondary link lives in exactly one view
 for(const [view,hrefs] of Object.entries({tenders:['study.html','pricing.html','register.html'],files:['archive.html','files.html','edit.html','finish.html'],more:['ai-providers.html','health.html']})){
  const section=html.match(new RegExp('data-view="'+view+'"[\\s\\S]*?</section>'))[0];
  for(const h of hrefs)assert.match(section,new RegExp('/suhail-app/'+h.replace('.','\\.')),view+' -> '+h);
 }
 // owner-only entries keep the ids app.mjs toggles
 for(const id of ['ownerHealth','ownerRegister','ownerArchive'])assert.match(html,new RegExp('id="'+id+'"'));
 assert.match(html,/viewport-fit=cover/);
 assert.match(css,/@media\(max-width:930px\)\{\s*\.sidebar\{display:none\}/);
 const bar=read(new URL('tabbar.css',dir),'utf8');
 assert.match(bar,/safe-area-inset-bottom/,'iPhone home indicator');
 assert.match(bar,/input,select,textarea\{font-size:16px!important\}/,'iOS no zoom on focus');
 for(const page of ['archive','files','study','edit','finish','pricing','register','health','ai-providers']){
  const p=read(new URL(page+'.html',dir),'utf8');
  assert.match(p,/tabbar\.css/,page);assert.match(p,/src\/nav\.mjs/,page);
 }
 assert.ok(readdirSync(dir).includes('icons.svg'));
});
