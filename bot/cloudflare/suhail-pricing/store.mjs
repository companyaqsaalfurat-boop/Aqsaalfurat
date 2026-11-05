import {ApiError} from '../aqsa-executor/validation.mjs';

function unpack(row){return row?{...row,input:JSON.parse(row.input_json),result:JSON.parse(row.result_json)}:null;}
export function createPricingStore(db){
 return {
  async latest(company,tender){return unpack(await db.prepare(
   'SELECT * FROM suhail_pricing_versions WHERE company_id=? AND tender_id=? ORDER BY revision DESC LIMIT 1'
  ).bind(company,tender).first());},
  async list(company){const r=await db.prepare(
   'SELECT v.tender_id,v.pricing_version,v.revision,v.created_at FROM suhail_pricing_versions v WHERE v.company_id=? AND NOT EXISTS (SELECT 1 FROM suhail_pricing_versions n WHERE n.company_id=v.company_id AND n.tender_id=v.tender_id AND n.revision>v.revision) ORDER BY v.created_at DESC LIMIT 100'
  ).bind(company).all();return r.results;},
  async append({company,tender,previous,input,result,actor,action,reason='',at}){
   // Two writers with the same observed revision race on the same immutable PK.
   // One succeeds; the other gets a conflict. History can never be overwritten.
   try{await db.prepare('INSERT INTO suhail_pricing_versions (company_id,tender_id,revision,pricing_version,parent_version,input_json,result_json,actor_id,action,reason,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
    .bind(company,tender,(previous?.revision??0)+1,result.version,previous?.pricing_version??null,
     JSON.stringify(input),JSON.stringify(result),actor,action,reason,at).run();
   }catch(e){if(/unique constraint|constraint failed/i.test(String(e?.message)))throw new ApiError('STALE_PRICING_VERSION',409);throw e;}
  }
 };
}
