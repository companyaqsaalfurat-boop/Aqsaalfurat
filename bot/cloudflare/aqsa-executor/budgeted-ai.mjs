import {ApiError} from './validation.mjs';
const integer=x=>Number.isSafeInteger(x)&&x>=0;
export function createBudgetedClassifier({store,invoke,config,now=()=>Math.floor(Date.now()/1000)}) {
 if(typeof invoke!=='function'||!store)throw new Error('AI_ADAPTER_REQUIRED');
 const {provider,model,prices,maxInputTokens,maxOutputTokens,maxAudioSeconds=0}=config??{};
 if(!provider||!model||!prices||![prices.inputMicrosPerMillionTokens,prices.outputMicrosPerMillionTokens,maxInputTokens,maxOutputTokens].every(integer)
    ||maxInputTokens===0||maxOutputTokens===0||!integer(maxAudioSeconds)||(maxAudioSeconds>0&&!integer(prices.audioMicrosPerSecond)))throw new Error('APPROVED_PRICE_CONFIGURATION_REQUIRED');
 const estimatedMicros=Math.max(1,Math.ceil(
  ((maxInputTokens*prices.inputMicrosPerMillionTokens+maxOutputTokens*prices.outputMicrosPerMillionTokens)/1e6+maxAudioSeconds*(prices.audioMicrosPerSecond??0))*1.25
 ));
 async function classifyWithAI({text,requestId,userId,context}){
   const month=new Date(now()*1000).toISOString().slice(0,7);
   const reservation=await store.reserveAI({month,requestId,estimateMicros:estimatedMicros,provider,model,now:now()});
   if(!reservation.invoke)throw new ApiError('AI_REQUEST_REPLAY',409);
   await store.startAI(requestId);
   let output;
   try{
     output=await invoke({text,requestId,userId,context,model,provider,maxOutputTokens});
   }catch(e){
     // Reservation stays consumed: the provider may have charged for a failed call.
     await store.reportAI(requestId,{providerError:'PROVIDER_OR_VALIDATION_ERROR'});
     if(e instanceof ApiError)throw e;
     throw new ApiError('AI_PROVIDER_UNAVAILABLE',502);
   }
   const inputTokens=output?.usage?.inputTokens,outputTokens=output?.usage?.outputTokens;
   const audioSeconds=output?.usage?.audioSeconds??0;
   const validAudio=Number.isFinite(audioSeconds)&&audioSeconds>=0&&audioSeconds<=maxAudioSeconds;
   const validUsage=integer(inputTokens)&&integer(outputTokens)&&validAudio;
   const cost=validUsage?Math.ceil(
      (inputTokens*prices.inputMicrosPerMillionTokens+outputTokens*prices.outputMicrosPerMillionTokens)/1e6+audioSeconds*(prices.audioMicrosPerSecond??0)):0;
   await store.reportAI(requestId,{inputTokens:validUsage?inputTokens:0,outputTokens:validUsage?outputTokens:0,
     chargedMicros:cost,providerError:validUsage?null:'USAGE_UNAVAILABLE',
     audioSeconds:validAudio?audioSeconds:0});
   if(!validUsage)throw new ApiError('AI_USAGE_UNAVAILABLE',502);
   return output.result;
 }
 Object.defineProperty(classifyWithAI,'aqsaBudgeted',{value:true});
 return classifyWithAI;
}
