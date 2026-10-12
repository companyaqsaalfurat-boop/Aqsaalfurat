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

const SCREEN_HTML = "<!doctype html>\n<html lang=\"ar\" dir=\"rtl\">\n<head>\n<meta charset=\"utf-8\">\n<meta name=\"viewport\" content=\"width=device-width, initial-scale=1, viewport-fit=cover\">\n<meta name=\"color-scheme\" content=\"dark\">\n<title>شاشة المناقصات — أقصى الفرات</title>\n<!--\n  شاشة المناقصات للمدير: صفحة وحدها، خفيفة (بدون 3D ولا مكتبات)، تتحدّث وحدها وتمشي وحدها.\n  كل المناقصات المفتوحة بالمحافظات الخمس من منصة الإعلانات الموحدة، عن طريق /office/data?what=itp.\n  الرمز: OFFICE_PIN أو MANAGER_PIN. ما تستعمل Claude ولا توكنز.\n-->\n<link rel=\"preconnect\" href=\"https://fonts.googleapis.com\">\n<link rel=\"preconnect\" href=\"https://fonts.gstatic.com\" crossorigin>\n<link href=\"https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Arabic:wght@400;500;600;700&family=Readex+Pro:wght@400;600;700&display=swap\" rel=\"stylesheet\">\n<style>\n:root{\n  --bg:#0a1f3b; --bg2:#123966; --panel:rgba(255,255,255,.07); --panel2:rgba(255,255,255,.12);\n  --fg:#ffffff; --dim:#a9c6e6; --gold:#e9c77e; --line:rgba(255,255,255,.14);\n  --red:#ff8a7a; --amber:#ffd27a; --green:#8fe3b0;\n  --ar:\"IBM Plex Sans Arabic\",Tahoma,sans-serif; --disp:\"Readex Pro\",Tahoma,sans-serif;\n  --row:clamp(16px,1.55vw,30px);\n}\n*{box-sizing:border-box}\nhtml,body{height:100%}\nbody{margin:0;font-family:var(--ar);color:var(--fg);background:radial-gradient(120vw 90vh at 75% 0%,var(--bg2),var(--bg) 60%,#06152a);overflow:hidden}\nbutton,input{font:inherit;color:inherit}\n\n/* ---------- الدخول ---------- */\n.gate{position:fixed;inset:0;display:grid;place-items:center;padding:20px;z-index:50;background:inherit}\n.gate form{background:var(--panel);border:1px solid var(--line);border-radius:16px;padding:clamp(20px,3vw,34px);width:min(460px,100%);text-align:center}\n.gate h1{font-family:var(--disp);color:var(--gold);margin:0 0 6px;font-size:clamp(22px,2.6vw,34px)}\n.gate p{color:var(--dim);margin:0 0 18px;font-size:clamp(13px,1.1vw,16px)}\n.gate input{width:100%;height:52px;border-radius:12px;border:1px solid var(--line);background:rgba(0,0,0,.25);padding:0 14px;text-align:center;font-size:20px;letter-spacing:4px}\n.gate button{margin-top:12px;width:100%;height:52px;border:0;border-radius:12px;background:var(--gold);color:#14202e;font-weight:700;font-size:18px;cursor:pointer}\n.gate .msg{min-height:22px;margin-top:10px;color:var(--red);font-weight:600;font-size:14px}\n\n/* ---------- الهيكل ---------- */\n.wrap{display:none;height:100%;flex-direction:column}\nbody.on .wrap{display:flex}\nbody.on .gate{display:none}\n\nheader{display:flex;align-items:center;gap:clamp(10px,1.4vw,22px);padding:clamp(8px,1vw,16px) clamp(12px,1.6vw,28px);background:rgba(0,0,0,.28);border-bottom:1px solid var(--line);flex:none}\n.logo{width:clamp(38px,3.4vw,62px);height:clamp(38px,3.4vw,62px);border-radius:12px;background:#17293f;display:grid;place-items:center;flex:none}\n.logo svg{width:76%;height:76%}\n.ttl{min-width:0}\n.ttl b{display:block;font-family:var(--disp);font-size:clamp(17px,1.75vw,34px);color:var(--gold);line-height:1.2;white-space:nowrap}\n.ttl span{display:block;color:var(--dim);font-size:clamp(11px,.95vw,17px);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}\nheader .sp{flex:1}\n.clock{font-family:var(--disp);font-weight:700;font-size:clamp(26px,3.6vw,68px);line-height:1;letter-spacing:1px;font-variant-numeric:tabular-nums}\n.date{color:var(--dim);font-size:clamp(11px,1vw,18px);text-align:center;margin-top:2px;white-space:nowrap}\n.tools{display:flex;gap:6px;flex:none}\n.tools button{width:clamp(36px,2.6vw,46px);height:clamp(36px,2.6vw,46px);border:1px solid var(--line);background:var(--panel);border-radius:10px;cursor:pointer;font-size:clamp(15px,1.2vw,20px);display:grid;place-items:center}\n.tools button:hover{background:var(--panel2)}\n.tools button.on{background:var(--gold);color:#14202e;border-color:var(--gold)}\n\n.body{flex:1;display:flex;min-height:0;gap:clamp(8px,.9vw,16px);padding:clamp(8px,.9vw,16px)}\n.side{width:clamp(150px,15vw,290px);flex:none;display:flex;flex-direction:column;gap:clamp(6px,.7vw,12px)}\n.nums{display:grid;grid-template-columns:1fr 1fr;gap:clamp(6px,.7vw,12px);flex:none}\n.card{background:var(--panel);border:1px solid var(--line);border-radius:14px;padding:clamp(8px,1vw,18px);text-align:center}\n.card b{display:block;font-family:var(--disp);font-size:clamp(24px,2.6vw,52px);line-height:1;font-variant-numeric:tabular-nums}\n.card span{display:block;color:var(--dim);font-size:clamp(11px,.95vw,17px);margin-top:4px}\n.card.k b{color:var(--gold)} .card.s b{color:var(--amber)} .card.u b{color:var(--red)}\n.govs{flex:1;display:flex;flex-direction:column;gap:4px;overflow:auto;min-height:0}\n.govs button{display:flex;align-items:center;gap:8px;border:1px solid var(--line);background:var(--panel);border-radius:10px;padding:clamp(6px,.65vw,12px) clamp(8px,.8vw,14px);cursor:pointer;font-weight:600;font-size:clamp(12px,1.05vw,19px);text-align:start}\n.govs button i{margin-inline-start:auto;font-style:normal;color:var(--dim);font-size:.85em;font-variant-numeric:tabular-nums}\n.govs button.on{background:var(--gold);color:#14202e;border-color:var(--gold)}\n.govs button.on i{color:#14202e}\n\n.main{flex:1;min-width:0;display:flex;flex-direction:column;background:var(--panel);border:1px solid var(--line);border-radius:14px;overflow:hidden}\n.head{display:flex;align-items:center;gap:10px;padding:clamp(6px,.6vw,12px) clamp(10px,1vw,20px);border-bottom:1px solid var(--line);background:rgba(0,0,0,.2);flex:none}\n.head h2{margin:0;font-family:var(--disp);font-size:clamp(14px,1.25vw,24px);color:var(--gold);white-space:nowrap}\n.head .sp{flex:1}\n.head input{height:clamp(32px,2.3vw,42px);width:clamp(120px,16vw,300px);border-radius:999px;border:1px solid var(--line);background:rgba(0,0,0,.25);padding:0 14px;font-size:clamp(12px,1vw,17px)}\n.head .at{color:var(--dim);font-size:clamp(10px,.85vw,15px);white-space:nowrap}\n\n.list{flex:1;overflow:auto;scrollbar-width:none}\n.list::-webkit-scrollbar{display:none}\n.row{display:grid;grid-template-columns:clamp(42px,3.4vw,64px) 1fr clamp(96px,10vw,190px);align-items:center;gap:clamp(8px,1vw,18px);padding:clamp(7px,.75vw,15px) clamp(10px,1vw,20px);border-bottom:1px solid rgba(255,255,255,.07);cursor:pointer}\n.row:nth-child(odd){background:rgba(255,255,255,.04)}\n.row:hover{background:rgba(233,199,126,.16)}\n.n{font-family:var(--disp);font-weight:700;color:var(--dim);font-size:calc(var(--row)*.85);text-align:center;font-variant-numeric:tabular-nums}\n.t{min-width:0}\n.t b{display:flex;align-items:center;gap:8px;min-width:0;font-size:var(--row);font-weight:600;line-height:1.35}\n.t b .tx{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}\n.t span{display:block;color:var(--dim);font-size:calc(var(--row)*.76);margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}\n.gv{flex:none;background:rgba(233,199,126,.18);color:var(--gold);border-radius:6px;padding:1px 9px;font-size:.88em;font-weight:700;white-space:nowrap}\n.row.k .gv{background:var(--gold);color:#14202e}\n.d{text-align:center}\n.d b{display:block;font-size:calc(var(--row)*.95);font-weight:700;white-space:nowrap}\n.d span{display:block;color:var(--dim);font-size:calc(var(--row)*.68);font-variant-numeric:tabular-nums}\n.d.r b{color:var(--red)} .d.a b{color:var(--amber)} .d.g b{color:var(--green)}\n.empty{padding:40px;text-align:center;color:var(--dim);font-size:clamp(14px,1.3vw,24px)}\n\n.ticker{flex:none;height:clamp(34px,3.2vw,62px);background:var(--gold);color:#14202e;display:flex;align-items:center;overflow:hidden;white-space:nowrap}\n.ticker div{display:inline-block;padding-inline-start:100%;font-weight:700;font-size:clamp(13px,1.2vw,24px);animation:crawl 60s linear infinite}\n@keyframes crawl{from{transform:translateX(0)}to{transform:translateX(100%)}}\n\n/* تفاصيل مناقصة */\n.pop{position:fixed;inset:0;z-index:60;background:rgba(4,12,24,.78);display:grid;place-items:center;padding:clamp(12px,2vw,34px)}\n.pop[hidden]{display:none}\n.pop .box{background:#0f2b4d;border:1px solid var(--line);border-radius:16px;width:min(900px,100%);max-height:92vh;overflow:auto;padding:clamp(16px,2vw,32px)}\n.pop h3{margin:0 0 4px;font-family:var(--disp);font-size:clamp(18px,2vw,34px);color:var(--gold);line-height:1.35}\n.pop .sub{color:var(--dim);font-size:clamp(13px,1.2vw,20px);margin-bottom:14px}\n.pop dl{display:grid;grid-template-columns:auto 1fr;gap:8px 16px;margin:0 0 16px;font-size:clamp(13px,1.15vw,20px)}\n.pop dt{color:var(--dim)} .pop dd{margin:0;font-weight:600}\n.pop .btns{display:flex;gap:10px;flex-wrap:wrap}\n.pop a,.pop .close{border:1px solid var(--line);background:var(--panel);color:var(--fg);border-radius:10px;padding:10px 18px;text-decoration:none;font-weight:600;cursor:pointer;font-size:clamp(13px,1.1vw,19px)}\n.pop .close{background:var(--gold);color:#14202e;border-color:var(--gold)}\n\n@media (max-width:760px){\n  :root{--row:15px}\n  /* بالموبايل: المحافظات شريط فوك، والعدادات تنشال (العدد مكتوب بالعنوان) */\n  .body{flex-direction:column;gap:8px;padding:8px}\n  .side{width:auto;flex:none}\n  .nums{display:none}\n  .govs{flex-direction:row;overflow-x:auto;overflow-y:hidden;flex:none;padding-bottom:2px}\n  .govs button{flex:none;font-size:14px;padding:7px 12px}\n  .ttl span{display:none}\n  .ttl b{font-size:16px}\n  .clock{font-size:26px}\n  .head input{width:110px}\n  .head h2{font-size:14px}\n  .row{grid-template-columns:28px 1fr 84px;gap:8px}\n}\n@media (prefers-reduced-motion:reduce){.ticker div{animation:none;padding:0 16px}}\n</style>\n</head>\n<body data-api=\"/data\">\n\n<div class=\"gate\" id=\"gate\">\n  <form id=\"gf\">\n    <h1>شاشة المناقصات</h1>\n    <p>شركة أقصى الفرات للمقاولات والتجارة العامة · اكتب رمز الدخول</p>\n    <input id=\"pin\" type=\"password\" inputmode=\"numeric\" autocomplete=\"current-password\" aria-label=\"رمز الدخول\" required>\n    <button type=\"submit\">ادخل</button>\n    <div class=\"msg\" id=\"gmsg\" role=\"alert\"></div>\n  </form>\n</div>\n\n<div class=\"wrap\">\n  <header>\n    <div class=\"logo\">\n      <svg viewBox=\"0 0 64 64\" aria-hidden=\"true\"><path d=\"M8 40a24 24 0 0 1 48 0z\" fill=\"#e9a23b\"/><path d=\"M38 24h14v16H38z\" fill=\"#c9762f\"/><path d=\"M4 46c14-6 24 4 56-2v7c-32 6-42-4-56 2z\" fill=\"#46b3e6\"/></svg>\n    </div>\n    <div class=\"ttl\"><b>مناقصات اليوم</b><span>أقصى الفرات · منصة الإعلانات الموحدة</span></div>\n    <span class=\"sp\"></span>\n    <div>\n      <div class=\"clock\" id=\"clock\">--:--</div>\n      <div class=\"date\" id=\"date\"></div>\n    </div>\n    <div class=\"tools\">\n      <button id=\"auto\" type=\"button\" class=\"on\" title=\"التمرير التلقائي\">⏯</button>\n      <button id=\"full\" type=\"button\" title=\"ملء الشاشة\">⛶</button>\n      <button id=\"ref\" type=\"button\" title=\"تحديث\">⟳</button>\n    </div>\n  </header>\n\n  <div class=\"body\">\n    <aside class=\"side\">\n      <div class=\"nums\">\n        <div class=\"card\"><b id=\"c-all\">–</b><span>مفتوحة</span></div>\n        <div class=\"card k\"><b id=\"c-kirkuk\">–</b><span>كركوك</span></div>\n        <div class=\"card s\"><b id=\"c-soon\">–</b><span>خلال أسبوع</span></div>\n        <div class=\"card u\"><b id=\"c-urgent\">–</b><span>خلال 3 أيام</span></div>\n      </div>\n      <div class=\"govs\" id=\"govs\"></div>\n    </aside>\n\n    <main class=\"main\">\n      <div class=\"head\">\n        <h2 id=\"h-title\">كل المحافظات</h2>\n        <span class=\"sp\"></span>\n        <input id=\"q\" type=\"search\" placeholder=\"دوّر بالعنوان أو الجهة\" aria-label=\"بحث\">\n        <span class=\"at\" id=\"at\"></span>\n      </div>\n      <div class=\"list\" id=\"list\"><div class=\"empty\">دا يحمّل المناقصات…</div></div>\n      <div class=\"ticker\"><div id=\"crawl\">شركة أقصى الفرات للمقاولات والتجارة العامة — كركوك</div></div>\n    </main>\n  </div>\n</div>\n\n<div class=\"pop\" id=\"pop\" hidden>\n  <div class=\"box\">\n    <h3 id=\"p-title\"></h3>\n    <div class=\"sub\" id=\"p-sub\"></div>\n    <dl id=\"p-dl\"></dl>\n    <div class=\"btns\">\n      <a id=\"p-link\" target=\"_blank\" rel=\"noopener\">صفحة المنصة ↗</a>\n      <a id=\"p-pdf\" target=\"_blank\" rel=\"noopener\">📄 الإعلان PDF</a>\n      <button class=\"close\" id=\"p-close\" type=\"button\">سدّها</button>\n    </div>\n  </div>\n</div>\n\n<script>\n(function(){\n\"use strict\";\nvar $ = function(id){ return document.getElementById(id); };\nvar GOVS = [\"كركوك\",\"نينوى\",\"صلاح الدين\",\"الأنبار\",\"بغداد\",\"مركزي\"];\nvar API = document.body.dataset.api || \"/office/data?what=itp\";\nvar PIN_KEY = \"aqsa-screen-pin\";\nvar S = { items:[], gov:\"الكل\", q:\"\", at:0, auto:true };\n\nfunction store(k,v){ try{ if(v===undefined) return localStorage.getItem(k)||\"\"; if(v) localStorage.setItem(k,v); else localStorage.removeItem(k); }catch(e){ return \"\"; } }\nfunction esc(s){ return String(s==null?\"\":s).replace(/[&<>\"']/g,function(c){ return {\"&\":\"&amp;\",\"<\":\"&lt;\",\">\":\"&gt;\",'\"':\"&quot;\",\"'\":\"&#39;\"}[c]; }); }\nfunction bgdNow(){\n  var p = new Intl.DateTimeFormat(\"en-GB\",{timeZone:\"Asia/Baghdad\",hour:\"2-digit\",minute:\"2-digit\",hour12:false}).formatToParts(new Date());\n  var g = function(t){ return p.filter(function(x){ return x.type===t; })[0].value; };\n  return g(\"hour\")+\":\"+g(\"minute\");\n}\nfunction bgdDate(d){ return new Intl.DateTimeFormat(\"en-CA\",{timeZone:\"Asia/Baghdad\"}).format(d||new Date()); }\nfunction dayName(){ return new Intl.DateTimeFormat(\"ar-IQ-u-nu-latn\",{timeZone:\"Asia/Baghdad\",weekday:\"long\",day:\"numeric\",month:\"long\"}).format(new Date()); }\nfunction money(v){ var n = Number(String(v==null?\"\":v).replace(/[^\\d.]/g,\"\")); return n ? n.toLocaleString(\"en-US\") : \"\"; }\n/** كم يوم باقي على الغلق. null إذا التاريخ ما ينفهم. */\nfunction daysLeft(s){\n  var m = String(s||\"\").match(/(\\d{4})-(\\d{1,2})-(\\d{1,2})/);\n  if (!m) return null;\n  var t = Date.UTC(+m[1], +m[2]-1, +m[3]), n = bgdDate().split(\"-\");\n  return Math.round((t - Date.UTC(+n[0], +n[1]-1, +n[2])) / 86400000);\n}\nfunction leftText(n){\n  if (n === null) return [\"—\",\"\"];\n  if (n < 0) return [\"انتهت\",\"r\"];\n  if (n === 0) return [\"تغلق اليوم\",\"r\"];\n  if (n <= 3) return [\"باقي \"+n+(n===1?\" يوم\":\" أيام\"),\"r\"];\n  if (n <= 7) return [\"باقي \"+n+\" أيام\",\"a\"];\n  return [\"باقي \"+n+\" يوم\",\"g\"];\n}\n\nfunction tick(){ $(\"clock\").textContent = bgdNow(); $(\"date\").textContent = dayName(); }\ntick(); setInterval(tick, 10000);\n\n// ---------- البيانات ----------\nfunction load(fresh){\n  var pin = store(PIN_KEY);\n  $(\"at\").textContent = \"دا يحدّث…\";\n  fetch(API + (API.indexOf(\"?\") >= 0 ? \"&\" : \"?\") + (fresh ? \"fresh=1\" : \"t=\" + Date.now()), { headers: pin ? { \"X-Office-Pin\": pin } : {} })\n    .then(function(r){\n      if (r.status === 403 || r.status === 429) {\n        var had = !!store(PIN_KEY); store(PIN_KEY,\"\");\n        gate(r.status === 429 ? \"انقفل الدخول ربع ساعة بسبب محاولات غلط.\" : had ? \"الرمز غلط أو تغيّر.\" : \"\");\n        throw new Error(\"pin\");\n      }\n      return r.json();\n    })\n    .then(function(d){\n      if (!d || !d.ok) throw new Error((d && d.error) || \"x\");\n      S.items = (d.items || []).filter(function(t){\n        var n = daysLeft(t.close);\n        return GOVS.indexOf(t.gov) >= 0 && (n === null || n >= 0);\n      }).sort(function(a,b){\n        var ka = a.gov === \"كركوك\" ? 0 : 1, kb = b.gov === \"كركوك\" ? 0 : 1;\n        if (ka !== kb) return ka - kb;\n        return a.close < b.close ? -1 : a.close > b.close ? 1 : 0;\n      });\n      S.at = d.at || Date.now();\n      document.body.classList.add(\"on\");\n      render();\n    })\n    .catch(function(e){ if (String(e.message) !== \"pin\") $(\"at\").textContent = \"ما وصلت البيانات\"; });\n}\n\nfunction shown(){\n  var q = S.q;\n  return S.items.filter(function(t){\n    if (S.gov !== \"الكل\" && t.gov !== S.gov) return false;\n    if (!q) return true;\n    return (String(t.title)+\" \"+String(t.entity)+\" \"+String(t.ministry||\"\")+\" \"+String(t.number||\"\")).toLowerCase().indexOf(q) >= 0;\n  });\n}\n\nfunction render(){\n  var all = S.items;\n  var soon = 0, urgent = 0, kirkuk = 0;\n  all.forEach(function(t){ var n = daysLeft(t.close); if (t.gov === \"كركوك\") kirkuk++; if (n !== null && n <= 7) soon++; if (n !== null && n <= 3) urgent++; });\n  $(\"c-all\").textContent = all.length; $(\"c-kirkuk\").textContent = kirkuk;\n  $(\"c-soon\").textContent = soon; $(\"c-urgent\").textContent = urgent;\n\n  $(\"govs\").innerHTML = [{g:\"الكل\",n:all.length}].concat(GOVS.map(function(g){\n    return { g:g, n:all.filter(function(t){ return t.gov === g; }).length };\n  })).map(function(x){\n    return '<button type=\"button\" data-gov=\"'+esc(x.g)+'\"'+(x.g===S.gov?' class=\"on\"':'')+'>'+esc(x.g)+'<i>'+x.n+'</i></button>';\n  }).join(\"\");\n\n  var list = shown();\n  $(\"h-title\").textContent = (S.gov === \"الكل\" ? \"كل المحافظات\" : \"مناقصات \"+S.gov) + \" (\" + list.length + \")\";\n  $(\"at\").textContent = S.at ? \"آخر تحديث \" + new Intl.DateTimeFormat(\"en-GB\",{timeZone:\"Asia/Baghdad\",hour:\"2-digit\",minute:\"2-digit\",hour12:false}).format(new Date(S.at)) : \"\";\n\n  $(\"list\").innerHTML = list.length ? list.map(function(t,i){\n    var n = daysLeft(t.close), L = leftText(n);\n    var sub = [t.entity, t.number ? \"رقم \"+t.number : \"\", t.cost ? money(t.cost)+\" د.ع\" : \"\"].filter(Boolean).join(\" · \");\n    return '<div class=\"row'+(t.gov===\"كركوك\"?\" k\":\"\")+'\" data-i=\"'+i+'\" tabindex=\"0\">'\n      + '<div class=\"n\">'+(i+1)+'</div>'\n      + '<div class=\"t\"><b><span class=\"gv\">'+esc(t.gov)+'</span><span class=\"tx\">'+esc(t.title)+'</span></b><span>'+esc(sub)+'</span></div>'\n      + '<div class=\"d '+L[1]+'\"><b>'+esc(L[0])+'</b><span>'+esc(String(t.close||\"\").slice(0,10))+'</span></div></div>';\n  }).join(\"\") : '<div class=\"empty\">ماكو مناقصات مفتوحة بهذا الاختيار.</div>';\n\n  var crawl = list.slice(0,20).map(function(t){ return \"◆ \" + t.gov + \": \" + t.title + \" — غلق \" + String(t.close||\"\").slice(0,10); }).join(\"   \");\n  $(\"crawl\").textContent = crawl || \"شركة أقصى الفرات للمقاولات والتجارة العامة — كركوك\";\n  scrollTop();\n}\n\n// ---------- التمرير التلقائي ----------\nvar el = $(\"list\"), pause = 0, carry = 0;\nfunction scrollTop(){ el.scrollTop = 0; carry = 0; }\nfunction step(){\n  if (S.auto && !pause && el.scrollHeight > el.clientHeight + 4) {\n    carry += 0.45;                       // بطيء حتى ينقرا من بعيد\n    if (carry >= 1) { el.scrollTop += Math.floor(carry); carry -= Math.floor(carry); }\n    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 1) { pause = Date.now() + 2500; setTimeout(scrollTop, 2500); }\n  }\n  if (pause && Date.now() > pause) pause = 0;\n  requestAnimationFrame(step);\n}\nrequestAnimationFrame(step);\nfunction hold(ms){ pause = Date.now() + (ms || 20000); }\n[\"pointerdown\",\"wheel\",\"touchstart\",\"keydown\"].forEach(function(ev){ el.addEventListener(ev, function(){ hold(); }, {passive:true}); });\n\n// ---------- الأزرار ----------\n$(\"govs\").addEventListener(\"click\", function(e){\n  var b = e.target.closest(\"[data-gov]\"); if (!b) return;\n  S.gov = b.dataset.gov; render();\n});\n$(\"q\").addEventListener(\"input\", function(e){ S.q = e.target.value.trim().toLowerCase(); render(); hold(30000); });\n$(\"ref\").addEventListener(\"click\", function(){ load(true); });\n$(\"auto\").addEventListener(\"click\", function(){ S.auto = !S.auto; this.classList.toggle(\"on\", S.auto); });\n$(\"full\").addEventListener(\"click\", function(){\n  if (document.fullscreenElement) document.exitFullscreen();\n  else if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen();\n});\n\n// ---------- تفاصيل مناقصة ----------\nfunction open(i){\n  var t = shown()[i]; if (!t) return;\n  var n = daysLeft(t.close), L = leftText(n);\n  $(\"p-title\").textContent = t.title;\n  $(\"p-sub\").textContent = [t.entity, t.ministry].filter(Boolean).join(\" · \");\n  var rows = [\n    [\"المحافظة\", t.gov], [\"الرقم\", t.number], [\"النوع\", [t.type, t.subject].filter(Boolean).join(\" · \")],\n    [\"الكلفة التخمينية\", t.cost ? money(t.cost) + \" \" + (t.cur && t.cur !== \"IQD\" ? t.cur : \"د.ع\") : \"\"],\n    [\"سعر الوثيقة\", t.doc ? money(t.doc) + \" د.ع\" : \"\"],\n    [\"مكان شراء الوثائق\", t.place], [\"النشر\", t.publish],\n    [\"الغلق\", (String(t.close||\"\")) + (n === null ? \"\" : \" — \" + L[0])]\n  ].filter(function(r){ return r[1]; });\n  $(\"p-dl\").innerHTML = rows.map(function(r){ return \"<dt>\"+esc(r[0])+\"</dt><dd>\"+esc(r[1])+\"</dd>\"; }).join(\"\");\n  $(\"p-link\").href = \"https://itp.iq/BUSINESS/tenders/\" + t.id;\n  $(\"p-pdf\").href = t.pdf || \"\";\n  $(\"p-pdf\").hidden = !/^https:\\/\\//.test(t.pdf || \"\");\n  $(\"pop\").hidden = false;\n  hold(60000);\n}\nel.addEventListener(\"click\", function(e){ var r = e.target.closest(\"[data-i]\"); if (r) open(+r.dataset.i); });\nel.addEventListener(\"keydown\", function(e){ var r = e.target.closest(\"[data-i]\"); if (r && (e.key === \"Enter\" || e.key === \" \")) { e.preventDefault(); open(+r.dataset.i); } });\n$(\"p-close\").addEventListener(\"click\", function(){ $(\"pop\").hidden = true; });\n$(\"pop\").addEventListener(\"click\", function(e){ if (e.target === this) this.hidden = true; });\ndocument.addEventListener(\"keydown\", function(e){ if (e.key === \"Escape\") $(\"pop\").hidden = true; });\n\n// ---------- الدخول ----------\nfunction gate(msg){ document.body.classList.remove(\"on\"); $(\"gmsg\").textContent = msg || \"\"; $(\"pin\").value = \"\"; setTimeout(function(){ $(\"pin\").focus(); }, 60); }\n$(\"gf\").addEventListener(\"submit\", function(e){\n  e.preventDefault();\n  var v = $(\"pin\").value.trim(); if (!v) return;\n  store(PIN_KEY, v);\n  document.body.classList.add(\"on\");\n  $(\"gmsg\").textContent = \"\";\n  load(true);\n});\n// إذا الخادم ما يطلب رمز، الشاشة تفتح مباشرة؛ وإذا يطلبه تطلع شاشة الدخول\nif (store(PIN_KEY)) document.body.classList.add(\"on\");\nload(false);\n\nsetInterval(function(){ load(false); }, 5 * 60000);           // تتحدّث وحدها كل 5 دقايق\ndocument.addEventListener(\"visibilitychange\", function(){ if (!document.hidden) load(false); });\n})();\n<\/script>\n</body>\n</html>\n";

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
