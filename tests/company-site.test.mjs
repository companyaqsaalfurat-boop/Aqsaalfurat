// موقع الشركة العام (site/): صفحة معلومات بس، مفصولة تماماً عن الوسيط والتطبيق.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const dir = new URL('../site/', import.meta.url);
const read = p => readFileSync(new URL(p, dir), 'utf8');

test('الصفحة بيها معلومات الشركة وماكو أي سكربت أو رابط للتطبيق', () => {
  for (const f of ['public/index.html', 'public/404.html']) {
    const html = read(f);
    assert.doesNotMatch(html, /<script|<iframe|<form|manifest/i, f);
    assert.doesNotMatch(html, /workers\.dev|\/(app|suhail|suhail-app|hq|office|nexus|admin|api|aqsa-live)\b/i, f);
  }
  const home = read('public/index.html');
  for (const s of ['شركة أقصى الفرات', 'المدير المفوض', 'حسين حمود عبد', 'سنة التأسيس', 'بغداد', 'كركوك', 'mailto:', 'tel:'])
    assert.ok(home.includes(s), s);
});

test('الموقع ملفات ثابتة بس: ماكو كود ولا ربط بيانات ولا أسرار', () => {
  const cfg = read('wrangler.jsonc').replace(/^\s*\/\/.*$/gm, '');
  const json = JSON.parse(cfg);
  assert.equal(json.name, 'aqsasite');
  assert.notEqual(json.name, 'aqsa-bot');
  assert.equal(json.main, undefined);
  for (const k of ['kv_namespaces', 'd1_databases', 'r2_buckets', 'vars', 'services', 'triggers', 'routes'])
    assert.equal(json[k], undefined, k);
  assert.equal(json.assets.directory, './public');
  assert.deepEqual(readdirSync(new URL('public/', dir)).sort(), ['404.html', '_headers', 'fonts', 'icon.png', 'index.html', 'logo.webp', 'og.jpg', 'robots.txt', 'sitemap.xml']);
  for (const f of readdirSync(new URL('public/fonts/', dir))) assert.match(f, /\.woff2$|^OFL\.txt$/, f);
});

test('حماية الصفحة: ممنوع السكربت والإطارات', () => {
  const h = read('public/_headers');
  assert.match(h, /Content-Security-Policy: default-src 'none'/);
  assert.doesNotMatch(h, /script-src/);
  assert.match(h, /X-Frame-Options: DENY/);
});
