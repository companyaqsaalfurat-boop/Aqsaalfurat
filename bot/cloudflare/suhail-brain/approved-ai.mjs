/**
 * SUHAIL: explicit paid-AI cutover. Every paid lane is OFF unless the operator
 * separately approves it, supplies a server-side key, an allowlisted model,
 * approved micro-USD prices and a persistent D1 monthly budget.
 * Dots/ChatGPT subscriptions are not API backends for this application.
 */
import {createBudgetedOpenAI} from './provider.mjs';
import {createBudgetedReasoner} from './reasoning.mjs';
import {createVendorClassifier,createVendorReasoner,consensus} from './multi-provider.mjs';
import {createBudgetedClassifier} from '../aqsa-executor/budgeted-ai.mjs';
import {createWordingAdapter} from './wording.mjs';
import {can} from '../aqsa-integration/policy.mjs';

const MODEL=/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const safeNumber=n=>Number.isSafeInteger(n)&&n>=0;
function approvedConfig(raw,model,{expert=false,provider='openai'}={}){
 if(typeof raw!=='string'||raw.length>3000)throw new Error('AI_BUDGET_CONFIGURATION_REQUIRED');
 let value;
 try{value=JSON.parse(raw);}catch{throw new Error('AI_BUDGET_CONFIGURATION_INVALID');}
 if(!value||Array.isArray(value)||typeof value!=='object'||
    value.provider!==provider||value.model!==model||!MODEL.test(model??'')||
    !value.prices||typeof value.prices!=='object'||
    !safeNumber(value.prices.inputMicrosPerMillionTokens)||
    !safeNumber(value.prices.outputMicrosPerMillionTokens)||
    value.prices.inputMicrosPerMillionTokens===0||
    value.prices.outputMicrosPerMillionTokens===0||
    !safeNumber(value.maxInputTokens)||value.maxInputTokens<32||
    value.maxInputTokens>(expert?4096:1024)||
    !safeNumber(value.maxOutputTokens)||value.maxOutputTokens<20||
    value.maxOutputTokens>(expert?750:220)||
    (value.maxAudioSeconds!==undefined&&value.maxAudioSeconds!==0))
   throw new Error('AI_APPROVED_PRICES_AND_MODEL_REQUIRED');
 return Object.freeze({provider,model,
  prices:Object.freeze({inputMicrosPerMillionTokens:value.prices.inputMicrosPerMillionTokens,
   outputMicrosPerMillionTokens:value.prices.outputMicrosPerMillionTokens}),
  maxInputTokens:value.maxInputTokens,maxOutputTokens:value.maxOutputTokens});
}
const isBudgetStore=store=>store&&['reserveAI','startAI','reportAI'].every(k=>typeof store[k]==='function');

const VENDORS=['claude','openai','gemini'];
const providerKey={claude:'ANTHROPIC_API_KEY',openai:'OPENAI_API_KEY',gemini:'GEMINI_API_KEY'};
const providerModel={claude:'SUHAIL_CLAUDE_MODEL',openai:'SUHAIL_ROUTINE_MODEL',gemini:'SUHAIL_GEMINI_MODEL'};
const providerBudget={claude:'SUHAIL_CLAUDE_BUDGET_CONFIG',openai:'SUHAIL_AI_BUDGET_CONFIG',gemini:'SUHAIL_GEMINI_BUDGET_CONFIG'};
const validSecret=x=>typeof x==='string'&&x.length>=20;
/**
 * An explicit, budgeted provider router. Deterministic tools run before this code.
 * All 3 vendors are called ONLY on owner-selected compare mode AND an operator flag.
 * Failed/partially charged calls remain charged in the durable D1 ledger.
 */
