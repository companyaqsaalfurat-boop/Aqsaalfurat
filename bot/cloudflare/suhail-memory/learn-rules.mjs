/**
 * LEARN-RULES phase 1: pure logic only. No I/O, no D1, no fetch, nothing imports this yet.
 * Contract: docs/LEARN_RULES_DESIGN_AR.md sections 2.1-2.3 and 3.
 * Timestamps (`at`, `now`) are epoch seconds, like the D1 `created_at` columns.
 */
export const DEFAULTS=Object.freeze({count:3,docs:2,days:90,maxWords:12,maxChars:200});
export const KINDS=Object.freeze(['wording','term','format','price_ref']);
export const DOC_KINDS=Object.freeze(['submission','part4','apology','joint','any']);
export const FORMAT_ROLES=Object.freeze(['body','addressee','subject','signature']);
const FORMAT_KEYS=['role','size','bold'];

// Company constants (CLAUDE.md), other companies, and Shams (never mentioned in packages). Matched on folded text.
const PROTECTED_RAW=[
 'اقصى الفرات','حسين حمود عبد','المدير المفوض','07716428069','07832220332','info@aqsaalfurat.com',
 'companyaqsaalfurat@gmail.com','عمر علي مضلوم','سارة صباح عيدان','علي هادي جاسم','كبريت المشراق',
 'هيدروكسيد المشراق','شمس الهمام','قيس مالك احمد','مصرف اسيا العراق الاسلامي','انباء سبا','قوس البرج','الحارث',
 'لسنا جهة حكومية','شركة منفردة'];
const PROTECTED=PROTECTED_RAW.map(t=>normalize(t,{fold:true}).toLowerCase());
const WAGE_RE=/(?:اجور|اجر|رواتب|راتب|يوميه|يوميات|مرتب|مرتبات|wages?|salar(?:y|ies)|payroll)/i;
const RATIO_RE=/(?:نسبه|نسب|معامل|توزيع|وزع|%|٪|ratio|factor|coefficient)/i;
const TOTAL_RE=/(?:المجموع|الاجمالي|الكلي|التخميني|الكلفه الكليه|total)/i;
const BAD_KINDS=new Set(['ratio','factor','coefficient','distribution','percent','percentage']);
const SECRET_RE=/\b(?:sk-[A-Za-z0-9_-]{16,}|Bearer\s+\S+|AKIA[0-9A-Z]{16})\b/i;

/** NFKC, strip tashkeel/tatweel, ASCII digits, collapse spaces. `fold` also maps alef forms and alef maqsura (fingerprint only). */
export function normalize(text,{fold=false}={}){
 let s=String(text??'').normalize('NFKC');
 s=s.replace(/[ً-ٰٟـ]/g,'');
 s=s.replace(/[٠-٩]/g,c=>String(c.charCodeAt(0)-0x0660));
 s=s.replace(/[۰-۹]/g,c=>String(c.charCodeAt(0)-0x06F0));
 s=s.replace(/\s+/g,' ').trim();
 if(fold)s=s.replace(/[أإآ]/g,'ا').replace(/ى/g,'ي').replace(/ة/g,'ه');
 return s;
}
const words=s=>s.split(/\s+/).filter(Boolean);

/** Smallest changed span: trims common word prefix and suffix. */
export function wordDiff(before,after){
 const a=words(normalize(before)),b=words(normalize(after));
 let p=0;
 while(p<a.length&&p<b.length&&a[p]===b[p])p++;
 let s=0;
 while(s<a.length-p&&s<b.length-p&&a[a.length-1-s]===b[b.length-1-s])s++;
 return {before:a.slice(p,a.length-s).join(' '),after:b.slice(p,b.length-s).join(' '),changed:p+s<Math.max(a.length,b.length)||a.length!==b.length};
}

export async function fingerprint({kind,scopeKey,before,after}){
 const raw=[kind,scopeKey,normalize(before,{fold:true}),normalize(after,{fold:true})].join('|');
 const buf=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(raw));
 return [...new Uint8Array(buf)].map(b=>b.toString(16).padStart(2,'0')).join('');
}

const NUMERIC_TOKEN=/^[\d.,:/\-–]+(?:\s*(?:دينار|د\.ع|iqd|usd|دولار|يوم|ايام|شهر|اشهر|سنه|سنوات|%))?$/i;
function numericOnly(d){
 const toks=[...words(d.before),...words(d.after)];
 if(!toks.length)return false;
 const joined=toks.join(' ');
 if(!/\d/.test(joined))return false;
 // strip digits/units/currency; if no letters remain it is a number/date/amount change only
 const rest=joined.replace(/\d[\d.,:/\-–]*/g,' ').replace(/(?:دينار|د\.ع|iqd|usd|دولار|يوم|ايام|شهر|اشهر|سنه|سنوات|مليون|الف|مليار|%|٪)/gi,' ').replace(/[\s.,:/\-–()]/g,'');
 return rest===''||toks.every(t=>NUMERIC_TOKEN.test(t));
}
const hit=(re,...parts)=>parts.some(p=>re.test(normalize(p,{fold:true})));
function protectedHit(...parts){
 const folded=parts.map(p=>normalize(p,{fold:true}).toLowerCase());
 return PROTECTED.some(t=>folded.some(f=>f.includes(t)));
}

