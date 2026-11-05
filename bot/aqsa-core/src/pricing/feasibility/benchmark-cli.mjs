#!/usr/bin/env node
// Offline P7 only. Never prints sample contents, documents or price source text.
import {readFileSync,writeFileSync,statSync} from 'node:fs';
import {runLocalBenchmark} from './benchmark.mjs';
const [file,date,dest]=process.argv.slice(2);
if(!file||!date||!dest){
  process.stderr.write('Usage: node benchmark-cli.mjs anonymized-samples.json YYYY-MM-DD result.json\n');
  process.exitCode=2;
}else{
  try{
    if(statSync(file).size>1024*1024)throw Error('benchmark_input_too_large');
    const parsed=JSON.parse(readFileSync(file,'utf8'));
    if(!Array.isArray(parsed?.samples))throw Error('benchmark_samples_required');
    const report=runLocalBenchmark(parsed.samples,{as_of:date});
    writeFileSync(dest,JSON.stringify(report,null,2)+'\n',{encoding:'utf8',flag:'wx',mode:0o600});
    process.stdout.write(`P7 local only: ${report.samples} cases; ${report.sample_counts.measured} measured; market accuracy UNVERIFIED\n`);
  }catch(e){
    // Do not emit raw source content, file names or exception stacks.
    const code=/^[a-z_]+$/i.test(e?.message||'')?e.message:'benchmark_failed';
    process.stderr.write('P7 ERROR: '+code+'\n');process.exitCode=1;
  }
}