export function createApprovedSuhailAI({env={},store,fetchImpl,onUsage}={}){
 const routineOn=env.SUHAIL_PAID_ROUTINE_ENABLED==='1';
 const expertOn=env.SUHAIL_PAID_EXPERT_ENABLED==='1';
 if(!routineOn&&!expertOn)return Object.freeze({provider:null,reasoner:null,routineEnabled:false,expertEnabled:false});
 if(!isBudgetStore(store))throw new Error('DURABLE_AI_BUDGET_STORE_REQUIRED');
 const lanes={};
 if(routineOn){
  for(const name of VENDORS){
   // Only explicitly configured/approved vendors become available.
   const raw=env[providerBudget[name]],model=env[providerModel[name]],key=env[providerKey[name]];
   if(raw===undefined&&model===undefined)continue;
   if(!validSecret(key))throw new Error('SERVER_SIDE_AI_KEY_REQUIRED');
   const approved=approvedConfig(raw,model,{provider:name});
   let invoke;
   if(name==='openai'){
    const adapter=createBudgetedOpenAI({env:{...env,SUHAIL_AI_BUDGET_CONFIG:approved},
      store,fetchImpl,onUsage});
    if(!adapter.enabled||adapter.classify?.aqsaBudgeted!==true)throw Error('BUDGETED_ROUTINE_REQUIRED');
    lanes[name]={classify:adapter.classify,model};
    continue;
   }
   const adapter=createVendorClassifier({name,apiKey:key,model,fetchImpl});
   invoke=adapter.invoke;
   const classify=createBudgetedClassifier({store,config:approved,invoke});
   if(classify.aqsaBudgeted!==true)throw Error('BUDGETED_ROUTINE_REQUIRED');
   lanes[name]={classify,model};
  }
  if(!Object.keys(lanes).length)throw Error('AI_APPROVED_PRICES_AND_MODEL_REQUIRED');
 }
 const defaultName=env.SUHAIL_AI_PROVIDER_DEFAULT??(lanes.claude?'claude':lanes.openai?'openai':'gemini');
 if(routineOn&&!lanes[defaultName])throw Error('AI_DEFAULT_PROVIDER_NOT_APPROVED');
 let provider=null;
 if(routineOn){
  const select=(requested,mode='single',role)=>{
   if(mode!=='single'&&mode!=='compare')throw Error('AI_MODE_INVALID');
   const name=requested??defaultName;
   if(mode==='single'){
    if(name==='all'||!VENDORS.includes(name)||!lanes[name])throw Error('AI_PROVIDER_NOT_APPROVED');
    return Object.freeze({enabled:true,name,model:lanes[name].model,classify:lanes[name].classify});
   }
   if(!can({verified:true,role},'admin.ai.compare',env)||env.SUHAIL_AI_COMPARE_ENABLED!=='1'||name!=='all'||
     VENDORS.some(v=>!lanes[v]))throw Error('AI_COMPARE_NOT_ALLOWED');
   // Sequential: reserve each provider against the same shared monthly ledger.
   const compare=async args=>{
    const results=[];
    for(const v of VENDORS){
     const result=await lanes[v].classify({...args,requestId:args.requestId+'-'+v});
     results.push(result);
    }
    return consensus(results);
   };
   Object.defineProperty(compare,'aqsaBudgeted',{value:true});
   return Object.freeze({enabled:true,name:'multi',model:'consensus',classify:compare});
  };
  const preferred=select(defaultName);
  provider=Object.freeze({...preferred,select,
   available:Object.freeze(Object.keys(lanes)),
   compareEnabled:env.SUHAIL_AI_COMPARE_ENABLED==='1'&&VENDORS.every(v=>lanes[v])});
 }
 let reasoner=null,wording=null;
 if(expertOn){
  const experts={};
  for(const name of VENDORS){
   const model=name==='openai'?env.SUHAIL_REASONING_MODEL:env[`SUHAIL_${name.toUpperCase()}_REASONING_MODEL`];
   const raw=name==='openai'?env.SUHAIL_REASONING_BUDGET_CONFIG:env[`SUHAIL_${name.toUpperCase()}_REASONING_BUDGET_CONFIG`];
   if(raw===undefined&&model===undefined)continue;
   if(!validSecret(env[providerKey[name]]))throw Error('SERVER_SIDE_AI_KEY_REQUIRED');
   const approved=approvedConfig(raw,model,{expert:true,provider:name});
   let reason;
   if(name==='openai'){
    const result=createBudgetedReasoner({env:{...env,SUHAIL_REASONING_BUDGET_CONFIG:approved},
     store,fetchImpl,onUsage});
    if(!result.enabled||result.reason?.aqsaBudgeted!==true)throw Error('BUDGETED_EXPERT_REQUIRED');
    reason=result.reason;
   }else{
    const adapter=createVendorReasoner({name,apiKey:env[providerKey[name]],model,fetchImpl});
    reason=createBudgetedClassifier({store,config:approved,invoke:adapter.invoke});
   }
   const adapter=createWordingAdapter({name,apiKey:env[providerKey[name]],model,fetchImpl});
   experts[name]={model,reason,suggest:createBudgetedClassifier({store,config:approved,invoke:adapter.invoke})};
  }
  if(!Object.keys(experts).length)throw Error('AI_APPROVED_PRICES_AND_MODEL_REQUIRED');
  const defaultExpert=env.SUHAIL_REASONING_PROVIDER_DEFAULT??(experts.claude?'claude':experts.openai?'openai':'gemini');
  if(!experts[defaultExpert])throw Error('AI_DEFAULT_PROVIDER_NOT_APPROVED');
  const select=name=>{
   const p=name??defaultExpert;
   if(!experts[p])throw Error('AI_PROVIDER_NOT_APPROVED');
   return Object.freeze({enabled:true,name:p,model:experts[p].model,reason:experts[p].reason});
  };
  reasoner=Object.freeze({...select(defaultExpert),select,available:Object.freeze(Object.keys(experts))});
  const selectWording=name=>{const p=name??defaultExpert;if(!experts[p])throw Error('AI_PROVIDER_NOT_APPROVED');return Object.freeze({enabled:true,name:p,model:experts[p].model,suggest:experts[p].suggest});};
  wording=Object.freeze({...selectWording(defaultExpert),select:selectWording,available:Object.freeze(Object.keys(experts))});
 }

 return Object.freeze({provider,reasoner,wording,routineEnabled:routineOn,expertEnabled:expertOn});
}

/** Unknown sensitive, personal or document-heavy text must not be sent to a paid classifier. */
export function safeToClassifyRemotely(value){
 if(typeof value!=='string'||value.length>240||value.trim().length<2)return false;
 const text=value.normalize('NFKC').toLowerCase();
 if(/[\u0000-\u001f]/u.test(text))return false;
 return !/(?:api[_ -]?key|password|secret|bearer|token|pin\b|otp\b|private\s?key|مفتاح|كلمة\s*مرور|رمز\s*سري|هوي[ةه]|باسورد|الطباعة|اطبع|طبع|انشر|ارسل|ارسله|احذف|امسح|وافق|الموافقة|لا\s*ندخل|ندخل\b|قدم\s*العطاء|سجل\s*رسمي)/iu.test(text);
}
