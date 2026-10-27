const KEY='suhail_ai_provider_v1';
const vendors=new Set(['claude','openai','gemini']);
export function loadAiPreference(available,storage=globalThis.localStorage,lane='routine'){
 try{const value=storage?.getItem(lane==='wording'?KEY+'_wording':KEY);return vendors.has(value)&&Array.isArray(available)&&available.includes(value)?value:null;}catch{return null;}
}
export function saveAiPreference(value,storage=globalThis.localStorage){
 if(!vendors.has(value))return false;
 try{storage.setItem(KEY,value);return true;}catch{return false;}
}
export function saveAiPreferenceForLanes(value,features,storage=globalThis.localStorage){
 if(!vendors.has(value))return [];
 const saved=[];
 for(const [lane,available]of [['routine',features?.available],['wording',features?.wording_available]]){
  if(!Array.isArray(available)||!available.includes(value))continue;
  try{storage.setItem(lane==='wording'?KEY+'_wording':KEY,value);saved.push(lane);}catch{}
 }
 return saved;
}
