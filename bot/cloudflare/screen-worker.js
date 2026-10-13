/**
 * شاشة المناقصات — وركر مستقل تماماً عن وركر البوت (aqsa-bot).
 *
 * يسوي شغلتين بس:
 *   GET /        صفحة الشاشة (bot/cloudflare/screen.html)
 *   GET /data    كل المناقصات المفتوحة من منصة الإعلانات الموحدة itp.iq، مصنّفة بالمحافظة
 *
 * ما يحتاج KV ولا قاعدة بيانات: النتيجة تنخزن بكاش Cloudflare نص ساعة.
 * ما يحتاج أي اتصال بالبوت ولا بالدرايف ولا بـ Claude، فما يصرف توكنز.
 *
 * متغيرات اختيارية (Settings → Variables):
 *   SCREEN_PIN   إذا انضاف، الشاشة تطلب هذا الرمز. إذا ما انضاف، أي أحد عنده الرابط يفتحها
 *                (بيانات المنصة أصلاً معلنة للعموم).
 *
 * التنصيب: وركر جديد بـ Cloudflare، والصق bot/single/screen.js (يتولّد بـ python3 bot/cloudflare/build-screen.py).
 */

const SCREEN_HTML = '/*SCREEN_HTML*/';

// ---------- تطبيق قابل للتنزيل (PWA): Chrome وEdge يعرضون «تنصيب التطبيق» فيصير أيقونة بسطح المكتب ----------
const ICON_192 = '/*ICON_192*/';
const ICON_512 = '/*ICON_512*/';
const MANIFEST = {
  name: 'شاشة المناقصات — أقصى الفرات', short_name: 'المناقصات',
  description: 'كل المناقصات المفتوحة بالمحافظات، تتحدّث وحدها',
  start_url: '/', scope: '/', lang: 'ar', dir: 'rtl',
  display: 'standalone', display_override: ['fullscreen', 'standalone'],
  background_color: '#0a1f3b', theme_color: '#0f2b4d',
  icons: [
    { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any maskable' },
    { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' }
  ]
};
// الصفحة والبيانات: الشبكة أول، وإذا انقطع النت تطلع آخر نسخة محفوظة (حتى الشاشة ما تفضى)
const SERVICE_WORKER = `const C='aqsa-screen-v1';
self.addEventListener('install',e=>{self.skipWaiting();e.waitUntil(caches.open(C).then(c=>c.addAll(['/','/icon-192.png']).catch(()=>{})));});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==C).map(x=>caches.delete(x)))).then(()=>self.clients.claim()));});
self.addEventListener('fetch',e=>{
  const r=e.request; if(r.method!=='GET'||new URL(r.url).origin!==location.origin) return;
  e.respondWith(fetch(r).then(res=>{ if(res.ok){ const c=res.clone(); caches.open(C).then(x=>x.put(r,c)); } return res; }).catch(()=>caches.match(r).then(m=>m||Response.error())));
});`;
const b64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

const ITP_API = 'https://api.itp.iq/api/bus/tenders/get';
const TTL = 1800; // نص ساعة بالكاش

// المنصة ما بيها حقل محافظة: نعرفها من العنوان، بعدين مكان شراء الوثائق، بعدين اسم الجهة وجهاتها الأعلى.
// '-' = محافظة ثانية (ننطيها). اللي ما ينعرف (وزارات ودوائر مركزية) = «مركزي».
const GOV_WORDS = {
  'كركوك': ['كركوك', 'الحويجة', 'داقوق', 'الدبس', 'دبس', 'التون كوبري', 'آلتون كوبري', 'الزاب', 'تازة', 'نفط الشمال', 'غاز الشمال'],
  'نينوى': ['نينوى', 'نينوي', 'الموصل', 'موصل', 'تلعفر', 'سنجار', 'الحمدانية', 'بعشيقة', 'القيارة', 'ربيعة', 'البعاج', 'الحضر', 'مخمور', 'تلكيف', 'ام الربيعين'],
  'صلاح الدين': ['صلاح الدين', 'تكريت', 'سامراء', 'بيجي', 'بيجى', 'الشرقاط', 'الدجيل', 'بلد', 'طوزخورماتو', 'الطوز', 'الضلوعية', 'الاسحاقي', 'مصافي الشمال'],
  'الأنبار': ['الانبار', 'الرمادي', 'الفلوجة', 'هيت', 'حديثة', 'القائم', 'عانة', 'راوة', 'الرطبة', 'الخالدية', 'الحبانية', 'الكرمة', 'العامرية'],
  'بغداد': ['بغداد', 'الكرخ', 'الرصافة', 'الدورة', 'الكاظمية', 'الاعظمية', 'ابو غريب', 'المحمودية', 'الطارمية', 'المدائن', 'التاجي', 'اليوسفية', 'الزعفرانية', 'مدينة الصدر', 'المنصور', 'الحسينية', 'مصافي الوسط'],
  '-': ['البصرة', 'بصرة', 'الزبير', 'الفاو', 'ام قصر', 'ذي قار', 'الناصرية', 'ميسان', 'العمارة', 'واسط', 'الكوت', 'النعمانية', 'الديوانية', 'القادسية',
    'النجف', 'كربلاء', 'بابل', 'الحلة', 'المسيب', 'المثنى', 'السماوة', 'ديالى', 'بعقوبة', 'الخالص', 'المقدادية', 'اربيل', 'السليمانية', 'دهوك',
    'حلبجة', 'مصافي الجنوب', 'نفط الجنوب', 'نفط ميسان', 'نفط ذي قار', 'غاز الجنوب', 'نفط البصرة', 'الفرات الاوسط']
};
const normAr = s => String(s || '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/\s+/g, ' ');
const GOV_INDEX = Object.keys(GOV_WORDS).flatMap(g => GOV_WORDS[g].map(w => [normAr(w), g]));
const KIRKUK_WORDS = GOV_INDEX.filter(([, g]) => g === 'كركوك').map(([w]) => w);

function firstGov(text) {
  const t = normAr(text);
  let best = null, at = Infinity;
  for (const [w, g] of GOV_INDEX) { const i = t.indexOf(w); if (i >= 0 && i < at) { at = i; best = g; } }
  return best;
}

function govOf(x) {
  const chain = [];
  for (let o = x.organization; o; o = o.parentOrganization) chain.push(o.name);
  const fields = [x.title, x.documentPurchasePlace, chain.join(' / ')];
  // أي ذكر لكركوك يخليها كركوك، حتى لو مكان ثاني انذكر أول («شركة الحفر العراقية - كركوك» ووثائقها بالبصرة)
  if (KIRKUK_WORDS.some(w => normAr(fields.join(' | ')).indexOf(w) >= 0)) return 'كركوك';
  for (const f of fields) { const g = firstGov(f); if (g) return g; }
  return 'مركزي';
}

// تاريخ ووقت بغداد (UTC+3 طول السنة)
function bgd(iso, withTime) {
  if (!iso) return '';
  const d = new Date(Date.parse(iso) + 3 * 3600 * 1000).toISOString();
  return withTime ? d.slice(0, 10) + ' ' + d.slice(11, 16) : d.slice(0, 10);
}

function slim(x, gov) {
  const chain = [];
  for (let o = x.organization; o; o = o.parentOrganization) chain.push(o.name);
  const ad = (x.tenderFiles || []).find(f => f.type === 'AdDocument') || (x.tenderFiles || [])[0];
  return {
    id: x.tenderId, title: String(x.title || '').trim(), type: x.type || '', subject: x.subject || '',
    number: String(x.number || '').trim(), entity: chain[0] || '', ministry: chain.length > 1 ? chain[chain.length - 1] : '',
    place: String(x.documentPurchasePlace || '').trim().slice(0, 200),
    cost: x.estimatedCost || '', cur: x.currencyCode || 'IQD', doc: x.documentPrice || '',
    publish: bgd(x.publishDate), close: bgd(x.closeDate, true), gov, pdf: ad ? ad.url : ''
  };
}

/** يسحب كل المناقصات المفتوحة (الغلق من اليوم وجاي) ويرجّع المحافظات الخمس والمركزية. */
async function pull() {
  const from = new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10) + 'T00:00:00Z';
  const all = [];
  for (let page = 0; page < 10; page++) {
    const res = await fetch(ITP_API, {
      method: 'POST',
      // المنصة ترفض الطلب بدون متصفح معروف
      headers: {
        'Content-Type': 'application/json', 'Accept': 'application/json',
        'Origin': 'https://itp.iq', 'Referer': 'https://itp.iq/',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36'
      },
      body: JSON.stringify({ page, count: 100, closeDateFrom: from })
    });
    if (!res.ok) throw new Error('itp ' + res.status);
    const d = await res.json();
    const rows = d.data || [];
    all.push(...rows);
    if (rows.length < 100) break;
  }
  const items = [];
  for (const x of all) {
    if (x.status !== 'Published') continue;
    const gov = govOf(x);
    if (gov !== '-') items.push(slim(x, gov));
  }
  items.sort((a, b) => (a.close < b.close ? -1 : a.close > b.close ? 1 : 0));
  return { ok: true, at: Date.now(), open: all.filter(x => x.status === 'Published').length, items };
}

const json = (obj, status) => new Response(JSON.stringify(obj), {
  status: status || 200,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
});

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname === '/' || url.pathname === '/screen') {
      return new Response(SCREEN_HTML, {
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' }
      });
    }

    if (url.pathname === '/manifest.webmanifest') {
      return new Response(JSON.stringify(MANIFEST), { headers: { 'Content-Type': 'application/manifest+json; charset=utf-8', 'Cache-Control': 'max-age=86400' } });
    }
    if (url.pathname === '/sw.js') {
      return new Response(SERVICE_WORKER, { headers: { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache', 'Service-Worker-Allowed': '/' } });
    }
    if (url.pathname === '/icon-192.png' || url.pathname === '/icon-512.png') {
      return new Response(b64(url.pathname === '/icon-192.png' ? ICON_192 : ICON_512), { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'max-age=604800' } });
    }

    if (url.pathname === '/data') {
      // الرمز اختياري: إذا SCREEN_PIN مو مضبوط، الشاشة مفتوحة لأي أحد عنده الرابط
      if (env.SCREEN_PIN && request.headers.get('X-Office-Pin') !== env.SCREEN_PIN) {
        return new Response('forbidden', { status: 403 });
      }
      const key = new Request('https://screen.cache/itp');
      const cache = caches.default;
      if (url.searchParams.get('fresh') !== '1') {
        const hit = await cache.match(key);
        if (hit) return hit;
      }
      let data;
      try { data = await pull(); }
      catch (e) {
        // إذا المنصة ما ردت، نرجّع آخر نسخة بالكاش بدل ما تفضى الشاشة
        const hit = await cache.match(key);
        if (hit) return hit;
        return json({ ok: false, error: String(e.message || e) }, 502);
      }
      const out = new Response(JSON.stringify(data), {
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'max-age=' + TTL }
      });
      ctx.waitUntil(cache.put(key, out.clone()));
      return out;
    }

    return new Response('Aqsa tenders screen', { status: 200 });
  },

  // اختياري: Cron Trigger (مثلاً */30 * * * *) يسخّن الكاش حتى الشاشة تفتح فوراً
  async scheduled(event, env, ctx) {
    ctx.waitUntil((async () => {
      try {
        const data = await pull();
        await caches.default.put(new Request('https://screen.cache/itp'), new Response(JSON.stringify(data), {
          headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'max-age=' + TTL }
        }));
      } catch (e) { console.log('screen sync failed', e); }
    })());
  }
};
