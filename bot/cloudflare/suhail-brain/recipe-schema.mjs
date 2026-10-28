/**
 * «وصفة جهة»: ما يتعلمه المحرك عن جهة وحدة (كلمات التعرّف، الكتب المطلوبة، مواقع الحقول).
 * Claude يقترحها، وحارث بس يوافق عليها (bot/laptop/factory/engine/recipe_store.py).
 * هذا الملف والمخطط بـ recipe_store.py لازم يتطابقن: tests/fixtures/recipe_cases.json يفحصهن بنفس الحالات.
 */
export const RECIPE_ID=/^[a-z0-9][a-z0-9-]{2,39}$/;
const FIELD_KEY=/^[a-z][a-z0-9_]{1,30}$/;
// Nested quantifiers, e.g. (a+)+ , are the classic catastrophic-backtracking shape; patterns come from a model.
const NESTED_QUANTIFIER=/\((?:[^()\\]|\\.)*[+*](?:[^()\\]|\\.)*\)\s*[+*{]/;
const text=(v,max)=>typeof v==='string'&&v.trim().length>0&&v.length<=max&&!/[\u0000-\u0008\u000b-\u001f]/.test(v);
const list=(v,maxItems,maxLen)=>Array.isArray(v)&&v.length<=maxItems&&v.every(x=>text(x,maxLen));
const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).every(k=>keys.includes(k));

export function validateRecipe(raw){
 const fail=code=>{throw Error('RECIPE_INVALID:'+code);};
 if(!exact(raw,['schema_version','recipe_id','name','entity','recognition','required_letters','fields']))fail('shape');
 if(raw.schema_version!==1)fail('schema_version');
 if(typeof raw.recipe_id!=='string'||!RECIPE_ID.test(raw.recipe_id))fail('recipe_id');
 if(!text(raw.name,120)||!text(raw.entity,120))fail('name');
 const rec=raw.recognition;
 if(!exact(rec,['all_of','any_of','min_any']))fail('recognition');
 const allOf=rec.all_of??[],anyOf=rec.any_of??[];
 if(!list(allOf,5,80)||!list(anyOf,10,80))fail('recognition_terms');
 if(!allOf.length&&!anyOf.length)fail('recognition_empty');
 const minAny=rec.min_any??(anyOf.length?1:0);
 if(!Number.isInteger(minAny)||minAny<0||minAny>anyOf.length||(anyOf.length&&minAny<1))fail('min_any');
 const letters=raw.required_letters??[];
 if(!list(letters,15,120))fail('required_letters');
 if(!raw.fields||typeof raw.fields!=='object'||Array.isArray(raw.fields))fail('fields');
 const keys=Object.keys(raw.fields);
 if(keys.length<1||keys.length>20)fail('fields_count');
 const fields={};
 for(const key of keys){
  const f=raw.fields[key];
  if(!FIELD_KEY.test(key)||!exact(f,['label','patterns','required']))fail('field:'+key);
  if(!text(f.label,80)||!list(f.patterns,3,200)||!f.patterns.length)fail('field_def:'+key);
  if(f.required!==undefined&&typeof f.required!=='boolean')fail('field_required:'+key);
  for(const p of f.patterns){
   if(NESTED_QUANTIFIER.test(p))fail('pattern_unsafe:'+key);
   let groups;
   try{groups=new RegExp(p+'|').exec('').length-1;}catch{fail('pattern_invalid:'+key);}
   if(groups<1)fail('pattern_group:'+key);
  }
  fields[key]={label:f.label.trim(),patterns:[...f.patterns],required:f.required!==false};
 }
 return Object.freeze({schema_version:1,recipe_id:raw.recipe_id,name:raw.name.trim(),entity:raw.entity.trim(),
  recognition:{all_of:[...allOf],any_of:[...anyOf],min_any:minAny},required_letters:[...letters],fields});
}
