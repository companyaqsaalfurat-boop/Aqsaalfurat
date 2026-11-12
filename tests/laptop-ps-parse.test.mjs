// Syntax check of every PowerShell script that runs on the office laptop, with the real PowerShell parser.
// Parsing only: nothing is executed. Skipped where pwsh is missing (the cloud sessions); runs in CI (ubuntu-latest ships pwsh).
// Why: agent.ps1 reaches the laptop through `update` and a syntax error there would take the office laptop offline.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readdirSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT=join(dirname(fileURLToPath(import.meta.url)),'..');
const PWSH=process.env.AQSA_PWSH||'pwsh';
const hasPwsh=spawnSync(PWSH,['-NoProfile','-c','1'],{encoding:'utf8'}).status===0;
// In CI (GitHub sets CI=true) a missing pwsh is a failure, not a skip: a green CI run must mean the scripts were parsed.
const inCI=process.env.CI==='true';
const skip=hasPwsh||inCI?false:'pwsh not installed (set AQSA_PWSH)';
const PARSE=`$t=$null;$e=$null
[System.Management.Automation.Language.Parser]::ParseFile($env:AQSA_PS_FILE,[ref]$t,[ref]$e)|Out-Null
foreach($x in $e){"$($x.Extent.StartLineNumber): $($x.Message)"}
exit $e.Count`;

const scripts=readdirSync(join(ROOT,'bot/laptop')).filter(f=>f.endsWith('.ps1')).sort();

test('the laptop PowerShell scripts exist',()=>{
 assert.ok(scripts.includes('agent.ps1'));
});

for(const name of scripts){
 test(`PowerShell parser: bot/laptop/${name} has no syntax errors`,{skip},()=>{
  assert.ok(hasPwsh,'pwsh is required in CI to parse the laptop scripts');
  const r=spawnSync(PWSH,['-NoProfile','-NonInteractive','-Command',PARSE],
   {encoding:'utf8',env:{...process.env,AQSA_PS_FILE:join(ROOT,'bot/laptop',name)},timeout:60000});
  assert.equal(r.status,0,`parse errors in ${name}:\n${r.stdout}${r.stderr}`);
 });
}
