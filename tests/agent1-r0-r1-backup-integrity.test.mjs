import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn, spawnSync} from 'node:child_process';
import {createServer} from 'node:http';
import {fileURLToPath} from 'node:url';
import {sealD1Backup, verifyD1Backup, dryRunD1Restore} from '../bot/cloudflare/r1-backup-integrity.mjs';
import {weeklyBackup, BACKUP_TABLES} from '../bot/cloudflare/aqsa-bot/backup.mjs';

const copy = x => JSON.parse(JSON.stringify(x));
const make = () => ({
  at: '2026-11-06 03:10',
  tables: Object.fromEntries(BACKUP_TABLES.map(table => [table, table === 'aqsa_bot_requests'
    ? [{id: 'synthetic-1', notes: 'اختبار', amount: 0}, {id: 'synthetic-2', notes: 'demo'}] : []])),
  missing: []
});

test('Agent1 R1: sealed backup round-trips JSON with independently verified counts/digest and dry-run restore', async () => {
  const sealed = await sealD1Backup(make(), BACKUP_TABLES);
  const fromDrive = JSON.parse(JSON.stringify(sealed));
  const verified = await verifyD1Backup(fromDrive, BACKUP_TABLES);
  assert.equal(verified.total_rows, 2);
  assert.equal(verified.table_row_counts.aqsa_bot_requests, 2);
  assert.match(verified.sha256, /^[a-f0-9]{64}$/);
  const drill = await dryRunD1Restore(fromDrive, BACKUP_TABLES);
  assert.equal(drill.writes, 0);
  assert.equal(drill.simulated_tables, BACKUP_TABLES.length);
  assert.equal(drill.sha256, verified.sha256);
});

test('Agent1 R1: corrupted contents, changed counts, stripped checksums or missing rows fail closed', async () => {
  const sealed = await sealD1Backup(make(), BACKUP_TABLES);
  for (const tamper of [
    x => { x.tables.aqsa_bot_requests[0].notes = 'changed'; },
    x => { x.integrity.total_rows += 1; },
    x => { x.integrity.table_row_counts.aqsa_bot_requests += 1; },
    x => { delete x.integrity; },
    x => { x.tables.aqsa_bot_requests.pop(); },
    x => { delete x.tables.aqsa_outgoing_log; },
    x => { x.missing.push('aqsa_bot_requests'); },
    x => { x.tables.unapproved = []; },
    x => { x.integrity.sha256 = 'bogus'; },
    x => { x.debug = 'unknown root'; }
  ]) {
    const bad = copy(sealed);
    tamper(bad);
    await assert.rejects(verifyD1Backup(bad, BACKUP_TABLES), /BACKUP_INVALID/);
    await assert.rejects(dryRunD1Restore(bad, BACKUP_TABLES), /BACKUP_INVALID/);
  }
});

test('Agent1 R1: legacy backups are explicitly unverified and never silently treated as safe to restore', async () => {
  await assert.rejects(verifyD1Backup(make(), BACKUP_TABLES), /missing integrity envelope/);
  await assert.rejects(dryRunD1Restore(make(), BACKUP_TABLES), /missing integrity envelope/);
});

test('Agent1 R1: optional migration tables may be missing but their absence is recorded', async () => {
  const source = make();
  delete source.tables.aqsa_outgoing_log;
  source.missing.push('aqsa_outgoing_log');
  const artifact = await sealD1Backup(source, BACKUP_TABLES);
  const report = await dryRunD1Restore(JSON.parse(JSON.stringify(artifact)), BACKUP_TABLES);
  assert.deepEqual(report.missing, ['aqsa_outgoing_log']);
});

