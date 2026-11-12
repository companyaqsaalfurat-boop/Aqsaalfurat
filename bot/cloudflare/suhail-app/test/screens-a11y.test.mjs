// فحص ثابت (بدون متصفح) لكل شاشات suhail-app/*.html: لغة/اتجاه، viewport، وlabel لكل حقل.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const dir = new URL('../', import.meta.url);
const screens = readdirSync(dir).filter(f => f.endsWith('.html')).sort();
// استثناء: حقل بصف جدول/قالب JS يتولد وقت التشغيل ما ينفحص هنا؛ كل استثناء لازم سبب.
const NO_LABEL_EXEMPT = {};

function inputsOf(html) {
  return [...html.matchAll(/<(input|select|textarea)\b([^>]*)>/gi)].map(m => ({ tag: m[1].toLowerCase(), attrs: m[2], index: m.index }));
}
function hasLabel(html, { attrs, index }) {
  if (/type\s*=\s*["']?hidden/i.test(attrs)) return true;
  if (/\baria-label(ledby)?\s*=\s*["'][^"']+/i.test(attrs)) return true;
  const id = /\bid\s*=\s*["']([^"']+)/i.exec(attrs)?.[1];
  if (id && new RegExp(`<label\\b[^>]*\\bfor\\s*=\\s*["']${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["']`, 'i').test(html)) return true;
  // داخل <label> مفتوح قبله
  const before = html.slice(0, index);
  return before.lastIndexOf('<label') > before.lastIndexOf('</label>');
}

test('شاشات سُهيل موجودة', () => assert.ok(screens.length >= 12));

for (const f of screens) {
  const html = readFileSync(new URL(f, dir), 'utf8');
  test(`${f}: lang="ar" dir="rtl"`, () => {
    const tag = /<html\b[^>]*>/i.exec(html)?.[0] || '';
    assert.match(tag, /\blang\s*=\s*["']ar["']/i);
    assert.match(tag, /\bdir\s*=\s*["']rtl["']/i);
  });
  test(`${f}: meta viewport`, () => assert.match(html, /<meta\b[^>]*name\s*=\s*["']viewport["']/i));
  test(`${f}: كل حقل إله label أو aria-label`, () => {
    const bad = inputsOf(html).filter(i => !hasLabel(html, i) && !NO_LABEL_EXEMPT[`${f}:${i.attrs.trim()}`]).map(i => `<${i.tag} ${i.attrs.trim().slice(0, 60)}>`);
    assert.deepEqual(bad, []);
  });
}
