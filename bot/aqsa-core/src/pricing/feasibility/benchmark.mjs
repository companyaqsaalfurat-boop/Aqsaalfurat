// P7 local benchmark harness. Sample IDs only, no raw private fields in reports.
import {ensure,id,plain,isoDate} from '../../shared.mjs';
import {decimal,divide,format,multiply,HUNDRED} from '../../costing/decimal.mjs';
import {priceFeasibility,isPriceEngineEnabled} from './engine.mjs';

const forbidden=['company_name','supplier_name','person_name','phone','email','address','document','client_name'];
const absolut=v=>v<0n?-v:v;
export function runLocalBenchmark(samples,{as_of}={}){
  isoDate(as_of,'benchmark_date');
  ensure(Array.isArray(samples)&&samples.length<=200,'invalid_benchmark_samples');
  const results=[],seen=new Set();
  for(const sample of samples){
    ensure(plain(sample),'invalid_benchmark_sample');
    id(sample.case_id,'case_id');ensure(!seen.has(sample.case_id),'duplicate_case_id');seen.add(sample.case_id);
    ensure(sample.anonymized===true,'benchmark_anonymization_required');
    for(const k of forbidden)ensure(!(k in sample),'benchmark_sensitive_field_rejected');
    ensure(sample.input?.synthetic===true || sample.reference_kind==='field_reference',
      'benchmark_origin_must_be_explicit');
    ensure(sample.input?.as_of===as_of,'benchmark_date_mismatch');
    let actual=null;
    if(sample.expected_cost_iqd!==undefined&&sample.expected_cost_iqd!==null){
      actual=decimal(sample.expected_cost_iqd,'expected_cost_iqd');
      ensure(actual>0n,'invalid_expected_cost');
    }
    const calculated=priceFeasibility(sample.input);
    const found=calculated.total_point_iqd===null?null:decimal(calculated.total_point_iqd,'computed_cost_iqd');
    const ae=actual===null||found===null?null:absolut(found-actual);
    const ape=ae===null?null:format(multiply(divide(ae,actual),HUNDRED),4);
    results.push({case_id:sample.case_id,completeness:found===null?'blocked':'calculated_preview',
      sample_kind:sample.input.synthetic?'synthetic_test':'field_reference',
      error_abs_iqd:ae===null?null:format(ae,0),error_percent:ape,
      risks:calculated.risks.map(x=>x.code),priced_lines:calculated.coverage.priced_lines,
      total_lines:calculated.coverage.total_lines});
  }
  const measured=results.filter(r=>r.error_percent!==null);
  const sum=measured.reduce((a,r)=>a+decimal(r.error_percent),0n);
  return {harness:'P7_local_only',as_of,samples:results.length,
    sample_counts:{measured:measured.length,blocked:results.length-measured.length,
      synthetic:results.filter(x=>x.sample_kind==='synthetic_test').length,
      field_reference:results.filter(x=>x.sample_kind==='field_reference').length},
    mean_absolute_percentage_error:measured.length?format(sum/BigInt(measured.length),4):null,
    market_accuracy_verified:false,production_ready:false,results};
}
export function rolloutDecision(env={},proof={}){
  // Feature remains disabled unless explicitly enabled AND all integration gates
  // (not merely local synthetic tests) are independently evidenced.
  const required=['P0_guard','all_agents_merged','T19_build_check','T20_version_consistency',
    'acl_verified','iraqi_live_sample_verified','owner_approval','rollback_rehearsed'];
  const missing=required.filter(k=>proof[k]!==true);
  return {default_enabled:false,requested_enabled:isPriceEngineEnabled(env),
    can_enable:isPriceEngineEnabled(env)&&missing.length===0,
    status:!isPriceEngineEnabled(env)?'disabled':missing.length?'blocked':'eligible_for_staged_activation',
    missing_gates:missing,
    rollback:{set_env:'SUHAIL_PRICE_ENGINE_ENABLED=0',
      action:'unmount_price_routes_and_restore_previous_version', requires_operator:true}};
}
