import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {localCosting, createLocalCosting} from '../scripts/local_costing.mjs';

const fixture = await readFile(new URL('./fixtures/costing-preview.json', import.meta.url), 'utf8');
const pin = 'demo-preview-only';
const limit = 2 * 1024 * 1024;
function request(body = fixture, {headers = {}, method = 'POST', path = '/live/costing', signal} = {}) {
  return new Request('http://127.0.0.1:8787' + path, {
    method, headers: {'Content-Type':'application/json', 'X-Office-Pin':pin, ...headers},
    ...(method === 'GET' ? {} : {body, duplex:'half'}), signal,
  });
}
function secure(response) {
  assert.match(response.headers.get('Content-Type'), /^application\/json/);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(response.headers.get('Referrer-Policy'), 'no-referrer');
}

test('actual Python calculator reports the synthetic 200 IQD amount', async () => {
  const response = await localCosting(request(), pin);
  secure(response);
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.ok, true);
  assert.equal(result.preview, true);
  assert.equal(result.source, 'local-python-calculator');
  assert.equal(result.report.estimate_total, '200');
});

test('missing prices remain a successful incomplete report', async () => {
  const data = JSON.parse(fixture); data.prices = [];
  const response = await localCosting(request(JSON.stringify(data)), pin);
  assert.equal(response.status, 200);
  const {report} = await response.json();
  assert.equal(report.complete, false);
  assert.equal(report.estimate_total, null);
  assert.equal(report.missing[0].reason, 'missing_price');
});

test('authorization, same-origin, media type, method and path fail before reading input', async () => {
  for (const [options, owner, status] of [
    [{headers:{'X-Office-Pin':'demo-manager-preview-only'}}, pin, 403],
    [{headers:{'X-Office-Pin':''}}, pin, 403],
    [{}, '', 403], [{}, undefined, 403],
    [{headers:{Origin:'https://example.invalid'}}, pin, 403],
    [{headers:{'Sec-Fetch-Site':'cross-site'}}, pin, 403],
    [{headers:{'Sec-Fetch-Site':'same-site'}}, pin, 403],
    [{headers:{'Content-Type':'text/plain'}}, pin, 415],
    [{method:'GET'}, pin, 405], [{path:'/live/not-costing'}, pin, 404],
  ]) {
    const req = request(fixture, options);
    const response = await localCosting(req, owner);
    assert.equal(response.status, status);
    assert.equal(req.bodyUsed, false);
    secure(response);
  }
});

test('same-origin and none fetch metadata permit local owner calculations', async () => {
  for (const site of ['same-origin', 'none']) {
    const response = await localCosting(request(fixture, {headers:{Origin:'http://127.0.0.1:8787', 'Sec-Fetch-Site':site}}), pin);
    assert.equal(response.status, 200);
  }
});

test('raw duplicate keys are rejected by Python and malformed input stays sanitized', async () => {
  const duplicate = await localCosting(request('{"schemaVersion":1,"schemaVersion":1}'), pin);
  assert.equal(duplicate.status, 400);
  assert.deepEqual(await duplicate.json(), {ok:false, error:'duplicate_field', field:'request'});
  const bad = await localCosting(request('private-body-that-must-not-echo'), pin);
  assert.equal(bad.status, 400);
  assert.deepEqual(await bad.json(), {ok:false,error:'invalid_json',field:'request'});
});

test('advertised and streaming byte limits reject without unbounded reads', async () => {
  const advertised = request('small', {headers:{'Content-Length':String(limit + 1)}});
  const response = await localCosting(advertised, pin);
  assert.equal(response.status, 413);
  assert.equal(advertised.bodyUsed, false);
  for (const headers of [{}, {'Content-Length':'1'}]) {
    let cancelled = false;
    const stream = new ReadableStream({
      start(controller) { controller.enqueue(new Uint8Array(limit)); controller.enqueue(new Uint8Array([1])); },
      cancel() { cancelled = true; },
    });
    const oversized = await localCosting(request(stream, {headers}), pin);
    assert.equal(oversized.status, 413);
    assert.equal(cancelled, true);
  }
  const utf8 = await localCosting(request('ع'.repeat(limit / 2 + 1)), pin);
  assert.equal(utf8.status, 413);
});

