// Local SQLite stand-in with the D1 calls the code uses (prepare/bind/first/run/all/batch).
// It is NOT Cloudflare D1; tests/aqsa-wrangler.check.mjs runs the same SQL in workerd's local D1.
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
const sql=name=>readFileSync(new URL('../../bot/cloudflare/aqsa-executor/'+name,import.meta.url),'utf8');
export function sqliteD1(){
 const db=new DatabaseSync(':memory:');
 db.exec(sql('aqsa_executor_001_REVIEW_ONLY.sql'));db.exec(sql('aqsa_executor_002_REVIEW_ONLY.sql'));db.exec(sql('aqsa_executor_003_REVIEW_ONLY.sql'));
 const adapter={
  prepare(q){let values=[];return {bind(...v){values=v;return this;},
   async first(){return db.prepare(q).get(...values)??null;},
   async run(){
    // D1 reports total changes, including rows written by triggers.
    const before=db.prepare('SELECT total_changes() AS n').get().n;
    db.prepare(q).run(...values);
    return {success:true,meta:{changes:db.prepare('SELECT total_changes() AS n').get().n-before}};
   },
   async all(){return {results:db.prepare(q).all(...values)};}};},
  async batch(stmts){db.exec('BEGIN');try{const out=[];for(const s of stmts)out.push(await s.run());db.exec('COMMIT');return out;}catch(e){db.exec('ROLLBACK');throw e;}}
 };
 return {db,adapter};
}
export class MemoryKV{
 constructor(init={}){this.map=new Map(Object.entries(init));}
 async get(k){return this.map.get(k)??null;}
 async put(k,v){this.map.set(k,typeof v==='string'?v:String(v));}
 async delete(k){this.map.delete(k);}
}
