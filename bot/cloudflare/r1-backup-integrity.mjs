/**
 * R1: independently verifiable D1 JSON backup envelope (no DB / Drive side effects).
 * The digest detects accidental corruption, NOT malicious edits by an actor who
 * can replace both the data and its unsigned SHA-256 metadata.
 * ES module is compatible with both Node 22 and Cloudflare Workers WebCrypto.
 */
const VERSION = 'suhail.d1-backup.v1';
const ROW_LIMIT = 20000;
const own = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);

function invalid(message) { throw new Error('BACKUP_INVALID: ' + message); }

function examine(data, expectedTables) {
  if (!plain(data) || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(data.at || ''))
    invalid('timestamp or payload');
  if (!plain(data.tables) || !Array.isArray(data.missing)) invalid('table layout');
  const allow = new Set(expectedTables);
  if (!allow.size || allow.size !== expectedTables.length) invalid('expected tables');
  const names = Object.keys(data.tables);
  const missing = data.missing;
  if (new Set(missing).size !== missing.length) invalid('duplicate missing table');
  for (const name of [...names, ...missing]) {
    if (typeof name !== 'string' || !allow.has(name)) invalid('unknown table');
  }
  if (new Set([...names, ...missing]).size !== allow.size)
    invalid('a table is neither exported nor listed as missing');
  let total = 0;
  const counts = {};
  for (const name of names) {
    if (!Array.isArray(data.tables[name]) || data.tables[name].length > ROW_LIMIT)
      invalid('invalid table row count');
    for (const row of data.tables[name]) {
      if (!plain(row)) invalid('invalid row');
    }
    counts[name] = data.tables[name].length;
    total += counts[name];
  }
  return {counts, total};
}

async function sha256(text) {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}

function payloadFrom(artifact) {
  return {at: artifact.at, tables: artifact.tables, missing: artifact.missing};
}

/** Add a checksum and row counts to the existing backup layout. */
export async function sealD1Backup(payload, expectedTables) {
  const {counts, total} = examine(payload, expectedTables);
  // Serialize as JSON first so this hash represents the bytes of persisted JSON values.
  const persisted = JSON.parse(JSON.stringify(payloadFrom(payload)));
  const digest = await sha256(JSON.stringify(persisted));
  return {
    ...persisted,
    integrity: {
      schema_version: VERSION, algorithm: 'SHA-256', sha256: digest,
      table_row_counts: counts, total_rows: total
    }
  };
}

/** Verify the serialized Drive payload before any restore planning; never writes. */
export async function verifyD1Backup(artifact, expectedTables) {
  if (!plain(artifact) || !plain(artifact.integrity)) invalid('missing integrity envelope');
  if (Object.keys(artifact).some(k => !['at','tables','missing','integrity'].includes(k)))
    invalid('unexpected root field');
  const info = artifact.integrity;
  if (info.schema_version !== VERSION || info.algorithm !== 'SHA-256' ||
      typeof info.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(info.sha256) ||
      !plain(info.table_row_counts) || !Number.isSafeInteger(info.total_rows))
    invalid('integrity metadata');
  const payload = payloadFrom(artifact);
  const {counts, total} = examine(payload, expectedTables);
  if (info.total_rows !== total || JSON.stringify(info.table_row_counts) !== JSON.stringify(counts))
    invalid('incorrect row counts');
  if (await sha256(JSON.stringify(payload)) !== info.sha256) invalid('SHA-256 mismatch');
  return {schema_version: VERSION, sha256: info.sha256, total_rows: total,
    table_row_counts: {...counts}, missing: [...payload.missing]};
}

/**
 * Prepare a read-only recovery drill: validate, simulate rehydrating rows into
 * a new isolated in-memory data set, and verify the snapshot once more.
 * This is NOT an actual D1 restore or proof of consistency at export time.
 */
export async function dryRunD1Restore(artifact, expectedTables) {
  const evidence = await verifyD1Backup(artifact, expectedTables);
  const simulated = JSON.parse(JSON.stringify(payloadFrom(artifact)));
  const sealed = await sealD1Backup(simulated, expectedTables);
  if (sealed.integrity.sha256 !== evidence.sha256) invalid('restore rehydration changed payload');
  return { ...evidence, simulated_tables: Object.keys(simulated.tables).length, writes: 0 };
}
