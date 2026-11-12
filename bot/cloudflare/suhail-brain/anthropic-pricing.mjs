/**
 * Anthropic price table for the document and batch lanes (integer micro-USD per million tokens).
 * Source: https://platform.claude.com/docs/en/about-claude/pricing, read 2026-10-28.
 * Prices drift: an operator override (`prices` option / SUHAIL_DOCUMENT_LANE_PRICES) always wins,
 * and tests/ compare the standard rows with wrangler.jsonc so the two cannot silently diverge.
 */
const row=(input,output,write5m,write1h,read)=>Object.freeze({input,output,write5m,write1h,read});
export const PRICES_VERIFIED_ON='2026-10-28';
export const ANTHROPIC_PRICES=Object.freeze({
 'claude-haiku-5-5':Object.freeze({
  standard:row(100000,500000,125000,200000,10000),
  // A prompt over 100,000 tokens (cache reads and writes included) is billed at the long-prompt row.
  long:row(500000,2500000,625000,1000000,50000),longAbove:100000}),
 'claude-sonnet-5-5':Object.freeze({
  standard:row(2000000,10000000,2500000,4000000,100000),long:null,longAbove:null}),
 // Opus 5.5 (1M context, flat price). Not in wrangler.jsonc: it is opt-in via the lane config, never the production study model.
 'claude-opus-5-5':Object.freeze({
  standard:row(4000000,20000000,5000000,8000000,200000),long:null,longAbove:null})
});
export const BATCH_DISCOUNT_PERCENT=50;
const int=n=>Number.isSafeInteger(n)&&n>=0;

export function validatePriceTable(table){
 if(!table||typeof table!=='object'||Array.isArray(table)||!Object.keys(table).length)throw Error('PRICE_TABLE_INVALID');
 for(const [model,p] of Object.entries(table)){
  if(!/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(model)||!p?.standard)throw Error('PRICE_TABLE_INVALID');
  for(const r of [p.standard,p.long].filter(Boolean))
   if(!['input','output','write5m','write1h','read'].every(k=>int(r[k]))||r.input===0||r.output===0)throw Error('PRICE_TABLE_INVALID');
  if(p.long&&!(int(p.longAbove)&&p.longAbove>0))throw Error('PRICE_TABLE_INVALID');
 }
 return table;
}

/** usage = the Messages API `usage` object. `input_tokens` EXCLUDES cache reads/writes (they are reported separately). */
export function normalizeUsage(usage){
 const u=usage??{};
 const out={input:u.input_tokens,output:u.output_tokens,cacheRead:u.cache_read_input_tokens??0,
  cacheWrite:u.cache_creation_input_tokens??0};
 if(!Object.values(out).every(int))throw Error('AI_USAGE_UNAVAILABLE');
 return {...out,promptTokens:out.input+out.cacheRead+out.cacheWrite};
}

/** Exact cost in micro-USD, rounded up. The batch discount stacks with caching (per the pricing page). */
export function costMicros(model,usage,{batch=false,table=ANTHROPIC_PRICES,ttl='5m'}={}){
 const p=table[model];
 if(!p)throw Error('MODEL_PRICE_UNKNOWN');
 const u=normalizeUsage(usage);
 const r=p.long&&u.promptTokens>p.longAbove?p.long:p.standard;
 const write=ttl==='1h'?r.write1h:r.write5m;
 const raw=(u.input*r.input+u.output*r.output+u.cacheWrite*write+u.cacheRead*r.read)/1e6;
 return Math.ceil(batch?raw*(100-BATCH_DISCOUNT_PERCENT)/100:raw);
}

/** Worst-case estimate used to reserve budget before a call: nothing cached, full output, +25% margin. */
export function estimateMicros(model,{promptTokens,maxOutputTokens},{batch=false,table=ANTHROPIC_PRICES}={}){
 const p=table[model];
 if(!p)throw Error('MODEL_PRICE_UNKNOWN');
 const r=p.long&&promptTokens>p.longAbove?p.long:p.standard;
 const raw=(promptTokens*Math.max(r.input,r.write5m)+maxOutputTokens*r.output)/1e6*1.25;
 return Math.max(1,Math.ceil(batch?raw*(100-BATCH_DISCOUNT_PERCENT)/100:raw));
}
