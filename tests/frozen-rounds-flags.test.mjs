import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync,existsSync} from 'node:fs';
import {join} from 'node:path';
// أعلام الجولات المجمّدة (docs/ROUNDS_R16_R21_DECISION_AR.md): لازم تبقى مطفية.
const root=new URL('..',import.meta.url).pathname;
const FLAGS=['SUHAIL_R19_PILOT','SUHAIL_R20_PROCEDURES_PILOT','SUHAIL_REMOTE_REVIEW_PILOT'];
const ON='(?:["\']\\s*(?:1|true|yes|on)\\s*["\']|(?:1|true)\\b)';
const CONFIG_FILE=/^(wrangler.*\.(jsonc?|toml)|\.env.*|\.dev\.vars.*)$/i;
function configFiles(dir,depth=0){
  const out=[];
  for(const e of readdirSync(dir,{withFileTypes:true})){
    if(e.name==='node_modules'||e.name==='.git'||e.name==='.claude')continue;
    const p=join(dir,e.name);
    if(e.isDirectory()){if(depth<3)out.push(...configFiles(p,depth+1));}
    else if(CONFIG_FILE.test(e.name))out.push(p);
  }
  return out;
}
const strip=t=>t.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\/[^\n]*|\/\*[\s\S]*?\*\//g,m=>m.startsWith('//')||m.startsWith('/*')?'':m);
test('أعلام R19/R20/المراجعة عن بعد مطفية بملفات الإعدادات',()=>{
  const files=configFiles(root);
  assert.ok(files.some(f=>f.endsWith('wrangler.jsonc')),'wrangler.jsonc ما انلكى');
  for(const f of files){
    const text=strip(readFileSync(f,'utf8'));
    for(const flag of FLAGS){
      const re=new RegExp(`["']?${flag}["']?\\s*[:=]\\s*${ON}`,'i');
      assert.ok(!re.test(text),`علم مجمّد مفعّل: ${flag} بالملف ${f.slice(root.length)}. شوف docs/ROUNDS_R16_R21_DECISION_AR.md`);
    }
  }
});
test('الوسيط يتحقق من العلم بـ ===\'1\' وما بيه افتراضي مفعّل',()=>{
  for(const rel of ['bot/cloudflare/aqsa-integration/worker.mjs','bot/single/worker.js']){
    const code=readFileSync(join(root,rel),'utf8');
    for(const flag of FLAGS){
      if(!code.includes(flag))continue;
      assert.ok(code.includes(`env.${flag}==='1'`),`${rel}: شرط الإطفاء ل ${flag} انشال`);
      const on=new RegExp(`${flag}\\s*(?:\\|\\||\\?\\?|:|=(?!=))\\s*${ON}`);
      assert.ok(!on.test(code),`${rel}: ${flag} له افتراضي مفعّل`);
    }
  }
});
test('الأعلام الثلاثة ما انفعّلت ببيئة الفحص',()=>{
  for(const flag of FLAGS)assert.ok(!['1','true','yes','on'].includes(String(process.env[flag]||'').toLowerCase()),`${flag} مفعّل ببيئة التشغيل`);
});
test('وثيقة القرار موجودة',()=>assert.ok(existsSync(join(root,'docs/ROUNDS_R16_R21_DECISION_AR.md'))));
