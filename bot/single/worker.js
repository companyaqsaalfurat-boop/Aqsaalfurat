/**
 * وسيط Cloudflare لبوت أقصى الفرات.
 *
 * تلغرام يرسل الرسالة هنا، فنرد عليه فوراً بـ 200 (حتى ما يشوف تحويل 302 مال Google)،
 * ونحوّل نفس الرسالة لسكربت Apps Script بالخلفية.
 *
 * وبنفس الوسيط المكتب الافتراضي:
 *   GET  /office      صفحة المكتب (من office.html)
 *   POST /office/cmd  أمر من المكتب، ينرسل رسالة لصاحب البوت بتلغرام
 *
 * متغيرات الـ Worker (Settings → Variables and Secrets):
 *   GAS_URL     رابط الـ Web app مال Apps Script (ينتهي بـ /exec)
 *   TG_SECRET   نفس قيمة TG_SECRET بـ Script Properties (نوعه Secret)
 *   TG_TOKEN    رمز البوت، نفس TELEGRAM_TOKEN (نوعه Secret) — للمكتب بس
 *   OWNER_ID    رقم صاحب البوت بتلغرام — للمكتب بس
 *   OFFICE_PIN  رمز يكتبه حارث بالمكتب أول مرة (نوعه Secret) — للمكتب بس
 *   OFFICE_KV   ربط KV namespace (Bindings) — طابور أوامر برنامج اللابتوب
 *
 * Cron Trigger (Settings → Triggers → Cron Triggers): كل 5 دقايق (اختار Every 5 minutes)
 *   كل 5 دقايق يفحص: إذا اللابتوب ما دز نبضة 10 دقايق، رسالة «🔴 انقطع» لصاحب البوت (مرة وحدة)،
 *   ولما يرجع يدز نبضة، رسالة «🟢 رجع».
 *
 * برنامج اللابتوب (bot/laptop) يسأل كل كم ثانية:
 *   GET  /office/poll    يرجّع الأوامر الجديدة ويفرّغ الطابور (هيدر X-Office-Pin)
 *   POST /office/done    نتيجة أمر، تنرسل لصاحب البوت بتلغرام
 *   GET  /office/status  آخر مرة اللابتوب سأل (للمكتب حتى يبين متصل لو لا)
 *   GET  /office/file    ينزّل ملف طباعة دزّه البوت (?id=)
 *
 * البوت (Apps Script) يرسل أوامر للابتوب بنفس الطابور (هيدر X-Bot-Secret = TG_SECRET):
 *   POST /office/push    {cmd, text?, chat?, name?, b64?}  أمر، أو ملف للطباعة (cmd = printfile)
 *   GET  /office/status  نفس الحالة فوك
 *   نتيجة الأمر ترجع لنفس الشخص اللي دزّه بالبوت (chat)، ونسخة لصاحب البوت.
 *   cmd = tender: طلب مناقصة (xlsx) يبنيه مصنع المناقصات باللابتوب. cmd = docs: المستمسكات اللي تنتهي.
 *
 * «إيد Claude» (bot/bridge.py pc ...) — هيدر X-PC-Key = PC_KEY (متغير Secret بالوسيط وبيئة الجلسة):
 *   POST /pc/cmd     {op, args}  → {id}   أوامر ثابتة: roots ls find get put mkdir copy pdf print tender check docs
 *   GET  /pc/result  ?id=        → النتيجة أو {pending:true}
 *   اللابتوب: POST /pc/result {id, ok, data|error}، GET /pc/args?id= (للملفات الكبيرة)
 *
 * مكتبة الأوامر (كلها ثابتة بالبرنامج، ماكو أمر يشغّل كود عشوائي):
 *   🟢 تتنفذ فوراً: roots ls find get put mkdir copy pdf print tender check docs status printers zip log
 *   🟡 تحتاج موافقة صاحب البوت: install default_printer clear_queue close_word screenshot wake_time update
 *      توصله رسالة بالأمر ومدخلاته ويه ✅ نفّذ / ❌ ارفض (pcok:/pcno:، يمسكها الوسيط). الموافقة خلال ساعة.
 *
 * زر «🖨️ اطبع» تحت رسالة اللابتوب (لمّا /office/done بيه print = مسار ملف):
 *   تلغرام يرسل الضغطة (callback pcpr:<tk>) لنفس الوسيط، فنمسكها هنا ونحط أمر طباعة بالطابور.
 *
 * لا تلصق هذا الملف بـ Cloudflare مباشرة: الصق bot/single/worker.js
 * (يتولّد بـ python3 bot/cloudflare/build.py ويكون بيه المكتب).
 */
