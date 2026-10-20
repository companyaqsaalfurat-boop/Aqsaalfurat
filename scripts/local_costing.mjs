// Loopback preview only. Raw input reaches the existing calculator unchanged.
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const RUNNER = fileURLToPath(new URL('../bot/laptop/factory/costing.py', import.meta.url));
const BOQ_RUNNER = fileURLToPath(new URL('../bot/laptop/factory/boq.py', import.meta.url));
const QUOTE_RUNNER = fileURLToPath(new URL('../bot/laptop/factory/quotation_compare.py', import.meta.url));
const QUOTE_CODES = new Set(['invalid_schema','invalid_quote','invalid_terms','invalid_date','duplicate_quote_id','invalid_costing_input','input_too_large','invalid_json','duplicate_field']);
const BOQ_CODES = new Set(['invalid_schema', 'invalid_filename', 'invalid_encoding', 'input_too_large', 'invalid_headers', 'invalid_csv', 'invalid_row', 'empty_boq', 'too_many_rows', 'cell_too_large', 'duplicate_id', 'invalid_quantity', 'invalid_category', 'reserved_price_id', 'invalid_costing_input', 'invalid_json', 'duplicate_field']);
const INPUT_LIMIT = 2 * 1024 * 1024;
const OUTPUT_LIMIT = 4 * 1024 * 1024;
let active = 0; // Shared across all adapter instances; never more than two children.
const CODES = new Set(['invalid_input', 'invalid_schema', 'invalid_decimal', 'must_be_positive',
  'invalid_date', 'invalid_list', 'future_observation', 'owner_price_required',
  'unsupported_contract', 'invalid_history_policy', 'percentage_out_of_range',
  'invalid_profit_policy', 'tax_basis_required', 'duplicate_id', 'unsupported_currency',
  'unsupported_currency_pair', 'duplicate_field', 'input_too_large', 'invalid_json']);
const FIELD = /^(?:request|as_of|lines|prices|options(?:\.(?:overhead_pct|risk_pct|profit_pct|tax_pct|profit_mode|contract_value))?|fx_rate(?:\.(?:rate|observed_on|source|location|verification|verified_by))?|(?:lines|prices)\[(?:0|[1-9][0-9]{0,2})\](?:\.(?:id|material_id|category|unit|quantity|price_id|currency|amount|observed_on|source|location|verification|verified_by))?)$/;

function reply(status, body) {
  return new Response(JSON.stringify(body), {status, headers:{
    'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store',
    'X-Content-Type-Options':'nosniff', 'Referrer-Policy':'no-referrer',
  }});
}
const fail = (status, error) => reply(status, {ok:false, error});

async function readBody(request) {
  const reader = request.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks = [];
  let bytes = 0;
  const abort = () => { reader.cancel().catch(() => {}); };
  request.signal.addEventListener('abort', abort, {once:true});
  try {
    while (true) {
      if (request.signal.aborted) return fail(499, 'request_aborted');
      const {done, value} = await reader.read();
      if (request.signal.aborted) return fail(499, 'request_aborted');
      if (done) return Buffer.concat(chunks, bytes);
      bytes += value.byteLength;
      if (bytes > INPUT_LIMIT) {
        // Cancellation must not let a producer delay the size rejection.
        reader.cancel().catch(() => {});
        return fail(413, 'input_too_large');
      }
      chunks.push(Buffer.from(value));
    }
  } catch {
    return fail(request.signal.aborted ? 499 : 400, request.signal.aborted ? 'request_aborted' : 'invalid_body');
  } finally {
    request.signal.removeEventListener('abort', abort);
    reader.releaseLock();
  }
}

