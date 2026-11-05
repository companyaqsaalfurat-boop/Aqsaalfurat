// No production D1 writes: local JSON storage for P1 contract tests and isolated evaluation.
import {createHash, randomUUID} from 'node:crypto';
import {promises as fs} from 'node:fs';
import {dirname, basename, join} from 'node:path';
import {BusinessError} from '../../shared.mjs';

export const sha256 = data => createHash('sha256').update(
  typeof data==='string'?data:JSON.stringify(data)).digest('hex');
export const emptyState = () => ({
  schema_version:1,revision:0,sources:{},observations:{},audit:[],
});
const copy = value => structuredClone(value);
function storageError() { throw new BusinessError('ledger_storage_corrupt'); }

export function assertLedgerIntegrity(s) {
  if (!s || s.schema_version!==1 || !Number.isSafeInteger(s.revision) ||
      s.revision<0 || !s.sources || !s.observations || !Array.isArray(s.audit) ||
      s.audit.length!==s.revision ||
      ![s.sources,s.observations].every(x=>typeof x==='object'&&!Array.isArray(x))) storageError();
  let prev=null;
  for (let i=0;i<s.audit.length;i++) {
    const event=s.audit[i];
    if (!event || event.seq!==i+1 || event.prev_hash!==prev ||
        sha256(Object.fromEntries(Object.entries(event).filter(([k])=>k!=='hash')))!==event.hash) storageError();
    const snapshot=event.entity_kind==='source'
      ? s.sources[event.entity_id]
      : s.observations[event.entity_id]?.[event.record_version-1];
    if (!snapshot || sha256(snapshot)!==event.record_hash) storageError();
    prev=event.hash;
  }
  for (const [sourceId,source] of Object.entries(s.sources)) {
    if (source.id!==sourceId || !s.audit.some(e=>e.entity_kind==='source'&&e.entity_id===sourceId)) storageError();
  }
  for (const [observationId,history] of Object.entries(s.observations)) {
    if (!Array.isArray(history) || history.length===0) storageError();
    for (let i=0;i<history.length;i++) {
      if (history[i].id!==observationId || history[i].version!==i+1 ||
          !s.sources[history[i].source_id] ||
          !s.audit.some(e=>e.entity_kind==='observation'&&e.entity_id===observationId&&e.record_version===i+1)) {
        storageError();
      }
    }
  }
  return s;
}

export function createMemoryLedgerStore() {
  let value=emptyState();
  return {
    async read() { return copy(assertLedgerIntegrity(value)); },
    async write(expectedRevision,next) {
      if (value.revision!==expectedRevision) throw new BusinessError('ledger_revision_conflict');
      assertLedgerIntegrity(next);
      if(next.revision!==expectedRevision+1) throw new BusinessError('invalid_ledger_revision');
      value=copy(next);
    },
  };
}

export function createFileLedgerStore(filename) {
  if (typeof filename!=='string' || !filename.trim()) throw new BusinessError('invalid_ledger_path');
  const path=filename, lock=path+'.lock';
  async function read() {
    let data;
    try { data=await fs.readFile(path,'utf8'); }
    catch (e) { if (e.code==='ENOENT') return emptyState(); throw e; }
    try {return assertLedgerIntegrity(JSON.parse(data));}
    catch { storageError(); }
  }
  return {
    read,
    async write(expectedRevision,next) {
      await fs.mkdir(dirname(path),{recursive:true,mode:0o700});
      let token;
      try {
        token=await fs.open(lock,'wx',0o600);
      } catch (e) {
        if (e.code==='EEXIST') throw new BusinessError('ledger_locked');
        throw e;
      }
      let temp;
      try {
        const current=await read();
        if(current.revision!==expectedRevision) throw new BusinessError('ledger_revision_conflict');
        assertLedgerIntegrity(next);
        if(next.revision!==expectedRevision+1) throw new BusinessError('invalid_ledger_revision');
        temp=join(dirname(path),'.'+basename(path)+'.'+randomUUID()+'.tmp');
        const f=await fs.open(temp,'wx',0o600);
        try {
          await f.writeFile(JSON.stringify(next,null,2)+'\n','utf8');
          await f.sync();
        } finally { await f.close(); }
        await fs.rename(temp,path);
        temp=null;
      } finally {
        if(temp) await fs.rm(temp,{force:true});
        await token.close();
        await fs.rm(lock,{force:true});
      }
    },
  };
}
