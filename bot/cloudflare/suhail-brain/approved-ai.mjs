/**
 * SUHAIL: explicit paid-AI cutover. Every paid lane is OFF unless the operator
 * separately approves it, supplies a server-side key, an allowlisted model,
 * approved micro-USD prices and a persistent D1 monthly budget.
 * Dots/ChatGPT subscriptions are not API backends for this application.
 */
import {createBudgetedOpenAI} from './provider.mjs';
import {createBudgetedReasoner} from './reasoning.mjs';

const MODEL=/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const safeNumber=n=>Number.isSafeInteger(n)&&n>=0;
function approvedConfig(raw,model,{expert=false}={}){
 if(typeof raw!=='string'||raw.length>3000)throw new Error('AI_BUDGET_CONFIGURATION_REQUIRED');
 let value;
 try{value=JSON.parse(raw);}catch{throw new Error('AI_BUDGET_CONFIGURATION_INVALID');}
 if(!value||Array.isArray(value)||typeof value!=='object'||
    value.provider!=='openai'||value.model!==model||!MODEL.test(model??'')||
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
 return Object.freeze({provider:'openai',model,
  prices:Object.freeze({inputMicrosPerMillionTokens:value.prices.inputMicrosPerMillionTokens,
   outputMicrosPerMillionTokens:value.prices.outputMicrosPerMillionTokens}),
  maxInputTokens:value.maxInputTokens,maxOutputTokens:value.maxOutputTokens});
}
const isBudgetStore=store=>store&&['reserveAI','startAI','reportAI'].every(k=>typeof store[k]==='function');
export function createApprovedSuhailAI({env={},store,fetchImpl,onUsage}={}){
 const routineOn=env.SUHAIL_PAID_ROUTINE_ENABLED==='1';
 const expertOn=env.SUHAIL_PAID_EXPERT_ENABLED==='1';
 if(!routineOn&&!expertOn)return Object.freeze({provider:null,reasoner:null,routineEnabled:false,expertEnabled:false});
 if(!isBudgetStore(store))throw new Error('DURABLE_AI_BUDGET_STORE_REQUIRED');
 if(typeof env.OPENAI_API_KEY!=='string'||env.OPENAI_API_KEY.length<20)
   throw new Error('SERVER_SIDE_AI_KEY_REQUIRED');
 let provider=null,reasoner=null;
 if(routineOn){
  const approved=approvedConfig(env.SUHAIL_AI_BUDGET_CONFIG,env.SUHAIL_ROUTINE_MODEL);
  const result=createBudgetedOpenAI({env:{...env,SUHAIL_AI_BUDGET_CONFIG:approved},
   store,fetchImpl,onUsage});
  if(!result.enabled||result.classify?.aqsaBudgeted!==true)throw new Error('BUDGETED_ROUTINE_REQUIRED');
  provider=Object.freeze({enabled:true,name:'openai',model:approved.model,classify:result.classify});
 }
 if(expertOn){
  const approved=approvedConfig(env.SUHAIL_REASONING_BUDGET_CONFIG,env.SUHAIL_REASONING_MODEL,{expert:true});
  const result=createBudgetedReasoner({env:{...env,SUHAIL_REASONING_BUDGET_CONFIG:approved},
   store,fetchImpl,onUsage});
  if(!result.enabled||result.reason?.aqsaBudgeted!==true)throw new Error('BUDGETED_EXPERT_REQUIRED');
  reasoner=Object.freeze({enabled:true,model:approved.model,reason:result.reason});
 }
 return Object.freeze({provider,reasoner,routineEnabled:routineOn,expertEnabled:expertOn});
}

/** Unknown sensitive, personal or document-heavy text must not be sent to a paid classifier. */
export function safeToClassifyRemotely(value){
 if(typeof value!=='string'||value.length>240||value.trim().length<2)return false;
 const text=value.normalize('NFKC').toLowerCase();
 if(/[\u0000-\u001f]/u.test(text))return false;
 return !/(?:api[_ -]?key|password|secret|bearer|token|pin\b|otp\b|private\s?key|مفتاح|كلمة\s*مرور|رمز\s*سري|هوي[ةه]|باسورد|الطباعة|اطبع|طبع|انشر|ارسل|ارسله|احذف|امسح|وافق|الموافقة|لا\s*ندخل|ندخل\b|قدم\s*العطاء|سجل\s*رسمي)/iu.test(text);
}