function compute(input, signal, timeoutMs, mode) {
  const importing=mode==='boq', comparing=mode==='quotes';
  return new Promise(resolve => {
    let child;
    try {
      child = spawn('python3', [comparing ? QUOTE_RUNNER : importing ? BOQ_RUNNER : RUNNER], {shell:false, stdio:['pipe', 'pipe', 'pipe']});
    } catch {
      resolve(fail(503, 'calculator_unavailable'));
      return;
    }
    let stopped = null;
    let size = 0;
    const chunks = [];
    const stop = (status, code) => {
      if (stopped) return;
      stopped = fail(status, code);
      chunks.length = 0;
      child.stdin.destroy();
      child.kill('SIGKILL');
    };
    const abort = () => stop(499, 'request_aborted');
    const timer = setTimeout(() => stop(504, 'calculator_timeout'), timeoutMs);
    signal.addEventListener('abort', abort, {once:true});
    // Drain stderr without retaining or logging private diagnostics.
    child.stderr.resume();
    child.stdout.on('data', chunk => {
      if (stopped) return;
      size += chunk.length;
      if (size > OUTPUT_LIMIT) stop(comparing?422:503, comparing?'comparison_output_too_large':'calculator_unavailable');
      else chunks.push(chunk);
    });
    child.stdin.on('error', () => {}); // Early engine exit may close stdin.
    child.on('error', () => { stopped ||= fail(503, 'calculator_unavailable'); });
    child.on('close', code => {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      if (stopped) return resolve(stopped);
      try {
        const output = JSON.parse(Buffer.concat(chunks, size).toString('utf8'));
        if(comparing){
          if(code===0&&output?.schemaVersion===1&&output.currency==='IQD'&&Array.isArray(output.quotes)&&output.quotes.length>=1&&output.quotes.length<=10&&output.scope==='provided_lines_only_not_procurement_recommendation')
            return resolve(reply(200,{ok:true,preview:true,source:'local-python-quotation-comparison',comparison:output}));
          if(code===1&&output?.ok===false&&QUOTE_CODES.has(output.error))return resolve(reply(400,{ok:false,error:output.error}));
          return resolve(fail(503,'calculator_unavailable'));
        }
        const value = importing ? output.report : output;
        if (code === 0 && value?.schemaVersion === 1 && value.currency === 'IQD' &&
            typeof value.complete === 'boolean' && Array.isArray(value.lines) &&
            Array.isArray(value.missing) && Array.isArray(value.warnings) &&
            typeof value.known_subtotal === 'string') {
          return resolve(reply(200, {ok:true, preview:true, source:importing?'local-python-boq':'local-python-calculator', report:value, ...(importing?{provenance:output.provenance}:{})}));
        }
        if (importing && code === 1 && output?.ok === false && (BOQ_CODES.has(output.error) || CODES.has(output.error))) {
          return resolve(reply(400, {ok:false,error:output.error,...(Number.isInteger(output.row)&&output.row>=1&&output.row<=2097152?{row:output.row}:{})}));
        }
        if (code === 1 && value?.ok === false && CODES.has(value.error) &&
            typeof value.field === 'string' && FIELD.test(value.field)) {
          return resolve(reply(400, {ok:false, error:value.error, field:value.field}));
        }
      } catch { /* Only fixed, generic errors cross the HTTP boundary. */ }
      resolve(fail(503, 'calculator_unavailable'));
    });
    if (signal.aborted) abort();
    else child.stdin.end(input);
  });
}

export function createLocalCosting({timeoutMs = 10000, maxConcurrent = 2} = {}) {
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 10000 ||
      !Number.isInteger(maxConcurrent) || maxConcurrent < 1 || maxConcurrent > 2) {
    throw new RangeError('Invalid local calculator limits');
  }
  return async function localCosting(request, ownerPin) {
    const url = new URL(request.url);
    const mode={'/live/costing':'costing','/live/costing/import':'boq','/live/costing/compare':'quotes'}[url.pathname];
    if (!mode) return fail(404, 'not_found');
    if (request.method !== 'POST') return fail(405, 'method_not_allowed');
    if (typeof ownerPin !== 'string' || !ownerPin || request.headers.get('X-Office-Pin') !== ownerPin) {
      return fail(403, 'forbidden');
    }
    const origin = request.headers.get('Origin');
    const site = request.headers.get('Sec-Fetch-Site');
    if ((origin !== null && origin !== url.origin) ||
        (site !== null && site !== 'same-origin' && site !== 'none')) return fail(403, 'forbidden');
    if (request.headers.get('Content-Type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
      return fail(415, 'unsupported_media_type');
    }
    const length = request.headers.get('Content-Length');
    if (length !== null && (!/^\d+$/.test(length) || Number(length) > INPUT_LIMIT)) {
      return fail(413, 'input_too_large');
    }
    if (request.signal.aborted) return fail(499, 'request_aborted');
    if (active >= maxConcurrent) return fail(429, 'calculator_busy');
    const input = await readBody(request);
    if (input instanceof Response) return input;
    if (request.signal.aborted) return fail(499, 'request_aborted');
    if (active >= maxConcurrent) return fail(429, 'calculator_busy');
    active++;
    try { return await compute(input, request.signal, timeoutMs, mode); }
    finally { active--; }
  };
}

export const localCosting = createLocalCosting();