test('three simultaneous computations admit only two and release slots afterwards', async () => {
  const responses = await Promise.all(Array.from({length:3}, () => localCosting(request(), pin)));
  assert.deepEqual(responses.map(r => r.status).sort(), [200, 200, 429]);
  assert.equal((await localCosting(request(), pin)).status, 200);
});

test('timeout kills the real child and releases the shared slot', async () => {
  const fast = createLocalCosting({timeoutMs:1});
  const response = await fast(request(), pin);
  assert.equal(response.status, 504);
  secure(response);
  assert.deepEqual(await response.json(), {ok:false,error:'calculator_timeout'});
  assert.equal((await localCosting(request(), pin)).status, 200);
});

test('aborting a calculation releases the child and returns a sanitized cancellation', async () => {
  const controller = new AbortController();
  const pending = localCosting(request(fixture, {signal:controller.signal}), pin);
  controller.abort();
  const response = await pending;
  assert.equal(response.status, 499);
  assert.deepEqual(await response.json(), {ok:false,error:'request_aborted'});
  assert.equal((await localCosting(request(), pin)).status, 200);
});

test('aborting after subprocess startup releases both global slots', async () => {
  const first = new AbortController();
  const second = new AbortController();
  const pending = [
    localCosting(request(fixture, {signal:first.signal}), pin),
    localCosting(request(fixture, {signal:second.signal}), pin),
  ];
  // Let both raw bodies reach the runner before cancellation.
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal((await localCosting(request(), pin)).status, 429);
  first.abort(); second.abort();
  assert.deepEqual((await Promise.all(pending)).map(r => r.status), [499, 499]);
  assert.equal((await localCosting(request(), pin)).status, 200);
});

test('missing Python produces only a generic unavailable response and releases the slot', async () => {
  const originalPath = process.env.PATH;
  try {
    process.env.PATH = '/path-that-does-not-exist';
    const response = await localCosting(request(), pin);
    assert.equal(response.status, 503);
    secure(response);
    assert.deepEqual(await response.json(), {ok:false,error:'calculator_unavailable'});
  } finally {
    if (originalPath === undefined) delete process.env.PATH;
    else process.env.PATH = originalPath;
  }
  assert.equal((await localCosting(request(), pin)).status, 200);
});

test('BOQ import uses real Python, retains source rows, and never invents a price', async () => {
  const body = JSON.stringify({schemaVersion:1, as_of:'2026-10-20', filename:'synthetic.csv',
    csv:'id,material_id,unit,quantity\nrow-1,synthetic-cable,m,٢٫٥\n'});
  const response = await localCosting(request(body, {path:'/live/costing/import'}), pin);
  assert.equal(response.status, 200);
  const value = await response.json();
  assert.equal(value.source, 'local-python-boq');
  assert.equal(value.provenance.filename, 'synthetic.csv');
  assert.match(value.provenance.sha256, /^[a-f0-9]{64}$/);
  assert.deepEqual(value.provenance.rows, [{id:'row-1',line:2}]);
  assert.equal(value.report.complete, false);
  assert.equal(value.report.estimate_total, null);
  assert.equal(value.report.lines[0].quantity, '2.5');
  assert.equal(value.report.missing[0].reason, 'missing_price');
});

test('BOQ route enforces the same owner and origin checks and sanitizes invalid CSV', async () => {
  for (const headers of [{'X-Office-Pin':'demo-manager-preview-only'}, {Origin:'https://example.invalid'}]) {
    const req = request('private-invalid-data', {path:'/live/costing/import', headers});
    assert.equal((await localCosting(req,pin)).status,403);
    assert.equal(req.bodyUsed,false);
  }
  const result = await localCosting(request(JSON.stringify({schemaVersion:1,as_of:'2026-10-20',filename:'test.csv',csv:'private-header\nprivate-value'}), {path:'/live/costing/import'}),pin);
  assert.equal(result.status,400);
  const text = await result.text();
  assert.equal(text.includes('private-'),false);
});