test('Agent1 R1: backup failure then retry keeps KV unmarked; persisted Drive JSON passes restore drill', async () => {
  const kv = new Map();
  let calls = 0;
  let uploaded = null;
  const env = {
    OFFICE_KV: {
      get: async key => kv.get(key) ?? null,
      put: async (key, val) => kv.set(key, val)
    },
    AQSA_LIVE_DB: {
      prepare: _sql => ({all: async () => ({results: [{id:'synthetic'}]})})
    }
  };
  const drive = {call: async (action, req) => {
    assert.equal(action, 'backup');
    calls++;
    if (calls === 1) throw Error('synthetic Drive failure');
    uploaded = req.json;
    return {id:'synthetic-drive-id'};
  }};
  const ms = Date.parse('2026-11-06T00:10:00Z');
  await assert.rejects(weeklyBackup(env, drive, ms), /synthetic Drive failure/);
  assert.equal(kv.get('bot:backup_day'), undefined);
  const result = await weeklyBackup(env, drive, ms);
  assert.equal(result.rows, BACKUP_TABLES.length);
  assert.equal(result.sha256.length, 64);
  assert.equal((await dryRunD1Restore(JSON.parse(uploaded), BACKUP_TABLES)).writes, 0);
  assert.equal(kv.get('bot:backup_day'), '2026-11-06');
  assert.equal(await weeklyBackup(env, drive, ms), null);
  assert.equal(calls, 2);
});

test('Agent1 R0: staging probe refuses short credentials, non-loopback HTTP and unsafe URLs without sending requests', () => {
  const script = fileURLToPath(new URL('../scripts/claude_r0_probe.mjs', import.meta.url));
  const run = (url, token, args=[]) => spawnSync(process.execPath, [script, ...args], {
    encoding: 'utf8', timeout: 3000,
    env: {...process.env, SUHAIL_R0_URL:url, SUHAIL_R0_TOKEN:token}
  });
  const strong = 'S' + '7a8b3f94aa526e9b9b8d4f962d978cb09';
  for (const [url, token, args] of [
    ['http://127.0.0.1:9/mcp/claude-r0','weak',[]],
    ['http://not-local.example/mcp/claude-r0',strong,[]],
    ['https://staging.example/mcp/claude-r0?key=hidden',strong,['--staging']],
    ['https://staging.example/mcp/claude-r0',strong,[]]
  ]) {
    const result = run(url, token, args);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /FAIL:/);
    assert.doesNotMatch(result.stderr, /S7a8b3f94|weak/);
  }
});

test('Agent1 R0: redirect cannot forward a bearer token to an unexpected loopback origin', async t => {
  let leaked = 0;
  const destination = createServer((_req, res) => { leaked++; res.end('unexpected'); });
  const origin = createServer((_req, res) => {
    res.writeHead(307, {Location: `http://127.0.0.1:${destination.address().port}/mcp/claude-r0`});
    res.end();
  });
  const listen = server => new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  await listen(destination);
  await listen(origin);
  t.after(async () => {
    await Promise.all([origin, destination].map(server => new Promise(resolve => server.close(resolve))));
  });
  const script = fileURLToPath(new URL('../scripts/claude_r0_probe.mjs', import.meta.url));
  const result = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script], {
      env: {...process.env,
        SUHAIL_R0_URL: `http://127.0.0.1:${origin.address().port}/mcp/claude-r0`,
        SUHAIL_R0_TOKEN: 'f'.repeat(40)}
    });
    let out = '';
    child.stderr.on('data', data => out += data.toString());
    child.on('error', reject);
    child.on('exit', code => resolve({code, out}));
  });
  assert.equal(result.code, 1);
  assert.match(result.out, /FAIL:/);
  assert.equal(leaked, 0);
});

test('Agent1 R1: manager PIN cannot upload a chunk or commit a file to KV (isolated Worker fixture)', async () => {
  const worker = (await import('../bot/single/worker.js')).default;
  const writes = [];
  const env = {
    OFFICE_PIN: 'synthetic-owner-access',
    MANAGER_PIN: 'synthetic-manager-access',
    LEGACY_KV_QUEUE_ENABLED: 'true',
    OFFICE_KV: {
      get: async () => null,
      put: async (...args) => writes.push(args),
      list: async () => ({keys: []})
    }
  };
  const fetchAsManager = (path, body, type) =>
    worker.fetch(new Request('https://isolated.example' + path, {
      method: 'POST',
      headers: {'X-Office-Pin':'synthetic-manager-access', 'Content-Type':type},
      body
    }), env, {waitUntil() {}});
  const part = await fetchAsManager('/office/part?id=fagent1safe123&n=0',
    new Uint8Array([1, 2, 3]), 'application/octet-stream');
  const commit = await fetchAsManager('/office/commit',
    JSON.stringify({id:'fagent1safe123',parts:1,size:3,cmd:'inboxfile',name:'demo.pdf'}),
    'application/json');
  assert.equal(part.status, 403);
  assert.equal(commit.status, 403);
  assert.deepEqual(writes, []);
});