const OFFICE_HTML = "<!doctype html>\n<html dir=\"rtl\" lang=\"ar\">\n<head>\n<meta charset=\"utf-8\">\n<meta name=\"viewport\" content=\"width=device-width,initial-scale=1,viewport-fit=cover\">\n<title>مكتب أقصى الفرات</title>\n<link rel=\"preconnect\" href=\"https://fonts.googleapis.com\">\n<link rel=\"preconnect\" href=\"https://fonts.gstatic.com\" crossorigin>\n<link rel=\"stylesheet\" href=\"https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Arabic:wght@400;500;600&family=Readex+Pro:wght@500;700&display=swap\">\n<style>\n*{box-sizing:border-box}\nbody{margin:0}\n[hidden]{display:none!important}\n/* Layout: the office fills the stage; a control sheet sits on the right (RTL start). Light look that matches the real office: white, charcoal, walnut and gold. Single theme by choice. */\n:root{\n  --bg:#eef0f2; --surface:#ffffff; --raised:#f4f5f6; --line:#dcdfe3;\n  --fg:#1d2124; --muted:#5f6870;\n  --gold:#a8792a; --gold-soft:#f3e7cf; --walnut:#5a3524; --ink:#1d2124;\n  --ok:#23845a; --info:#2c6fae; --off:#b8443a;\n  --display:\"Readex Pro\",\"IBM Plex Sans Arabic\",Tahoma,sans-serif;\n  --body:\"IBM Plex Sans Arabic\",Tahoma,\"Segoe UI\",sans-serif;\n  color-scheme:light;\n}\nhtml,body{height:100%}\nbody{background:var(--bg);color:var(--fg);font-family:var(--body);font-size:14px;line-height:1.6}\n.app{display:grid;grid-template-columns:minmax(290px,350px) 1fr;grid-template-rows:auto 1fr;grid-template-areas:\"bar bar\" \"panel stage\";height:100%}\n.bar{grid-area:bar;display:flex;align-items:center;flex-wrap:wrap;gap:8px 16px;padding:12px 20px;background:var(--ink);color:#fff}\n.bar h1{margin:0;font-family:var(--display);font-size:20px;font-weight:700;color:#e9c77e}\n.bar small{color:#c9cdd1}\n.mode{font-size:12px;font-weight:600;color:var(--ink);background:#e9c77e;border-radius:4px;padding:1px 8px}\n.clock{margin-inline-start:auto;color:#c9cdd1;font-variant-numeric:tabular-nums}\n.stage{grid-area:stage;position:relative;min-width:0;min-height:0;overflow:hidden;background:#dfe2e5}\n#c{display:block;width:100%;height:100%;touch-action:none}\n.spot{position:absolute;left:0;top:0;display:flex;align-items:center;gap:6px;font:inherit;font-size:12px;font-weight:600;color:#fff;background:rgba(29,33,36,.82);border:1px solid rgba(233,199,126,.7);border-radius:999px;padding:3px 10px 3px 8px;cursor:pointer;white-space:nowrap}\n.spot::before{content:\"\";width:8px;height:8px;border-radius:50%;background:#e9c77e;animation:ping 1.8s infinite}\n.spot.on{background:#e9c77e;color:var(--ink)}\n.spot.on::before{background:var(--ink)}\n@keyframes ping{0%{box-shadow:0 0 0 0 rgba(233,199,126,.8)}70%{box-shadow:0 0 0 9px rgba(233,199,126,0)}100%{box-shadow:0 0 0 0 rgba(233,199,126,0)}}\n.hint{position:absolute;inset-block-end:12px;inset-inline-end:12px;font-size:12px;color:#fff;background:rgba(29,33,36,.75);padding:6px 10px;border-radius:6px;pointer-events:none}\n.tools{position:absolute;inset-block-start:12px;inset-inline-start:12px;display:flex;gap:8px;flex-wrap:wrap}\n.tool{font:inherit;font-size:13px;font-weight:600;color:#fff;background:rgba(29,33,36,.82);border:1px solid rgba(233,199,126,.6);border-radius:999px;padding:7px 13px;cursor:pointer;display:flex;align-items:center;gap:6px}\n.tool:hover{background:rgba(29,33,36,.95)}\n.tool.on{background:#e9c77e;color:var(--ink);border-color:#e9c77e}\n.tool:focus-visible{outline:2px solid #e9c77e;outline-offset:2px}\n.tool[hidden]{display:none}\n.panel{grid-area:panel;min-height:0;overflow:auto;padding:16px;display:flex;flex-direction:column;gap:16px;border-inline-end:1px solid var(--line)}\n.card{background:var(--surface);border:1px solid var(--line);border-radius:10px;padding:16px;display:flex;flex-direction:column;gap:12px}\n.eyebrow{font-size:12px;color:var(--gold);font-weight:600;letter-spacing:.04em}\n.card h2{margin:0;font-family:var(--display);font-size:21px;font-weight:700;text-wrap:balance}\n.card p{margin:0;color:var(--muted)}\n.state{display:flex;align-items:center;gap:8px;font-weight:600}\n.state i{width:9px;height:9px;border-radius:50%;background:var(--ok)}\n.state.off i{background:var(--off)} .state.busy i{background:var(--info)}\n.actions{display:flex;flex-wrap:wrap;gap:8px}\n.btn{font:inherit;font-weight:600;border-radius:6px;padding:8px 14px;cursor:pointer;border:1px solid var(--line);background:var(--raised);color:var(--fg);text-decoration:none;display:inline-block}\n.btn.primary{background:var(--ink);border-color:var(--ink);color:#e9c77e}\n.btn:hover{filter:brightness(.96)}\n.btn.primary:hover{filter:brightness(1.25)}\n.btn:disabled{opacity:.45;cursor:not-allowed;filter:none}\n.btn:focus-visible,.spot:focus-visible,input:focus-visible,.pick:focus-visible{outline:2px solid var(--gold);outline-offset:2px}\n.ask{display:flex;gap:8px}\n.ask input{flex:1;min-width:0;font:inherit;font-size:16px;color:var(--fg);background:#fff;border:1px solid var(--line);border-radius:6px;padding:7px 10px}\n.picks{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:1fr 1fr;gap:8px}\n.pick{width:100%;text-align:start;font:inherit;color:var(--fg);background:var(--raised);border:1px solid var(--line);border-radius:8px;padding:10px;cursor:pointer}\n.pick:hover{border-color:var(--gold)}\n.pick b{display:block;font-family:var(--display);font-weight:500}\n.pick span{font-size:12px;color:var(--muted)}\n.log{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px;font-size:13px}\n.log li{display:grid;grid-template-columns:1fr auto;gap:10px}\n.log time{color:var(--muted);font-variant-numeric:tabular-nums;font-size:12px}\n.sec{margin:0;font-size:12px;color:var(--muted);font-weight:600}\n.note{font-size:12px;color:var(--muted);border-top:1px solid var(--line);padding-top:12px;margin:0}\ndl.facts{margin:0;display:grid;grid-template-columns:auto 1fr;gap:4px 12px}\ndl.facts dt{color:var(--muted)} dl.facts dd{margin:0;font-weight:500}\n@media (max-width:760px){\n  .app{grid-template-columns:1fr;grid-template-rows:auto 60vh auto;grid-template-areas:\"bar\" \"stage\" \"panel\";height:auto}\n  .app{grid-template-rows:auto 60svh auto}\n  .panel{overflow:visible;border:0}\n  .bar{padding:12px 16px}\n}\n@media (prefers-reduced-motion:reduce){.spot::before{animation:none}}\n</style>\n</head>\n<body>\n<div class=\"app\">\n  <header class=\"bar\">\n    <h1>مكتب أقصى الفرات</h1><small>كركوك</small><span class=\"mode\" id=\"mode\">تجربة</span>\n    <span class=\"clock\" id=\"hdr-clock\"></span>\n  </header>\n  <aside class=\"panel\">\n    <section class=\"card\" id=\"sheet\" aria-live=\"polite\"></section>\n    <section class=\"card\">\n      <h3 class=\"sec\">سجل الأوامر</h3>\n      <ul class=\"log\" id=\"log\"></ul>\n    </section>\n    <p class=\"note\" id=\"note\"></p>\n  </aside>\n  <main class=\"stage\" id=\"stage\">\n    <canvas id=\"c\" aria-label=\"المكتب ثلاثي الأبعاد\"></canvas>\n    <div id=\"spots\"></div>\n    <div class=\"tools\">\n      <button class=\"tool\" id=\"t-walk\" type=\"button\">🚶 تجول 360</button>\n      <button class=\"tool\" id=\"t-next\" type=\"button\" hidden>➡️ المحطة الجاية</button>\n      <button class=\"tool\" id=\"t-exit\" type=\"button\" hidden>⤴️ رجوع للنظرة العامة</button>\n    </div>\n    <div class=\"hint\" id=\"hint\">اسحب حتى تتلفت بالمكتب · اضغط على أي شي مأشر</div>\n  </main>\n</div>\n\n<script src=\"https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js\"><\/script>\n<script src=\"https://cdn.jsdelivr.net/npm/three@0.128.0/examples/js/controls/OrbitControls.js\"><\/script>\n<script>\n(function(){\n\"use strict\";\nconst fontsReady = (document.fonts && document.fonts.ready) ? document.fonts.ready : Promise.resolve();\nconst reduced = window.matchMedia(\"(prefers-reduced-motion: reduce)\").matches;\n// on the Cloudflare relay the page lives at /office and can reach the bot; anywhere else it is a demo\nconst LIVE = location.pathname.indexOf(\"/office\") === 0;\nconst ARCHIVE = \"https://drive.google.com/drive/folders/18ypIMmqpsXTlMFNFN0LtX64V0ipAUXSY\";\nconst NAME = \"أقصى الفرات\", SUB = \"للمقاولات والتجارة العامة\";\nconst $ = id => document.getElementById(id);\n\nfunction kirkukNow(){\n  const parts = new Intl.DateTimeFormat(\"en-GB\",{timeZone:\"Asia/Baghdad\",hour:\"2-digit\",minute:\"2-digit\",second:\"2-digit\",hour12:false}).formatToParts(new Date());\n  const g = t => +parts.find(p => p.type === t).value;\n  return {h:g(\"hour\")%24, m:g(\"minute\"), s:g(\"second\")};\n}\nconst pad2 = n => String(n).padStart(2,\"0\");\nconst hm = t => pad2(t.h)+\":\"+pad2(t.m);\nconst today = () => new Intl.DateTimeFormat(\"ar-IQ-u-nu-latn\",{timeZone:\"Asia/Baghdad\",weekday:\"long\",day:\"numeric\",month:\"long\"}).format(new Date());\n\n// ---------- renderer ----------\nconst canvas = $(\"c\"), stage = $(\"stage\");\nconst renderer = new THREE.WebGLRenderer({canvas, antialias:true});\nrenderer.setPixelRatio(Math.min(window.devicePixelRatio||1, 2));\nrenderer.shadowMap.enabled = true;\nrenderer.shadowMap.type = THREE.PCFSoftShadowMap;\nrenderer.outputEncoding = THREE.sRGBEncoding;\nrenderer.toneMapping = THREE.ACESFilmicToneMapping;\nrenderer.toneMappingExposure = 0.8;\nconst scene = new THREE.Scene();\nscene.background = new THREE.Color(0xdfe2e5);\nconst camera = new THREE.PerspectiveCamera(52, 1, 0.05, 60);\ncamera.position.set(0.6, 1.7, 3.2);\nconst controls = new THREE.OrbitControls(camera, canvas);\ncontrols.target.set(0, 1.05, -2.0);\n// حدود النظرة العامة: تدوير محدود للمكتب من برّه\nconst LIMITS_OVERVIEW = {minDistance:1.2, maxDistance:5.6, minPolarAngle:0.9, maxPolarAngle:1.6, minAzimuthAngle:-0.75, maxAzimuthAngle:0.75};\n// حدود التجول: تقف بمحطة وتتلفت 360 درجة حوالَيك\nconst LIMITS_WALK = {minDistance:0.45, maxDistance:0.45, minPolarAngle:0.5, maxPolarAngle:1.95, minAzimuthAngle:-Infinity, maxAzimuthAngle:Infinity};\nObject.assign(controls, {enableDamping:true, enablePan:false}, LIMITS_OVERVIEW);\ncontrols.update();\n\n// ---------- helpers ----------\nfunction mat(color, o){ return new THREE.MeshStandardMaterial(Object.assign({color, roughness:.8, metalness:0}, o||{})); }\nfunction box(w,h,d,m,x,y,z,parent){ const b = new THREE.Mesh(new THREE.BoxGeometry(w,h,d), m); b.position.set(x,y,z); b.castShadow = b.receiveShadow = true; (parent||scene).add(b); return b; }\nfunction cyl(rt,rb,h,m,x,y,z,parent,seg){ const c = new THREE.Mesh(new THREE.CylinderGeometry(rt,rb,h,seg||24), m); c.position.set(x,y,z); c.castShadow = c.receiveShadow = true; (parent||scene).add(c); return c; }\nfunction canvasTex(w,h,draw){ const cv = document.createElement(\"canvas\"); cv.width = w; cv.height = h; const t = new THREE.CanvasTexture(cv); t.encoding = THREE.sRGBEncoding; t.anisotropy = 8; t.userData = {cv, ctx:cv.getContext(\"2d\"), draw}; if (draw) { draw(t.userData.ctx, w, h); t.needsUpdate = true; } return t; }\nfunction redraw(t){ t.userData.draw(t.userData.ctx, t.userData.cv.width, t.userData.cv.height); t.needsUpdate = true; }\nconst rnd = (i => () => { i = (i*16807) % 2147483647; return i/2147483647; })(42);\n\n// the company logo: sun, birds, palm island, river, citadel on its mound\nfunction drawLogo(c, cx, cy, s){\n  c.save(); c.translate(cx, cy); c.scale(s, s);\n  const sun = c.createLinearGradient(0,-120,0,10); sun.addColorStop(0,\"#e8452c\"); sun.addColorStop(.6,\"#f39a2b\"); sun.addColorStop(1,\"#ffd34d\");\n  c.fillStyle = sun; c.beginPath(); c.arc(0,10,120,Math.PI,0); c.fill();\n  c.strokeStyle = \"#3a2a20\"; c.lineWidth = 3;\n  for (const [bx,by] of [[30,-70],[50,-60],[68,-66],[86,-56]]) { c.beginPath(); c.moveTo(bx-7,by); c.quadraticCurveTo(bx-3,by-5,bx,by); c.quadraticCurveTo(bx+3,by-5,bx+7,by); c.stroke(); }\n  c.fillStyle = \"#e9a23b\"; c.beginPath(); c.moveTo(-170,30); c.lineTo(-90,-20); c.lineTo(-30,25); c.fill();\n  c.fillStyle = \"#b83a2c\"; c.beginPath(); c.moveTo(20,30); c.quadraticCurveTo(110,-10,210,35); c.lineTo(20,35); c.fill();\n  c.fillStyle = \"#c9762f\"; c.fillRect(70,-40,90,45);\n  for (let i=0;i<6;i++) c.fillRect(70+i*16,-50,9,12);\n  c.fillRect(95,-62,26,26); c.fillStyle = \"#8a4a22\"; c.fillRect(104,-30,9,14); c.fillRect(132,-28,7,10);\n  c.fillStyle = \"#3f8c3a\"; c.beginPath(); c.ellipse(-120,32,70,12,0,0,Math.PI*2); c.fill();\n  c.strokeStyle = \"#2c2420\"; c.lineWidth = 7; c.beginPath(); c.moveTo(-125,30); c.quadraticCurveTo(-118,-20,-112,-62); c.stroke();\n  c.fillStyle = \"#1f2a24\";\n  for (let k=0;k<6;k++){ const a = -Math.PI*0.95 + k*Math.PI/5.5; c.beginPath(); c.moveTo(-112,-62); c.quadraticCurveTo(-112+Math.cos(a)*30,-62+Math.sin(a)*30-10,-112+Math.cos(a)*55,-62+Math.sin(a)*45+12); c.quadraticCurveTo(-112+Math.cos(a)*30,-62+Math.sin(a)*20,-112,-62); c.fill(); }\n  const river = c.createLinearGradient(-200,0,200,60); river.addColorStop(0,\"#1f5fae\"); river.addColorStop(.5,\"#46b3e6\"); river.addColorStop(1,\"#1d3f8f\");\n  c.fillStyle = river; c.beginPath(); c.moveTo(-210,48); c.bezierCurveTo(-80,10,40,70,220,40); c.lineTo(220,58); c.bezierCurveTo(40,90,-90,30,-210,60); c.fill();\n  c.fillStyle = \"#cfe9f7\"; c.beginPath(); c.moveTo(-150,46); c.bezierCurveTo(-60,26,20,60,120,48); c.bezierCurveTo(20,66,-60,36,-150,50); c.fill();\n  c.strokeStyle = \"#c9953e\"; c.lineWidth = 4; c.beginPath(); c.moveTo(-205,64); c.lineTo(215,62); c.stroke();\n  c.restore();\n}\nfunction goldText(c, text, x, y, size, weight){\n  c.font = `${weight||700} ${size}px \"Readex Pro\", Tahoma, sans-serif`;\n  c.direction = \"rtl\"; c.textAlign = \"center\";\n  c.fillStyle = \"rgba(90,60,20,.45)\"; c.fillText(text, x+2, y+3);\n  const g = c.createLinearGradient(0,y-size,0,y); g.addColorStop(0,\"#f6dc8f\"); g.addColorStop(.5,\"#c9953e\"); g.addColorStop(1,\"#e7c06a\");\n  c.fillStyle = g; c.fillText(text, x, y);\n}\n\n// ---------- room ----------\nconst carpetTex = canvasTex(512,512,(c,w,h)=>{ c.fillStyle=\"#b9b3a8\"; c.fillRect(0,0,w,h); for (let i=0;i<26000;i++){ const v = 140+Math.floor(rnd()*70); c.fillStyle=`rgba(${v},${v-4},${v-12},.55)`; c.fillRect(rnd()*w, rnd()*h, 1.4, 1.4); } });\ncarpetTex.wrapS = carpetTex.wrapT = THREE.RepeatWrapping; carpetTex.repeat.set(5,5);\nconst floor = new THREE.Mesh(new THREE.PlaneGeometry(8,7.2), new THREE.MeshStandardMaterial({map:carpetTex, roughness:1}));\nfloor.rotation.x = -Math.PI/2; floor.receiveShadow = true; scene.add(floor);\nconst wallM = mat(0xf4f5f6,{roughness:.92});\nconst back = new THREE.Mesh(new THREE.PlaneGeometry(8,3), wallM); back.position.set(0,1.5,-3.5); back.receiveShadow = true; scene.add(back);\nconst left = new THREE.Mesh(new THREE.PlaneGeometry(7.2,3), wallM); left.rotation.y = Math.PI/2; left.position.set(-4,1.5,0.1); left.receiveShadow = true; scene.add(left);\nconst right = new THREE.Mesh(new THREE.PlaneGeometry(7.2,3), wallM); right.rotation.y = -Math.PI/2; right.position.set(4,1.5,0.1); right.receiveShadow = true; scene.add(right);\nconst ceil = new THREE.Mesh(new THREE.PlaneGeometry(8,7.2), mat(0xf7f8f9,{roughness:1})); ceil.rotation.x = Math.PI/2; ceil.position.set(0,3,0.1); scene.add(ceil);\nbox(8,.08,.02,mat(0xe7e8ea),0,.04,-3.49); box(.02,.08,7.2,mat(0xe7e8ea),-3.99,.04,.1); box(.02,.08,7.2,mat(0xe7e8ea),3.99,.04,.1);\n\n// ceiling: linear LED strips and downlights, like the real office\nconst ledOn = new THREE.MeshBasicMaterial({color:0xffffff, toneMapped:false});\nconst spotOn = new THREE.MeshBasicMaterial({color:0xcfe4ff, toneMapped:false});\nconst ledOff = new THREE.MeshBasicMaterial({color:0xb9bcc0});\nconst leds = [], downs = [];\n[[-1.6,-1.2,.55],[-1.1,.4,.55],[1.6,-.6,-.6],[2.0,1.4,-.6]].forEach(([x,z,ry])=>{ const l = new THREE.Mesh(new THREE.BoxGeometry(2.4,.015,.045), ledOn); l.position.set(x,2.99,z); l.rotation.y = ry; scene.add(l); leds.push(l); });\n[[-2.6,-2.6],[-2.1,-2.6],[-1.6,-2.6],[1.6,-2.6],[2.1,-2.6],[2.6,-2.6],[-.5,1.2],[0,1.2],[.5,1.2]].forEach(([x,z])=>{ const d = new THREE.Mesh(new THREE.CircleGeometry(.05,20), spotOn); d.rotation.x = Math.PI/2; d.position.set(x,2.985,z); scene.add(d); downs.push(d); });\n\n// ---------- feature wall ----------\nconst marbleTex = canvasTex(640,1080,(c,w,h)=>{\n  const g = c.createLinearGradient(0,0,w,h); g.addColorStop(0,\"#f3f4f5\"); g.addColorStop(1,\"#e4e6e9\"); c.fillStyle = g; c.fillRect(0,0,w,h);\n  for (let i=0;i<14;i++){ let x = rnd()*w, y = rnd()*h*.3; c.beginPath(); c.moveTo(x,y);\n    for (let k=0;k<8;k++){ x += (rnd()-.45)*110; y += 70+rnd()*90; c.lineTo(x,y); }\n    c.strokeStyle = i%3 ? \"rgba(120,124,130,.35)\" : \"rgba(196,150,60,.55)\"; c.lineWidth = .8+rnd()*2.2; c.stroke(); }\n  drawLogo(c, w/2, 300, 1.05);\n  goldText(c, NAME, w/2, 470, 84);\n  goldText(c, SUB, w/2, 535, 34, 600);\n});\nfontsReady.then(()=>redraw(marbleTex));\nconst marble = new THREE.Mesh(new THREE.PlaneGeometry(1.6,2.7), new THREE.MeshStandardMaterial({map:marbleTex, roughness:.4, metalness:0}));\nmarble.position.set(0,1.35,-3.46); scene.add(marble);\nconst warmLed = new THREE.MeshBasicMaterial({color:0xffe7b0, toneMapped:false});\nbox(.02,2.7,.02,warmLed,-.81,1.35,-3.45); box(.02,2.7,.02,warmLed,.81,1.35,-3.45); box(1.64,.02,.02,warmLed,0,2.7,-3.45);\nconst wallGlow = new THREE.PointLight(0xffe2a8,.35,2.2); wallGlow.position.set(0,2.2,-3.1); scene.add(wallGlow);\nconst walnutTex = canvasTex(256,1024,(c,w,h)=>{ c.fillStyle=\"#5d3726\"; c.fillRect(0,0,w,h); for (let i=0;i<70;i++){ const x = rnd()*w; c.strokeStyle=`rgba(${rnd()>.5?30:120},${rnd()>.5?16:70},10,.25)`; c.lineWidth=1+rnd()*3; c.beginPath(); c.moveTo(x,0); c.bezierCurveTo(x+rnd()*20-10,h*.3,x+rnd()*20-10,h*.7,x+rnd()*14-7,h); c.stroke(); } });\nconst walnutM = new THREE.MeshStandardMaterial({map:walnutTex, roughness:.45});\nconst slatM = mat(0x111214,{roughness:.75});\nfor (const s of [-1,1]) {\n  box(.7,2.7,.04,walnutM,s*1.15,1.35,-3.47);\n  box(.62,2.7,.02,mat(0x2a2c30),s*1.82,1.35,-3.48);\n  for (let i=0;i<6;i++) box(.055,2.7,.05,slatM,s*(1.55+i*.105),1.35,-3.45);\n}\n\n// ---------- manager desk ----------\nconst white = mat(0xf7f7f6,{roughness:.18});\nconst black = mat(0x1e2023,{roughness:.35});\nconst desk = new THREE.Group(); desk.position.set(0,0,-2.35); scene.add(desk);\nbox(1.9,.06,.85,white,0,.75,0,desk);\nfor (const s of [-1,1]) { box(.09,.72,.8,white,s*.9,.36,0,desk); box(.095,.72,.1,black,s*.9,.36,.2,desk); box(.095,.72,.1,black,s*.9,.36,-.2,desk); }\nbox(1.7,.5,.04,white,0,.47,.3,desk); box(.08,.5,.045,black,-.35,.47,.3,desk); box(.08,.5,.045,black,.35,.47,.3,desk);\nbox(1.3,.04,.55,white,1.55,.62,-.05,desk); box(.5,.6,.5,white,1.95,.3,-.05,desk); box(.5,.04,.04,black,1.95,.45,.21,desk);\n// executive chair (white leather)\nconst chair = new THREE.Group(); chair.position.set(0,0,-2.95); scene.add(chair);\nconst leather = mat(0xf2f1ee,{roughness:.45}), chrome = mat(0xc8ccd0,{metalness:.9,roughness:.25});\nbox(.58,.12,.55,leather,0,.5,0,chair); box(.58,.85,.12,leather,0,1.0,-.24,chair); box(.5,.14,.13,leather,0,1.45,-.25,chair);\ncyl(.03,.03,.38,chrome,0,.27,0,chair);\nfor (let i=0;i<5;i++){ const a = i*Math.PI*2/5; const leg = box(.32,.03,.04,chrome,Math.cos(a)*.15,.05,Math.sin(a)*.15,chair); leg.rotation.y = -a; }\n// desk props: wire tray, name plate, papers\nconst tray = new THREE.Group(); tray.position.set(-.55,.78,-2.45); scene.add(tray);\nfor (let i=0;i<2;i++) box(.34,.01,.26,black,0,.02+i*.08,0,tray);\nfor (const x of [-.16,.16]) box(.01,.1,.26,black,x,.05,0,tray);\nbox(.21,.003,.297,mat(0xffffff,{roughness:.9}),-.55,.88,-2.45);\nconst plateTex = canvasTex(512,128,(c,w,h)=>{ c.fillStyle=\"#1e2023\"; c.fillRect(0,0,w,h); c.direction=\"rtl\"; c.textAlign=\"center\"; c.fillStyle=\"#e9c77e\"; c.font='600 40px \"IBM Plex Sans Arabic\", Tahoma'; c.fillText(\"المدير المفوض\", w/2, 58); c.font='500 32px \"IBM Plex Sans Arabic\", Tahoma'; c.fillStyle=\"#f1f1f1\"; c.fillText(\"حسين حمود عبد\", w/2, 104); });\nfontsReady.then(()=>redraw(plateTex));\nconst plate = new THREE.Mesh(new THREE.BoxGeometry(.3,.075,.01), [black,black,black,black,new THREE.MeshStandardMaterial({map:plateTex, roughness:.3}),black]);\nplate.position.set(.05,.82,-1.96); plate.rotation.x = -.35; plate.castShadow = true; scene.add(plate);\n\n// ---------- laptop (black) ----------\nconst laptop = new THREE.Group(); laptop.position.set(.45,.78,-2.4); laptop.rotation.y = -.25; scene.add(laptop);\nconst lapM = mat(0x18191b,{roughness:.4});\nbox(.36,.02,.25,lapM,0,.01,0,laptop);\nbox(.31,.002,.11,mat(0x0e0f10),0,.021,-.03,laptop);\nconst hinge = new THREE.Group(); hinge.position.set(0,.02,-.125); hinge.rotation.x = -.3; laptop.add(hinge);\nbox(.36,.24,.012,lapM,0,.12,0,hinge);\nconst screenTex = canvasTex(640,420,null);\nlet screenState = {mode:\"home\", text:\"\"};\nscreenTex.userData.draw = (c,w,h)=>{\n  if (screenState.mode === \"off\") { c.fillStyle=\"#040404\"; c.fillRect(0,0,w,h); return; }\n  c.fillStyle=\"#eaf2fb\"; c.fillRect(0,0,w,h); c.fillStyle=\"#1d5fa8\"; c.fillRect(0,0,w,46);\n  c.direction=\"rtl\"; c.textAlign=\"center\";\n  c.fillStyle=\"#fff\"; c.font='600 24px \"IBM Plex Sans Arabic\", Tahoma'; c.fillText(\"منصة الإعلانات · أقصى الفرات\", w/2, 31);\n  if (screenState.mode === \"home\") {\n    c.fillStyle=\"#1d2124\"; c.font='700 48px \"Readex Pro\", Tahoma'; c.fillText(hm(kirkukNow()), w/2, 170);\n    c.fillStyle=\"#5f6870\"; c.font='500 24px \"IBM Plex Sans Arabic\", Tahoma'; c.fillText(\"جاهز يستلم أوامر\", w/2, 220);\n    c.fillStyle=\"#c9d9ea\"; for (let i=0;i<4;i++) c.fillRect(80, 260+i*30, w-160-(i%2)*80, 14);\n  } else {\n    c.fillStyle=\"#1d2124\"; c.font='600 34px \"IBM Plex Sans Arabic\", Tahoma'; c.fillText(screenState.text, w/2, 200);\n    if (screenState.mode === \"busy\") { const p = (performance.now()/900)%1; c.fillStyle=\"#c9d9ea\"; c.fillRect(w*.2,250,w*.6,12); c.fillStyle=\"#1d5fa8\"; c.fillRect(w*.2,250,w*.6*p,12); }\n  }\n};\nredraw(screenTex);\nconst screen = new THREE.Mesh(new THREE.PlaneGeometry(.33,.215), new THREE.MeshBasicMaterial({map:screenTex, toneMapped:false}));\nscreen.position.set(0,.125,.0066); hinge.add(screen);\n\n// ---------- printer (black multifunction on the desk return) ----------\nconst printer = new THREE.Group(); printer.position.set(1.6,.64,-2.4); printer.rotation.y = -.15; scene.add(printer);\nconst pBody = mat(0x1c1d20,{roughness:.4});\nbox(.44,.2,.38,pBody,0,.1,0,printer);\nbox(.42,.02,.33,mat(0x2a2c30,{roughness:.25}),0,.21,-.01,printer);\nbox(.3,.035,.04,mat(0x0b0b0c),0,.075,.19,printer);\nbox(.16,.05,.01,mat(0x2a2c30),-.1,.15,.191,printer);\nconst ledM = new THREE.MeshBasicMaterial({color:0x2fbf71}); const led = new THREE.Mesh(new THREE.CircleGeometry(.008,12), ledM); led.position.set(.17,.15,.1915); printer.add(led);\n[0x111111,0x16a3d9,0xd8318a,0xf2d22e].forEach((col,i)=> box(.03,.07,.02,mat(col,{roughness:.3}),.23,.06+0*i,.12-i*.035,printer));\nbox(.22,.12,.01,mat(0xfbfbfb),0,.27,-.17,printer).rotation.x = -.35;\nconst paperM = mat(0xfdfdfb,{roughness:.9});\nconst printedTex = canvasTex(210,297,(c,w,h)=>{ c.fillStyle=\"#fdfdfb\"; c.fillRect(0,0,w,h); drawLogo(c,w/2,40,.16); c.direction=\"rtl\"; c.textAlign=\"center\"; c.fillStyle=\"#7a5a1e\"; c.font='700 15px \"Readex Pro\", Tahoma'; c.fillText(NAME+\" \"+SUB, w/2, 66); c.fillStyle=\"#c9953e\"; c.fillRect(20,74,w-40,1.5); c.fillStyle=\"#666\"; for (let i=0;i<11;i++) c.fillRect(24+(i%3)*8, 96+i*14, w-60-(i%4)*14, 4); c.fillStyle=\"#333\"; c.font='500 11px Tahoma'; c.fillText(\"صفحة تجربة\", w/2, h-20); });\nfontsReady.then(()=>redraw(printedTex));\nconst paper = new THREE.Mesh(new THREE.BoxGeometry(.21,.002,.297), [paperM,paperM,new THREE.MeshStandardMaterial({map:printedTex, roughness:.9}),paperM,paperM,paperM]);\npaper.castShadow = true; paper.visible = false; printer.add(paper);\nlet printAnim = null;\n\n// ---------- flags ----------\nfunction flagTex(kind){ return canvasTex(512,768,(c,w,h)=>{\n  if (kind === \"iraq\") {\n    c.fillStyle=\"#ce1126\"; c.fillRect(0,0,w,h/3); c.fillStyle=\"#ffffff\"; c.fillRect(0,h/3,w,h/3); c.fillStyle=\"#111\"; c.fillRect(0,2*h/3,w,h/3);\n    c.fillStyle=\"#007a3d\"; c.direction=\"rtl\"; c.textAlign=\"center\"; c.font='700 120px \"Readex Pro\", Tahoma'; c.fillText(\"الله أكبر\", w/2, h/2+42);\n  } else {\n    c.fillStyle=\"#fbfbfa\"; c.fillRect(0,0,w,h); drawLogo(c,w/2,250,.95); goldText(c,NAME,w/2,430,92); goldText(c,SUB,w/2,500,40,600);\n  }\n  c.fillStyle=\"#d4a640\"; c.fillRect(0,h-26,w,26); for (let x=0;x<w;x+=10){ c.fillRect(x,h-26,5,26); }\n}); }\nconst goldM = mat(0xc9a050,{metalness:.85,roughness:.28});\nfunction makeFlag(kind, x, z, ry, side){\n  const g = new THREE.Group(); g.position.set(x,0,z); g.rotation.y = ry; scene.add(g);\n  cyl(.17,.2,.04,goldM,0,.02,0,g,32); cyl(.015,.015,2.25,goldM,0,1.14,0,g); const tip = new THREE.Mesh(new THREE.SphereGeometry(.035,16,12), goldM); tip.position.y = 2.29; g.add(tip);\n  const geo = new THREE.PlaneGeometry(.62,1.25,24,1); const pos = geo.attributes.position;\n  for (let i=0;i<pos.count;i++){ let u = (pos.getX(i)+.31)/.62; if (side < 0) u = 1-u; pos.setZ(i, Math.sin(u*Math.PI*3.2)*.045*u); }\n  geo.computeVertexNormals();\n  const cloth = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({map:flagTex(kind), roughness:.75, side:THREE.DoubleSide}));\n  cloth.position.set(side*.325,1.55,0); cloth.castShadow = true; g.add(cloth);\n  return g;\n}\nmakeFlag(\"iraq\", 2.35, -3.15, Math.PI*.1, 1);\nmakeFlag(\"company\", -2.35, -3.15, -Math.PI*.1, -1);\n\n// ---------- seating: white sofas, black side table, glass table ----------\nfunction sofa(seats, x, z, ry){\n  const g = new THREE.Group(); g.position.set(x,0,z); g.rotation.y = ry; scene.add(g);\n  const w = seats*.68+.3, sm = mat(0xf5f5f3,{roughness:.5}), feet = mat(0x5a3524,{roughness:.6});\n  box(w,.32,.85,sm,0,.3,0,g); box(w,.45,.18,sm,0,.68,-.34,g);\n  for (const s of [-1,1]) box(.17,.32,.85,sm,s*(w/2-.085),.6,0,g);\n  for (let i=0;i<seats;i++) box(.64,.1,.62,sm,(i-(seats-1)/2)*.66,.5,.06,g);\n  for (const sx of [-1,1]) for (const sz of [-1,1]) box(.05,.12,.05,feet,sx*(w/2-.08),.06,sz*.36,g);\n  return g;\n}\nsofa(3, 3.45, .55, -Math.PI/2);\nsofa(1, 3.3, -1.55, -Math.PI/2);\nconst st = new THREE.Group(); st.position.set(3.45,0,-.75); scene.add(st);\nbox(.36,.02,.36,black,0,.5,0,st); for (const sx of [-1,1]) for (const sz of [-1,1]) { const l = box(.015,.5,.015,black,sx*.15,.25,sz*.15,st); l.rotation.z = sx*.08; }\nconst gt = new THREE.Group(); gt.position.set(1.2,0,-.3); scene.add(gt);\nconst glass = new THREE.Mesh(new THREE.CylinderGeometry(.6,.6,.015,48), new THREE.MeshStandardMaterial({color:0xa9d6da, roughness:.05, metalness:.2, transparent:true, opacity:.5})); glass.scale.z = .7; glass.position.y = .45; gt.add(glass);\nfor (let i=0;i<4;i++){ const petal = new THREE.Mesh(new THREE.SphereGeometry(.2,20,14), mat(0xf7f7f6,{roughness:.3})); const a = i*Math.PI/2+.4; petal.scale.set(1,.05,.55); petal.position.set(Math.cos(a)*.18,.03,Math.sin(a)*.12); petal.rotation.y = -a; petal.castShadow = true; gt.add(petal); }\ncyl(.05,.08,.42,mat(0xf7f7f6,{roughness:.3}),0,.24,0,gt);\nconst basket = cyl(.11,.08,.08,goldM,0,.5,0,gt); basket.material = mat(0xd9b25a,{metalness:.6,roughness:.4});\nfor (let i=0;i<9;i++){ const sw = new THREE.Mesh(new THREE.SphereGeometry(.025,10,8), mat([0xe94b3c,0x2f80ed,0x27ae60,0xf2c94c][i%4],{roughness:.3})); sw.position.set(Math.cos(i)*.06,.55,Math.sin(i)*.06); gt.add(sw); }\n\n// ---------- TV on the right wall (shows Kirkuk time and the day's brief) ----------\nconst tvTex = canvasTex(800,450,null);\ntvTex.userData.draw = (c,w,h)=>{\n  const g = c.createLinearGradient(0,0,0,h); g.addColorStop(0,\"#163f73\"); g.addColorStop(1,\"#0d2747\"); c.fillStyle=g; c.fillRect(0,0,w,h);\n  c.direction=\"rtl\"; c.textAlign=\"right\";\n  c.fillStyle=\"#e9c77e\"; c.font='700 40px \"Readex Pro\", Tahoma'; c.fillText(NAME, w-40, 70);\n  c.fillStyle=\"#cfe0f0\"; c.font='500 26px \"IBM Plex Sans Arabic\", Tahoma'; c.fillText(today(), w-40, 112);\n  c.textAlign=\"left\"; c.fillStyle=\"#ffffff\"; c.font='700 110px \"Readex Pro\", Tahoma'; c.fillText(hm(kirkukNow()), 40, 140);\n  c.textAlign=\"right\"; c.fillStyle=\"#9fc0e2\"; c.font='600 26px \"IBM Plex Sans Arabic\", Tahoma'; c.fillText(\"نشرة المناقصات توصل على البوت كل صبح\", w-40, 230);\n  c.fillStyle=\"rgba(255,255,255,.12)\"; for (let i=0;i<4;i++) c.fillRect(40, 265+i*42, w-80, 30);\n  c.fillStyle=\"#e9c77e\"; c.font='500 20px \"IBM Plex Sans Arabic\", Tahoma';\n  [\"بغداد\",\"الأنبار\",\"نينوى\",\"كركوك\"].forEach((g2,i)=>{ c.fillText(g2, w-56, 287+i*42); });\n};\nredraw(tvTex);\nconst tv = new THREE.Group(); tv.position.set(3.97,1.75,-.7); tv.rotation.y = -Math.PI/2; scene.add(tv);\nbox(1.15,.67,.04,mat(0x0c0c0d,{roughness:.3}),0,0,0,tv);\nconst tvScreen = new THREE.Mesh(new THREE.PlaneGeometry(1.1,.62), new THREE.MeshBasicMaterial({map:tvTex, toneMapped:false})); tvScreen.position.z = .021; tv.add(tvScreen);\nconst frame = new THREE.Group(); frame.position.set(3.98,1.85,1.3); frame.rotation.y = -Math.PI/2; scene.add(frame);\nbox(.36,.46,.02,mat(0x141414),0,0,0,frame); box(.3,.4,.005,mat(0x6b6f74,{roughness:.6}),0,0,.012,frame);\n\n// ---------- project posters on the left wall ----------\nconst posters = new THREE.Group(); posters.position.set(-3.98,1.75,-.6); posters.rotation.y = Math.PI/2; scene.add(posters);\n[\"مشروع النقل العام\",\"مشروع بناية مدرسة\",\"مشروع تأهيل طرق\",\"مشروع مجمع سكني\"].forEach((t,i)=>{\n  const tex = canvasTex(360,520,(c,w,h)=>{ c.fillStyle=\"#151719\"; c.fillRect(0,0,w,h);\n    const sky = c.createLinearGradient(0,30,0,300); sky.addColorStop(0,[\"#6aa6d8\",\"#d98c4a\",\"#7fb1d6\",\"#5d8fc4\"][i]); sky.addColorStop(1,\"#e7e1d4\"); c.fillStyle=sky; c.fillRect(24,24,w-48,280);\n    c.fillStyle=\"#8b8f94\"; c.fillRect(60,170+i*6,w-120,134-i*6); c.fillStyle=\"#4a4d52\"; for (let k=0;k<6;k++) c.fillRect(76+k*36,190+i*6,22,26);\n    c.direction=\"rtl\"; c.textAlign=\"center\"; c.fillStyle=\"#e9c77e\"; c.font='700 30px \"Readex Pro\", Tahoma'; c.fillText(t, w/2, 360);\n    c.fillStyle=\"#bfc3c7\"; c.font='500 20px \"IBM Plex Sans Arabic\", Tahoma'; c.fillText(NAME+\" \"+SUB, w/2, 400);\n    c.strokeStyle=\"#c9953e\"; c.lineWidth=3; c.strokeRect(10,10,w-20,h-20); });\n  fontsReady.then(()=>redraw(tex));\n  const p = new THREE.Mesh(new THREE.PlaneGeometry(.5,.72), new THREE.MeshStandardMaterial({map:tex, roughness:.35}));\n  p.position.set(-1.05+i*.7,0,0); posters.add(p);\n});\n\n// ---------- lighting ----------\nconst hemi = new THREE.HemisphereLight(0xf7fbff, 0xb9b1a4, .55); scene.add(hemi);\nconst amb = new THREE.AmbientLight(0xffffff, .25); scene.add(amb);\nconst key = new THREE.DirectionalLight(0xf2f7ff, .55); key.position.set(1.5,6,2.5); key.target.position.set(0,0,-1.5); scene.add(key.target);\nkey.castShadow = true; key.shadow.mapSize.set(2048,2048); Object.assign(key.shadow.camera,{left:-5,right:5,top:5,bottom:-5,near:.5,far:14}); key.shadow.bias = -.0005; scene.add(key);\nconst fillA = new THREE.PointLight(0xe8f1ff,.35,7); fillA.position.set(-2,2.8,-1); scene.add(fillA);\nconst fillB = new THREE.PointLight(0xe8f1ff,.35,7); fillB.position.set(2,2.8,0); scene.add(fillB);\nlet lightsOn = true;\nfunction setLights(on){\n  lightsOn = on;\n  leds.forEach(l => l.material = on ? ledOn : ledOff); downs.forEach(d => d.material = on ? spotOn : ledOff);\n  hemi.intensity = on ? .55 : .14; amb.intensity = on ? .25 : .05; key.intensity = on ? .55 : .06; fillA.intensity = fillB.intensity = on ? .35 : 0;\n  wallGlow.intensity = on ? .35 : .9;\n  scene.background.set(on ? 0xdfe2e5 : 0x1a1c1f);\n}\n\n// ---------- hotspots ----------\nconst HOT = {\n  laptop:{name:\"اللابتوب\", sub:\"أوامر وتشغيل\", at:new THREE.Vector3(.45,1.12,-2.42), obj:laptop},\n  printer:{name:\"الطابعة\", sub:\"طباعة\", at:new THREE.Vector3(1.6,1.0,-2.4), obj:printer},\n  tv:{name:\"الشاشة\", sub:\"الوقت والنشرة\", at:new THREE.Vector3(3.9,2.2,-.7), obj:tv},\n  logo:{name:\"الشركة\", sub:\"معلومات\", at:new THREE.Vector3(0,2.45,-3.4), obj:marble},\n  projects:{name:\"المشاريع\", sub:\"الأرشيف\", at:new THREE.Vector3(-3.9,2.25,-.6), obj:posters},\n  lights:{name:\"الإضاءة\", sub:\"شغّل وطفّي\", at:new THREE.Vector3(-1.1,2.85,.4), obj:leds[1]}\n};\nconst spotsEl = $(\"spots\");\nObject.entries(HOT).forEach(([k,h])=>{\n  const b = document.createElement(\"button\"); b.type = \"button\"; b.className = \"spot\"; b.textContent = h.name;\n  b.addEventListener(\"click\", ()=>open(k)); spotsEl.appendChild(b); h.el = b;\n  h.obj.traverse(o => { o.userData.hot = k; });\n});\nconst pickables = []; Object.values(HOT).forEach(h => h.obj.traverse(o => { if (o.isMesh) pickables.push(o); }));\nconst ray = new THREE.Raycaster(), ptr = new THREE.Vector2(); let down = null;\nfunction pick(e){ const r = canvas.getBoundingClientRect(); ptr.set(((e.clientX-r.left)/r.width)*2-1, -((e.clientY-r.top)/r.height)*2+1); ray.setFromCamera(ptr,camera); const hit = ray.intersectObjects(pickables,false)[0]; return hit ? hit.object.userData.hot : null; }\ncanvas.addEventListener(\"pointerdown\", e => down = {x:e.clientX,y:e.clientY});\ncanvas.addEventListener(\"pointerup\", e => { if (!down) return; const mv = Math.hypot(e.clientX-down.x,e.clientY-down.y); down = null; if (!walking && mv < 6) { const k = pick(e); if (k) open(k); } });\ncanvas.addEventListener(\"pointermove\", e => { if (e.pointerType === \"mouse\" && !down) canvas.style.cursor = walking ? \"grab\" : (pick(e) ? \"pointer\" : \"grab\"); });\n\nlet tween = null;\nconst VIEWS = {\n  laptop:[[.75,1.35,-1.45],[.4,.9,-2.4]], printer:[[1.85,1.35,-1.5],[1.55,.75,-2.4]],\n  tv:[[1.6,1.65,-.4],[3.95,1.7,-.7]], logo:[[0,1.6,-.6],[0,1.55,-3.45]],\n  projects:[[-1.6,1.7,-.2],[-3.95,1.7,-.6]], lights:[[0,1.3,2.4],[-.6,2.6,-.5]], home:[[.6,1.7,3.2],[0,1.05,-2]]\n};\nfunction glideTo(pos, tgt, dur){ tween = {t0:performance.now(), dur:reduced?1:(dur||900), fp:camera.position.clone(), ft:controls.target.clone(), tp:pos.clone(), tt:tgt.clone()}; }\nfunction glide(k){ const v = VIEWS[k]; if (!v) return; glideTo(new THREE.Vector3(...v[0]), new THREE.Vector3(...v[1])); }\n\n// ---------- walk / 360 tour ----------\n// محطات وقوف جوّا الغرفة، كل وحدة: مكان الوقوف + نحو وين تتلفت أول ما توصل. ارتفاع النظر 1.55م\nconst EYE = 1.55;\nconst STANDS = [\n  {name:\"قدام مكتب المدير\", pos:[0,EYE,-0.6],  look:[0,1.4,-3.2]},\n  {name:\"جنب الطابعة\",     pos:[1.7,EYE,-1.4], look:[1.6,0.9,-2.5]},\n  {name:\"ركن الجلسة\",       pos:[2.6,EYE,0.4],  look:[0,1.3,-2.5]},\n  {name:\"وسط الغرفة\",       pos:[0,EYE,0.8],    look:[0,1.45,-3.3]},\n  {name:\"جنب الأرشيف\",      pos:[-2.6,EYE,-0.2],look:[-3.7,1.7,-0.6]}\n];\nlet walking = false, standIx = 0;\nconst PIVOT = 0.45; // بُعد نقطة الدوران قدام محطة الوقوف، حتى تتلفت بمكانك\nfunction applyLimits(obj){ Object.assign(controls, obj); }\nfunction gotoStand(i){\n  standIx = (i + STANDS.length) % STANDS.length;\n  const s = STANDS[standIx];\n  const pos = new THREE.Vector3(...s.pos), look = new THREE.Vector3(...s.look);\n  // نقطة الدوران قريبة قدام الوقفة باتجاه النظر (مو عند الجدار)، حتى OrbitControls ما يشد الكاميرا\n  const pivot = pos.clone().add(look.clone().sub(pos).normalize().multiplyScalar(PIVOT));\n  glideTo(pos, pivot, 1100);\n  $(\"hint\").textContent = \"📍 \" + s.name + \" · اسحب حتى تتلفت 360° · «المحطة الجاية» حتى تنتقل\";\n}\nfunction setWalk(on){\n  walking = on;\n  $(\"t-walk\").classList.toggle(\"on\", on);\n  $(\"t-next\").hidden = !on; $(\"t-exit\").hidden = !on;\n  Object.values(HOT).forEach(h => h.el.hidden = on); // نخفي النقاط وقت التجول\n  if (on){ applyLimits(LIMITS_WALK); gotoStand(0); }\n  else {\n    applyLimits(LIMITS_OVERVIEW);\n    glide(\"home\");\n    $(\"hint\").textContent = \"اسحب حتى تتلفت بالمكتب · اضغط على أي شي مأشر\";\n  }\n}\n$(\"t-walk\").addEventListener(\"click\", ()=> setWalk(!walking));\n$(\"t-next\").addEventListener(\"click\", ()=> gotoStand(standIx + 1));\n$(\"t-exit\").addEventListener(\"click\", ()=> setWalk(false));\n\n// ---------- bot link ----------\nconst PIN_KEY = \"aqsa-office-pin\";\nfunction getPin(){ try { return localStorage.getItem(PIN_KEY) || \"\"; } catch(e) { return \"\"; } }\nfunction setPin(v){ try { if (v) localStorage.setItem(PIN_KEY, v); else localStorage.removeItem(PIN_KEY); } catch(e) {} renderMode(); }\nfunction renderMode(){\n  $(\"mode\").textContent = !LIVE ? \"تجربة\" : getPin() ? \"مربوط بالبوت\" : \"غير مربوط\";\n  $(\"note\").textContent = LIVE ? \"كل أمر من اللابتوب أو الطابعة يوصل للبوت ولبرنامج المكتب على اللابتوب.\" : \"هاي نسخة تجربة. النسخة المربوطة بالبوت تنفتح من رابط الوسيط /office.\";\n}\nlet afterPin = null;\nlet real = {text: LIVE ? \"اربط بالبوت حتى تشوف إذا اللابتوب الحقيقي متصل.\" : \"نسخة تجربة: الأوامر تتمثل بالصفحة بس.\"};\nasync function send(cmd, label){\n  if (!LIVE) return false;\n  const pin = getPin();\n  if (!pin) { afterPin = current; current = \"pin\"; renderSheet(); return false; }\n  try {\n    const r = await fetch(\"/office/cmd\", {method:\"POST\", headers:{\"Content-Type\":\"application/json\"}, body:JSON.stringify({pin, cmd, text:label})});\n    if (r.status === 403) { setPin(\"\"); addLog(\"الرمز غلط، اكتبه مرة ثانية\"); afterPin = current; current = \"pin\"; renderSheet(); return false; }\n    if (!r.ok) throw new Error(r.status);\n    addLog(\"وصل للبوت ✓\"); return true;\n  } catch(e) { addLog(\"ما وصل للبوت، تأكد من النت\"); return false; }\n}\nasync function checkReal(){\n  const pin = getPin(); if (!LIVE || !pin) return;\n  try {\n    const r = await fetch(\"/office/status\", {headers:{\"X-Office-Pin\":pin}});\n    if (!r.ok) return;\n    const d = await r.json();\n    const mins = d.seen ? Math.round((d.now - d.seen)/60000) : null;\n    real.text = !d.kv ? \"طابور اللابتوب مو مربوط بعد (OFFICE_KV).\" :\n      mins === null ? \"برنامج اللابتوب ما اتصل بعد.\" :\n      mins <= 5 ? \"اللابتوب الحقيقي متصل ✓\" : `اللابتوب الحقيقي مو متصل (آخر مرة قبل ${mins} دقيقة).`;\n    if (current === \"laptop\") renderSheet();\n  } catch(e) {}\n}\n\n// ---------- panel ----------\nlet current = null, laptopOn = true, busy = false;\nconst log = [];\nfunction addLog(text){ log.unshift({text, at:hm(kirkukNow())}); if (log.length > 12) log.pop(); renderLog(); }\nfunction renderLog(){ $(\"log\").innerHTML = log.length ? log.map(l=>`<li><span>${l.text}</span><time>${l.at}</time></li>`).join(\"\") : `<li><span style=\"color:var(--muted)\">ماكو أوامر بعد</span></li>`; }\nfunction esc(s){ return s.replace(/[&<>\"]/g, ch => ({\"&\":\"&amp;\",\"<\":\"&lt;\",\">\":\"&gt;\",'\"':\"&quot;\"}[ch])); }\n\nconst SHEETS = {\n  pin: () => `\n    <span class=\"eyebrow\">الربط بالبوت</span>\n    <h2>اكتب رمز المكتب</h2>\n    <p>نفس الرمز اللي حطيته بـ OFFICE_PIN بإعدادات Cloudflare. ينحفظ بهذا الجهاز بس.</p>\n    <form class=\"ask\" id=\"pinf\"><input id=\"pin\" type=\"password\" autocomplete=\"current-password\" aria-label=\"رمز المكتب\"><button class=\"btn primary\">احفظ</button></form>\n    ${getPin() ? `<button class=\"btn\" data-act=\"unpin\" type=\"button\">افصل هذا الجهاز</button>` : \"\"}`,\n  home: () => `\n    <span class=\"eyebrow\">أهلاً حارث</span>\n    <h2>مكتب ${NAME}</h2>\n    ${LIVE && !getPin() ? `<button class=\"btn primary\" data-open=\"pin\" type=\"button\">اربط بالبوت</button>` : \"\"}\n    <p>اضغط على اللابتوب حتى تعطيه أمر، أو على الطابعة حتى تطبع. كل شي مأشر بنقطة ذهبية.</p>\n    <ul class=\"picks\">${Object.entries(HOT).map(([k,h])=>`<li><button type=\"button\" class=\"pick\" data-open=\"${k}\"><b>${h.name}</b><span>${h.sub}</span></button></li>`).join(\"\")}</ul>`,\n  laptop: () => `\n    <span class=\"eyebrow\">اللابتوب</span>\n    <h2>لابتوب المكتب</h2>\n    <p>${real.text}</p>\n    <div class=\"state ${busy?\"busy\":laptopOn?\"\":\"off\"}\"><i></i>${busy?\"دا ينفّذ…\":laptopOn?\"شغّال، ينتظر أمرك\":\"مطفي\"}</div>\n    <div class=\"actions\">\n      ${laptopOn ? `<button class=\"btn primary\" data-act=\"print\" ${busy?\"disabled\":\"\"}>اطبع صفحة تجربة</button>\n      <button class=\"btn\" data-act=\"restart\" ${busy?\"disabled\":\"\"}>إعادة تشغيل</button>\n      <button class=\"btn\" data-act=\"sleep\" ${busy?\"disabled\":\"\"}>نوّم</button>\n      <button class=\"btn\" data-act=\"lock\" ${busy?\"disabled\":\"\"}>اقفل الشاشة</button>\n      <button class=\"btn\" data-act=\"off\" ${busy?\"disabled\":\"\"}>طفّي</button>` : `<button class=\"btn primary\" data-act=\"on\">شغّل اللابتوب</button>`}\n    </div>\n    <form class=\"ask\" id=\"askf\"><input id=\"ask\" placeholder=\"اكتب رسالة تطلع على الشاشة\" ${laptopOn&&!busy?\"\":\"disabled\"} aria-label=\"رسالة للابتوب\"><button class=\"btn\" ${laptopOn&&!busy?\"\":\"disabled\"}>أرسل</button></form>`,\n  printer: () => `\n    <span class=\"eyebrow\">الطابعة</span>\n    <h2>طابعة المكتب</h2>\n    <div class=\"state ${busy?\"busy\":laptopOn?\"\":\"off\"}\"><i></i>${busy?\"دا تطبع…\":laptopOn?\"جاهزة\":\"اللابتوب مطفي، شغّله أول\"}</div>\n    <p>أي ملف تحطه بمجلد «للطباعة» على اللابتوب ينطبع وحده.</p>\n    <div class=\"actions\"><button class=\"btn primary\" data-act=\"print\" ${busy||!laptopOn?\"disabled\":\"\"}>اطبع صفحة تجربة</button></div>`,\n  tv: () => `\n    <span class=\"eyebrow\">الشاشة</span>\n    <h2>${hm(kirkukNow())} بتوقيت كركوك</h2>\n    <p>${today()}. نشرة المناقصات للمحافظات الخمس توصل على البوت كل صبح.</p>`,\n  logo: () => `\n    <span class=\"eyebrow\">الشركة</span>\n    <h2>شركة ${NAME} ${SUB}</h2>\n    <dl class=\"facts\"><dt>المدينة</dt><dd>كركوك</dd><dt>المدير المفوض</dt><dd>حسين حمود عبد</dd><dt>التصنيف</dt><dd>مقاولات، درجة خامسة</dd></dl>`,\n  projects: () => `\n    <span class=\"eyebrow\">المشاريع</span>\n    <h2>أرشيف الشركة</h2>\n    <p>ملفات المناقصات والمشاريع بمجلد الأرشيف بالدرايف. ينفتح بصفحة جديدة.</p>\n    <div class=\"actions\"><a class=\"btn primary\" href=\"${ARCHIVE}\" target=\"_blank\" rel=\"noopener\">افتح الأرشيف</a></div>`,\n  lights: () => `\n    <span class=\"eyebrow\">الإضاءة</span>\n    <h2>إضاءة السقف</h2>\n    <div class=\"state ${lightsOn?\"\":\"off\"}\"><i></i>${lightsOn?\"شغّالة\":\"مطفية\"}</div>\n    <div class=\"actions\"><button class=\"btn primary\" data-act=\"lights\">${lightsOn?\"طفّي الإضاءة\":\"شغّل الإضاءة\"}</button></div>`\n};\nfunction renderSheet(){ $(\"sheet\").innerHTML = SHEETS[current||\"home\"](); Object.values(HOT).forEach(h=>h.el.classList.toggle(\"on\", h === HOT[current])); }\nfunction open(k){ current = k; renderSheet(); glide(k); }\n\nfunction setScreen(mode, text){ screenState = {mode, text:text||\"\"}; redraw(screenTex); }\nfunction runPrint(label){ busy = true; renderSheet(); setScreen(\"busy\",\"جاري الطباعة…\"); ledM.color.set(0x2c6fae); addLog(label); printAnim = {t0:performance.now()+700, dur:reduced?10:2200}; paper.visible = false; }\nfunction finishPrint(){ busy = false; setScreen(\"done\",\"انطبعت ✓\"); ledM.color.set(0x2fbf71); addLog(\"انطبعت بالمكتب الافتراضي\"); renderSheet(); setTimeout(()=>{ if (!busy && laptopOn) setScreen(\"home\"); }, 2500); }\n\n$(\"sheet\").addEventListener(\"click\", e => {\n  const o = e.target.closest(\"[data-open]\"); if (o) { open(o.dataset.open); return; }\n  const a = e.target.closest(\"[data-act]\"); if (!a || a.disabled) return;\n  const act = a.dataset.act;\n  if (act === \"unpin\") { setPin(\"\"); addLog(\"انفصل هذا الجهاز\"); current = null; renderSheet(); return; }\n  if (act === \"print\") { runPrint(\"اطبع صفحة تجربة\"); send(\"print\", \"اطبع صفحة تجربة\"); }\n  if (act === \"sleep\" || act === \"lock\") { const lbl = act === \"sleep\" ? \"نوّم اللابتوب\" : \"اقفل الشاشة\"; addLog(lbl); send(act, lbl); }\n  if (act === \"lights\") { setLights(!lightsOn); addLog(lightsOn ? \"شغّل الإضاءة\" : \"طفّي الإضاءة\"); renderSheet(); }\n  if (act === \"off\") { busy = true; renderSheet(); setScreen(\"busy\",\"دا يطفي…\"); addLog(\"طفّي اللابتوب\"); send(\"shutdown\", \"طفّي اللابتوب\");\n    setTimeout(()=>{ busy = false; laptopOn = false; setScreen(\"off\"); ledM.color.set(0x333333); renderSheet(); }, reduced?10:1600); }\n  if (act === \"on\") { laptopOn = true; setScreen(\"home\"); ledM.color.set(0x2fbf71); addLog(\"شغّل اللابتوب\"); send(\"wake\", \"شغّل اللابتوب\"); renderSheet(); }\n  if (act === \"restart\") { busy = true; renderSheet(); setScreen(\"busy\",\"إعادة تشغيل…\"); addLog(\"إعادة تشغيل\"); send(\"restart\", \"إعادة تشغيل\");\n    setTimeout(()=>setScreen(\"off\"), reduced?5:1200); setTimeout(()=>{ busy = false; setScreen(\"home\"); renderSheet(); }, reduced?10:2600); }\n});\n$(\"sheet\").addEventListener(\"submit\", e => {\n  e.preventDefault();\n  if (e.target.id === \"pinf\") { const v = $(\"pin\").value.trim(); if (!v) return; setPin(v); addLog(\"انحفظ الرمز\"); current = afterPin && afterPin !== \"pin\" ? afterPin : null; afterPin = null; renderSheet(); checkReal(); return; }\n  if (e.target.id !== \"askf\") return;\n  const v = $(\"ask\").value.trim(); if (!v) return;\n  send(\"text\", v.slice(0,300));\n  busy = true; renderSheet(); setScreen(\"busy\",\"دا يرسل…\"); addLog(esc(v));\n  setTimeout(()=>{ busy = false; setScreen(\"done\",\"وصلت الرسالة ✓\"); renderSheet(); setTimeout(()=>{ if (!busy && laptopOn) setScreen(\"home\"); }, 2500); }, reduced?10:1500);\n});\n\n// ---------- loop ----------\nfunction resize(){ const w = stage.clientWidth, h = stage.clientHeight; if (!w||!h) return; renderer.setSize(w,h,false); camera.aspect = w/h; camera.updateProjectionMatrix(); }\nnew ResizeObserver(resize).observe(stage); resize();\nconst v3 = new THREE.Vector3();\nlet lastSec = -1, lastMin = -1;\nfunction tick(now){\n  if (tween) { const k = Math.min(1,(now-tween.t0)/tween.dur), e = k<.5?2*k*k:1-Math.pow(-2*k+2,2)/2;\n    camera.position.lerpVectors(tween.fp,tween.tp,e); controls.target.lerpVectors(tween.ft,tween.tt,e); if (k>=1) tween = null; }\n  if (printAnim) { const k = (now-printAnim.t0)/printAnim.dur;\n    if (k >= 0) { paper.visible = true; const e = Math.min(1,k); paper.position.set(0,.08,.03+.27*e); paper.rotation.x = -.05*e; }\n    if (k >= 1) { printAnim = null; finishPrint(); } }\n  if (screenState.mode === \"busy\") redraw(screenTex);\n  const t = kirkukNow();\n  if (t.s !== lastSec) { lastSec = t.s; $(\"hdr-clock\").textContent = \"كركوك \" + hm(t);\n    if (t.m !== lastMin) { lastMin = t.m; redraw(tvTex); if (screenState.mode === \"home\") redraw(screenTex); } }\n  controls.update();\n  renderer.render(scene,camera);\n  const r = canvas.getBoundingClientRect();\n  if (!walking) Object.values(HOT).forEach(h=>{ v3.copy(h.at).project(camera); const vis = v3.z < 1 && Math.abs(v3.x) < 1.02 && Math.abs(v3.y) < 1.02;\n    h.el.hidden = !vis; if (vis) h.el.style.transform = `translate(${(v3.x*.5+.5)*r.width}px,${(-v3.y*.5+.5)*r.height}px) translate(-50%,-50%)`; });\n  requestAnimationFrame(tick);\n}\nfontsReady.then(()=>{ redraw(screenTex); redraw(tvTex); });\nrenderMode(); renderSheet(); renderLog(); checkReal(); setInterval(checkReal, 30000);\nrequestAnimationFrame(tick);\n})();\n<\/script>\n</body>\n</html>\n";

