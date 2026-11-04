import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {COMMAND_GROUPS,QUICK,APP_PAGES,commandGroups,tenderCommands,appPages} from '../src/commands.mjs';
import {classifyOfficeCommand} from '../src/office-intents.mjs';
import {stageCommand} from '../src/board.mjs';
import {parseIntent} from '../../aqsa-executor/intents.mjs';

// كل زر لازم يوصل لنفس الأمر اللي يوصله الحچي: محلي بالشاشة، أو نية معروفة بالخادم.
const expected={
 'اعرض المناقصات':'local:show_tenders','مناقصات كركوك':'local:filter_governorate','مناقصات بغداد':'local:filter_governorate',
 'مناقصات نينوى':'local:filter_governorate','مناقصات صلاح الدين':'local:filter_governorate','رجعني':'local:show_home',
 'حللها':'server:analyze_tender','احسب كلفتها':'server:estimate_cost','اقرا تفاصيل المناقصة':'local:read_selected',
 'موعد الغلق':'local:deadline_selected','الموردين':'server:search_suppliers','ندخل بيها':'server:enter_tender',
 'جهز حزمة العطاء':'server:prepare_tender_package','كتاب تخويل':'server:create_authorization_letter_draft',
 'كتاب تمديد':'server:create_extension_request_draft','اطبع المناقصة':'local:print_selected',
 'تقرير حالة اللابتوب':'server:device_report','وين اللابتوب':'server:get_laptop_status','الطابعات':'server:device_report',
 'حالة الطلب':'server:get_job_status','شنو الاشعارات':'local:notifications','افحص الصوت':'local:sound_check',
 'وقف':'local:stop','ملء الشاشة':'local:fullscreen'
};
function route(text){
 const local=classifyOfficeCommand(text)||stageCommand(text);
 return local?'local:'+local.type:'server:'+parseIntent(text,{}).intent;
}
test('every button sends a sentence Suhail already understands, to the same command',()=>{
 const said=[...COMMAND_GROUPS.flatMap(g=>g.items),...QUICK].filter(c=>c.say);
 for(const c of said)assert.equal(route(c.say),expected[c.say],c.label+' ← «'+c.say+'»');
 assert.equal(Object.keys(expected).length,new Set(said.map(c=>c.say)).size,'every button phrase is covered');
});
test('typed buttons start the server search the same way the voice does',()=>{
 assert.equal(parseIntent('دور مناقصات صيانة',{}).intent,'search_tenders');
 assert.equal(parseIntent('دور مستندات عقد',{}).intent,'search_documents');
 for(const c of COMMAND_GROUPS.flatMap(g=>g.items).filter(c=>c.fill))assert.match(c.fill,/ $/);
});
test('the manager does not get Harith-only buttons; Harith gets everything',()=>{
 const director=commandGroups('director');
 assert.ok(!director.some(g=>g.id==='laptop'));
 assert.ok(!tenderCommands('director').some(c=>c.say==='جهز حزمة العطاء'));
 assert.ok(tenderCommands('director').some(c=>c.say==='حللها'));
 assert.equal(commandGroups('owner').flatMap(g=>g.items).length,COMMAND_GROUPS.flatMap(g=>g.items).length);
});
test('the menu links to the full app pages; the manager only gets decisions',()=>{
 const owner=appPages('owner');
 assert.ok(owner.filter(p=>/^\/hq#[a-z]+$/.test(p.href)).length>=10);
 assert.ok(owner.some(p=>p.href==='/suhail-app/health.html'));
 assert.deepEqual(appPages('director').map(p=>p.href),['/hq#decisions']);
 const hq=readFileSync(new URL('../../hq.html',import.meta.url),'utf8');
 const names=/navNames=\{([^}]*)\}/.exec(hq)[1];
 for(const p of APP_PAGES.filter(p=>p.page))assert.match(names,new RegExp('(?:^|,)'+p.page+':'),p.page+' is a real page in the app');
});
