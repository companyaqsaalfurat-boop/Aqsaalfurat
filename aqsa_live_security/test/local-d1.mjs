// Local SQLite adapter for deterministic tests of D1 SQL semantics.
// This is NOT proof of Cloudflare D1 remote configuration or production behavior.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const migration = new URL('../migrations/aqsa_sec_0001.sql', import.meta.url);

export function createLocalD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys=ON;');
  sqlite.exec(readFileSync(fileURLToPath(migration), 'utf8'));
  return {
    raw: sqlite,
    close: () => sqlite.close(),
    prepare(sql) {
      const statement = sqlite.prepare(sql);
      return {
        bind(...args) {
          return {
            async first() { return statement.get(...args) ?? null; },
            async run() {
              const result = statement.run(...args);
              return { success: true, meta: { changes: Number(result.changes) } };
            },
            async all() { return { results: statement.all(...args) }; },
          };
        },
      };
    },
  };
}