const OFFICE_CMDS = {
  print: '🖨️ اطبع صفحة تجربة',
  shutdown: '⏻ طفّي اللابتوب',
  restart: '🔄 إعادة تشغيل اللابتوب',
  wake: '💡 شغّل اللابتوب',
  sleep: '🌙 نوّم اللابتوب',
  lock: '🔒 اقفل الشاشة',
  text: '✍️ أمر مكتوب'
};

// أوامر يكدر البوت يدزها للابتوب
const PUSH_CMDS = ['print', 'shutdown', 'restart', 'sleep', 'lock', 'text', 'printfile', 'tender', 'docs', 'status'];
const FILE_CMDS = ['printfile', 'tender'];
const PC_OPS = ['roots', 'ls', 'find', 'get', 'put', 'mkdir', 'copy', 'pdf', 'print', 'tender', 'check', 'docs',
  'status', 'printers', 'zip', 'log', 'office'];
// الأوامر الحساسة: وصفها يطلع لصاحب البوت قبل الموافقة
const APPROVE_OPS = {
  install: 'تنصيب برنامج من القائمة المسموحة',
  default_printer: 'تغيير الطابعة الافتراضية',
  clear_queue: 'إلغاء أوراق عالقة بطابور الطباعة',
  close_word: 'سد Word (إذا علگ) — أي ملف مو محفوظ يروح',
  screenshot: 'صورة لشاشة اللابتوب',
  wake_time: 'تغيير وقت تصحية اللابتوب اليومي',
  open_url: 'فتح رابط بالمتصفح على اللابتوب',
  update: 'تحديث برنامج المكتب (حزمة موقّعة برمز التحديث، والقديمة تنحفظ)'
};
const APPROVAL_TTL = 3600;
const DAY = 24 * 3600;
const FILE_TTL = 3 * 24 * 3600; // ملف الطباعة ينمسح من KV وحده بعد 3 أيام إذا ما انسحب

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === '/office' || url.pathname === '/office/') {
      return new Response(OFFICE_HTML, {
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' }
      });
    }
    if (url.pathname === '/office/cmd') return officeCommand(request, env);
    if (url.pathname === '/office/poll') return officePoll(request, env, url);
    if (url.pathname === '/office/done') return officeDone(request, env);
    if (url.pathname === '/office/status') return officeStatus(request, env);
    if (url.pathname === '/office/push') return officePush(request, env);
    if (url.pathname === '/office/file') return officeFile(request, env, url);
    if (url.pathname.startsWith('/pc/')) return pcRoute(request, env, url);
    if (request.method !== 'POST') {
      return new Response('Aqsa bot relay is running', { status: 200 });
    }
    // تلغرام يرسل الرمز السري بهذا الهيدر (ينضبط بـ setWebhook)، فنرفض أي طلب ثاني
    if (request.headers.get('X-Telegram-Bot-Api-Secret-Token') !== env.TG_SECRET) {
      return new Response('forbidden', { status: 403 });
    }
    const body = await request.text();
    // ضغطة زر «اطبع» تحت رسالة اللابتوب: نعالجها هنا، ما تروح لـ Apps Script
    if (body.indexOf('"pcpr:') >= 0) {
      const handled = await printButton(env, body);
      if (handled) return new Response('ok', { status: 200 });
    }
    // موافقة صاحب البوت على أمر حساس
    if (body.indexOf('"pcok:') >= 0 || body.indexOf('"pcno:') >= 0) {
      const handled = await approvalButton(env, body);
      if (handled) return new Response('ok', { status: 200 });
    }
    const target = env.GAS_URL + (env.GAS_URL.includes('?') ? '&' : '?') + 'tg=' + encodeURIComponent(env.TG_SECRET);
    // Apps Script ينفّذ doPost قبل ما يرد بالتحويل، فما نحتاج نتبع التحويل
    ctx.waitUntil(fetch(target, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: body,
      redirect: 'manual'
    }));
    return new Response('ok', { status: 200 });
  },

  // Cron Trigger (Settings → Triggers → Cron: */5 * * * *): ينبّه صاحب البوت إذا اللابتوب انقطع
  async scheduled(event, env, ctx) {
    ctx.waitUntil(checkLaptop(env));
  }
};

