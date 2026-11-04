import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { rateTender } from '../bot/cloudflare/itp-rating/rating.mjs';
const cfg = { cap: 1000, skip: ['9'], skipWords: ['أدوية'] };
test('rates eligible, incomplete and excluded tenders', () => {
  assert.equal(rateTender({ id: '1', gov: 'كركوك', cost: 500 }, {}, cfg).color, 'green');
  assert.equal(rateTender({ id: '2', gov: 'كركوك' }, {}, cfg).color, 'yellow');
  assert.equal(rateTender({ id: '3', gov: 'البصرة', cost: 500 }, {}, cfg).color, 'red');
  assert.equal(rateTender({ id: '4', gov: 'بغداد', cost: 1001 }, {}, cfg).color, 'red');
  assert.equal(rateTender({ id: '9', gov: 'بغداد', cost: 500 }, {}, cfg).color, 'red');
  assert.equal(rateTender({ id: '5', gov: 'بغداد', title: 'تجهيز أدوية', cost: 500 }, {}, cfg).color, 'red');
  assert.equal(rateTender({ id: '6', gov: 'بغداد', cost: 500 }, {}, {}).color, 'yellow');
});

test('green warns when there is no completed similar work', () => {
  const r = rateTender({ gov: 'كركوك', cost: 500 }, { similar_works: [{ note: 'قيد التنفيذ' }] }, cfg);
  assert.equal(r.color, 'green');
  assert.ok(r.reasons.includes('ماكو عمل مماثل منجز مسجّل'));
});

test('notification selection is unchanged when disabled and green-only when enabled', async () => {
  const { selectRatedAlerts } = await import('../bot/cloudflare/itp-rating/rating.mjs');
  const items = [{ id: 1, rating: {color: 'green'} }, {id: 2, rating: {color: 'yellow'}}, {id: 3, rating: {color: 'red'}}];
  assert.deepEqual(selectRatedAlerts(items, false), items);
  assert.deepEqual(selectRatedAlerts(items, true).map(t => t.id), [1]);
});
