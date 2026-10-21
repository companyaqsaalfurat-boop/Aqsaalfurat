/**
 * Minimal secure Memory V2. Explicitly saved user preference ONLY.
 * Identity is derived from canonical authenticated session; never from request JSON.
 * No chat logs, documents, PINs, or model summaries stored. D1 errors fail closed.
 */
import {ApiError} from '../aqsa-executor/validation.mjs';
export const ALLOWED_GOVERNORATES=Object.freeze(['Kirkuk','Baghdad','Basra','Nineveh','Salah al-Din']);
const validScope=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
export function createMemoryStore(db,{now=()=>Math.floor(Date.now()/1000)}={}){
 if(!db?.prepare)throw new Error('D1_REQUIRED_FOR_MEMORY');
 function scope(identity){
  if(!validScope(identity?.userId)||!validScope(identity?.companyId))
   throw new ApiError('MEMORY_SESSION_SCOPE_REQUIRED',403);
  return [identity.companyId,identity.userId];
 }
 return Object.freeze({
  async getPreference(identity){
   const [company,user]=scope(identity);
   const row=await db.prepare('SELECT preference_value,updated_at FROM suhail_v2_memory_preferences WHERE company_id=? AND user_id=? AND preference_key=?')
    .bind(company,user,'default_governorate').first();
   if(!row)return null;
   if(!ALLOWED_GOVERNORATES.includes(row.preference_value))throw new ApiError('MEMORY_INVALID_STORED_VALUE',503);
   return {governorate:row.preference_value,updated_at:row.updated_at};
  },
  async setPreference(identity,governorate){
   const [company,user]=scope(identity);
   if(!ALLOWED_GOVERNORATES.includes(governorate))throw new ApiError('MEMORY_GOVERNORATE_NOT_ALLOWED',400);
   await db.prepare(`INSERT INTO suhail_v2_memory_preferences(company_id,user_id,preference_key,preference_value,updated_at)
     VALUES(?,?,?,?,?) ON CONFLICT(company_id,user_id,preference_key) DO UPDATE SET
      preference_value=excluded.preference_value,updated_at=excluded.updated_at`)
     .bind(company,user,'default_governorate',governorate,now()).run();
   return {governorate};
  },
  async deletePreference(identity){
   const [company,user]=scope(identity);
   await db.prepare('DELETE FROM suhail_v2_memory_preferences WHERE company_id=? AND user_id=? AND preference_key=?')
     .bind(company,user,'default_governorate').run();
   return {deleted:true};
  }
 });
}
