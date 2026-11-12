/**
 * Study V2 (flag SUHAIL_STUDY_V2=1): a verdict a non-technical manager can check, with page numbers,
 * plus deterministic legal checks (no AI) against Public Contracts Instructions 1/2025.
 * The verdict is advice only: the manager decides (authority flags stay forced by validateStudy).
 */

/**
 * Company facts used by the checks. SOURCE OF TRUTH: bot/laptop/factory/data/aqsa_facts.json (similar_works).
 * Copied as a constant because the Worker bundle does not import the laptop data file;
 * test/study-v2.test.mjs fails if this drifts from that file.
 */
export const COMPANY_FACTS=Object.freeze({
 similar_works:Object.freeze([Object.freeze({key:'mishraq_hydroxide',title:'عقد هيدروكسيد الألمنيوم – كبريت المشراق',
  value:830000000,completed:false})])
});

export const STUDY_V2_RULES=`

ADDITIONAL OUTPUT (study V2). Inside the "study" object also return these three keys, taken ONLY from the document:
"recommendation":{"verdict":"enter"|"skip"|"unclear","headline":string (max 140 chars, short simple Iraqi Arabic a non-technical manager understands),
"reasons":[up to 6 x {"text":string (max 300 chars),"kind":"ok"|"warn"|"block","pages":[1-based page numbers of the PDF where it is stated; [] if you cannot find it]}]},
"facts":{"bid_security_pct":number|null,"bid_security_amount":number|null,"performance_pct":number|null,"penalty_max_pct":number|null,
"duration_days":number|null,"payment_terms":string|null (max 300 chars),"objection_days":number|null},
"facts_pages":{<fact key>:[1-based page numbers]} for each fact you filled.
Rules: every number comes from the document, never from memory or estimation; use null when the document does not state it;
NEVER guess a page number, use [] instead. The verdict is advice only, the manager decides. «unclear» is the right answer when information is missing.`;

const CTRL=/[\u0000-\u0008\u000b-\u001f]/;
const FACT_KEYS=['bid_security_pct','bid_security_amount','performance_pct','penalty_max_pct','duration_days','payment_terms','objection_days'];
const NUM_MAX={bid_security_pct:100,bid_security_amount:1e15,performance_pct:100,penalty_max_pct:100,duration_days:20000,objection_days:365};
const KINDS=['ok','warn','block'],VERDICTS=['enter','skip','unclear'];
const MAX_PAGES_PER_ITEM=12,MAX_PAGE_CEILING=10000;
export const UNCLEAR_RECOMMENDATION=Object.freeze({verdict:'unclear',headline:'الدراسة ناقصة، راجع الوثيقة',reasons:Object.freeze([])});

const str=(v,max,min=1)=>typeof v==='string'&&v.trim().length>=min&&v.length<=max&&!CTRL.test(v);

/** Keep only integer pages inside 1..pageCount (or the ceiling when unknown); out-of-range ones are dropped, never kept. */
function cleanPages(v,pageCount){
 if(!Array.isArray(v)||v.length>50)throw Error('PAGES');
 const top=pageCount??MAX_PAGE_CEILING;
 const ok=[...new Set(v.filter(p=>Number.isSafeInteger(p)&&p>=1&&p<=top))].sort((a,b)=>a-b);
 return ok.slice(0,MAX_PAGES_PER_ITEM);
}
function validateRecommendation(r,pageCount){
 if(!r||typeof r!=='object'||Array.isArray(r))throw Error('REC');
 if(!VERDICTS.includes(r.verdict)||!str(r.headline,140))throw Error('REC');
 if(!Array.isArray(r.reasons)||r.reasons.length>6)throw Error('REC');
 return {verdict:r.verdict,headline:r.headline.trim(),reasons:r.reasons.map(x=>{
  if(!x||typeof x!=='object'||!str(x.text,300)||!KINDS.includes(x.kind))throw Error('REC');
  return {text:x.text.trim(),kind:x.kind,pages:cleanPages(x.pages,pageCount)};
 })};
}
function validateFacts(f,fp,pageCount){
 if(!f||typeof f!=='object'||Array.isArray(f))throw Error('FACTS');
 const facts={};
 for(const k of FACT_KEYS){
  const v=f[k]??null;
  if(v===null){facts[k]=null;continue;}
  if(k==='payment_terms'){if(!str(v,300))throw Error('FACTS');facts[k]=v.trim();continue;}
  if(typeof v!=='number'||!Number.isFinite(v)||v<0||v>NUM_MAX[k])throw Error('FACTS');
  if((k==='duration_days'||k==='objection_days')&&!Number.isInteger(v))throw Error('FACTS');
  facts[k]=v;
 }
 const pages={};
 if(fp!==undefined&&fp!==null){
  if(typeof fp!=='object'||Array.isArray(fp))throw Error('FACTS');
  for(const k of Object.keys(fp)){
   if(!FACT_KEYS.includes(k))continue; // unknown key: dropped (whitelist)
   const p=cleanPages(fp[k],pageCount);
   if(facts[k]!==null&&p.length)pages[k]=p; // pages only for a fact that exists
  }
 }
 return {facts,facts_pages:pages};
}

