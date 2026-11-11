/**
 * STORE-R2: durable, content-addressed store for uploaded tender files (behind a flag).
 *
 * Active ONLY when env.SUHAIL_FILES_R2_ENABLED==='1' AND env.SUHAIL_FILES_BUCKET is an R2 binding.
 * Otherwise every caller keeps the old KV behaviour byte-for-byte.
 *
 * R2 layout:
 *   staging/<uploadId>/<n>   one uploaded part (≤ 20 MiB), customMetadata.sha256 = part digest
 *   files/<sha256>           the whole file, written once (dedup by digest), R2 verifies sha256 on put
 *   ids/<uploadId>           small JSON pointer {v,sha256,size,name,mime,company_id,...}; source of truth for reads
 *
 * Rules (Harith): nothing here ever deletes an object or a row. Retention/deletion is a manual decision.
 * Staging parts stay until a bucket lifecycle rule (Harith's decision) or a manual clean-up removes them.
 * Memory: a file is never assembled in Worker memory; commit and download stream one chunk at a time.
 */

const HEX64 = /^[0-9a-f]{64}$/;
const UPLOAD_ID = /^f[a-z0-9]{8,24}$/;
export const FILES_LIMITS = Object.freeze({ partMax: 20 * 1024 * 1024, bigMax: 150 * 1024 * 1024, partCount: 10 });

/** True only with the flag AND a bucket binding that looks like R2. */
export function filesR2Enabled(env) {
  const b = env && env.SUHAIL_FILES_BUCKET;
  return !!(env && env.SUHAIL_FILES_R2_ENABLED === '1' && b &&
    ['get', 'put', 'head'].every(k => typeof b[k] === 'function'));
}

// ------------------------------------------------------------------ SHA-256 (incremental)

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);

/** Pure-JS incremental SHA-256 (fallback when the runtime has no crypto.DigestStream). */
export function createSha256() {
  const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const W = new Uint32Array(64), buf = new Uint8Array(64);
  let bufLen = 0, total = 0, done = false;
  const block = (d, o) => {
    for (let i = 0; i < 16; i++) W[i] = (d[o + 4 * i] << 24) | (d[o + 4 * i + 1] << 16) | (d[o + 4 * i + 2] << 8) | d[o + 4 * i + 3];
    for (let i = 16; i < 64; i++) {
      const a = W[i - 15], b = W[i - 2];
      const s0 = ((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3);
      const s1 = ((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) | 0;
    }
    let a = H[0], b = H[1], c = H[2], e = H[4], f = H[5], g = H[6], h = H[7], dd = H[3];
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const t1 = (h + S1 + ((e & f) ^ (~e & g)) + K[i] + W[i]) | 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const t2 = (S0 + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      h = g; g = f; f = e; e = (dd + t1) | 0; dd = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    H[0] += a; H[1] += b; H[2] += c; H[3] += dd; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
  };
  return {
    update(bytes) {
      if (done) throw Error('SHA256_FINALIZED');
      let i = 0; total += bytes.length;
      if (bufLen) {
        const take = Math.min(64 - bufLen, bytes.length);
        buf.set(bytes.subarray(0, take), bufLen); bufLen += take; i = take;
        if (bufLen === 64) { block(buf, 0); bufLen = 0; }
      }
      for (; i + 64 <= bytes.length; i += 64) block(bytes, i);
      if (i < bytes.length) { buf.set(bytes.subarray(i), 0); bufLen = bytes.length - i; }
    },
    async digest() {
      done = true;
      const bits = total * 8;
      const pad = new Uint8Array(((bufLen + 9 + 63) >> 6) << 6);
      pad.set(buf.subarray(0, bufLen)); pad[bufLen] = 0x80;
      const v = new DataView(pad.buffer);
      v.setUint32(pad.length - 8, Math.floor(bits / 0x100000000)); v.setUint32(pad.length - 4, bits >>> 0);
      for (let o = 0; o < pad.length; o += 64) block(pad, o);
      return Array.from(H, x => x.toString(16).padStart(8, '0')).join('');
    }
  };
}

/** Native streaming digest on Workers (crypto.DigestStream), else the pure-JS fallback. */
export function defaultHasher() {
  const DS = globalThis.crypto && globalThis.crypto.DigestStream;
  if (typeof DS !== 'function') return createSha256();
  const ds = new DS('SHA-256'), w = ds.getWriter();
  return {
    update(bytes) { return w.write(bytes); },
    async digest() {
      await w.close();
      return Array.from(new Uint8Array(await ds.digest), b => b.toString(16).padStart(2, '0')).join('');
    }
  };
}

async function digestBytes(bytes, hasherFactory) {
  const h = hasherFactory(); await h.update(bytes); return h.digest();
}

async function* chunksOf(body) {
  if (!body) return;
  if (body instanceof Uint8Array) { yield body; return; }
  if (body instanceof ArrayBuffer) { yield new Uint8Array(body); return; }
  const reader = body.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return;
      if (value && value.byteLength) yield value instanceof Uint8Array ? value : new Uint8Array(value);
    }
  } finally { try { reader.releaseLock(); } catch {} }
}

const safeName = s => String(s || 'ملف').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 120);

