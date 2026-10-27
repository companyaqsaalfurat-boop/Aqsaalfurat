/**
 * Source-controlled, reviewed formatting recipes: no AI, no eval, no dynamic shell.
 * Changes to these presets require code review and a fresh test run.
 * A recipe is a workflow configuration, NOT permission to rewrite text or print.
 */
const data={
 'aqsa-letter-clear-v1':{font:'Tahoma',size:18,spacing:1.35,break_colon:true,headings:'structured'},
 'aqsa-letter-large-v1':{font:'Tahoma',size:22,spacing:1.6,break_colon:true,headings:'structured'},
 'aqsa-letter-preserve-v1':{font:'Arial',size:16,spacing:1.2,break_colon:false,headings:'preserve'}
};
export const RECIPE_IDS=Object.freeze(Object.keys(data));
export function getApprovedFormattingRecipe(recipeId){
 if(typeof recipeId!=='string'||!Object.hasOwn(data,recipeId))throw Error('UNAPPROVED_RECIPE');
 return Object.freeze({...data[recipeId]});
}
