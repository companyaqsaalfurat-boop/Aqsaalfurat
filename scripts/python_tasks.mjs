// Windows / macOS / Linux Python script runner. Avoids cmd.exe shell glob/quote differences.
import {spawnSync} from 'node:child_process';
import {readdirSync} from 'node:fs';
import {join} from 'node:path';

const tasks = process.argv[2];
if (!['build', 'check'].includes(tasks)) {
  console.error('Usage: node scripts/python_tasks.mjs build|check');
  process.exit(2);
}
function choices() {
  const out=[];
  if(process.env.SUHAIL_PYTHON_EXE){
    out.push({exe:process.env.SUHAIL_PYTHON_EXE,
      prefix:(process.env.SUHAIL_PYTHON_ARGS||'').trim().split(/\s+/).filter(Boolean)});
  } else if (process.platform === 'win32') {
    out.push({exe:'py',prefix:['-3']},{exe:'python',prefix:[]},{exe:'python3',prefix:[]});
  } else {
    out.push({exe:'python3',prefix:[]},{exe:'python',prefix:[]});
  }
  return out;
}
function locatePython(){
  for (const candidate of choices()) {
    const probe=spawnSync(candidate.exe,[...candidate.prefix,'-c',
      'import sys; print("SUHAIL_PYTHON_OK" if sys.version_info >= (3,10) else "PYTHON_TOO_OLD")'],
      {encoding:'utf8',timeout:15000,windowsHide:true});
    if(probe.status===0 && probe.stdout?.trim()==='SUHAIL_PYTHON_OK') return candidate;
  }
  throw Error('A working Python 3.10+ executable is required. Windows Store aliases are not Python.');
}
const python=locatePython();
function run(args){
  const shown=[python.exe,...python.prefix,...args].join(' ');
  console.log('Executing Python task:',shown);
  const child=spawnSync(python.exe,[...python.prefix,...args],{
    stdio:'inherit',windowsHide:true
  });
  if(child.error)throw child.error;
  if(child.status!==0)process.exit(child.status??1);
}
if(tasks==='build'){
  run(['bot/build.py']);
  run(['bot/cloudflare/build.py']);
}else{
  run(['-m','unittest','discover','-s','tests','-p','test_*.py']);
  const files=readdirSync('bot/laptop/factory').filter(n=>n.endsWith('.py')).sort()
    .map(n=>join('bot/laptop/factory',n));
  if(!files.length)throw Error('No Python files found for compile check');
  // Explicit file names: Windows cmd.exe does NOT expand *.py.
  run(['-m','py_compile',...files]);
  run(['scripts/safety_scan.py']);
}