test('CSV errors identify only a bounded source row, without returning private input', async () => {
  const response = await localCosting(request(JSON.stringify({schemaVersion:1,as_of:'2026-10-20',filename:'test.csv',
    csv:'id,material_id,unit,quantity\n1,SECRET-MATERIAL,m,=SECRET()\n'}),{path:'/live/costing/import'}),pin);
  assert.equal(response.status,400);
  assert.deepEqual(await response.json(),{ok:false,error:'invalid_quantity',row:2});
});

test('quotation comparison executes Python, isolates prices, and excludes expired totals', async () => {
  const body = await readFile(new URL('./fixtures/supplier-preview.quotes.json',import.meta.url),'utf8');
  const response = await localCosting(request(body,{path:'/live/costing/compare'}),pin);
  assert.equal(response.status,200);
  const value = await response.json();
  assert.equal(value.source,'local-python-quotation-comparison');
  assert.equal(value.comparison.quotes[0].comparison_total,'200');
  assert.equal(value.comparison.quotes[1].comparison_total,'250');
  assert.equal(value.comparison.quotes[2].validity,'expired');
  assert.equal(value.comparison.quotes[2].comparison_total,null);
  assert.equal(value.comparison.winner,undefined);
});

test('quotation route rejects manager, cross-origin, duplicate JSON and price indicators',async()=>{
  for(const headers of [{'X-Office-Pin':'demo-manager-preview-only'},{Origin:'https://example.invalid'}]){
    const req=request('{}',{path:'/live/costing/compare',headers});
    assert.equal((await localCosting(req,pin)).status,403);assert.equal(req.bodyUsed,false);
  }
  const duplicate=await localCosting(request('{"schemaVersion":1,"schemaVersion":1}',{path:'/live/costing/compare'}),pin);
  assert.equal(duplicate.status,400);
  assert.equal((await duplicate.json()).error,'duplicate_field');
  const body=JSON.parse(await readFile(new URL('./fixtures/supplier-preview.quotes.json',import.meta.url),'utf8'));
  body.quotes[0].kind='market_indicator';body.quotes[0].reference='PRIVATE-MUST-NOT-ECHO';
  const response=await localCosting(request(JSON.stringify(body),{path:'/live/costing/compare'}),pin);
  assert.equal(response.status,400);assert.equal((await response.text()).includes('PRIVATE-'),false);
});

test('comparison and calculator share the two-child resource limit',async()=>{
  const body=await readFile(new URL('./fixtures/supplier-preview.quotes.json',import.meta.url),'utf8');
  const responses=await Promise.all([
    localCosting(request(),pin),
    localCosting(request(body,{path:'/live/costing/compare'}),pin),
    localCosting(request(body,{path:'/live/costing/compare'}),pin),
  ]);
  assert.deepEqual(responses.map(r=>r.status).sort(),[200,200,429]);
  assert.equal((await localCosting(request(body,{path:'/live/costing/compare'}),pin)).status,200);
});

test('oversized comparison reports stay bounded and return an actionable safe error',async()=>{
  const data=JSON.parse(await readFile(new URL('./fixtures/supplier-preview.quotes.json',import.meta.url),'utf8'));
  data.lines=Array.from({length:500},(_,i)=>({...data.lines[0],id:'line-'+i}));
  data.quotes=Array.from({length:10},(_,i)=>({...structuredClone(data.quotes[0]),id:'quote-'+i}));
  for(const quote of data.quotes){
    quote.prices[0].currency='USD';quote.prices[0].source='S'.repeat(300);quote.prices[0].location='L'.repeat(200);
    quote.fx_rate={from_currency:'USD',to_currency:'IQD',rate:'1320',source:'F'.repeat(300),location:'L'.repeat(200),observed_on:'2026-10-19',verification:'verified',verified_by:'harith'};
  }
  const response=await localCosting(request(JSON.stringify(data),{path:'/live/costing/compare'}),pin);
  assert.equal(response.status,422);
  assert.deepEqual(await response.json(),{ok:false,error:'comparison_output_too_large'});
  assert.equal((await localCosting(request(),pin)).status,200);
});
