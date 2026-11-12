// شاشة المناقصات، منقولة من young-mode-6822. الفرق: البيانات من خادم سُهيل وبجلسته.
import {SCREEN_GOVS,toScreenItem,screenStart,batchStateText,batchReplyText} from "./tender-screen-core.mjs";

const $ = function(id){ return document.getElementById(id); };
var GOVS = SCREEN_GOVS;
var START = screenStart(location.search);
var S = { items:[], gov:START.gov, q:"", at:0, auto:true, batch:null, batchOff:false, cur:null, csrf:"" };

function store(k,v){ try{ if(v===undefined) return localStorage.getItem(k)||""; if(v) localStorage.setItem(k,v); else localStorage.removeItem(k); }catch(e){ return ""; } }
function esc(s){ return String(s==null?"":s).replace(/[&<>"']/g,function(c){ return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]; }); }
function bgdNow(){
  var p = new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Baghdad",hour:"2-digit",minute:"2-digit",hour12:false}).formatToParts(new Date());
  var g = function(t){ return p.filter(function(x){ return x.type===t; })[0].value; };
  return g("hour")+":"+g("minute");
}
function bgdDate(d){ return new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Baghdad"}).format(d||new Date()); }
function dayName(){ return new Intl.DateTimeFormat("ar-IQ-u-nu-latn",{timeZone:"Asia/Baghdad",weekday:"long",day:"numeric",month:"long"}).format(new Date()); }
function money(v){ var n = Number(String(v==null?"":v).replace(/[^\d.]/g,"")); return n ? n.toLocaleString("en-US") : ""; }
/** كم يوم باقي على الغلق. null إذا التاريخ ما ينفهم. */
function daysLeft(s){
  var m = String(s||"").match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (!m) return null;
  var t = Date.UTC(+m[1], +m[2]-1, +m[3]), n = bgdDate().split("-");
  return Math.round((t - Date.UTC(+n[0], +n[1]-1, +n[2])) / 86400000);
}
function leftText(n){
  if (n === null) return ["—",""];
  if (n < 0) return ["انتهت","r"];
  if (n === 0) return ["تغلق اليوم","r"];
  if (n <= 3) return ["باقي "+n+(n===1?" يوم":" أيام"),"r"];
  if (n <= 7) return ["باقي "+n+" أيام","a"];
  return ["باقي "+n+" يوم","g"];
}

function tick(){ $("clock").textContent = bgdNow(); $("date").textContent = dayName(); }
tick(); setInterval(tick, 10000);

// ---------- البيانات ----------
var PAGE_SIZE = 100, MAX_PAGES = 10;
async function fetchTenders(){
  var items = [];
  for (var page = 0; page < MAX_PAGES; page++) {
    var r = await fetch("/api/aqsa/v1/tenders?page=" + page + "&page_size=" + PAGE_SIZE, { credentials:"same-origin", cache:"no-store" });
    if (r.status === 401) { location.replace("/suhail-app/login.html"); throw new Error("login"); }
    if (!r.ok) throw new Error("x");
    var d = await r.json();
    items = items.concat(d.items || []);
    if (d.next_page === null || d.next_page === undefined) break;
  }
  return items;
}
// «ادرسها الليلة»: الخادم هو اللي يقرر. أي رد غير 200 (مطفية، ما عندك صلاحية، الجدول ناقص) = الزر ما يبين.
// 404 = الميزة مطفية بالخادم: ما نعيد السؤال لحد ما تنفتح الصفحة من جديد (تدقيق ليلة 12/11، النتيجة 4).
function loadBatch(){
  if (S.batchOff) return Promise.resolve();
  return fetch("/api/aqsa/v1/session", { credentials:"same-origin", cache:"no-store" })
    .then(function(r){ return r.ok ? r.json() : {}; }).then(function(ses){ S.csrf = ses.csrf_token || ""; })
    .then(function(){ return fetch("/api/aqsa/v1/suhail/batch/queue", { credentials:"same-origin", cache:"no-store" })
    .then(function(r){ if (r.status === 404) S.batchOff = true; return r.ok ? r.json() : null; }); })
    .then(function(d){ S.batch = d && d.enabled === true && d.items ? d.items : null; })
    .catch(function(){ S.batch = null; });
}
function showBatch(t){
  var box = $("p-batch"); if (!box) return;
  S.cur = t ? t.id : null;
  box.hidden = !(t && S.batch);
  if (box.hidden) return;
  var e = S.batch[t.id];
  $("p-bstate").textContent = batchStateText(e);
  $("p-night").disabled = !!e && e.state !== "failed";
}
function load(){
  loadBatch().then(function(){ if (!$("pop").hidden) { var c = S.items.filter(function(x){ return x.id === S.cur; })[0]; if (c) showBatch(c); } });
  $("at").textContent = "دا يحدّث…";
  fetchTenders().then(function(raw){
    S.items = raw.map(toScreenItem).filter(function(t){
      var n = daysLeft(t.close);
      return n === null || n >= 0;
    }).sort(function(a,b){
      var ka = a.gov === "كركوك" ? 0 : 1, kb = b.gov === "كركوك" ? 0 : 1;
      if (ka !== kb) return ka - kb;
      return a.close < b.close ? -1 : a.close > b.close ? 1 : 0;
    });
    S.at = Date.now();
    render();
    if (START.open) { open(START.open - 1); START.open = 0; }
  }).catch(function(e){ if (String(e.message) !== "login") $("at").textContent = "ما وصلت البيانات"; });
}

function shown(){
  var q = S.q;
  return S.items.filter(function(t){
    if (S.gov !== "الكل" && t.gov !== S.gov) return false;
    if (!q) return true;
    return (String(t.title)+" "+String(t.entity)+" "+String(t.ministry||"")+" "+String(t.number||"")+" "+String(t.gov||"")+" "+String(t.sub||"")).toLowerCase().indexOf(q) >= 0;
  });
}

function render(){
  var all = S.items;
  var soon = 0, urgent = 0, kirkuk = 0;
  all.forEach(function(t){ var n = daysLeft(t.close); if (t.gov === "كركوك") kirkuk++; if (n !== null && n <= 7) soon++; if (n !== null && n <= 3) urgent++; });
  $("c-all").textContent = all.length; $("c-kirkuk").textContent = kirkuk;
  $("c-soon").textContent = soon; $("c-urgent").textContent = urgent;

  $("govs").innerHTML = [{g:"الكل",n:all.length}].concat(GOVS.map(function(g){
    return { g:g, n:all.filter(function(t){ return t.gov === g; }).length };
  })).map(function(x){
    return '<button type="button" data-gov="'+esc(x.g)+'"'+(x.g===S.gov?' class="on"':'')+'>'+esc(x.g)+'<i>'+x.n+'</i></button>';
  }).join("");

  var list = shown();
  $("h-title").textContent = (S.gov === "الكل" ? "كل المحافظات" : "مناقصات "+S.gov) + " (" + list.length + ")";
  $("at").textContent = S.at ? "آخر تحديث " + new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Baghdad",hour:"2-digit",minute:"2-digit",hour12:false}).format(new Date(S.at)) : "";

  $("list").innerHTML = list.length ? list.map(function(t,i){
    var n = daysLeft(t.close), L = leftText(n);
    var sub = [t.entity, t.number ? "رقم "+t.number : "", t.cost ? money(t.cost)+" د.ع" : ""].filter(Boolean).join(" · ");
    return '<div class="row'+(t.gov==="كركوك"?" k":"")+'" data-i="'+i+'" tabindex="0">'
      + '<div class="n">'+(i+1)+'</div>'
      + '<div class="t"><b><span class="gv">'+esc(t.sub||t.gov)+'</span><span class="tx">'+esc(t.title)+'</span></b><span>'+esc(sub)+'</span></div>'
      + '<div class="d '+L[1]+'"><b>'+esc(L[0])+'</b><span>'+esc(String(t.close||"").slice(0,10))+'</span></div></div>';
  }).join("") : '<div class="empty">ماكو مناقصات مفتوحة بهذا الاختيار.</div>';

  var crawl = list.slice(0,20).map(function(t){ return "◆ " + (t.sub||t.gov) + ": " + t.title + " — غلق " + String(t.close||"").slice(0,10); }).join("   ");
  $("crawl").textContent = crawl || "شركة أقصى الفرات للمقاولات والتجارة العامة — كركوك";
  scrollTop();
}

// ---------- التمرير التلقائي ----------
var el = $("list"), pause = 0, carry = 0, popOpen = false;
function scrollTop(){ el.scrollTop = 0; carry = 0; }
function step(){
  if (S.auto && !popOpen && !pause && el.scrollHeight > el.clientHeight + 4) {
    carry += 0.45;                       // بطيء حتى ينقرا من بعيد
    if (carry >= 1) { el.scrollTop += Math.floor(carry); carry -= Math.floor(carry); }
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 1) { pause = Date.now() + 2500; setTimeout(scrollTop, 2500); }
  }
  if (pause && Date.now() > pause) pause = 0;
  requestAnimationFrame(step);
}
requestAnimationFrame(step);
// لمس القائمة أو دعسها يوقفها ثواني بس (حتى تقدر تقرا)، وبعدها ترجع تمشي وحدها
function hold(ms){ pause = Date.now() + (ms || 4000); }
["pointerdown","wheel","touchstart","keydown"].forEach(function(ev){ el.addEventListener(ev, function(){ hold(); }, {passive:true}); });

// ---------- الأزرار ----------
$("govs").addEventListener("click", function(e){
  var b = e.target.closest("[data-gov]"); if (!b) return;
  S.gov = b.dataset.gov; render();
});
$("q").addEventListener("input", function(e){ S.q = e.target.value.trim().toLowerCase(); render(); hold(8000); });
$("ref").addEventListener("click", function(){ load(); });
$("home").addEventListener("click", function(){ location.assign("/suhail-app/"); });
$("auto").addEventListener("click", function(){ S.auto = !S.auto; this.classList.toggle("on", S.auto); });
$("full").addEventListener("click", function(){
  if (document.fullscreenElement) document.exitFullscreen();
  else if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen();
});

// ---------- تفاصيل مناقصة ----------
function open(i){
  var t = shown()[i]; if (!t) return;
  var n = daysLeft(t.close), L = leftText(n);
  $("p-title").textContent = t.title;
  $("p-sub").textContent = [t.entity, t.ministry].filter(Boolean).join(" · ");
  var rows = [
    ["المحافظة", t.sub ? t.gov+" ("+t.sub+")" : t.gov], ["الرقم", t.number], ["النوع", [t.type, t.subject].filter(Boolean).join(" · ")],
    ["الكلفة التخمينية", t.cost ? money(t.cost) + " " + (t.cur && t.cur !== "IQD" ? t.cur : "د.ع") : ""],
    ["سعر الوثيقة", t.doc ? money(t.doc) + " د.ع" : ""],
    ["مكان شراء الوثائق", t.place], ["النشر", t.publish],
    ["الغلق", (String(t.close||"")) + (n === null ? "" : " — " + L[0])]
  ].filter(function(r){ return r[1]; });
  $("p-dl").innerHTML = rows.map(function(r){ return "<dt>"+esc(r[0])+"</dt><dd>"+esc(r[1])+"</dd>"; }).join("");
  $("p-link").href = "https://itp.iq/BUSINESS/tenders/" + t.id;
  $("p-pdf").href = t.pdf || "";
  $("p-pdf").hidden = !/^https:\/\//.test(t.pdf || "");
  showBatch(t);
  $("pop").hidden = false; popOpen = true;
}
$("p-night").addEventListener("click", function(){
  var id = S.cur; if (!id) return;
  var btn = this; btn.disabled = true;
  fetch("/api/aqsa/v1/suhail/batch/queue", { method:"POST", credentials:"same-origin", cache:"no-store",
    headers:{ "content-type":"application/json", "x-aqsa-csrf": S.csrf }, body: JSON.stringify({ tender_id:id }) })
    .then(function(r){ return r.json().catch(function(){ return {}; }).then(function(d){ return r.ok ? d : { error:d.error || "FAILED" }; }); })
    .then(function(d){
      $("p-bstate").textContent = batchReplyText(d);
      return loadBatch().then(function(){ if (S.cur === id && S.batch && S.batch[id]) { $("p-bstate").textContent = batchReplyText(d) + " — " + batchStateText(S.batch[id]); btn.disabled = true; } else btn.disabled = false; });
    }).catch(function(){ $("p-bstate").textContent = batchReplyText(null); btn.disabled = false; });
});
el.addEventListener("click", function(e){ var r = e.target.closest("[data-i]"); if (r) open(+r.dataset.i); });
el.addEventListener("keydown", function(e){ var r = e.target.closest("[data-i]"); if (r && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); open(+r.dataset.i); } });
// سدّ التفاصيل = القائمة ترجع تمشي مباشرة (بدون أي انتظار)
function closePop(){ $("pop").hidden = true; popOpen = false; pause = 0; }
$("p-close").addEventListener("click", closePop);
$("pop").addEventListener("click", function(e){ if (e.target === this) closePop(); });
document.addEventListener("keydown", function(e){ if (e.key === "Escape") closePop(); });

// ---------- المظهر: فاتح (الافتراضي) أو غامق، ينحفظ بالجهاز ----------
function setTheme(dark){
  document.body.classList.toggle("dark", dark);
  var m = document.querySelector('meta[name="theme-color"]'); if (m) m.setAttribute("content", dark ? "#22344d" : "#1d4f91");
}
setTheme(store("aqsa-screen-theme") === "dark");
$("theme").addEventListener("click", function(){ var d = !document.body.classList.contains("dark"); setTheme(d); store("aqsa-screen-theme", d ? "dark" : ""); });

load();

// ---------- تنزيل التطبيق ----------
// Chrome/Edge يرسلون beforeinstallprompt لمن الصفحة تنفع تنصّب؛ نعرض زر ⬇ ويدوسه المستخدم، وتصير أيقونة بسطح المكتب
var deferred = null;
window.addEventListener("beforeinstallprompt", function(e){ e.preventDefault(); deferred = e; $("install").hidden = false; });
$("install").addEventListener("click", function(){
  if (!deferred) return;
  deferred.prompt();
  deferred.userChoice.then(function(){ deferred = null; $("install").hidden = true; });
});
window.addEventListener("appinstalled", function(){ $("install").hidden = true; });
// داخل التطبيق المنصّب (نافذة لحالها) ما نحتاج الزر
if (window.matchMedia && matchMedia("(display-mode: standalone), (display-mode: fullscreen)").matches) $("install").hidden = true;

setInterval(load, 5 * 60000);           // تتحدّث وحدها كل 5 دقايق
document.addEventListener("visibilitychange", function(){ if (!document.hidden) load(); });