export class FilesError extends Error {
  constructor(code, status) { super(code); this.code = code; this.status = status; }
}

/**
 * @param {{bucket, db?, hasherFactory?, now?, makeFixedStream?}} deps
 *   makeFixedStream(size) → {readable,writable}; defaults to FixedLengthStream on Workers
 *   (R2 put needs a known length for streams), TransformStream elsewhere.
 */
export function createR2FilesStore({ bucket, db = null, hasherFactory = defaultHasher, now = () => Math.floor(Date.now() / 1000),
  makeFixedStream = null, limits = FILES_LIMITS } = {}) {
  if (!bucket || typeof bucket.put !== 'function') throw Error('R2_BUCKET_REQUIRED');
  const fixed = makeFixedStream || (size => typeof FixedLengthStream === 'function' ? new FixedLengthStream(size) : new TransformStream());
  const partKey = (id, n) => 'staging/' + id + '/' + n;
  const idKey = id => 'ids/' + id;
  const fileKey = sha => 'files/' + sha;
  const checkId = id => { if (!UPLOAD_ID.test(String(id || ''))) throw new FilesError('BAD_FILE_ID', 400); };

  async function pointer(id) {
    checkId(id);
    const o = await bucket.get(idKey(id));
    if (!o) return null;
    let p; try { p = JSON.parse(await o.text()); } catch { throw new FilesError('INVALID_FILE_POINTER', 409); }
    if (!p || p.v !== 1 || !HEX64.test(p.sha256 || '') || !Number.isSafeInteger(p.size) || p.size < 1)
      throw new FilesError('INVALID_FILE_POINTER', 409);
    return p;
  }

  /** Store one part. Re-sending a part before commit replaces it (resume); after commit → 409. */
  async function putPart(id, n, bytes) {
    checkId(id);
    if (!Number.isInteger(n) || n < 0 || n >= limits.partCount) throw new FilesError('BAD_PART', 400);
    if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length > limits.partMax) throw new FilesError('BAD_PART_SIZE', 413);
    if (await bucket.head(idKey(id))) throw new FilesError('UPLOAD_ALREADY_COMMITTED', 409);
    const sha256 = await digestBytes(bytes, hasherFactory);
    await bucket.put(partKey(id, n), bytes, { customMetadata: { sha256 }, sha256 });
    return { n, size: bytes.length, sha256 };
  }

  /** Which parts the server already holds (for resuming after a dropped connection). */
  async function partsStatus(id) {
    checkId(id);
    const committed = !!(await bucket.head(idKey(id)));
    const parts = [];
    for (let n = 0; n < limits.partCount; n++) {
      const h = await bucket.head(partKey(id, n));
      if (h) parts.push({ n, size: h.size });
    }
    return { id, committed, parts };
  }

  async function streamPart(id, n, sink) {
    const o = await bucket.get(partKey(id, n));
    if (!o) throw new FilesError('missing part ' + n, 409);
    const expected = o.customMetadata && o.customMetadata.sha256;
    if (!HEX64.test(expected || '') || o.size < 1 || o.size > limits.partMax) throw new FilesError('INVALID_PART_SIZE', 409);
    const ph = hasherFactory();
    let got = 0;
    for await (const c of chunksOf(o.body)) { got += c.byteLength; if (got > limits.partMax) throw new FilesError('INVALID_PART_SIZE', 409); await ph.update(c); await sink(c); }
    if (got !== o.size) throw new FilesError('INVALID_PART_SIZE', 409);
    if (await ph.digest() !== expected) throw new FilesError('PART_INTEGRITY_MISMATCH', 409);
    return got;
  }

  /**
   * Verify every part (size + digest), hash the whole file in one streaming pass, write files/<sha>
   * once (dedup), then publish the pointer. Nothing is queued by the caller unless this returns.
   */
  async function commit({ id, parts, size, name, mime = 'application/octet-stream', uploader = 'owner', companyId = null, tenderId = null }) {
    checkId(id);
    if (!Number.isInteger(parts) || parts < 1 || parts > limits.partCount) throw new FilesError('bad id', 400);
    if (!Number.isSafeInteger(size) || size <= 0 || size > limits.bigMax) throw new FilesError('too big', 413);
    const existing = await pointer(id);
    if (existing) {
      if (existing.size !== size) throw new FilesError('UPLOAD_ALREADY_COMMITTED', 409);
      return { id, sha256: existing.sha256, size, deduped: true, already: true };
    }
    // Pass 1: verify parts and compute the whole-file digest (one chunk in memory at a time).
    const whole = hasherFactory();
    let total = 0;
    for (let n = 0; n < parts; n++) {
      total += await streamPart(id, n, c => whole.update(c));
      if (total > size) throw new FilesError('FILE_SIZE_MISMATCH', 409);
    }
    if (total !== size) throw new FilesError('FILE_SIZE_MISMATCH', 409);
    const sha256 = await whole.digest();
    // Pass 2 (only when new): stream the parts into files/<sha>. R2 re-checks the digest on put.
    const head = await bucket.head(fileKey(sha256));
    let deduped = false;
    if (head && head.size === size) deduped = true;
    else {
      const { readable, writable } = fixed(size);
      const w = writable.getWriter();
      const pump = (async () => {
        try { for (let n = 0; n < parts; n++) await streamPart(id, n, c => w.write(c)); await w.close(); }
        catch (e) { await w.abort(e).catch(() => {}); throw e; }
      })();
      const put = bucket.put(fileKey(sha256), readable, { sha256, customMetadata: { sha256, size: String(size) },
        httpMetadata: { contentType: 'application/octet-stream' } });
      await Promise.all([pump, put]);
    }
    const p = { v: 1, sha256, size, name: safeName(name), mime: String(mime || '').slice(0, 100),
      company_id: companyId || null, tender_id: tenderId || null, uploader: String(uploader).slice(0, 40), created_at: now() };
    await bucket.put(idKey(id), JSON.stringify(p), { httpMetadata: { contentType: 'application/json' } });
    await registerRow(id, p);
    return { id, sha256, size, deduped, already: false };
  }

  // D1 registry is best effort: the pointer in R2 stays the source of truth if migration 012 is not applied.
  async function registerRow(id, p) {
    if (!db || typeof db.prepare !== 'function') return false;
    try {
      await db.prepare('INSERT OR IGNORE INTO suhail_files(id,sha256,name,size,mime,uploader,company_id,tender_id,created_at,retention) VALUES(?,?,?,?,?,?,?,?,?,?)')
        .bind(id, p.sha256, p.name, p.size, p.mime || null, p.uploader, p.company_id, p.tender_id, p.created_at, 'keep').run();
      return true;
    } catch (e) { console.warn('SUHAIL_FILES_D1_REGISTER_FAILED', e && e.message); return false; }
  }

  /** Verified stream: bytes flow through; the stream errors if size or digest differ from the pointer. */
  async function openVerified(id) {
    const p = await pointer(id);
    if (!p) return null;
    const o = await bucket.get(fileKey(p.sha256));
    if (!o) throw new FilesError('FILE_BLOB_MISSING', 409);
    if (o.size !== p.size) throw new FilesError('FILE_SIZE_MISMATCH', 409);
    const h = hasherFactory();
    let seen = 0;
    const verify = new TransformStream({
      async transform(chunk, ctl) {
        const c = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
        seen += c.byteLength;
        if (seen > p.size) throw Error('file size exceeded');
        await h.update(c); ctl.enqueue(c);
      },
      async flush() {
        if (seen !== p.size) throw Error('file size mismatch');
        if (await h.digest() !== p.sha256) throw Error('file integrity mismatch');
      }
    });
    return { pointer: p, stream: o.body.pipeThrough(verify) };
  }

  /** Small files only (document lane): bounded read into one buffer + digest check. */
  async function readVerified(id, { maxBytes, companyId = null } = {}) {
    const p = await pointer(id);
    if (!p) throw new FilesError('FILE_NOT_FOUND', 404);
    if (companyId && p.company_id && p.company_id !== companyId) throw new FilesError('FILE_NOT_FOUND', 404);
    if (Number.isSafeInteger(maxBytes) && p.size > maxBytes) throw new FilesError('PAYLOAD_TOO_LARGE', 413);
    const o = await bucket.get(fileKey(p.sha256));
    if (!o) throw new FilesError('FILE_BLOB_MISSING', 409);
    const out = new Uint8Array(p.size);
    let off = 0;
    for await (const c of chunksOf(o.body)) {
      if (off + c.byteLength > p.size) throw new FilesError('FILE_SIZE_MISMATCH', 409);
      out.set(c, off); off += c.byteLength;
    }
    if (off !== p.size) throw new FilesError('FILE_SIZE_MISMATCH', 409);
    if (await digestBytes(out, hasherFactory) !== p.sha256) throw new FilesError('FILE_INTEGRITY_MISMATCH', 409);
    return { pointer: p, bytes: out };
  }

  return Object.freeze({ putPart, partsStatus, commit, pointer, openVerified, readVerified });
}