const OFFLINE_AFTER = 10 * 60 * 1000; // النبضة كل 3 دقايق، فـ 10 دقايق بدون نبضة = انقطع

/** اللابتوب سكت أكثر من 10 دقايق: رسالة وحدة بس (والرجوع ينبّه بـ officePoll). */
async function checkLaptop(env) {
  if (!env.OFFICE_KV) return;
  const seen = Number((await env.OFFICE_KV.get('seen')) || 0);
  if (!seen || Date.now() - seen < OFFLINE_AFTER) return;
  if (await env.OFFICE_KV.get('offline')) return;
  await env.OFFICE_KV.put('offline', String(seen));
  const when = new Date(seen).toLocaleString('ar-IQ', { timeZone: 'Asia/Baghdad', hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'numeric' });
  await tellOwner(env, '🔴 اللابتوب انقطع (آخر اتصال ' + when + ').\nيا مطفي، يا نايم، يا الإنترنت مقطوع، يا الشاحن مفصول.\nالأوامر تنتظر وتتنفذ أول ما يرجع.');
}

async function officeCommand(request, env) {
  if (request.method !== 'POST') return new Response('method', { status: 405 });
  if (!env.OFFICE_PIN || !env.TG_TOKEN || !env.OWNER_ID) return new Response('office not configured', { status: 503 });
  let data;
  try { data = await request.json(); } catch (e) { return new Response('bad json', { status: 400 }); }
  if (!data || typeof data.pin !== 'string' || data.pin !== env.OFFICE_PIN) {
    return new Response('forbidden', { status: 403 });
  }
  const title = OFFICE_CMDS[data.cmd];
  if (!title) return new Response('unknown command', { status: 400 });
  const extra = typeof data.text === 'string' && data.cmd === 'text' ? '\n' + data.text.slice(0, 300) : '';
  const time = new Date().toLocaleTimeString('en-GB', { timeZone: 'Asia/Baghdad', hour: '2-digit', minute: '2-digit' });
  // الأمر يروح لطابور اللابتوب (إذا KV مربوط) ورسالة تلغرام بنفس الوقت
  if (env.OFFICE_KV && data.cmd !== 'wake') {
    await enqueue(env, { cmd: data.cmd, text: data.cmd === 'text' ? String(data.text || '').slice(0, 300) : '' });
  }
  const ok = await tellOwner(env, '🖥️ المكتب الافتراضي\n' + title + extra + '\n🕒 ' + time);
  return new Response(ok ? 'ok' : 'telegram error', { status: ok ? 200 : 502 });
}

