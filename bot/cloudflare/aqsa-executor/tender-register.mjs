/**
 * Owner-operated tender register (Card F).
 * No automatic winning/losing outcomes; those require explicit owner input.
 * Isolated tables and company-scoped queries. OFF unless feature flag is on.
 */
const STAGES=Object.freeze(['seen','rated','studied','decided','built','submitted','opened','won','lost','cancelled']);
const str=(v,n)=>typeof v==='string'&&v.trim()&&v.length<=n?v.trim():null;
const date=v=>{
 if(typeof v!=='string'||!/^20\d\d-\d\d-\d\d$/.test(v))return null;
 const parsed=new Date(v+'T00:00:00Z');
 return !Number.isNaN(parsed.getTime())&&parsed.toISOString().slice(0,10)===v?v:null;
};
const money=v=>v===null||v===undefined||v===''?null:Number.isSafeInteger(v)&&v>=0&&v<=999999999999?v:null;
const dbResult=async stmt=>{const r=await stmt.all();return r.results??[];};
function validId(v){return str(v,120)&&/^[\w.:-]+$/u.test(v);}
function requireCompany(companyId){if(!validId(companyId))throw Error('INVALID_COMPANY');return companyId;}
function mapItem(t){
 const id=validId(t?.id);if(!id||!str(t?.title,400))return null;
 const cost=money(t.cost);
 return {id,title:String(t.title).slice(0,400),entity:String(t.entity??'').slice(0,300),
 number:String(t.number??'').slice(0,120),gov:String(t.gov??'').slice(0,80),
 cost,close:date(t.close)};
}
export function createTenderRegister(db,{now=()=>Math.floor(Date.now()/1000)}={}){
 if(!db?.prepare)throw Error('TENDER_REGISTER_DB_REQUIRED');
 return {
  async seen(companyId,items){
   requireCompany(companyId);
   if(!Array.isArray(items)||items.length>1000)throw Error('INVALID_SEEN_LIST');
   let count=0;
   for(const raw of items){
    const t=mapItem(raw);if(!t)continue;
    await db.prepare(`INSERT OR IGNORE INTO aqsa_tender_register
     (company_id,tender_id,entity,tender_number,title,governorate,estimated_cost_iqd,closing_date,stage,updated_at)
     VALUES(?,?,?,?,?,?,?,?,'seen',?)`)
     .bind(companyId,t.id,t.entity,t.number,t.title,t.gov,t.cost,t.close,now()).run();
    count++;
   }
   return {accepted:count};
  },
  async summary(companyId){
   requireCompany(companyId);
   const tenders=await dbResult(db.prepare(`SELECT tender_id,entity,tender_number,title,governorate,
    estimated_cost_iqd,closing_date,stage,offer_iqd,winning_offer_iqd,winner,notes,updated_at
    FROM aqsa_tender_register WHERE company_id=? ORDER BY updated_at DESC LIMIT 250`).bind(companyId));
   const expiries=await dbResult(db.prepare(`SELECT ref,kind,amount_iqd,expiry_date,notes
    FROM aqsa_expiries WHERE company_id=? ORDER BY expiry_date ASC LIMIT 250`).bind(companyId));
   const counts={total:tenders.length,submitted:0,won:0,lost:0};
   for(const t of tenders){if(['submitted','opened','won','lost'].includes(t.stage))counts.submitted++;
    if(t.stage==='won')counts.won++;if(t.stage==='lost')counts.lost++;}
   return {tenders,expiries,counts,suggestions:await this.suggestions(companyId),
    source:'d1',warning:'Only manually verified outcomes count as win/loss. Counts cover the displayed 250 tenders.'};
  },
  async outcome(companyId,{tender_id,stage,offer_iqd=null,winning_offer_iqd=null,winner='',notes=''},actor){
   requireCompany(companyId);
   if(!validId(tender_id)||!STAGES.includes(stage)||stage==='seen'||!str(actor,80)||
      money(offer_iqd)!==offer_iqd&&offer_iqd!==null ||
      money(winning_offer_iqd)!==winning_offer_iqd&&winning_offer_iqd!==null ||
      typeof winner!=='string'||winner.length>200||typeof notes!=='string'||notes.length>1000)
    throw Error('INVALID_TENDER_OUTCOME');
   if(stage==='lost'&&(!str(winner,200)||money(winning_offer_iqd)===null))
    throw Error('LOSS_WINNER_DETAILS_REQUIRED');
   const existing=await db.prepare('SELECT stage FROM aqsa_tender_register WHERE company_id=? AND tender_id=?').bind(companyId,tender_id).first();
   if(!existing)throw Error('TENDER_NOT_FOUND');
   const stamp=now(),eventId=crypto.randomUUID();
   const sql=`UPDATE aqsa_tender_register SET stage=?,offer_iqd=?,winning_offer_iqd=?,
    winner=?,notes=?,updated_at=? WHERE company_id=? AND tender_id=?`;
   await db.batch([
    db.prepare(sql).bind(stage,offer_iqd,winning_offer_iqd,winner.trim(),notes.trim(),stamp,companyId,tender_id),
    db.prepare(`INSERT INTO aqsa_tender_events(id,company_id,tender_id,stage,actor,at,notes)
      VALUES(?,?,?,?,?,?,?)`).bind(eventId,companyId,tender_id,stage,actor,stamp,notes.trim())
   ]);
   return {ok:true,tender_id,stage};
  },
  async expiry(companyId,{ref,kind,amount_iqd=null,expiry_date,notes=''}){
   requireCompany(companyId);
   if(!str(ref,120)||!['guarantee','document'].includes(kind)||!date(expiry_date)||
      money(amount_iqd)!==amount_iqd&&amount_iqd!==null||typeof notes!=='string'||notes.length>1000)
    throw Error('INVALID_EXPIRY');
   await db.prepare(`INSERT INTO aqsa_expiries(company_id,ref,kind,amount_iqd,expiry_date,notes,created_at)
    VALUES(?,?,?,?,?,?,?) ON CONFLICT(company_id,ref) DO UPDATE SET
    kind=excluded.kind,amount_iqd=excluded.amount_iqd,expiry_date=excluded.expiry_date,notes=excluded.notes`)
    .bind(companyId,ref.trim(),kind,amount_iqd,expiry_date,notes.trim(),now()).run();
   return {ok:true,ref};
  },
  async due(companyId,today){
   requireCompany(companyId);if(!date(today))throw Error('INVALID_DATE');
   const rows=await dbResult(db.prepare(`SELECT ref,kind,amount_iqd,expiry_date
    FROM aqsa_expiries WHERE company_id=? AND expiry_date BETWEEN ? AND date(?,'+30 days')
    ORDER BY expiry_date LIMIT 100`).bind(companyId,today,today));
   return rows;
  },
  async pendingReminders(companyId,today){
   requireCompany(companyId);if(!date(today))throw Error('INVALID_DATE');
   const expiries=await dbResult(db.prepare(`SELECT ref,kind,amount_iqd,expiry_date FROM aqsa_expiries
    WHERE company_id=? AND expiry_date BETWEEN ? AND date(?,'+30 days')
    ORDER BY expiry_date LIMIT 100`).bind(companyId,today,today));
   const outcomes=await dbResult(db.prepare(`SELECT tender_id,title,closing_date,stage FROM aqsa_tender_register
    WHERE company_id=? AND closing_date IS NOT NULL
    AND date(closing_date,'+3 days')<=date(?) AND stage IN ('seen','rated','studied','decided','built','submitted','opened')
    ORDER BY closing_date DESC LIMIT 100`).bind(companyId,today));
   const keys=[];
   const day=t=>Math.floor(Date.parse(t+'T00:00:00Z')/86400000);
   for(const e of expiries){
    const days=day(e.expiry_date)-day(today);
    if([30,14,7].includes(days))keys.push({
     key:'expiry:'+e.ref+':'+days,
     text:`⏰ الكفالة/المستمسك ${e.ref} ينتهي ${e.expiry_date}، باقي ${days} يوم.`});
   }
   for(const t of outcomes)keys.push({
    key:'result:'+t.tender_id,
    text:`📋 شنو نتيجة مناقصة ${t.tender_id} (${t.title})؟ الغلق ${t.closing_date}. افتح سجل سُهيل لتسجيل النتيجة.`});
   return keys;
  },
  async remindOwner(companyId,today,send){
   requireCompany(companyId);if(typeof send!=='function')throw Error('OWNER_SEND_REQUIRED');
   const candidates=await this.pendingReminders(companyId,today),sent=[];
   for(const candidate of candidates){
    const claimed=await db.prepare('INSERT OR IGNORE INTO aqsa_tender_notices(company_id,notice_key,created_at) VALUES(?,?,?)')
      .bind(companyId,candidate.key,now()).run();
    if(!(claimed.meta?.changes>0))continue;
    try{const result=await send(candidate.text);if(result===false)throw Error('OWNER_MESSAGE_FAILED');sent.push(candidate.key);}
    catch{await db.prepare('DELETE FROM aqsa_tender_notices WHERE company_id=? AND notice_key=?')
       .bind(companyId,candidate.key).run();}
   }
   return sent;
  },
  async suggestions(companyId){
   requireCompany(companyId);
   // Company AND entity scoped. A bidder's record in one entity must never set
   // the price guidance for another, even if both have sufficient results combined.
   const rows=await dbResult(db.prepare(`SELECT entity,stage,estimated_cost_iqd,winning_offer_iqd
    FROM aqsa_tender_register WHERE company_id=? AND stage IN ('won','lost')
    AND winning_offer_iqd IS NOT NULL AND estimated_cost_iqd>0
    ORDER BY updated_at DESC LIMIT 200`).bind(companyId));
   const groups=new Map();
   for(const x of rows){
    if(typeof x.entity!=='string'||!x.entity.trim()||
      !Number.isSafeInteger(x.winning_offer_iqd)||x.winning_offer_iqd<=0||
      !Number.isSafeInteger(x.estimated_cost_iqd)||x.estimated_cost_iqd<=0)continue;
    const entity=x.entity.trim(),ratio=x.winning_offer_iqd/x.estimated_cost_iqd;
    if(!Number.isFinite(ratio)||ratio<=0)continue;
    if(!groups.has(entity))groups.set(entity,[]);
    groups.get(entity).push(ratio);
   }
   const entities=[];
   for(const [entity,ratios] of groups){
    if(ratios.length<3)continue;
    const sorted=[...ratios].sort((a,b)=>a-b);
    const mid=Math.floor(sorted.length/2);
    const median=sorted.length%2?sorted[mid]:(sorted[mid-1]+sorted[mid])/2;
    entities.push({entity,count:sorted.length,
     historical_median_vs_estimate_pct:Math.round((median-1)*10000)/100,
     range_vs_estimate_pct:[Math.round((sorted[0]-1)*10000)/100,
      Math.round((sorted.at(-1)-1)*10000)/100]});
   }
   return {ready:entities.length>0,entities,
    note:'مقارنة تاريخية حسب الجهة من نتائج المالك الموثقة، مو سعر مقترح مضمون ولا يُطبّق تلقائياً'};

  }
 };
}