/** Decide whether a raw correction event may count toward a rule. Sync; fingerprinting is separate. */
export function classifyEvent(event,cfg={}){
 const c={...DEFAULTS,...cfg};
 if(!event||typeof event!=='object')return {keep:false,reason:'bad_event'};
 if(event.origin!=='human')return {keep:false,reason:'origin_not_human'};
 if(!KINDS.includes(event.kind))return {keep:false,reason:BAD_KINDS.has(event.kind)?'ratio_or_distribution':'bad_kind'};
 if(typeof event.before!=='string'||typeof event.after!=='string')return {keep:false,reason:'bad_text'};
 const fields=[event.field,event.scopeKey].filter(Boolean).join(' ');
 if(hit(WAGE_RE,event.before,event.after,fields))return {keep:false,reason:'wage_field'};
 if(protectedHit(event.before,event.after))return {keep:false,reason:'protected_constant'};
 if(SECRET_RE.test(event.before)||SECRET_RE.test(event.after))return {keep:false,reason:'secret'};
 const d=wordDiff(event.before,event.after);
 if(!d.changed||(d.before===d.after))return {keep:false,reason:'no_change'};
 if(hit(RATIO_RE,d.before,d.after)&&hit(TOTAL_RE,event.before,event.after))return {keep:false,reason:'ratio_or_distribution'};
 if(numericOnly(d))return {keep:false,reason:'numeric_only'};
 const w=Math.max(words(d.before).length,words(d.after).length);
 const ch=Math.max(d.before.length,d.after.length);
 if(w>c.maxWords||ch>c.maxChars)return {keep:false,reason:'too_long'};
 return {keep:true,diff:{before:d.before,after:d.after}};
}

const fail=reason=>({ok:false,reason});
/** Validate a rule object (design 2.3 + section 3). Returns {ok:true} or {ok:false,reason}. */
export function validateRule(rule,cfg={}){
 const c={...DEFAULTS,...cfg};
 if(!rule||typeof rule!=='object')return fail('bad_rule');
 if(!KINDS.includes(rule.kind))return fail(BAD_KINDS.has(rule.kind)?'ratio_or_distribution':'bad_kind');
 const sc=rule.scope;
 if(!sc||typeof sc.company!=='string'||!/^[A-Za-z0-9_-]{1,64}$/.test(sc.company))return fail('bad_scope');
 if(!DOC_KINDS.includes(sc.doc_kind))return fail('bad_scope');
 if(sc.entity!=null&&(typeof sc.entity!=='string'||sc.entity.length>120))return fail('bad_scope');
 const src=rule.source;
 if(!src||src.origin!=='human')return fail('origin_not_human');
 if(!Number.isInteger(src.count)||src.count<1||!Number.isInteger(src.docs)||src.docs<1||src.docs>src.count)return fail('bad_source');
 const fmt=rule.kind==='format';
 const texts=[rule.match,rule.replacement];
 if(!fmt||rule.match!=null||rule.replacement!=null){
  for(const t of texts){
   if(typeof t!=='string'||!t.trim()||t.length>c.maxChars||/[\x00-\x1f\x7f]/.test(t))return fail('bad_text');
  }
  const r=classifyEvent({kind:rule.kind==='format'?'term':rule.kind,origin:'human',before:rule.match,after:rule.replacement,scopeKey:`${sc.company}:${sc.doc_kind}`},c);
  if(!r.keep)return fail(r.reason);
  if(r.diff.before===''&&r.diff.after==='')return fail('no_change');
 }
 if(fmt){
  const f=rule.format;
  if(!f||typeof f!=='object'||Array.isArray(f))return fail('bad_format');
  if(Object.keys(f).some(k=>!FORMAT_KEYS.includes(k)))return fail('bad_format');
  if(!FORMAT_ROLES.includes(f.role))return fail('bad_format');
  if(f.size!==undefined&&!(Number.isInteger(f.size)&&f.size>=8&&f.size<=72))return fail('bad_format');
  if(f.bold!==undefined&&typeof f.bold!=='boolean')return fail('bad_format');
  if(f.size===undefined&&f.bold===undefined)return fail('bad_format');
 }else if(rule.format!=null)return fail('bad_format');
 if(rule.kind==='price_ref'){
  const ev=src.evidence_ids;
  if(!Array.isArray(ev)||!ev.length||ev.some(e=>typeof e!=='string'||!e))return fail('price_ref_needs_evidence');
 }
 return {ok:true};
}

/**
 * events: same-fingerprint events [{at,sourceRef,origin,companyId?}]. Reached when, inside the window,
 * human events >= count AND distinct sourceRef >= docs (one company only: the largest group counts).
 */
export function thresholdReached(events,cfg={}){
 const c={...DEFAULTS,...cfg};
 const now=cfg.now??Math.floor(Date.now()/1000);
 const from=now-c.days*86400;
 const live=(Array.isArray(events)?events:[]).filter(e=>e&&e.origin==='human'&&typeof e.sourceRef==='string'&&e.sourceRef&&
  Number.isFinite(e.at)&&e.at>=from&&e.at<=now);
 const byCo=new Map();
 for(const e of live){const k=e.companyId??'';byCo.set(k,[...(byCo.get(k)??[]),e]);}
 const best=[...byCo.values()].sort((a,b)=>b.length-a.length)[0]??[];
 const docs=new Set(best.map(e=>e.sourceRef)).size;
 return {reached:best.length>=c.count&&docs>=c.docs,count:best.length,docs};
}