function pinOk(request, env) {
  return !!env.OFFICE_PIN && request.headers.get('X-Office-Pin') === env.OFFICE_PIN;
}

function botOk(request, env) {
  return !!env.TG_SECRET && request.headers.get('X-Bot-Secret') === env.TG_SECRET;
}

async function enqueue(env, cmd) {
  const q = JSON.parse((await env.OFFICE_KV.get('queue')) || '[]');
  cmd.id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  q.push(cmd);
  await env.OFFICE_KV.put('queue', JSON.stringify(q.slice(-20)));
  return cmd.id;
}

async function tg(env, method, payload) {
  const res = await fetch('https://api.telegram.org/bot' + env.TG_TOKEN + '/' + method, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  return res.ok;
}

function tellChat(env, chatId, text, markup) {
  // رسالة تلغرام حدها 4096 حرف
  const payload = { chat_id: chatId, text: String(text).slice(0, 4000) };
  if (markup) payload.reply_markup = markup;
  return tg(env, 'sendMessage', payload);
}

function tellOwner(env, text, markup) {
  return tellChat(env, env.OWNER_ID, text, markup);
}

/** ضغطة «🖨️ اطبع»: صاحب البوت أو اللي وصلته الرسالة. */
async function printButton(env, body) {
  let u;
  try { u = JSON.parse(body); } catch (e) { return false; }
  const cb = u.callback_query;
  if (!cb || typeof cb.data !== 'string' || cb.data.indexOf('pcpr:') !== 0) return false;
  const rec = env.OFFICE_KV ? JSON.parse((await env.OFFICE_KV.get('pp:' + cb.data.slice(5))) || 'null') : null;
  const who = String(cb.from && cb.from.id);
  if (!rec || (who !== String(env.OWNER_ID) && rec.chats.indexOf(who) < 0)) {
    await tg(env, 'answerCallbackQuery', { callback_query_id: cb.id, text: 'الزر انتهى أو مو إلك' });
    return true;
  }
  await enqueue(env, { cmd: 'printpath', path: rec.path, chat: who });
  await tg(env, 'answerCallbackQuery', { callback_query_id: cb.id, text: '🖨️ انرسل للطابعة' });
  return true;
}

/** ✅ أو ❌ على أمر حساس. صاحب البوت بس. */
async function approvalButton(env, body) {
  let u;
  try { u = JSON.parse(body); } catch (e) { return false; }
  const cb = u.callback_query;
  if (!cb || typeof cb.data !== 'string' || !/^pc(ok|no):p[a-z0-9]+$/.test(cb.data)) return false;
  const ok = cb.data.indexOf('pcok:') === 0;
  const id = cb.data.slice(5);
  if (String(cb.from && cb.from.id) !== String(env.OWNER_ID)) {
    await tg(env, 'answerCallbackQuery', { callback_query_id: cb.id, text: 'الموافقة لصاحب البوت بس' });
    return true;
  }
  const raw = env.OFFICE_KV ? await env.OFFICE_KV.get('ap:' + id) : null;
  const msg = cb.message || {};
  if (!raw) {
    await tg(env, 'answerCallbackQuery', { callback_query_id: cb.id, text: 'الطلب انتهى أو انعالج' });
    return true;
  }
  // نشيل المعلّق حتى ما يتنفذ مرتين
  await env.OFFICE_KV.put('ap:' + id, '', { expirationTtl: 60 });
  if (ok) {
    const q = JSON.parse((await env.OFFICE_KV.get('queue')) || '[]');
    q.push(JSON.parse(raw));
    await env.OFFICE_KV.put('queue', JSON.stringify(q.slice(-20)));
  } else {
    await env.OFFICE_KV.put('pr:' + id, JSON.stringify({ id, ok: false, error: 'صاحب البوت رفض الأمر' }), { expirationTtl: DAY });
  }
  await tg(env, 'answerCallbackQuery', { callback_query_id: cb.id, text: ok ? '✅ انرسل للابتوب' : '❌ انرفض' });
  if (msg.chat && msg.message_id) {
    await tg(env, 'editMessageText', { chat_id: msg.chat.id, message_id: msg.message_id,
      text: String(msg.text || '').slice(0, 3500) + (ok ? '\n\n✅ وافقت' : '\n\n❌ رفضت') });
  }
  return true;
}

/** أمر من البوت للابتوب. الملف (b64) ينحفظ بـ KV والابتوب يسحبه بـ /office/file. */
async function officePush(request, env) {
  if (request.method !== 'POST' || !botOk(request, env)) return new Response('forbidden', { status: 403 });
  if (!env.OFFICE_KV) return json({ ok: false, error: 'OFFICE_KV not bound' }, 503);
  let data;
  try { data = await request.json(); } catch (e) { return json({ ok: false, error: 'bad json' }, 400); }
  if (!data || PUSH_CMDS.indexOf(data.cmd) < 0) return json({ ok: false, error: 'unknown command' }, 400);
  const cmd = { cmd: data.cmd, text: String(data.text || '').slice(0, 300), chat: String(data.chat || '') };
  if (FILE_CMDS.indexOf(data.cmd) >= 0) {
    if (typeof data.b64 !== 'string' || !data.b64) return json({ ok: false, error: 'no file' }, 400);
    const bin = atob(data.b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    cmd.file = 'f' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    cmd.name = String(data.name || 'ملف').slice(0, 120);
    await env.OFFICE_KV.put(cmd.file, bytes, { expirationTtl: FILE_TTL });
  }
  await enqueue(env, cmd);
  const seen = Number((await env.OFFICE_KV.get('seen')) || 0);
  return json({ ok: true, seen, now: Date.now() });
}

async function officeFile(request, env, url) {
  if (!pinOk(request, env)) return new Response('forbidden', { status: 403 });
  const key = url.searchParams.get('id') || '';
  if (!/^f[a-z0-9]+$/.test(key) || !env.OFFICE_KV) return new Response('bad id', { status: 400 });
  const bytes = await env.OFFICE_KV.get(key, { type: 'arrayBuffer' });
  if (!bytes) return new Response('gone', { status: 404 });
  // ما نمسحه هنا: إذا انقطع التنزيل اللابتوب يعيد. ينمسح وحده بعد FILE_TTL
  return new Response(bytes, { headers: { 'Content-Type': 'application/octet-stream' } });
}

const json = (obj, status) => new Response(JSON.stringify(obj), { status: status || 200, headers: { 'Content-Type': 'application/json; charset=utf-8' } });

async function officePoll(request, env, url) {
  if (!pinOk(request, env)) return new Response('forbidden', { status: 403 });
  if (!env.OFFICE_KV) return new Response('OFFICE_KV not bound', { status: 503 });
  // الكتابة بـ KV محدودة (1000 باليوم ببلاش)، فنكتب بس إذا اكو أوامر أو نبضة (كل 3 دقايق)
  const raw = await env.OFFICE_KV.get('queue');
  const cmds = JSON.parse(raw || '[]');
  if (cmds.length) await env.OFFICE_KV.put('queue', '[]');
  if (url.searchParams.get('beat') === '1') {
    await env.OFFICE_KV.put('seen', String(Date.now()));
    // كان منقطع ورجع: نبلّغ مرة وحدة (كتابة KV بس وقت التغيير)
    const off = await env.OFFICE_KV.get('offline');
    if (off) {
      await env.OFFICE_KV.delete('offline');
      const mins = Math.round((Date.now() - Number(off)) / 60000);
      await tellOwner(env, '🟢 اللابتوب رجع متصل بعد انقطاع ' + mins + ' دقيقة.');
    }
  }
  return json({ cmds });
}

async function officeDone(request, env) {
  if (request.method !== 'POST' || !pinOk(request, env)) return new Response('forbidden', { status: 403 });
  let data;
  try { data = await request.json(); } catch (e) { return new Response('bad json', { status: 400 }); }
  const text = String((data && data.text) || '').slice(0, 500);
  if (!text) return new Response('empty', { status: 400 });
  // الأمر اللي جا من البوت ترجع نتيجته لنفس الشخص، ونسخة لصاحب البوت
  const chat = String((data && data.chat) || '');
  const toChat = /^-?\d+$/.test(chat) && chat !== String(env.OWNER_ID);
  let markup = null;
  if (data && typeof data.print === 'string' && data.print && env.OFFICE_KV) {
    const tk = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const chats = [String(env.OWNER_ID)].concat(toChat ? [chat] : []);
    await env.OFFICE_KV.put('pp:' + tk, JSON.stringify({ path: data.print.slice(0, 500), chats }), { expirationTtl: 14 * DAY });
    markup = { inline_keyboard: [[{ text: '🖨️ اطبع الحزمة', callback_data: 'pcpr:' + tk }]] };
  }
  if (toChat) await tellChat(env, chat, '💻 ' + text, markup);
  const ok = await tellOwner(env, '💻 اللابتوب\n' + text, markup);
  return new Response(ok ? 'ok' : 'telegram error', { status: ok ? 200 : 502 });
}

async function officeStatus(request, env) {
  if (!pinOk(request, env) && !botOk(request, env)) return new Response('forbidden', { status: 403 });
  const seen = env.OFFICE_KV ? Number((await env.OFFICE_KV.get('seen')) || 0) : 0;
  return json({ seen, now: Date.now(), kv: !!env.OFFICE_KV });
}

// ---------------------------------------------------------------- إيد Claude

function pcOk(request, env) {
  return !!env.PC_KEY && request.headers.get('X-PC-Key') === env.PC_KEY;
}

async function pcRoute(request, env, url) {
  if (!env.OFFICE_KV) return json({ ok: false, error: 'OFFICE_KV not bound' }, 503);
  const id = url.searchParams.get('id') || '';
  const path = url.pathname;
  if (path === '/pc/cmd' && request.method === 'POST') {
    if (!pcOk(request, env)) return new Response('forbidden', { status: 403 });
    let data;
    try { data = await request.json(); } catch (e) { return json({ ok: false, error: 'bad json' }, 400); }
    if (!data || (PC_OPS.indexOf(data.op) < 0 && !APPROVE_OPS[data.op])) return json({ ok: false, error: 'unknown op' }, 400);
    const cmd = { cmd: 'pc', op: data.op };
    const args = data.args || {};
    const raw = JSON.stringify(args);
    cmd.id = 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    if (APPROVE_OPS[data.op]) {
      if (raw.length > 2000) return json({ ok: false, error: 'args too long' }, 400);
      cmd.args = args;
      await env.OFFICE_KV.put('ap:' + cmd.id, JSON.stringify(cmd), { expirationTtl: APPROVAL_TTL });
      const lines = Object.keys(args).map(k => '• ' + k + ': ' + String(args[k]).slice(0, 300));
      await tellOwner(env, '🟡 Claude يطلب أمر على اللابتوب:\n' + APPROVE_OPS[data.op] + ' (' + data.op + ')' +
        (lines.length ? '\n' + lines.join('\n') : '') + '\n\nما يتنفذ إلا توافق (خلال ساعة).',
        { inline_keyboard: [[{ text: '✅ نفّذ', callback_data: 'pcok:' + cmd.id }, { text: '❌ ارفض', callback_data: 'pcno:' + cmd.id }]] });
      return json({ ok: true, id: cmd.id, awaiting_approval: true, now: Date.now(),
        seen: Number((await env.OFFICE_KV.get('seen')) || 0) });
    }
    // الملفات الكبيرة ما تنحط بالطابور: تنحفظ لحالها واللابتوب يسحبها
    if (raw.length > 20000) {
      await env.OFFICE_KV.put('pa:' + cmd.id, raw, { expirationTtl: DAY });
      cmd.argsRef = true;
    } else {
      cmd.args = args;
    }
    const q = JSON.parse((await env.OFFICE_KV.get('queue')) || '[]');
    q.push(cmd);
    await env.OFFICE_KV.put('queue', JSON.stringify(q.slice(-20)));
    const seen = Number((await env.OFFICE_KV.get('seen')) || 0);
    return json({ ok: true, id: cmd.id, seen, now: Date.now() });
  }
  if (path === '/pc/result' && request.method === 'GET') {
    if (!pcOk(request, env)) return new Response('forbidden', { status: 403 });
    const r = await env.OFFICE_KV.get('pr:' + id);
    if (!r) return json({ ok: true, pending: true });
    return new Response(r, { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
  }
  if (path === '/pc/result' && request.method === 'POST') {
    if (!pinOk(request, env)) return new Response('forbidden', { status: 403 });
    const body = await request.text();
    let data;
    try { data = JSON.parse(body); } catch (e) { return json({ ok: false, error: 'bad json' }, 400); }
    if (!/^p[a-z0-9]+$/.test(String(data.id || ''))) return json({ ok: false, error: 'bad id' }, 400);
    await env.OFFICE_KV.put('pr:' + data.id, body, { expirationTtl: DAY });
    return json({ ok: true });
  }
  if (path === '/pc/args') {
    if (!pinOk(request, env)) return new Response('forbidden', { status: 403 });
    const r = await env.OFFICE_KV.get('pa:' + id);
    if (!r) return new Response('gone', { status: 404 });
    return new Response(r, { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
  }
  return new Response('not found', { status: 404 });
}
