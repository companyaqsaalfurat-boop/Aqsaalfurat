// Real SQLite D1 subset. node:sqlite when available; Python stdlib on Node 20.
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
let DatabaseSync;
try { ({DatabaseSync}=await import('node:sqlite')); } catch { /* Node 20 fallback */ }
const pythonSqlite = `
import json,sqlite3,sys
p=json.load(sys.stdin)
c=sqlite3.connect(sys.argv[1])
c.row_factory=sqlite3.Row
try:
 if 'script' in p:
  c.executescript(p['script']); out=[]
 else:
  c.execute('PRAGMA foreign_keys=ON')
  if p.get('batch'): c.execute('BEGIN IMMEDIATE')
  out=[]
  for s in p['statements']:
   cur=c.execute(s['sql'],s['values'])
   rows=[dict(r) for r in cur.fetchall()] if cur.description else []
   out.append({'success':True,'results':rows,'meta':{'changes':max(cur.rowcount,0)}})
  c.commit()
 print(json.dumps({'results':out}))
except Exception:
 c.rollback()
 print(json.dumps({'error':'SQLite operation failed'}))
finally:
 c.close()
`;
export function sqliteD1({forcePython=false}={}) {
  const native=DatabaseSync && !forcePython ? new DatabaseSync(':memory:') : null;
  const directory=native ? null : mkdtempSync(join(tmpdir(),'aqsa-noop-sqlite-'));
  function rpc(payload) {
    const process=spawnSync('python3',['-c',pythonSqlite,join(directory,'test.sqlite')],{input:JSON.stringify(payload),encoding:'utf8'});
    if (process.status !== 0) throw new Error('SQLite helper failed');
    const response=JSON.parse(process.stdout);
    if(response.error) throw new Error(response.error);
    return response.results;
  }
  const script=readFileSync(new URL('../../bot/cloudflare/migrations/0001_live_jobs.sql',import.meta.url),'utf8');
  if(native) native.exec(script); else rpc({script});
  function execute(statements,batch=false) {
    if(!native) return rpc({statements,batch});
    if(batch) native.exec('BEGIN IMMEDIATE');
    try {
      const result=statements.map(({sql,values})=>({success:true,results:native.prepare(sql).all(...values)}));
      if(batch) native.exec('COMMIT');
      return result;
    } catch(error) { if(batch) native.exec('ROLLBACK'); throw error; }
  }
  return {
    prepare(sql) {
      const data={sql,values:[]};
      const statement={
        bind(...values) { data.values=values; return statement; },
        async all() { return execute([data])[0]; },
        async first(column) { const row=execute([data])[0].results[0]; return row ? (column ? row[column] : row) : null; },
        async run() {
          if(!native) return execute([data])[0];
          const result=native.prepare(sql).run(...data.values);
          return {success:true,meta:{changes:Number(result.changes)}};
        },
        _data:data,
      };
      return statement;
    },
    async batch(statements) { return execute(statements.map(s=>s._data),true); },
    close() { if(native) native.close(); else rmSync(directory,{recursive:true,force:true}); },
  };
}