// ---- exact arithmetic helpers (BigInt; percentages scaled by 1e6) ----
const PS=1000000n;
const pctScaled=p=>BigInt(Math.round(p*1e6));
function money(v){
 if(typeof v==='number'&&Number.isFinite(v)&&v>=0)return BigInt(Math.round(v));
 if(typeof v==='string'){const s=v.replace(/[,\s]/g,'');if(/^\d{1,15}$/.test(s))return BigInt(s);}
 return null;
}
const num=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0?v:null;
const fmt=n=>n.toString().replace(/\B(?=(\d{3})+(?!\d))/g,',');
const pctText=s=>{const w=s/PS,f=(s%PS).toString().padStart(6,'0').replace(/0+$/,'');return f?`${w}.${f}`:`${w}`;};

/** Deterministic checks. Inputs: validated facts + study.tender + company facts. Never throws. */
export function computeLegalChecks({facts={},tender={},company=COMPANY_FACTS}={}){
 const est=money(tender.estimated_cost);
 const out=[];
 const add=(id,rule,status,text_ar)=>out.push({id,rule,status,text_ar});

 // 1) bid security 1-3% of the estimated cost (م27/أولاً/أ)
 {
  let s=null; // scaled percentage
  const amt=money(facts.bid_security_amount);
  if(amt!==null&&est!==null&&est>0n)s=amt*100n*PS/est; // truncated; boundary tested with cross-multiplication below
  let inRange,lowFail,exactKnown=false;
  if(amt!==null&&est!==null&&est>0n){
   exactKnown=true;
   inRange=amt*100n>=est&&amt*100n<=est*3n;
   lowFail=amt*100n<est;
  }else if(num(facts.bid_security_pct)!==null){
   s=pctScaled(facts.bid_security_pct);exactKnown=true;
   inRange=s>=PS&&s<=3n*PS;lowFail=s<PS;
  }
  if(!exactKnown)add('bid_security','م27/أولاً/أ','unknown','التأمينات الأولية: ماكو نسبة أو مبلغ واضح بالوثيقة أو التخميني ناقص. راجع الإعلان.');
  else if(inRange)add('bid_security','م27/أولاً/أ','ok',`التأمينات الأولية${s!==null?` (${pctText(s)}%)`:''} ضمن الحد القانوني من 1% إلى 3% من التخميني.`);
  else add('bid_security','م27/أولاً/أ','fail',`التأمينات الأولية${s!==null?` (${pctText(s)}%)`:''} ${lowFail?'أقل من':'أكثر من'} الحد القانوني (1% إلى 3% من التخميني). هذا مخالف، لازم اعتراض أو استفسار.`);
 }
 // 2) performance bond 5% (م27/ثانياً/أ)
 {
  const p=num(facts.performance_pct)??num(tender.performance_pct);
  if(p===null)add('performance_bond','م27/ثانياً/أ','unknown','حسن التنفيذ: النسبة مو مذكورة. القانون 5% وتنقدم بعد التبلغ بالإحالة وقبل توقيع العقد.');
  else if(pctScaled(p)===5n*PS)add('performance_bond','م27/ثانياً/أ','ok','حسن التنفيذ 5% مثل القانون، وتنقدم بعد التبلغ بالإحالة وقبل توقيع العقد.');
  else add('performance_bond','م27/ثانياً/أ','warn',`حسن التنفيذ بالوثيقة ${pctText(pctScaled(p))}% والقانون 5%. راجع. وتنقدم بعد التبلغ بالإحالة وقبل توقيع العقد.`);
 }
 // 3) delay penalty cap 10-25% (م28)
 {
  const p=num(facts.penalty_max_pct);
  if(p===null)add('penalty','م28','unknown','الغرامة التأخيرية: الحد الأعلى مو مذكور. القانون يسمح من 10% إلى 25% من مبلغ العقد.');
  else{
   const s=pctScaled(p);
   if(s>=10n*PS&&s<=25n*PS)add('penalty','م28','ok',`الغرامة التأخيرية (${pctText(s)}%) ضمن الحد القانوني من 10% إلى 25%.`);
   else if(s>25n*PS)add('penalty','م28','fail',`الغرامة التأخيرية (${pctText(s)}%) أكثر من الحد القانوني 25%. مخالف.`);
   else add('penalty','م28','warn',`الغرامة التأخيرية (${pctText(s)}%) أقل من 10%. مو مألوف، راجع الوثيقة.`);
  }
 }
 // 4) objection window 7 working days (م19)
 {
  const d=num(facts.objection_days);
  if(d===null)add('objection','م19','unknown','مدة الاعتراض مو مذكورة بالوثيقة. القانون 7 أيام عمل من التبلغ بكتاب الإحالة.');
  else if(d===7)add('objection','م19','ok','مدة الاعتراض 7 أيام عمل مثل القانون.');
  else add('objection','م19','warn',`مدة الاعتراض بالوثيقة ${d} يوم والقانون 7 أيام عمل. راجع.`);
 }
 // 5) similar work (م13 / شروط الأهلية): required = similar_pct% of the estimate, single work, not summed
 {
  const sp=num(typeof tender.similar_pct==='string'?Number(tender.similar_pct):tender.similar_pct);
  const works=company?.similar_works??[];
  const best=works.reduce((m,w)=>m===null||w.value>m.value?w:m,null);
  if(sp===null||est===null||!best)
   add('similar_work','شروط الأهلية','unknown','العمل المماثل: نسبة العمل المطلوب أو التخميني مو واضحين. راجع شرط الأهلية بالوثيقة.');
  else{
   const ours=BigInt(best.value),sps=pctScaled(sp);
   const required=est*sps/(100n*PS);
   if(ours*100n*PS<est*sps)
    add('similar_work','شروط الأهلية','fail',`المطلوب عمل مماثل بحدود ${fmt(required)} دينار (${pctText(sps)}% من التخميني) وأكبر عمل عندنا ${fmt(ours)}. ما نغطي الشرط.`);
   else if(!best.completed)
    add('similar_work','شروط الأهلية','warn',`المطلوب بحدود ${fmt(required)} دينار وعقدنا (${fmt(ours)}) يغطيه بالقيمة، لكن العقد «قيد التنفيذ» مو منجز. إذا الوثيقة تشترط عمل منجز ما ينفع.`);
   else add('similar_work','شروط الأهلية','ok',`المطلوب بحدود ${fmt(required)} دينار وعندنا عمل منجز بقيمة ${fmt(ours)}.`);
  }
 }
 return out;
}

/**
 * Strict V2 validation on top of a validated v1 study. Bad V2 parts never discard a valid v1 study:
 * a bad recommendation becomes the «unclear» one, bad facts become all-null.
 */
export function addStudyV2(v1,raw,{pageCount=null,company=COMPANY_FACTS}={}){
 // v1 = the already validated v1 study (document-lane.validateStudy; kept out of this file to avoid an import cycle)
 const pc=Number.isSafeInteger(pageCount)&&pageCount>0?pageCount:null;
 let recommendation;
 try{recommendation=validateRecommendation(raw.recommendation,pc);}
 catch{recommendation={verdict:UNCLEAR_RECOMMENDATION.verdict,headline:UNCLEAR_RECOMMENDATION.headline,reasons:[]};}
 let facts,facts_pages;
 try{({facts,facts_pages}=validateFacts(raw.facts,raw.facts_pages,pc));}
 catch{facts=Object.fromEntries(FACT_KEYS.map(k=>[k,null]));facts_pages={};}
 const legal_checks=computeLegalChecks({facts,tender:v1.tender,company});
 return {...v1,schema_version:2,recommendation,facts,facts_pages,legal_checks};
}
