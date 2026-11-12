// مراجعة شاشات سُهيل آلياً (مو جزء من npm run check).
// تشغيل: python3 bot/cloudflare/build.py && node scripts/aqsa-one-dev.mjs &   ثم   node scripts/ux_sweep.mjs [outDir]
// يدخل بدور المالك والمدير، يفتح كل شاشة على 3 أحجام، يخزن لقطات خارج المستودع ويطبع تقرير.
import { createRequire } from 'node:module';
import { mkdirSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const BASE = process.env.UX_BASE || 'http://127.0.0.1:4180';
const OUT = process.argv[2] || path.join(process.env.TMPDIR || tmpdir(), 'ux-sweep');
mkdirSync(OUT, { recursive: true });
const ROLES = { owner: 'DEV-OWNER', manager: 'DEV-MANAGER' };
const SIZES = [[360, 740], [390, 844], [1280, 800]];
const dir = new URL('../bot/cloudflare/suhail-app/', import.meta.url).pathname;
const screens = readdirSync(dir).filter(f => f.endsWith('.html')).sort();

const audit = () => {
  const vis = el => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const name = el => el.id ? '#' + el.id : (el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/)[0] : '') + (el.textContent ? '"' + el.textContent.trim().slice(0, 18) + '"' : ''));
  const small = [...document.querySelectorAll('button,a[href],input:not([type=hidden]),select,textarea,[role=button],summary')]
    .filter(vis).map(el => ({ el, r: (/^(checkbox|radio)$/.test(el.type) && el.closest('label') ? el.closest('label') : el).getBoundingClientRect() }))
    .filter(({ r }) => r.width < 44 || r.height < 44)
    .map(({ el, r }) => `${name(el)} ${Math.round(r.width)}x${Math.round(r.height)}`);
  const unlabeled = [...document.querySelectorAll('input:not([type=hidden]),select,textarea')].filter(el => {
    if (el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') || el.closest('label')) return false;
    return !(el.id && document.querySelector(`label[for="${CSS.escape(el.id)}"]`));
  }).map(name);
  return {
    rtl: document.documentElement.getAttribute('dir') === 'rtl',
    hscroll: document.documentElement.scrollWidth - innerWidth,
    small, unlabeled,
  };
};

const browser = await chromium.launch();
let issues = 0;
for (const [role, pin] of Object.entries(ROLES)) {
  for (const [w, h] of SIZES) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, locale: 'ar-IQ' });
    const anon = await browser.newContext({ viewport: { width: w, height: h }, locale: 'ar-IQ' }); // login.html بدون جلسة
    const login = await ctx.request.post(BASE + '/api/aqsa/v1/session/login', { data: { pin }, headers: { Origin: BASE } });
    if (!login.ok()) { console.log(`!! دخول ${role} فشل ${login.status()}`); await ctx.close(); await anon.close(); continue; }
    for (const f of screens) {
      const page = await (f === 'login.html' ? anon : ctx).newPage();
      const errs = [];
      page.on('console', m => { if (m.type() === 'error') errs.push(m.text().slice(0, 120)); });
      page.on('pageerror', e => errs.push('pageerror: ' + e.message.slice(0, 120)));
      await page.goto(`${BASE}/suhail-app/${f === 'index.html' ? '' : f}`, { waitUntil: 'networkidle' }).catch(() => {});
      await page.waitForTimeout(400);
      const a = await page.evaluate(audit);
      await page.screenshot({ path: path.join(OUT, `${role}-${w}-${f.replace('.html', '')}.png`), fullPage: true });
      const probs = [];
      if (!a.rtl) probs.push('ليس rtl');
      if (a.hscroll > 1) probs.push(`تمرير أفقي +${a.hscroll}px`);
      if (w <= 930 && a.small.length) probs.push(`صغير(${a.small.length}): ${a.small.slice(0, 5).join(' | ')}`);
      if (a.unlabeled.length) probs.push(`بلا label: ${a.unlabeled.join(', ')}`);
      // رفض الشبكة المتوقع بالمعاينة (401/403/404/503 = علم مطفي أو بدون جلسة) ملاحظة، مو مشكلة
      const real = errs.filter(e => !/Failed to load resource: the server responded with a status of (401|403|404|503)/.test(e));
      if (real.length) probs.push(`console: ${[...new Set(real)].slice(0, 3).join(' | ')}`);
      issues += probs.length;
      console.log(`${probs.length ? '✗' : '✓'} ${role} ${w}x${h} ${f}${probs.length ? '\n    ' + probs.join('\n    ') : ''}`);
      await page.close();
    }
    await ctx.close(); await anon.close();
  }
}
await browser.close();
console.log(`\nلقطات: ${OUT}\nمجموع المشاكل: ${issues}`);
