/**
 * مكتب أقصى الفرات 3D داخل تطبيق «أقصى ون».
 * الغرفة منسوخة كما هي من office.html (function build3D) بنفس القياسات والأثاث والإضاءة؛
 * الفرق: كل جهاز يفتح قسم حقيقي من التطبيق داخل شاشته (app.attach)، مو صفحة ثانية.
 * office.html يبقى على /office كاحتياط لحد ما ينتهي الانتقال. أي تعديل بالغرفة لازم ينسوى بالثنين لحد ذاك.
 *
 * window.AqsaOffice3D(env) — env: {$, S, esc, toast, kirkukNow, hm, today, daysLeft, NAME, ARCHIVE, ARCHIVE_IN, reduced, fontsReady, app}
 *   app.attach(view, slot) → عنصر القسم بعد ما ينتقل لشاشة الجهاز
 *   app.detach(el)         → يرجّعه لمكانه بالتطبيق
 *   app.allowed(view)      → صلاحية الدور (الوسيط هو اللي يتأكد فعلياً)
 *   app.onView(view)       → التطبيق يعرف شنو مفتوح (للرسم والتحديث)
 */
window.AqsaOffice3D = function(env){
"use strict";
const {$, S, esc, toast, kirkukNow, hm, today, daysLeft, NAME, SUB, ARCHIVE, ARCHIVE_IN, reduced, fontsReady, app} = env;
function build3D(){
// ---------- renderer ----------
const canvas = $("c"), stage = $("stage");
const touch = matchMedia("(pointer: coarse)").matches;
const renderer = new THREE.WebGLRenderer({canvas, antialias:true, powerPreference:"high-performance"});
renderer.setPixelRatio(Math.min(window.devicePixelRatio||1, touch ? 1.5 : 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.shadowMap.autoUpdate = false; // الأثاث ثابت: الظلال تنحسب مرة وحدة
renderer.outputEncoding = THREE.sRGBEncoding;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
const EXPOSURE = 0.9;
renderer.toneMappingExposure = EXPOSURE;
const scene = new THREE.Scene();
const BG_DAY = 0xe3e0da, BG_NIGHT = 0x111214;
scene.background = new THREE.Color(BG_DAY);
if (THREE.RoomEnvironment) { const pm = new THREE.PMREMGenerator(renderer); scene.environment = pm.fromScene(new THREE.RoomEnvironment(), 0.04).texture; pm.dispose(); }
const camera = new THREE.PerspectiveCamera(46, 1, 0.05, 90);
const controls = new THREE.OrbitControls(camera, canvas);
Object.assign(controls, {enableDamping:true, dampingFactor:.09, enablePan:false});
let dirty = true;
controls.addEventListener("change", () => { dirty = true; });

// ---------- helpers ----------
const rnd = (i => () => { i = (i*16807) % 2147483647; return i/2147483647; })(11);
const V = (x,y,z) => new THREE.Vector3(x,y,z);
function mat(color, o){ return new THREE.MeshStandardMaterial(Object.assign({color, roughness:.8, metalness:0}, o||{})); }
function phys(color, o){ return new THREE.MeshPhysicalMaterial(Object.assign({color, roughness:.3, metalness:0}, o||{})); }
const gcache = {};
function rgeo(w,h,d,r){
  r = Math.min(r||0, Math.min(w,h,d)/2 - 1e-4);
  if (!(r > .002) || !THREE.RoundedBoxGeometry) return new THREE.BoxGeometry(w,h,d);
  const k = [w,h,d,r].map(v => v.toFixed(3)).join("|");
  return gcache[k] || (gcache[k] = new THREE.RoundedBoxGeometry(w,h,d,3,r));
}
function box(w,h,d,m,x,y,z,parent,r){ const b = new THREE.Mesh(rgeo(w,h,d,r), m); b.position.set(x,y,z); b.castShadow = b.receiveShadow = true; (parent||scene).add(b); return b; }
function cyl(rt,rb,h,m,x,y,z,parent,seg){ const c = new THREE.Mesh(new THREE.CylinderGeometry(rt,rb,h,seg||24), m); c.position.set(x,y,z); c.castShadow = c.receiveShadow = true; (parent||scene).add(c); return c; }
function sph(r,m,x,y,z,parent,seg){ const s = new THREE.Mesh(new THREE.SphereGeometry(r,seg||16,Math.max(8,(seg||16)*.66|0)), m); s.position.set(x,y,z); s.castShadow = true; (parent||scene).add(s); return s; }
function plane(w,h,m,x,y,z,parent){ const p = new THREE.Mesh(new THREE.PlaneGeometry(w,h), m); p.position.set(x,y,z); p.receiveShadow = true; (parent||scene).add(p); return p; }
function grp(x,y,z,ry,parent){ const g = new THREE.Group(); g.position.set(x,y,z); g.rotation.y = ry||0; (parent||scene).add(g); return g; }
function canvasTex(w,h,draw){ const cv = document.createElement("canvas"); cv.width = w; cv.height = h; const t = new THREE.CanvasTexture(cv); t.encoding = THREE.sRGBEncoding; t.anisotropy = 8; t.userData = {cv, ctx:cv.getContext("2d"), draw}; if (draw) { draw(t.userData.ctx, w, h); t.needsUpdate = true; } return t; }
function redraw(t){ const u = t.userData; u.ctx.setTransform(1,0,0,1,0,0); u.ctx.clearRect(0,0,u.cv.width,u.cv.height); u.draw(u.ctx, u.cv.width, u.cv.height); t.needsUpdate = true; dirty = true; }
const noPick = o => { o.raycast = () => {}; o.castShadow = false; return o; };
const later = t => fontsReady.then(() => redraw(t));

// ظل ناعم تحت الأثاث (يعطي ثقل للقطع بدون ما يثقّل الجهاز)
const blobTex = canvasTex(128,128,(c,w,h)=>{ const g = c.createRadialGradient(w/2,h/2,0,w/2,h/2,w/2); g.addColorStop(0,"rgba(0,0,0,1)"); g.addColorStop(.5,"rgba(0,0,0,.6)"); g.addColorStop(1,"rgba(0,0,0,0)"); c.fillStyle = g; c.fillRect(0,0,w,h); });
const blobGeo = new THREE.PlaneGeometry(1,1); const blobMats = {};
function blob(w,d,x,z,a,parent,y){ const k = (a||.35).toFixed(2); const m = blobMats[k] || (blobMats[k] = new THREE.MeshBasicMaterial({map:blobTex, color:0x000000, transparent:true, opacity:+k, depthWrite:false})); const b = noPick(new THREE.Mesh(blobGeo, m)); b.rotation.x = -Math.PI/2; b.scale.set(w,d,1); b.position.set(x, y||.004, z); b.renderOrder = 1; (parent||scene).add(b); return b; }
// توهج الإضاءة (بدون أضواء حقيقية زايدة)
const glowDot = canvasTex(128,128,(c,w,h)=>{ const g = c.createRadialGradient(w/2,h/2,0,w/2,h/2,w/2); g.addColorStop(0,"rgba(255,255,255,1)"); g.addColorStop(.18,"rgba(255,255,255,.45)"); g.addColorStop(1,"rgba(255,255,255,0)"); c.fillStyle = g; c.fillRect(0,0,w,h); });
const glowBar = canvasTex(256,64,(c,w,h)=>{ const g = c.createLinearGradient(0,0,0,h); g.addColorStop(0,"rgba(255,255,255,0)"); g.addColorStop(.5,"rgba(255,255,255,.95)"); g.addColorStop(1,"rgba(255,255,255,0)"); c.fillStyle = g; c.fillRect(0,0,w,h); c.globalCompositeOperation = "destination-in"; const e = c.createLinearGradient(0,0,w,0); e.addColorStop(0,"rgba(0,0,0,0)"); e.addColorStop(.12,"rgba(0,0,0,1)"); e.addColorStop(.88,"rgba(0,0,0,1)"); e.addColorStop(1,"rgba(0,0,0,0)"); c.fillStyle = e; c.fillRect(0,0,w,h); });
function glowMat(tex, color, op){ return new THREE.MeshBasicMaterial({map:tex, color, transparent:true, opacity:op, blending:THREE.AdditiveBlending, depthWrite:false, toneMapped:false}); }

// ---------- the company logo (sun, birds, palm island, river, citadel) ----------
function drawLogo(c, cx, cy, s){
  c.save(); c.translate(cx, cy); c.scale(s, s); c.lineCap = "round"; c.lineJoin = "round";
  const sg = c.createLinearGradient(0,-170,0,20); sg.addColorStop(0,"#df3f2a"); sg.addColorStop(.45,"#f48a2c"); sg.addColorStop(.8,"#ffd06a"); sg.addColorStop(1,"#fff2cc");
  c.fillStyle = sg; c.beginPath(); c.arc(-15,18,178,Math.PI,0); c.closePath(); c.fill();
  const hg = c.createRadialGradient(-20,10,0,-20,10,135); hg.addColorStop(0,"rgba(255,253,236,1)"); hg.addColorStop(.5,"rgba(255,244,205,.55)"); hg.addColorStop(1,"rgba(255,244,205,0)");
  c.fillStyle = hg; c.beginPath(); c.arc(-15,18,178,Math.PI,0); c.closePath(); c.fill();
  c.strokeStyle = "#5a3a26"; c.lineWidth = 4;
  [[-40,-118],[-4,-128],[34,-116],[70,-126],[106,-110]].forEach(([x,y],i)=>{ const k = i%2 ? 9 : 12; c.beginPath(); c.moveTo(x-k,y+3); c.quadraticCurveTo(x-k/2,y-6,x,y); c.quadraticCurveTo(x+k/2,y-6,x+k,y+3); c.stroke(); });
  c.fillStyle = "#e38c3c"; c.beginPath(); c.moveTo(-345,62); c.quadraticCurveTo(-250,-25,-170,-22); c.quadraticCurveTo(-105,-18,-55,25); c.lineTo(-55,62); c.closePath(); c.fill();
  c.fillStyle = "#f0b25f"; c.beginPath(); c.moveTo(-190,48); c.quadraticCurveTo(-70,-35,40,15); c.lineTo(40,52); c.closePath(); c.fill();
  const hl = c.createLinearGradient(0,0,0,70); hl.addColorStop(0,"#8f3626"); hl.addColorStop(1,"#5c2118");
  c.fillStyle = hl; c.beginPath(); c.moveTo(-30,48); c.quadraticCurveTo(70,0,190,24); c.quadraticCurveTo(300,36,388,58); c.lineTo(-30,66); c.closePath(); c.fill();
  const crenel = (x,y,w,col) => { c.fillStyle = col; const n = Math.max(2, Math.floor(w/16)), mw = w/(2*n-1); for (let i=0;i<n;i++) c.fillRect(x+i*2*mw, y-11, mw, 11.5); };
  const block = (x,y,w,h,col) => { c.fillStyle = col; c.fillRect(x,y,w,h); crenel(x,y,w,col); };
  const L = "#cc753c", D = "#9b4a26";
  block(70,-26,222,56,L); block(58,-50,46,80,D); block(132,-84,66,114,L); c.fillStyle = D; c.fillRect(190,-84,10,114);
  block(234,-60,48,90,D); block(282,-20,22,50,L);
  c.fillStyle = "#6c2f18"; [[146,-62],[168,-62],[146,-32],[168,-32],[250,-36],[78,-26],[96,2],[214,2],[264,2]].forEach(([x,y])=>c.fillRect(x,y,8,14));
  c.fillStyle = "#2f7a36"; c.beginPath(); c.moveTo(-385,98); c.quadraticCurveTo(-330,48,-270,52); c.quadraticCurveTo(-210,50,-178,82); c.lineTo(-178,104); c.lineTo(-385,112); c.closePath(); c.fill();
  c.fillStyle = "#1f5a28"; for (const [x,y,r] of [[-352,76,22],[-318,64,26],[-282,60,24],[-246,66,22],[-212,76,18]]) { c.beginPath(); c.arc(x,y,r,Math.PI,0); c.fill(); }
  const palm = (bx,by,s2) => {
    c.strokeStyle = "#2b2b29"; c.lineWidth = 11*s2; c.beginPath(); c.moveTo(bx,by); c.quadraticCurveTo(bx+6*s2,by-62*s2,bx-12*s2,by-132*s2); c.stroke();
    const cx2 = bx-12*s2, cy2 = by-134*s2; c.fillStyle = "#262a28";
    for (const [tx,ty] of [[-82,26],[-74,-6],[-46,-36],[-6,-48],[34,-36],[66,-8],[76,28]]) {
      const mx = tx*.5*s2, my = (ty*.5-20)*s2; c.beginPath(); c.moveTo(cx2,cy2);
      c.quadraticCurveTo(cx2+mx, cy2+my-8*s2, cx2+tx*s2, cy2+ty*s2); c.quadraticCurveTo(cx2+mx, cy2+my+8*s2, cx2, cy2); c.fill();
    }
  };
  palm(-268,64,1); palm(-222,62,.36);
  const rg = c.createLinearGradient(-300,0,380,150); rg.addColorStop(0,"#b5e6f8"); rg.addColorStop(.32,"#3f9ee2"); rg.addColorStop(.72,"#2457c0"); rg.addColorStop(1,"#1a3a93");
  c.fillStyle = rg; c.beginPath(); c.moveTo(-385,150); c.bezierCurveTo(-300,112,-225,72,-150,44); c.bezierCurveTo(-60,28,90,38,388,57);
  c.bezierCurveTo(250,96,60,130,-150,160); c.bezierCurveTo(-260,172,-340,170,-385,150); c.closePath(); c.fill();
  c.strokeStyle = "rgba(255,255,255,.95)"; c.lineWidth = 7; c.beginPath(); c.moveTo(-300,140); c.bezierCurveTo(-220,96,-150,64,-60,54); c.bezierCurveTo(60,46,180,54,330,60); c.stroke();
  c.strokeStyle = "rgba(214,242,255,.85)"; c.lineWidth = 4; c.beginPath(); c.moveTo(-250,156); c.bezierCurveTo(-160,116,-60,94,80,84); c.bezierCurveTo(180,78,260,70,350,62); c.stroke();
  c.strokeStyle = "#d7ae55"; c.lineWidth = 6; c.beginPath(); c.moveTo(-385,153); c.bezierCurveTo(-340,173,-260,175,-150,163); c.bezierCurveTo(60,133,250,98,390,57); c.stroke();
  c.restore();
}
function goldText(c, text, x, y, size, weight){
  c.save(); c.font = `${weight||700} ${size}px "Readex Pro", Tahoma, sans-serif`; c.direction = "rtl"; c.textAlign = "center";
  c.fillStyle = "rgba(78,50,12,.45)"; for (let k=4;k>0;k--) c.fillText(text, x+k*.5, y+k*.8);
  const g = c.createLinearGradient(0,y-size*.95,0,y+size*.2); g.addColorStop(0,"#fbe6a2"); g.addColorStop(.42,"#d8a748"); g.addColorStop(.6,"#ad7724"); g.addColorStop(1,"#f0ce7e");
  c.fillStyle = g; c.fillText(text, x, y); c.restore();
}
function veins(c, w, h, count, goldShare, alpha){
  for (let i=0;i<count;i++){
    let x = rnd()*w*1.2 - w*.1, y = -30; const pts = [[x,y]], drift = (rnd()-.5)*.9;
    while (y < h+30) { x += (rnd()-.5)*w*.16 + drift*w*.06; y += h*(.04+rnd()*.06); pts.push([x,y]); }
    const gold = rnd() < goldShare;
    c.strokeStyle = gold ? `rgba(198,150,60,${.55*alpha})` : `rgba(118,122,130,${.34*alpha})`;
    c.lineWidth = gold ? 1+rnd()*2.2 : .7+rnd()*1.8; c.shadowColor = c.strokeStyle; c.shadowBlur = 3;
    c.beginPath(); c.moveTo(pts[0][0], pts[0][1]);
    for (let k=1;k<pts.length-1;k++) c.quadraticCurveTo(pts[k][0], pts[k][1], (pts[k][0]+pts[k+1][0])/2, (pts[k][1]+pts[k+1][1])/2);
    c.stroke();
    const b = pts[1 + (rnd()*(pts.length-3)|0)]; if (b) { c.lineWidth *= .6; c.beginPath(); c.moveTo(b[0],b[1]); c.quadraticCurveTo(b[0]+(rnd()-.5)*w*.3, b[1]+h*.08, b[0]+(rnd()-.5)*w*.4, b[1]+h*.18); c.stroke(); }
  }
  c.shadowBlur = 0;
}

function rrect(c,x,y,w,h,r){ c.beginPath(); c.moveTo(x+r,y); c.arcTo(x+w,y,x+w,y+h,r); c.arcTo(x+w,y+h,x,y+h,r); c.arcTo(x,y+h,x,y,r); c.arcTo(x,y,x+w,y,r); c.closePath(); }
// صفحة Google على شاشات اللابتوبات
function drawGoogle(c, x0, y0, w, h){
  c.save(); c.fillStyle = "#ffffff"; c.fillRect(x0,y0,w,h);
  const L = [["G","#4285F4"],["o","#EA4335"],["o","#FBBC05"],["g","#4285F4"],["l","#34A853"],["e","#EA4335"]];
  c.font = `500 ${Math.round(h*.2)}px Arial, Helvetica, sans-serif`; c.direction = "ltr"; c.textAlign = "left";
  const ws = L.map(([t]) => c.measureText(t).width), tw = ws.reduce((a,b) => a+b, 0);
  let x = x0 + w/2 - tw/2; const y = y0 + h*.42;
  L.forEach(([t,col],i) => { c.fillStyle = col; c.fillText(t, x, y); x += ws[i]; });
  const bw = w*.66, bh = h*.12, bx = x0 + (w-bw)/2, by = y + h*.08;
  rrect(c,bx,by,bw,bh,bh/2); c.fillStyle = "#fff"; c.fill(); c.strokeStyle = "#dfe1e5"; c.lineWidth = Math.max(1.5,h*.006); c.stroke();
  c.strokeStyle = "#9aa0a6"; c.lineWidth = Math.max(2,h*.008); c.beginPath(); c.arc(bx+bw-bh*.55, by+bh*.46, bh*.17, 0, Math.PI*2); c.stroke();
  c.beginPath(); c.moveTo(bx+bw-bh*.67, by+bh*.6); c.lineTo(bx+bw-bh*.82, by+bh*.76); c.stroke();
  const btw = w*.2, bth = h*.08, gap = w*.025, bty = by + bh + h*.07;
  c.direction = "rtl"; c.textAlign = "center"; c.font = `500 ${Math.round(h*.034)}px "IBM Plex Sans Arabic", Arial`;
  [["بحث Google", x0+w/2+gap/2], ["ضربة حظ", x0+w/2-gap/2-btw]].forEach(([t,bx2]) => { rrect(c,bx2,bty,btw,bth,4); c.fillStyle = "#f1f3f4"; c.fill(); c.fillStyle = "#3c4043"; c.fillText(t, bx2+btw/2, bty+bth*.66); });
  c.restore();
}

// ---------- materials ----------
const M = {
  wall: mat(0xf1f0ee,{roughness:.93}), cap: mat(0x8e9196,{roughness:.9}), ceil: mat(0xf5f5f4,{roughness:.96}),
  gloss: phys(0xf6f6f4,{roughness:.32, clearcoat:1, clearcoatRoughness:.07}),
  matte: mat(0xf2f2f0,{roughness:.45}),
  charcoal: mat(0x2b2d31,{roughness:.42}), black: mat(0x1a1b1e,{roughness:.38}), blackSoft: mat(0x232428,{roughness:.6}),
  chrome: mat(0xdadde1,{metalness:1, roughness:.16}), steel: mat(0xb9bdc2,{metalness:1, roughness:.32}),
  gold: mat(0xd5a54c,{metalness:1, roughness:.28}),
  leather: phys(0xf4f3ef,{roughness:.46, clearcoat:.4, clearcoatRoughness:.35}),
  feet: mat(0x5c3523,{roughness:.5}), woodPad: mat(0xc9a27a,{roughness:.45}),
  glass: phys(0xc8e8ea,{roughness:.02, transparent:true, opacity:.28, clearcoat:1, depthWrite:false}),
  paper: mat(0xfbfbf9,{roughness:.92}), plastic: mat(0xe8e8e5,{roughness:.5}), dark: mat(0x0d0e10,{roughness:.3})
};

// ---------- room: غرفة طويلة، القسم الخلفي (الإدارة) أضيق من القسم القدامي ----------
const H = 2.9, ZB = -5.6, ZE = 4.7, XB = 2.5, XF = 2.95, ZC0 = -0.65, ZC1 = -0.2, T = .12;
// كل جدار بمجموعة: من تكون الكاميرا وراه (النظرة العامة من فوك) يختفي هو واللي عليه
const SIDES = [];
function side(n, p){ const g = new THREE.Group(); scene.add(g); SIDES.push({g, n, p}); return g; }
const W = {
  back: side(V(0,0,1), V(0,0,ZB)), lb: side(V(1,0,0), V(-XB,0,0)), rb: side(V(-1,0,0), V(XB,0,0)),
  lf: side(V(1,0,0), V(-XF,0,0)), rf: side(V(-1,0,0), V(XF,0,0)), ent: side(V(0,0,-1), V(0,0,ZE)),
  ceil: side(V(0,-1,0), V(0,H,0))
};
const wallMats = [M.wall, M.wall, M.cap, M.wall, M.wall, M.wall];
function wallBox(w,d,x,z,g){ const b = new THREE.Mesh(new THREE.BoxGeometry(w,H,d), wallMats); b.position.set(x,H/2,z); b.receiveShadow = true; g.add(b); return b; }
wallBox(2*XB+2*T, T, 0, ZB-T/2, W.back);
wallBox(T, ZC0-ZB, -XB-T/2, (ZB+ZC0)/2, W.lb); wallBox(T, ZC0-ZB, XB+T/2, (ZB+ZC0)/2, W.rb);
const DZ0 = 2.85, DZ1 = 4.15; // فتحة الباب الزجاجي بالجدار اليسار (بعد الميز الثاني)
wallBox(T, DZ0-ZC1, -XF-T/2, (ZC1+DZ0)/2, W.lf); wallBox(T, ZE+T-DZ1, -XF-T/2, (DZ1+ZE+T)/2, W.lf);
wallBox(T, ZE-ZC1+T, XF+T/2, (ZC1+ZE+T)/2, W.rf);
wallBox(2*XF+2*T, T, 0, ZE+T/2, W.ent);
// الأعمدة (وين يتغير عرض الغرفة) والجسر اللي فوكهن
for (const s of [-1,1]) { const col = new THREE.Mesh(new THREE.BoxGeometry(.6,H,.45), wallMats); col.position.set(s*2.65,H/2,(ZC0+ZC1)/2); col.receiveShadow = true; (s<0?W.lf:W.rf).add(col); }
const ceilPlane = plane(2*XF, ZE-ZB, M.ceil, 0, H, (ZB+ZE)/2, W.ceil); ceilPlane.rotation.x = Math.PI/2;
box(2*XF, .3, .45, M.ceil, 0, H-.15, (ZC0+ZC1)/2, W.ceil).castShadow = false;
box(2*XB, .18, .3, M.ceil, 0, H-.09, ZB+.15, W.ceil).castShadow = false;

// carpet: سجاد بيج رمادي منقّط مثل الصور
const carpetTex = canvasTex(512,512,(c,w,h)=>{ c.fillStyle = "#b7b1a6"; c.fillRect(0,0,w,h);
  for (let i=0;i<70000;i++){ const r = rnd(), v = r < .42 ? 138+rnd()*26 : r < .8 ? 196+rnd()*30 : 104+rnd()*22; c.fillStyle = `rgba(${v|0},${(v-3)|0},${(v-10)|0},.62)`; const s = 1+rnd()*1.7; c.fillRect(rnd()*w, rnd()*h, s, s); } });
carpetTex.wrapS = carpetTex.wrapT = THREE.RepeatWrapping;
function carpet(w,d,x,z){ const t = carpetTex.clone(); t.needsUpdate = true; t.repeat.set(w/1.1, d/1.1); const m = new THREE.MeshStandardMaterial({map:t, roughness:1, bumpMap:t, bumpScale:.004}); const f = plane(w,d,m,x,0,z); f.rotation.x = -Math.PI/2; return f; }
const floorA = carpet(2*XB, ZC0-ZB, 0, (ZB+ZC0)/2);
const floorB = carpet(2*XF, ZE-ZC0, 0, (ZC0+ZE)/2);
// ظل الزوايا على الأرض لاصق بالجدران
const edgeTex = canvasTex(8,64,(c,w,h)=>{ const g = c.createLinearGradient(0,0,0,h); g.addColorStop(0,"rgba(0,0,0,.55)"); g.addColorStop(1,"rgba(0,0,0,0)"); c.fillStyle = g; c.fillRect(0,0,w,h); });
const edgeMat = new THREE.MeshBasicMaterial({map:edgeTex, color:0x000000, transparent:true, opacity:.38, depthWrite:false});
function edge(len, x, z, ry){ const e = noPick(new THREE.Mesh(new THREE.PlaneGeometry(len,.32), edgeMat)); e.rotation.order = "YXZ"; e.rotation.set(-Math.PI/2, ry, 0); e.position.set(x,.005,z); scene.add(e); return e; }
edge(2*XB, 0, ZB+.16, 0); edge(ZC0-ZB, -XB+.16, (ZB+ZC0)/2, Math.PI/2); edge(ZC0-ZB, XB-.16, (ZB+ZC0)/2, -Math.PI/2);
edge(ZE-ZC1, -XF+.16, (ZC1+ZE)/2, Math.PI/2); edge(ZE-ZC1, XF-.16, (ZC1+ZE)/2, -Math.PI/2); edge(2*XF, 0, ZE-.16, Math.PI);

// ---------- ceiling lights: شرائط LED مايلة وسبوتات ثلاثية مثل السقف الحقيقي ----------
const ledOn = new THREE.MeshBasicMaterial({color:0xffffff, toneMapped:false}), ledOff = mat(0xb4b7bb,{roughness:.5});
const leds = [], glows = [];
const barGlow = glowMat(glowBar, 0xe9f2ff, .4), dotGlow = glowMat(glowDot, 0xdfeaff, .45);
function strip(x1,z1,x2,z2){
  const len = Math.hypot(x2-x1, z2-z1), ang = Math.atan2(x2-x1, z2-z1), g = grp((x1+x2)/2, H, (z1+z2)/2, ang, W.ceil);
  const l = noPick(new THREE.Mesh(new THREE.BoxGeometry(.04,.012,len), ledOn)); l.position.y = -.007; g.add(l); leds.push(l);
  const gl = noPick(new THREE.Mesh(new THREE.PlaneGeometry(.42, len+.5), barGlow)); gl.rotation.x = Math.PI/2; gl.position.y = -.004; g.add(gl); glows.push(gl);
  return g;
}
function downlight(x,z){
  const d = noPick(new THREE.Mesh(new THREE.CircleGeometry(.05,24), ledOn)); d.rotation.x = Math.PI/2; d.position.set(x,H-.006,z); W.ceil.add(d); leds.push(d);
  const r = noPick(new THREE.Mesh(new THREE.RingGeometry(.05,.066,24), M.chrome)); r.rotation.x = Math.PI/2; r.position.set(x,H-.005,z); W.ceil.add(r);
  const gl = noPick(new THREE.Mesh(new THREE.PlaneGeometry(.32,.32), dotGlow)); gl.rotation.x = Math.PI/2; gl.position.set(x,H-.004,z); W.ceil.add(gl); glows.push(gl);
}
const ledBackLeft = strip(-2.0,-1.3,-1.2,-3.2); strip(-1.7,-1.2,-.9,-3.1);
strip(2.0,-1.3,1.2,-3.2); strip(1.7,-1.2,.9,-3.1);
strip(1.0,3.95,2.35,1.25); strip(1.3,4.05,2.65,1.35);
strip(-.65,3.15,-1.95,4.5); strip(-.35,3.25,-1.65,4.6);
[[-2.05,-4.1],[-1.7,-4.1],[-1.35,-4.1],[1.35,-4.1],[1.7,-4.1],[2.05,-4.1],[-2.15,1.85],[-1.6,1.85],[-1.05,1.85],[.9,.55],[1.45,.55],[2.0,.55],[1.6,4.25]].forEach(([x,z]) => downlight(x,z));
const ventTex = canvasTex(128,128,(c,w,h)=>{ c.fillStyle = "#e9eaeb"; c.fillRect(0,0,w,h); c.strokeStyle = "#9aa0a6"; c.lineWidth = 3; for (let i=14;i<w-10;i+=10){ c.beginPath(); c.moveTo(i,12); c.lineTo(i,h-12); c.stroke(); } c.strokeStyle = "#c3c7cb"; c.lineWidth = 6; c.strokeRect(4,4,w-8,h-8); });
for (const [x,z] of [[0,-2.5],[.3,3.25]]) { const v = noPick(plane(.42,.42,new THREE.MeshStandardMaterial({map:ventTex, roughness:.8}),x,H-.004,z,W.ceil)); v.rotation.x = Math.PI/2; }

// ---------- feature wall: رخام بالنص ويه الشعار، جوز مايل، ألواح سودة مضلّعة، وإضاءة دافية ----------
const marbleTex = canvasTex(1024,1786,(c,w,h)=>{
  const g = c.createLinearGradient(0,0,w,h); g.addColorStop(0,"#f8f8f7"); g.addColorStop(1,"#ebeced"); c.fillStyle = g; c.fillRect(0,0,w,h);
  veins(c,w,h,16,.4,1);
  const s = w*.66/775, ly = h*.24; drawLogo(c, w/2, ly, s);
  goldText(c, NAME, w/2, ly + 175*s + 125, 146);
  goldText(c, SUB, w/2, ly + 175*s + 205, 58, 600);
});
later(marbleTex);
const marble = box(1.56, 2.72, .05, phys(0xffffff,{map:marbleTex, roughness:.2, clearcoat:1, clearcoatRoughness:.04}), 0, 1.36, ZB+.025, W.back);
marble.castShadow = false;
const haloTex = canvasTex(256,384,(c,w,h)=>{ c.shadowColor = "rgba(255,214,140,1)"; c.shadowBlur = 40; c.fillStyle = "rgba(255,226,170,1)"; c.fillRect(w*.09,h*.06,w*.82,h*.9); });
noPick(plane(1.95, 3.05, glowMat(haloTex, 0xffdfa6, .85), 0, 1.4, ZB+.006, W.back));
const warmLed = new THREE.MeshBasicMaterial({color:0xffe2a8, toneMapped:false});
noPick(box(.012,2.72,.012,warmLed,-.786,1.36,ZB+.03,W.back)); noPick(box(.012,2.72,.012,warmLed,.786,1.36,ZB+.03,W.back)); noPick(box(1.584,.012,.012,warmLed,0,2.722,ZB+.03,W.back));
const walnutTex = canvasTex(512,1024,(c,w,h)=>{ c.fillStyle = "#57311f"; c.fillRect(0,0,w,h); c.save(); c.translate(w/2,h/2); c.rotate(Math.PI/4);
  for (let i=-760;i<760;i+=2.2){ const t = rnd(); c.fillStyle = t<.32 ? "rgba(30,14,6,.38)" : t<.55 ? "rgba(140,86,52,.2)" : t<.82 ? "rgba(84,46,26,.3)" : "rgba(170,112,74,.12)"; c.fillRect(-800, i, 1600, .8+rnd()*2.4); }
  c.restore(); });
const walnutR = walnutTex.clone(); walnutR.wrapS = THREE.RepeatWrapping; walnutR.repeat.x = -1; walnutR.needsUpdate = true;
box(.64, 2.72, .035, phys(0xffffff,{map:walnutTex, roughness:.4, clearcoat:.5, clearcoatRoughness:.3}), -1.10, 1.36, ZB+.0175, W.back).castShadow = false;
box(.64, 2.72, .035, phys(0xffffff,{map:walnutR, roughness:.4, clearcoat:.5, clearcoatRoughness:.3}), 1.10, 1.36, ZB+.0175, W.back).castShadow = false;
const slatTex = canvasTex(64,16,(c,w,h)=>{ const g = c.createLinearGradient(0,0,w,0); g.addColorStop(0,"#0f1114"); g.addColorStop(.25,"#2f343c"); g.addColorStop(.5,"#454b54"); g.addColorStop(.75,"#2b3037"); g.addColorStop(1,"#0f1114"); c.fillStyle = g; c.fillRect(0,0,w,h); });
slatTex.wrapS = THREE.RepeatWrapping; slatTex.repeat.set(15,1);
for (const s of [-1,1]) box(.6, 2.72, .045, mat(0xffffff,{map:slatTex, bumpMap:slatTex, bumpScale:.01, roughness:.5, metalness:.15}), s*1.72, 1.36, ZB+.0225, W.back).castShadow = false;

// ---------- flags ----------
function flagTex(kind){ return canvasTex(512,1024,(c,w,h)=>{
  if (kind === "iraq") {
    // العلم مدلّى من العمود، فالألوان تنزل بالطول
    c.fillStyle = "#ce1126"; c.fillRect(0,0,w/3,h); c.fillStyle = "#ffffff"; c.fillRect(w/3,0,w/3,h); c.fillStyle = "#111"; c.fillRect(2*w/3,0,w/3,h);
    c.save(); c.translate(w/2,h/2); c.rotate(Math.PI/2); c.fillStyle = "#007a3d"; c.direction = "rtl"; c.textAlign = "center"; c.font = '700 150px "Readex Pro", Tahoma'; c.fillText("الله أكبر", 0, 52); c.restore();
  } else {
    c.fillStyle = "#fbfbfa"; c.fillRect(0,0,w,h);
    c.save(); c.translate(w/2,h*.48); c.rotate(Math.PI/2); drawLogo(c,0,-150,.72); goldText(c,NAME,0,150,118); goldText(c,SUB,0,225,50,600); c.restore();
  }
  c.fillStyle = "#d4a640"; c.fillRect(0,h-30,w,30); for (let x=0;x<w;x+=9) c.fillRect(x,h-30,4,30);
}); }
function makeFlag(kind, x, z, side){
  const g = grp(x,0,z,0);
  cyl(.16,.19,.035,M.gold,0,.018,0,g,40); cyl(.013,.013,2.3,M.gold,0,1.17,0,g,12);
  sph(.03,M.gold,0,2.33,0,g); cyl(0,.026,.11,M.gold,0,2.41,0,g,12);
  const cw = .5, chh = 1.38, geo = new THREE.PlaneGeometry(cw, chh, 32, 12), pos = geo.attributes.position;
  for (let i=0;i<pos.count;i++){ const u = (pos.getX(i)+cw/2)/cw, v = (chh/2-pos.getY(i))/chh, uu = side > 0 ? u : 1-u;
    pos.setZ(i, Math.sin(uu*Math.PI*4.6 + v*.6)*.045*(.35+uu*.8)); pos.setY(i, pos.getY(i) - uu*uu*.08); }
  geo.computeVertexNormals();
  const tex = flagTex(kind); later(tex);
  const cloth = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({map:tex, roughness:.78, side:THREE.DoubleSide}));
  cloth.position.set(side*(cw/2+.012), 2.18-chh/2, 0); cloth.castShadow = true; g.add(cloth);
  blob(.5,.5,0,0,.3,g);
}
makeFlag("company", -2.17, -5.2, 1);
makeFlag("iraq", 2.17, -5.2, -1);

// ---------- manager desk ----------
const desk = grp(0,0,-4.45,0);
box(2.0,.05,.9,M.gloss,0,.755,0,desk,.012);
box(1.96,.035,.86,M.charcoal,0,.712,0,desk);
box(1.8,.6,.04,M.gloss,0,.39,.4,desk,.01);
for (const s of [-1,1]) {
  box(.075,.6,.046,M.black,s*.6,.39,.4,desk);
  box(.13,.7,.88,M.gloss,s*.93,.35,0,desk,.02);
  box(.135,.7,.14,M.black,s*.93,.35,.2,desk); box(.135,.7,.14,M.black,s*.93,.35,-.22,desk);
}
box(1.84,.05,.78,M.black,0,.025,0,desk);
blob(2.4,1.3,0,0,.42,desk);
// executive chair
function execChair(x,z,ry){
  const g = grp(x,0,z,ry);
  box(.56,.12,.54,M.leather,0,.5,0,g,.05);
  const back = box(.56,.8,.13,M.leather,0,.97,-.25,g,.06); back.rotation.x = -.1;
  box(.5,.18,.15,M.leather,0,1.42,-.29,g,.07).rotation.x = -.1;
  for (const s of [-1,1]) { box(.08,.06,.42,M.leather,s*.31,.68,-.02,g,.03); cyl(.012,.012,.18,M.chrome,s*.31,.58,.05,g,10); }
  cyl(.03,.03,.36,M.chrome,0,.26,0,g,14);
  for (let i=0;i<5;i++){ const a = i*Math.PI*2/5, l = box(.32,.03,.045,M.chrome,Math.cos(a)*.15,.06,Math.sin(a)*.15,g,.012); l.rotation.y = -a; sph(.028,M.black,Math.cos(a)*.3,.028,Math.sin(a)*.3,g,10); }
  blob(.8,.8,0,0,.35,g);
  return g;
}
execChair(0,-5.1,0);
// ---------- المدير: قاعد بمكتبه بالدشداشة البيضة ----------
const thobe = mat(0xf3f2ee,{roughness:.82}), skin = mat(0xb27c56,{roughness:.62}), hairM = mat(0x191615,{roughness:.75});
const UPV = V(0,1,0);
function limb(p, a, b, r1, r2, m){ const d = new THREE.Vector3().subVectors(b,a), len = d.length(); const c = new THREE.Mesh(new THREE.CylinderGeometry(r2, r1, len, 18), m); c.position.copy(a).addScaledVector(d,.5); c.quaternion.setFromUnitVectors(UPV, d.normalize()); c.castShadow = c.receiveShadow = true; p.add(c); sph(r2*1.02, m, b.x, b.y, b.z, p, 14); return c; }
const boss = grp(0,0,-5.1,0);
box(.36,.17,.36,thobe,0,.65,.02,boss,.07);
for (const s of [-1,1]) {
  limb(boss, V(s*.1,.64,.02), V(s*.11,.6,.43), .085, .075, thobe);
  limb(boss, V(s*.11,.59,.44), V(s*.12,.12,.47), .07, .06, thobe);
  box(.1,.05,.24,mat(0x2a211c,{roughness:.6}),s*.12,.03,.53,boss,.02); box(.085,.03,.17,skin,s*.12,.065,.53,boss,.015);
}
box(.3,.48,.05,thobe,0,.37,.47,boss,.02);
const torso = new THREE.Mesh(new THREE.LatheGeometry([[0,0],[.15,0],[.162,.08],[.172,.22],[.188,.36],[.198,.45],[.17,.51],[.09,.555],[0,.56]].map(([x,y]) => new THREE.Vector2(x,y)), 32), thobe);
torso.scale.set(1.12,1,.74); torso.position.set(0,.66,.02); torso.rotation.x = .14; torso.castShadow = torso.receiveShadow = true; boss.add(torso);
// إيده اليمين على التابلت، واليسار بيها قلم
for (const [sh, el, wr] of [[V(-.21,1.15,.08), V(-.27,.92,.22), V(-.15,.815,.53)], [V(.21,1.15,.08), V(.3,.92,.2), V(.27,.815,.5)]]) {
  sph(.07, thobe, sh.x, sh.y, sh.z, boss, 16);
  limb(boss, sh, el, .064, .056, thobe); limb(boss, el, wr, .054, .046, thobe);
  sph(.042, skin, wr.x, wr.y-.005, wr.z+.05, boss, 14).scale.set(1,.55,1.4);
}
cyl(.006,.006,.14,M.gold,.29,.83,.57,boss,8).rotation.set(Math.PI/2,0,.6);
limb(boss, V(0,1.17,.07), V(0,1.27,.09), .048, .046, skin);
const collar = new THREE.Mesh(new THREE.TorusGeometry(.056,.013,10,24), thobe); collar.position.set(0,1.19,.075); collar.rotation.x = Math.PI/2-.14; boss.add(collar);
const head = grp(0,1.375,.1,0,boss); head.rotation.x = .22;
sph(.1, skin, 0,0,0, head, 28).scale.set(.82,1.1,.96);
const hair = new THREE.Mesh(new THREE.SphereGeometry(.103,28,16,0,Math.PI*2,0,Math.PI*.44), hairM); hair.scale.set(.84,1.1,.98); hair.position.set(0,.006,-.006); hair.rotation.x = -.35; hair.castShadow = true; head.add(hair);
const beard = new THREE.Mesh(new THREE.SphereGeometry(.104,28,14,Math.PI*.5-1.55,3.1,Math.PI*.6,Math.PI*.36), hairM); beard.scale.set(.84,1.1,.99); head.add(beard);
box(.05,.012,.014,hairM,0,-.028,.095,head,.005);
for (const s of [-1,1]) {
  sph(.011, M.dark, s*.031, .014, .089, head, 10);
  box(.036,.008,.01,hairM,s*.032,.036,.09,head).rotation.z = -s*.12;
  sph(.02, skin, s*.083, 0, -.005, head, 12).scale.set(.45,1,.8);
}
sph(.016, skin, 0, -.006, .1, head, 12).scale.set(.75,1.2,1);
blob(.7,.6,0,.25,.25,boss);
// desk items: Dell laptop, tablet, small black printer, acrylic name plate, wire tray, ashtray
const dellTex = canvasTex(640,400,(c,w,h)=>{ drawGoogle(c,0,0,w,h-30); c.fillStyle = "#202a36"; c.fillRect(0,h-30,w,30);
  ["#4cc2ff","#ffd04a","#e7e9ec","#34a853","#ea4335"].forEach((col,i) => { c.fillStyle = col; c.fillRect(w/2-84+i*34, h-22, 18, 14); });
  c.fillStyle = "#fff"; c.font = '500 15px Arial'; c.direction = "ltr"; c.textAlign = "left"; c.fillText(hm(kirkukNow()), 14, h-10); });
later(dellTex);
// ماوس لاسلكي يم اللابتوب (يمين اللي قاعد)
function mouseModel(parent, x, y, z, ry){
  const g = grp(x,y,z,ry||0,parent);
  const shell = sph(.032,M.black,0,0,0,g,16); shell.scale.set(.95,.42,1.5); shell.position.y = .012;
  box(.004,.006,.014,M.steel,0,.026,-.022,g,.002);
  const led = new THREE.Mesh(new THREE.CircleGeometry(.003,8), new THREE.MeshBasicMaterial({color:0x4cc2ff, toneMapped:false})); led.rotation.x = -Math.PI/2; led.position.set(0,.0265,.02); g.add(led);
  return g;
}
function laptopModel(parent, x, y, z, ry, body, scrTex, open, mouseX){
  const g = grp(x,y,z,ry,parent);
  mouseModel(g, mouseX || .27, 0, .12, -.15);
  box(.34,.018,.235,body,0,.009,0,g,.006); box(.29,.002,.1,M.dark,0,.019,-.035,g);
  const hinge = grp(0,.018,-.115,0,g); hinge.rotation.x = -(open||.32);
  box(.34,.22,.01,body,0,.11,0,hinge,.005);
  const scr = new THREE.Mesh(new THREE.PlaneGeometry(.31,.195), new THREE.MeshBasicMaterial({map:scrTex, toneMapped:false})); scr.position.set(0,.112,.0056); hinge.add(scr);
  return g;
}
const dellLaptop = laptopModel(scene, -.62,.78,-4.55, Math.PI+.15, M.black, dellTex, undefined, -.27);
const tabTex = canvasTex(640,400,(c,w,h)=>{ drawGoogle(c,0,0,w,h-30); c.fillStyle = "#1c2430"; c.fillRect(0,h-30,w,30); c.fillStyle = "#fff"; c.font = '500 15px Arial'; c.direction = "ltr"; c.textAlign = "left"; c.fillText(hm(kirkukNow()), 14, h-10); });
later(tabTex);
const tabLaptop = laptopModel(scene, -.1,.78,-4.5, Math.PI-.05, M.blackSoft, tabTex, .45, -.27);
const smallPr = grp(-.82,.78,-4.72,.1); box(.38,.13,.28,M.black,0,.065,0,smallPr,.02); box(.26,.01,.12,M.blackSoft,0,.132,-.04,smallPr);
const plateTex = canvasTex(512,160,(c,w,h)=>{ c.clearRect(0,0,w,h); c.fillStyle = "rgba(255,255,255,.12)"; c.fillRect(0,0,w,h); c.direction = "rtl"; c.textAlign = "center"; c.fillStyle = "#121314";
  c.font = '700 50px "IBM Plex Sans Arabic", Tahoma'; c.fillText("المدير المفوض", w/2, 66); c.font = '600 46px "IBM Plex Sans Arabic", Tahoma'; c.fillText("حسين حمود عبد", w/2, 128); });
later(plateTex);
const plate = grp(.08,.78,-4.08,0);
const acrylic = new THREE.Mesh(new THREE.PlaneGeometry(.34,.11), new THREE.MeshStandardMaterial({map:plateTex, transparent:true, roughness:.1})); acrylic.position.y = .07; acrylic.rotation.x = -.12; plate.add(acrylic);
box(.36,.012,.05,M.gold,0,.006,0,plate); sph(.016,M.glass,-.18,.03,0,plate); sph(.016,M.glass,.18,.03,0,plate);
function wireTray(parent,x,y,z,ry,papers){
  const g = grp(x,y,z,ry,parent);
  for (let i=0;i<2;i++) box(.33,.006,.25,M.black,0,.01+i*.085,0,g);
  for (const sx of [-.165,.165]) for (const sz of [-.12,.12]) cyl(.004,.004,.18,M.black,sx,.09,sz,g,6);
  if (papers) { box(.22,.012,.3,M.paper,0,.022,0,g); box(.22,.008,.3,mat(0xeaf2fb),.01,.105,.01,g); }
  return g;
}
wireTray(scene,.78,.78,-4.55,0,true);
const ash = new THREE.Mesh(new THREE.TorusGeometry(.055,.012,10,24), M.gold); ash.rotation.x = Math.PI/2; ash.position.set(.4,.795,-4.4); scene.add(ash);
box(.05,.012,.16,M.black,.58,.787,-4.25).rotation.y = .3;
box(.07,.008,.14,M.dark,.25,.785,-4.3);
const cal = grp(-.45,.78,-4.25,.2); box(.14,.09,.005,mat(0x2c8a4c),0,.045,.012,cal).rotation.x = .25; box(.14,.09,.005,M.paper,0,.045,-.012,cal).rotation.x = -.25;
// safe on the right of the desk
const safe = grp(1.32,0,-4.62,-.15); box(.42,.46,.4,mat(0xecebe6,{roughness:.4}),0,.23,0,safe,.015); box(.16,.08,.01,M.dark,.06,.34,.201,safe); cyl(.025,.025,.02,M.chrome,-.1,.25,.205,safe).rotation.x = Math.PI/2; blob(.6,.55,0,0,.35,safe);

// ---------- coffee tables ----------
const ct = grp(0,0,-3.52,0);
box(.86,.06,.5,M.gloss,0,.42,0,ct,.02); box(.74,.34,.38,M.gloss,0,.2,0,ct,.03); box(.76,.04,.4,M.charcoal,0,.37,0,ct);
const tissue = grp(.05,.45,0,.2,ct); box(.24,.09,.12,mat(0xffffff,{roughness:.6}),0,.045,0,tissue,.01); box(.1,.03,.05,mat(0xf6c6d2),0,.1,0,tissue,.01);
blob(1.1,.75,0,0,.4,ct);
const gt = grp(0,0,-2.66,0);
const glassTop = new THREE.Mesh(new THREE.CylinderGeometry(.5,.5,.014,64), M.glass); glassTop.position.y = .45; gt.add(glassTop);
const petal = new THREE.Shape(); petal.moveTo(-.34,.43); petal.quadraticCurveTo(0,.36,.34,.43); petal.quadraticCurveTo(.05,.25,.3,0); petal.quadraticCurveTo(0,.06,-.3,0); petal.quadraticCurveTo(-.05,.25,-.34,.43);
const petalGeo = new THREE.ExtrudeGeometry(petal, {depth:.05, bevelEnabled:true, bevelThickness:.012, bevelSize:.012, bevelSegments:3, curveSegments:20}); petalGeo.translate(0,0,-.025);
for (const a of [Math.PI/4, -Math.PI/4]) { const p = new THREE.Mesh(petalGeo, M.gloss); p.rotation.y = a; p.castShadow = p.receiveShadow = true; gt.add(p); }
const bowl = new THREE.Mesh(new THREE.SphereGeometry(.13,24,12,0,Math.PI*2,Math.PI*.55,Math.PI*.45), M.glass); bowl.position.y = .58; gt.add(bowl);
const rim = new THREE.Mesh(new THREE.TorusGeometry(.12,.006,8,32), M.gold); rim.rotation.x = Math.PI/2; rim.position.y = .53; gt.add(rim);
for (let i=0;i<16;i++){ const a = i*2.39, r = .03+(i%4)*.022; sph(.02,mat([0xe94b3c,0x2f80ed,0x27ae60,0xf2c94c,0xb07a3c,0xf28bb3][i%6],{roughness:.35}),Math.cos(a)*r,.485+(i>9?.03:0),Math.sin(a)*r,gt,10); }
blob(1.15,1.15,0,0,.3,gt);

// ---------- sofas: أبيض جلد، ذراع ملفوف، رجول خشب ----------
function sofa(seats, x, z, ry){
  const g = grp(x,0,z,ry), sw = .62, w = seats*sw+.34, L = M.leather;
  box(w-.06,.26,.82,L,0,.27,0,g,.06);
  const back = box(w-.18,.5,.2,L,0,.68,-.31,g,.08); back.rotation.x = -.08;
  for (let i=0;i<seats;i++){ const xx = (i-(seats-1)/2)*sw;
    box(sw-.02,.13,.6,L,xx,.465,.06,g,.05);
    const bc = box(sw-.04,.4,.15,L,xx,.74,-.19,g,.07); bc.rotation.x = -.14; }
  for (const s of [-1,1]) {
    box(.19,.36,.84,L,s*(w/2-.095),.42,0,g,.07);
    const roll = cyl(.12,.12,.86,L,s*(w/2-.1),.63,0,g,24); roll.rotation.x = Math.PI/2;
    for (const sz of [-1,1]) cyl(.022,.016,.09,M.feet,s*(w/2-.09),.045,sz*.34,g,10);
  }
  blob(w+.35,1.2,0,0,.45,g);
  return g;
}
sofa(3,-2.03,-1.82,Math.PI/2); sofa(3,2.03,-1.82,-Math.PI/2);
sofa(1,-1.92,-3.74,Math.PI/2-.3); sofa(1,1.92,-3.74,-Math.PI/2+.3);
function hairpin(x,z){
  const g = grp(x,0,z,0); box(.38,.022,.38,M.black,0,.52,0,g,.006);
  for (const [sx,sz] of [[1,1],[1,-1],[-1,1],[-1,-1]]) { const l = cyl(.006,.006,.52,M.black,sx*.14,.26,sz*.14,g,6); l.rotation.z = sx*.1; l.rotation.x = -sz*.1; }
  blob(.55,.55,0,0,.3,g);
}
hairpin(-1.45,-3.08); hairpin(2.12,-3.12);

// ---------- wall screens ----------
// الشاشة الكبيرة بالجدار اليسار: ساعة كركوك وتاريخ اليوم
const tvTex = canvasTex(1024,600,null);
tvTex.userData.draw = (c,w,h)=>{ const g = c.createLinearGradient(0,0,w,h); g.addColorStop(0,"#3b1d6e"); g.addColorStop(.55,"#8a2f9a"); g.addColorStop(1,"#d65b9a"); c.fillStyle = g; c.fillRect(0,0,w,h);
  c.direction = "rtl"; c.textAlign = "center"; c.fillStyle = "#fff"; c.font = '700 190px "Readex Pro", Tahoma'; c.fillText(hm(kirkukNow()), w/2, 300);
  c.font = '500 48px "IBM Plex Sans Arabic", Tahoma'; c.fillStyle = "rgba(255,255,255,.88)"; c.fillText("كركوك · " + today(), w/2, 390);
  drawLogo(c, w/2, 70, .12); };
redraw(tvTex);
const tv = grp(-XB+.075,1.62,-1.22,Math.PI/2,W.lb);
box(.06,.06,.06,M.black,0,0,-.05,tv); box(.88,.52,.035,M.black,0,0,0,tv,.008);
const tvScreen = new THREE.Mesh(new THREE.PlaneGeometry(.85,.49), new THREE.MeshBasicMaterial({map:tvTex, toneMapped:false})); tvScreen.position.z = .019; tv.add(tvScreen);
for (const dx of [-.05,.04]) { const cb = cyl(.003,.003,.3,M.black,dx,-.4,-.04,tv,6); cb.rotation.z = dx*.6; }
// شاشة المناقصات (الجدار اليمين، قدام الجلسة): كبيرة وتتحرك، تعرض كل شي عن مناقصات المنصة
const monTex = canvasTex(1280,768,null);
let tvData = {open:0, soon:0, top:[], all:[], stats:null};
const TV_PAGE = 6, TV_MS = 7000;
monTex.userData.draw = (c,w,h)=>{
  const now = performance.now(), st = tvData.stats || {};
  const g = c.createLinearGradient(0,0,0,h); g.addColorStop(0,"#17191f"); g.addColorStop(1,"#0b0c0f"); c.fillStyle = g; c.fillRect(0,0,w,h);
  c.fillStyle = "#c9953e"; c.fillRect(0,0,w,7);
  c.direction = "rtl";
  // رأس: عنوان + نبض مباشر + الساعة
  c.textAlign = "right"; c.fillStyle = "#e9c77e"; c.font = '700 50px "Readex Pro", Tahoma'; c.fillText("مناقصات المنصة", w-48, 76);
  c.fillStyle = "#aeb5bd"; c.font = '500 26px "IBM Plex Sans Arabic", Tahoma'; c.fillText("itp.iq · " + today(), w-48, 114);
  c.fillStyle = "rgba(76,195,138," + (.4 + .6*Math.abs(Math.sin(now/600))) + ")"; c.beginPath(); c.arc(w-366, 62, 9, 0, Math.PI*2); c.fill();
  c.fillStyle = "#4cc38a"; c.font = '600 24px "IBM Plex Sans Arabic", Tahoma'; c.fillText("مباشر", w-382, 71);
  c.textAlign = "left"; c.fillStyle = "#fff"; c.font = '700 84px "Readex Pro", Tahoma'; c.fillText(hm(kirkukNow()), 48, 100);
  // أرقام: مفتوحة / تغلق بأسبوع / تغلق خلال 3 أيام / جديدة
  const kp = [[tvData.open,"مفتوحة بالمحافظات الأربع","#ffffff"],[tvData.soon,"تغلق خلال أسبوع","#f0b35a"],[st.urgent||0,"تغلق خلال 3 أيام","#ff8a7e"],[st.fresh||0,"نُشرت اليوم وأمس","#4cc38a"]];
  const kw = (w-96-3*16)/4;
  kp.forEach(([n,l,col],i)=>{ const x = w-48-(i+1)*kw-i*16;
    c.fillStyle = "rgba(255,255,255,.06)"; c.fillRect(x,140,kw,104); c.fillStyle = col; c.fillRect(x,140,5,104);
    c.textAlign = "right"; c.font = '700 58px "Readex Pro", Tahoma'; c.fillText(String(n||0), x+kw-20, 196);
    c.fillStyle = "#cfd5db"; c.font = '500 21px "IBM Plex Sans Arabic", Tahoma'; c.fillText(l, x+kw-20, 236); });
  // شريط المحافظات: الأربع + مركزي + المتبقي
  const chips = [["كركوك",st.g&&st.g["كركوك"]],["نينوى",st.g&&st.g["نينوى"]],["صلاح الدين",st.g&&st.g["صلاح الدين"]],["بغداد",st.g&&st.g["بغداد"]],["مركزي",st.g&&st.g["مركزي"]],["المتبقي",st.g&&st.g["المتبقي"]]];
  const cw2 = (w-96-5*10)/6;
  chips.forEach(([name,n],i)=>{ const x = w-48-(i+1)*cw2-i*10, rest = i >= 4;
    c.fillStyle = rest ? "rgba(255,255,255,.04)" : "rgba(201,149,62,.16)"; c.fillRect(x,262,cw2,50);
    c.textAlign = "center"; c.fillStyle = rest ? "#aeb5bd" : "#e9c77e"; c.font = '600 22px "IBM Plex Sans Arabic", Tahoma'; c.fillText(name + "  " + (n||0), x+cw2/2, 295); });
  // القائمة: تتبدّل كل 7 ثواني، الصفحة القديمة تنزلق والجديدة تدخل
  const all = tvData.all.length ? tvData.all : tvData.top, pages = Math.max(1, Math.ceil(all.length / TV_PAGE));
  const pg = Math.floor(now / TV_MS) % pages, ph = (now % TV_MS) / TV_MS, ease = 1 - Math.pow(1 - Math.min(1, (now % TV_MS) / 450), 3);
  c.save(); c.beginPath(); c.rect(0, 326, w, h-326-40); c.clip();
  all.slice(pg*TV_PAGE, pg*TV_PAGE + TV_PAGE).forEach((t,i)=>{ const y = 330+i*66, dx = (1-ease) * 110 * (1+i*.25), n = daysLeft(t.closing);
    c.globalAlpha = Math.min(1, ease + .05);
    c.fillStyle = i%2 ? "rgba(255,255,255,.035)" : "rgba(255,255,255,.07)"; c.fillRect(48-dx, y, w-96, 60);
    c.fillStyle = n !== null && n <= 3 ? "#ff8a7e" : n !== null && n <= 7 ? "#f0b35a" : "#4cc38a"; c.fillRect(w-52-dx, y, 5, 60);
    c.textAlign = "right"; c.fillStyle = "#e9c77e"; c.font = '600 24px "IBM Plex Sans Arabic", Tahoma'; c.fillText(String(t.gov||""), w-70-dx, y+39);
    c.fillStyle = "#ffffff"; c.font = '500 25px "IBM Plex Sans Arabic", Tahoma'; c.fillText(String(t.title||t.entity||"").slice(0,46), w-200-dx, y+27);
    c.fillStyle = "#8f979f"; c.font = '500 18px "IBM Plex Sans Arabic", Tahoma'; c.fillText(String([t.entity, t.cost && t.cost + " د.ع"].filter(Boolean).join(" · ")).slice(0,60), w-200-dx, y+50);
    c.textAlign = "left"; c.fillStyle = "#cfd5db"; c.font = '500 22px "IBM Plex Sans Arabic", Tahoma'; c.fillText(String(t.closing||"").slice(0,10), 66-dx, y+27);
    c.fillStyle = n !== null && n <= 3 ? "#ff8a7e" : n !== null && n <= 7 ? "#f0b35a" : "#4cc38a"; c.font = '600 20px "IBM Plex Sans Arabic", Tahoma'; c.fillText(n === null ? "" : n === 0 ? "اليوم" : n + " يوم", 66-dx, y+51); });
  c.restore(); c.globalAlpha = 1;
  if (!all.length) { c.textAlign = "center"; c.fillStyle = "#7d858d"; c.font = '500 30px "IBM Plex Sans Arabic", Tahoma'; c.fillText("المناقصات تطلع هنا أول ما تتحمّل", w/2, 520); }
  c.fillStyle = "rgba(255,255,255,.1)"; c.fillRect(48, h-26, w-96, 5); c.fillStyle = "#c9953e"; c.fillRect(48, h-26, (w-96)*ph, 5);
  c.textAlign = "left"; c.fillStyle = "#aeb5bd"; c.font = '500 20px "IBM Plex Sans Arabic", Tahoma'; c.fillText((pg+1) + " / " + pages, 48, h-34);
};
redraw(monTex);
const mon = grp(XB-.035,1.62,-3.8,-Math.PI/2,W.rb);
box(1.32,.8,.035,M.black,0,0,0,mon,.01);
const monScr = new THREE.Mesh(new THREE.PlaneGeometry(1.28,.768), new THREE.MeshBasicMaterial({map:monTex, toneMapped:false})); monScr.position.z = .019; mon.add(monScr);
function framed(parent, x, y, z, ry, w, h, hue){
  const g = grp(x,y,z,ry,parent); box(w,h,.025,M.black,0,0,0,g,.004);
  const tex = canvasTex(128,160,(c,cw,ch)=>{ const gg = c.createLinearGradient(0,0,0,ch); gg.addColorStop(0,hue[0]); gg.addColorStop(1,hue[1]); c.fillStyle = gg; c.fillRect(0,0,cw,ch); c.fillStyle = "rgba(0,0,0,.35)"; c.beginPath(); c.ellipse(cw/2,ch*.62,cw*.26,ch*.3,0,0,Math.PI*2); c.fill(); c.fillStyle = "rgba(255,230,180,.5)"; c.fillRect(cw*.2,ch*.15,cw*.6,ch*.12); });
  const p = new THREE.Mesh(new THREE.PlaneGeometry(w-.04,h-.04), new THREE.MeshStandardMaterial({map:tex, roughness:.3})); p.position.z = .0135; g.add(p);
}
framed(W.lb, -XB+.013, 1.86, -2.85, Math.PI/2, .24, .32, ["#3a3f48","#14161a"]);
framed(W.rb, XB-.013, 1.95, -2.35, -Math.PI/2, .24, .32, ["#6d5a44","#1c1712"]);

// ---------- staff desks: مكتبين، كل موظف يقعد جنب الجدار ووجهه للممر ----------
const quiltTex = canvasTex(256,256,(c,w,h)=>{ c.fillStyle = "#f4f3ef"; c.fillRect(0,0,w,h); c.strokeStyle = "rgba(120,118,112,.55)"; c.lineWidth = 2.5;
  for (let i=-w;i<w*2;i+=42){ c.beginPath(); c.moveTo(i,0); c.lineTo(i+h,h); c.stroke(); c.beginPath(); c.moveTo(i,h); c.lineTo(i+h,0); c.stroke(); } });
quiltTex.wrapS = quiltTex.wrapT = THREE.RepeatWrapping; quiltTex.repeat.set(2,2);
const quilted = phys(0xffffff,{map:quiltTex, bumpMap:quiltTex, bumpScale:.006, roughness:.5, clearcoat:.3});
function staffChair(parent, x, z, ry){
  const g = grp(x,0,z,ry,parent);
  box(.5,.1,.5,M.leather,0,.48,0,g,.04);
  const back = box(.48,.62,.08,quilted,0,.92,-.24,g,.035); back.rotation.x = -.12;
  for (const s of [-1,1]) {
    const arm = cyl(.011,.011,.34,M.chrome,s*.28,.6,-.02,g,8); arm.rotation.x = Math.PI/2;
    cyl(.011,.011,.2,M.chrome,s*.28,.5,.13,g,8);
    box(.065,.028,.32,M.woodPad,s*.28,.68,-.01,g,.012);
  }
  cyl(.028,.028,.34,M.chrome,0,.25,0,g,14);
  for (let i=0;i<5;i++){ const a = i*Math.PI*2/5+.3, l = box(.3,.026,.04,M.chrome,Math.cos(a)*.14,.06,Math.sin(a)*.14,g,.01); l.rotation.y = -a; sph(.025,M.black,Math.cos(a)*.28,.025,Math.sin(a)*.28,g,10); }
  blob(.75,.75,0,0,.33,g);
  return g;
}
const nameTex = t => { const tex = canvasTex(256,96,(c,w,h)=>{ c.fillStyle = "#3a2a1e"; c.fillRect(0,0,w,h); c.strokeStyle = "#c9953e"; c.lineWidth = 3; c.strokeRect(6,6,w-12,h-12); c.direction = "rtl"; c.textAlign = "center"; c.fillStyle = "#e9c77e"; c.font = '700 40px "Readex Pro", Tahoma'; c.fillText(t, w/2, 62); }); later(tex); return tex; };
let accTray = null;
// شاشات لابتوبات الموظفين: تترسم بآخر المكتب لمّا تكون البيانات جاهزة
const accTex = canvasTex(640,400,null), staffTex = canvasTex(640,400,null);
function scrHead(c, w, title){ c.fillStyle = "#1f2226"; c.fillRect(0,0,w,50); c.fillStyle = "#c9953e"; c.fillRect(0,50,w,3); c.direction = "rtl"; c.textAlign = "right"; c.fillStyle = "#e9c77e"; c.font = '600 24px "IBM Plex Sans Arabic", Tahoma'; c.fillText(title, w-20, 34); }
const ST_COL = {"جديد":"#d9534a","قيد العمل":"#2c6fae","جاهز":"#23845a","بانتظار موافقة المدير":"#c98a1a","موافق عليه":"#23845a","مطبوع":"#23845a"};
accTex.userData.draw = (c,w,h)=>{
  c.fillStyle = "#f2f4f6"; c.fillRect(0,0,w,h); scrHead(c, w, "طلبات البوت");
  const reqs = S.requests || [], n = reqs.filter(r => r.status === "جديد").length;
  c.textAlign = "left"; c.fillStyle = n ? "#ff8a7e" : "#4cc38a"; c.font = '700 24px "Readex Pro", Tahoma'; c.fillText(n ? n + " جديد" : "✓", 20, 35);
  reqs.slice(0,5).forEach((r,i) => { const y = 70+i*64; rrect(c,16,y,w-32,54,8); c.fillStyle = "#fff"; c.fill(); c.fillStyle = ST_COL[r.status] || "#9aa3ab"; c.fillRect(w-24,y+9,5,36);
    c.textAlign = "right"; c.fillStyle = "#1d2124"; c.font = '600 21px "IBM Plex Sans Arabic", Tahoma'; c.fillText(String([r.company, r.entity].filter(Boolean).join(" · ") || r.notes || r.id || "").slice(0,34), w-38, y+25);
    c.fillStyle = "#6b737b"; c.font = '500 16px "IBM Plex Sans Arabic", Tahoma'; c.fillText([r.status, r.id].filter(Boolean).join(" · "), w-38, y+46); });
  if (!reqs.length) { c.textAlign = "center"; c.fillStyle = "#8a9198"; c.font = '500 22px "IBM Plex Sans Arabic", Tahoma'; c.fillText(S.requests ? "ماكو طلبات" : "دا يحمّل الطلبات…", w/2, 220); }
};
staffTex.userData.draw = (c,w,h)=>{
  const g = c.createLinearGradient(0,0,0,h); g.addColorStop(0,"#fbfbfa"); g.addColorStop(1,"#eceae6"); c.fillStyle = g; c.fillRect(0,0,w,h); scrHead(c, w, "لوحة المكتب");
  c.textAlign = "left"; c.fillStyle = "#fff"; c.font = '600 22px "Readex Pro", Tahoma'; c.fillText(hm(kirkukNow()), 20, 34);
  c.textAlign = "center"; c.fillStyle = laptopLine.cls === "on" ? "#23845a" : laptopLine.cls === "off" ? "#b8443a" : "#5f6870"; c.font = '600 24px "IBM Plex Sans Arabic", Tahoma'; c.fillText(laptopLine.text || "…", w/2, 98);
  const nNew = (S.requests || []).filter(r => r.status === "جديد").length;
  [[tvData.open,"مناقصة مفتوحة","#1d2124"],[tvData.soon,"تغلق بأسبوع","#a46510"],[nNew,"طلب جديد","#b8443a"]].forEach(([v,l,col],i) => { const x = w - 24 - (i+1)*((w-48)/3) + 8, tw = (w-48)/3 - 16;
    rrect(c,x,128,tw,112,10); c.fillStyle = "#fff"; c.fill(); c.fillStyle = "#c9953e"; c.fillRect(x,236,tw,4);
    c.fillStyle = col; c.font = '700 46px "Readex Pro", Tahoma'; c.fillText(String(v||0), x+tw/2, 190); c.fillStyle = "#5f6870"; c.font = '500 18px "IBM Plex Sans Arabic", Tahoma'; c.fillText(l, x+tw/2, 222); });
  drawLogo(c, w/2, 318, .14); goldText(c, NAME, w/2, 384, 26);
};
function staffDesk(x, z, side, title, scrTex){
  const g = grp(x,0,z, side < 0 ? Math.PI/2 : -Math.PI/2), px = side < 0 ? .5 : -.5;
  box(1.5,.045,.74,M.gloss,0,.757,0,g,.01);
  box(1.44,.04,.68,M.charcoal,0,.716,0,g);
  box(.46,.68,.66,M.charcoal,px,.35,0,g,.01);
  for (const dx of [-.235,.235]) box(.06,.69,.68,M.gloss,px+dx,.35,0,g,.028);
  box(.06,.7,.7,M.gloss,-px*1.43,.35,0,g,.02); box(.066,.48,.36,M.charcoal,-px*1.43,.36,0,g);
  box(.9,.46,.03,M.gloss,-px*.32,.47,.3,g,.008); box(.9,.12,.034,M.charcoal,-px*.32,.3,.3,g);
  box(.45,.02,.66,M.black,px,.01,0,g);
  // على الميز
  const tray = wireTray(g, -px*.62, .78, -.05, 0, true);
  g.userData.lap = laptopModel(g, px*.05, .78, -.1, Math.PI, M.black, scrTex, .32, side < 0 ? -.27 : .27);
  const np = grp(px*.1,.78,.25,0,g); const npm = new THREE.Mesh(new THREE.BoxGeometry(.24,.08,.03), [M.feet,M.feet,M.feet,M.feet,new THREE.MeshStandardMaterial({map:nameTex(title), roughness:.4}),M.feet]); npm.position.y = .05; npm.rotation.x = -.2; npm.castShadow = true; np.add(npm);
  for (const s of [-1,1]) { cyl(.008,.012,.1,M.gold,s*.13,.06,0,np,8); sph(.012,M.gold,s*.13,.12,0,np,8); }
  box(.26,.012,.06,M.feet,0,.006,0,np);
  if (side > 0) { // المحاسب: خرّامة كبيرة ودباسة
    const hp = grp(px*.6,.78,.05,0,g); box(.12,.03,.2,M.steel,0,.015,0,hp,.008); const arm = box(.05,.025,.26,M.chrome,0,.06,-.02,hp,.008); arm.rotation.x = .35; box(.08,.03,.04,M.dark,0,.035,.1,hp);
    box(.03,.03,.14,M.dark,px*.78,.795,-.24,g,.008);
    accTray = tray;
  } else { // الثاني: أوراق ملاحظات ملوّنة
    [0xd8f36a,0xf6a6c1,0x9bd9f4,0xfff07a].forEach((col,i)=> box(.08,.012,.08,mat(col,{roughness:.8}),px*.55+(i%2)*.02,.785+i*.012,-.15,g));
    box(.08,.06,.08,M.black,px*.62,.81,.05,g,.008);
  }
  staffChair(g, .06, -.66, 0);
  blob(1.9,1.0,0,0,.4,g);
  return g;
}
const staffLap = staffDesk(-1.85, 1.4, -1, NAME, staffTex).userData.lap;
const accLap = staffDesk(1.85, 1.4, 1, "المحاسب", accTex).userData.lap;
const bin = grp(-2.62,0,.12,0); cyl(.13,.12,.42,M.chrome,0,.21,0,bin,28); cyl(.135,.135,.05,M.black,0,.43,0,bin,28); blob(.4,.4,0,0,.3,bin);

// ---------- entrance wall: الطابعة واللابتوب، كراسي الانتظار، اللوحات، والباب الزجاجي ----------
// خزانة الأدراج + EPSON WF-5620 (الطابعة الحقيقية) + لابتوب HP فوكها
const cab = grp(.98,0,4.43,Math.PI);
// المجرّ: الأرشيف (يطلع مجرّ لبرّا لمّا تفتحه)
const drawers = grp(0,0,0,0,cab);
box(.52,.74,.5,M.matte,0,.37,0,drawers,.012);
const archDrawer = grp(0,0,0,0,drawers);
for (let i=0;i<6;i++){ const y = .08+i*.118, g = i === 2 ? archDrawer : drawers; box(.5,.004,.004,M.charcoal,0,y+.058,.251,drawers); box(.14,.012,.014,M.chrome,0,y,.258,g,.004); }
box(.48,.11,.02,M.matte,0,.316,.245,archDrawer,.004);
const archLabel = new THREE.Mesh(new THREE.PlaneGeometry(.12,.035), new THREE.MeshBasicMaterial({map:canvasTex(240,70,(c,w,h)=>{ c.fillStyle = "#c9953e"; c.fillRect(0,0,w,h); c.fillStyle = "#1a1b1e"; c.font = '700 40px "IBM Plex Sans Arabic", Tahoma'; c.direction = "rtl"; c.textAlign = "center"; c.fillText("الأرشيف", w/2, 50); }), toneMapped:false}));
archLabel.position.set(.15,.34,.257); archDrawer.add(archLabel);
box(.03,.03,.01,M.chrome,.2,.68,.252,drawers);
const epson = grp(0,.74,-.01,0,cab);
box(.46,.25,.41,mat(0xe9e8e3,{roughness:.45}),0,.125,0,epson,.02);
box(.46,.06,.4,mat(0xd9d8d3,{roughness:.4}),0,.28,-.005,epson,.015);
box(.4,.012,.3,M.dark,0,.311,-.02,epson);
box(.38,.05,.05,mat(0x6f7378,{roughness:.4}),0,.06,.2,epson,.01);
const panel = box(.2,.05,.07,mat(0x494d52,{roughness:.35}),-.08,.22,.2,epson,.01); panel.rotation.x = -.5;
const pscr = new THREE.Mesh(new THREE.PlaneGeometry(.07,.035), new THREE.MeshBasicMaterial({color:0x8fb4d9, toneMapped:false})); pscr.position.set(-.1,.248,.236); pscr.rotation.x = -1.07; epson.add(pscr);
const ledM = new THREE.MeshBasicMaterial({color:0x2fbf71, toneMapped:false}); const led = new THREE.Mesh(new THREE.CircleGeometry(.007,12), ledM); led.position.set(.08,.2,.207); epson.add(led);
box(.34,.008,.16,M.dark,0,.105,.21,epson);
const printedTex = canvasTex(210,297,(c,w,h)=>{ c.fillStyle = "#fdfdfb"; c.fillRect(0,0,w,h); drawLogo(c,w/2,38,.15); c.direction = "rtl"; c.textAlign = "center"; c.fillStyle = "#7a5a1e"; c.font = '700 14px "Readex Pro", Tahoma'; c.fillText(NAME+" "+SUB, w/2, 76); c.fillStyle = "#c9953e"; c.fillRect(20,84,w-40,1.5); c.fillStyle = "#666"; for (let i=0;i<11;i++) c.fillRect(24+(i%3)*8, 104+i*14, w-60-(i%4)*14, 4); c.fillStyle = "#333"; c.font = '500 11px Tahoma'; c.fillText("صفحة تجربة", w/2, h-20); });
later(printedTex);
const paperM = M.paper;
const paper = noPick(new THREE.Mesh(new THREE.BoxGeometry(.21,.002,.297), [paperM,paperM,new THREE.MeshStandardMaterial({map:printedTex, roughness:.9}),paperM,paperM,paperM]));
paper.visible = false; epson.add(paper);
let printAnim = null, lastTv = 0;
const screenTex = canvasTex(640,400,null);
let screenState = {mode:"home", text:""}, laptopLine = {cls:"", text:""};
screenTex.userData.draw = (c,w,h)=>{
  if (screenState.mode === "off") { c.fillStyle = "#040404"; c.fillRect(0,0,w,h); return; }
  if (screenState.mode === "home") {
    drawGoogle(c, 0, 46, w, h-46);
    c.fillStyle = "#1f2226"; c.fillRect(0,0,w,44); c.fillStyle = "#c9953e"; c.fillRect(0,44,w,2);
    c.direction = "rtl"; c.textAlign = "right"; c.fillStyle = "#e9c77e"; c.font = '600 21px "IBM Plex Sans Arabic", Tahoma'; c.fillText("لابتوب المكتب", w-18, 29);
    c.fillStyle = laptopLine.cls === "on" ? "#4cc38a" : laptopLine.cls === "off" ? "#ef7a6e" : "#9aa3ab"; c.beginPath(); c.arc(w-172, 22, 6, 0, Math.PI*2); c.fill();
    c.fillStyle = "#d5d9dd"; c.font = '500 19px "IBM Plex Sans Arabic", Tahoma'; c.fillText(laptopLine.cls === "on" ? "متصل" : laptopLine.cls === "off" ? "مو متصل" : "…", w-186, 29);
    c.textAlign = "left"; c.fillStyle = "#fff"; c.font = '600 21px "Readex Pro", Tahoma'; c.fillText(hm(kirkukNow()), 16, 29);
    return;
  }
  const g = c.createLinearGradient(0,0,w,h); g.addColorStop(0,"#f4f7fb"); g.addColorStop(1,"#e3ebf4"); c.fillStyle = g; c.fillRect(0,0,w,h);
  c.fillStyle = "#1f2226"; c.fillRect(0,0,w,50); c.fillStyle = "#c9953e"; c.fillRect(0,50,w,3);
  c.direction = "rtl"; c.textAlign = "center";
  c.fillStyle = "#e9c77e"; c.font = '600 24px "IBM Plex Sans Arabic", Tahoma'; c.fillText("برنامج المكتب · أقصى الفرات", w/2, 34);
  if (screenState.mode === "home") {
    c.fillStyle = "#1d2124"; c.font = '700 64px "Readex Pro", Tahoma'; c.fillText(hm(kirkukNow()), w/2, 160);
    c.fillStyle = laptopLine.cls === "on" ? "#23845a" : laptopLine.cls === "off" ? "#b8443a" : "#5f6870";
    c.font = '600 28px "IBM Plex Sans Arabic", Tahoma'; c.fillText(laptopLine.text || "…", w/2, 220);
    c.fillStyle = "#cbd8e6"; for (let i=0;i<3;i++) c.fillRect(90, 268+i*32, w-180-(i%2)*90, 14);
  } else {
    c.fillStyle = "#1d2124"; c.font = '600 36px "IBM Plex Sans Arabic", Tahoma'; c.fillText(screenState.text, w/2, 200);
    if (screenState.mode === "busy") { const p = (performance.now()/900)%1; c.fillStyle = "#cbd8e6"; c.fillRect(w*.2,250,w*.6,12); c.fillStyle = "#c9953e"; c.fillRect(w*.2,250,w*.6*p,12); }
  }
};
redraw(screenTex);
const hpBody = mat(0x8f9399,{metalness:.6, roughness:.35});
const hpLaptop = laptopModel(cab, 0,1.057,-.03, 0, hpBody, screenTex, .3, .2);
// Canon على الخزانة الثانية
const cup = grp(.44,0,4.47,Math.PI);
box(.5,.74,.44,M.matte,0,.37,0,cup,.012); box(.002,.66,.004,M.charcoal,0,.37,.221,cup); for (const s of [-1,1]) box(.012,.08,.014,M.chrome,s*.03,.5,.226,cup,.004);
const canon = grp(0,.74,0,0,cup); box(.44,.26,.38,mat(0xf1f1ee,{roughness:.4}),0,.13,0,canon,.02); box(.44,.08,.39,M.black,0,.06,.0,canon,.015); box(.3,.012,.2,M.dark,0,.265,-.04,canon); const cpan = box(.14,.05,.06,M.black,.12,.2,.2,canon,.01); cpan.rotation.x = -.5;
blob(1.25,.75,.71,4.42,.4);
const sock = grp(.32,1.28,ZE-.006,Math.PI,W.ent); box(.36,.08,.012,M.matte,0,0,0,sock,.004); for (let i=0;i<4;i++) box(.04,.03,.004,i===0?mat(0xd9483c):M.charcoal,-.13+i*.085,0,.008,sock);
// water packs and paper boxes
const waterTex = canvasTex(128,128,(c,w,h)=>{ c.fillStyle = "#bfe3f6"; c.fillRect(0,0,w,h); for (let x=0;x<4;x++) for (let y=0;y<2;y++){ c.fillStyle = "#3a8fd0"; c.fillRect(6+x*31,10+y*60,20,46); c.fillStyle = "rgba(255,255,255,.55)"; c.fillRect(9+x*31,14+y*60,5,38); c.fillStyle = "#1c5fae"; c.fillRect(11+x*31,6+y*60,10,6); } });
const waterM = new THREE.MeshStandardMaterial({map:waterTex, roughness:.15, transparent:true, opacity:.92});
for (let i=0;i<2;i++) box(.34,.24,.26,waterM,1.5,.12+i*.245,4.5,scene,.02);
blob(.5,.45,1.5,4.5,.3);
const omniaTex = canvasTex(256,128,(c,w,h)=>{ c.fillStyle = "#f6f4f0"; c.fillRect(0,0,w,h); c.fillStyle = "#7b2433"; c.fillRect(0,h*.62,w,h*.38); c.fillStyle = "#7b2433"; c.font = '700 40px Arial'; c.fillText("omnia", 22, 60); c.fillStyle = "#fff"; c.font = '600 22px Arial'; c.fillText("A4 · 80g · 500", 22, 110); });
const omniaM = new THREE.MeshStandardMaterial({map:omniaTex, roughness:.7});
box(.44,.26,.31,omniaM,1.98,.13,3.28); box(.44,.26,.31,omniaM,1.98,.39,3.28).rotation.y = .06; box(.44,.22,.31,mat(0xefe9df),2.0,.11,2.92).rotation.y = -.15;
blob(.7,.8,1.98,3.15,.35);
// visitor chairs (مغلفة بالنايلون)
function visitorChair(x,z,ry){
  const g = grp(x,0,z,ry), tan = phys(0xc4a477,{roughness:.32, clearcoat:.8, clearcoatRoughness:.1});
  box(.46,.08,.44,tan,0,.46,.02,g,.03); const back = box(.44,.46,.06,tan,0,.8,-.2,g,.03); back.rotation.x = -.1;
  for (const s of [-1,1]) { const r1 = cyl(.011,.011,.46,M.chrome,s*.24,.23,.18,g,8); const rb = cyl(.011,.011,.5,M.chrome,s*.24,.01,0,g,8); rb.rotation.x = Math.PI/2; const r2 = cyl(.011,.011,.62,M.chrome,s*.24,.66,-.19,g,8); r2.rotation.x = -.1; const ar = cyl(.011,.011,.36,M.chrome,s*.25,.62,0,g,8); ar.rotation.x = Math.PI/2; }
  blob(.65,.65,0,0,.3,g);
}
visitorChair(-.14,4.36,Math.PI); visitorChair(-.66,4.36,Math.PI);
// glass door + dim corridor behind it
// الباب بالجدار اليسار: x المحلي على طول الجدار، و+z المحلي لبرّا (الممر)
const door = grp(-XF,0,(DZ0+DZ1)/2,-Math.PI/2,W.lf), DW = DZ1-DZ0;
const corr = new THREE.Mesh(new THREE.BoxGeometry(DW+.2,H,1.6), mat(0x434b55,{roughness:.9, side:THREE.BackSide})); corr.position.set(0,H/2,T+.8); door.add(corr);
for (const [x0,x1] of [[-DW/2,0],[0,DW/2]]) { const gp = new THREE.Mesh(new THREE.PlaneGeometry(x1-x0-.01,H-.02), M.glass); gp.position.set((x0+x1)/2,H/2,.02); gp.rotation.y = Math.PI; door.add(noPick(gp)); }
box(DW+.02,.05,.06,M.steel,0,H-.025,.02,door);
for (const y of [.12, H-.14]) for (const x of [.03,-.03]) box(.06,.1,.05,M.chrome,x,y,.02,door,.01);
for (const x of [.08,-.08]) cyl(.012,.012,.95,M.chrome,x,1.05,-.03,door,10);
// project posters
const POSTERS = [["clean","مشروع خدمات التنظيف الشامل"],["solar","مشروع الطاقة المتجددة"],["build","مشروع إنشاء مباني"],["truck","مشروع النقل العام"],["equip","مشروع تجهيز ونصب المعدات"]];
function scene2D(c,kind,x,y,w,h){
  c.save(); c.beginPath(); c.rect(x,y,w,h); c.clip();
  const sky = c.createLinearGradient(0,y,0,y+h); sky.addColorStop(0,kind==="clean"?"#d9dde2":"#7fb3df"); sky.addColorStop(1,kind==="clean"?"#aab2bb":"#e8e2d4"); c.fillStyle = sky; c.fillRect(x,y,w,h);
  if (kind === "clean") { c.fillStyle = "#8d96a0"; c.fillRect(x,y+h*.62,w,h*.38); c.fillStyle = "#e9eef3"; for (let i=0;i<4;i++) c.fillRect(x+10+i*(w/4),y+10,w/4-16,h*.42); c.fillStyle = "#1e2a36"; c.fillRect(x+w*.42,y+h*.3,w*.12,h*.42); c.beginPath(); c.arc(x+w*.48,y+h*.25,w*.06,0,Math.PI*2); c.fill(); c.fillStyle = "#2b5fa0"; c.fillRect(x+w*.56,y+h*.68,w*.22,h*.1); }
  if (kind === "solar") { c.fillStyle = "#8a7a5a"; c.fillRect(x,y+h*.6,w,h*.4); for (let r=0;r<3;r++) for (let k=0;k<4;k++){ const px2 = x+8+k*(w/4), py = y+h*.42+r*h*.17; c.fillStyle = "#1f3f78"; c.beginPath(); c.moveTo(px2,py+h*.12); c.lineTo(px2+w*.2,py+h*.12); c.lineTo(px2+w*.24,py); c.lineTo(px2+w*.04,py); c.fill(); c.strokeStyle = "rgba(160,200,255,.6)"; c.lineWidth = 1; c.stroke(); } c.fillStyle = "#fff6c0"; c.beginPath(); c.arc(x+w*.8,y+h*.18,h*.08,0,Math.PI*2); c.fill(); }
  if (kind === "build") { c.fillStyle = "#8b6a45"; c.fillRect(x,y+h*.66,w,h*.34); c.fillStyle = "#b8bcc0"; c.fillRect(x+w*.05,y+h*.25,w*.35,h*.42); c.fillStyle = "#6e747a"; for (let i=0;i<4;i++) for (let k=0;k<3;k++) c.fillRect(x+w*.08+k*w*.1,y+h*.3+i*h*.09,w*.06,h*.05); c.fillStyle = "#f0b52b"; c.fillRect(x+w*.5,y+h*.5,w*.3,h*.17); c.fillRect(x+w*.62,y+h*.38,w*.14,h*.14); c.strokeStyle = "#f0b52b"; c.lineWidth = 7; c.beginPath(); c.moveTo(x+w*.55,y+h*.52); c.lineTo(x+w*.42,y+h*.3); c.lineTo(x+w*.3,y+h*.55); c.stroke(); c.fillStyle = "#222"; c.fillRect(x+w*.48,y+h*.67,w*.34,h*.06); }
  if (kind === "truck") { c.fillStyle = "#9aa0a6"; c.fillRect(x,y+h*.7,w,h*.3); for (let i=0;i<3;i++){ const tx = x+8+i*w*.32; c.fillStyle = "#f4f4f2"; c.fillRect(tx,y+h*.36,w*.26,h*.3); c.fillStyle = "#d9dde2"; c.fillRect(tx+w*.18,y+h*.46,w*.08,h*.2); c.fillStyle = "#2a3a4a"; c.fillRect(tx+w*.19,y+h*.48,w*.05,h*.07); c.fillStyle = "#111"; c.beginPath(); c.arc(tx+w*.05,y+h*.68,h*.04,0,Math.PI*2); c.arc(tx+w*.2,y+h*.68,h*.04,0,Math.PI*2); c.fill(); } }
  if (kind === "equip") { c.fillStyle = "#5b6168"; c.fillRect(x,y+h*.7,w,h*.3); c.fillStyle = "#c3c8cd"; c.fillRect(x+w*.08,y+h*.2,w*.22,h*.5); c.fillRect(x+w*.62,y+h*.28,w*.26,h*.42); c.fillStyle = "#8e959c"; c.fillRect(x+w*.36,y+h*.4,w*.2,h*.3); c.strokeStyle = "#7d848b"; c.lineWidth = 6; c.beginPath(); c.moveTo(x+w*.3,y+h*.35); c.lineTo(x+w*.62,y+h*.35); c.stroke(); }
  if (kind === "tower") { c.fillStyle = "#8b6a45"; c.fillRect(x,y+h*.78,w,h*.22); c.fillStyle = "#b9bdc1"; c.fillRect(x+w*.3,y+h*.22,w*.42,h*.56); c.fillStyle = "#5f666d"; for (let i=0;i<5;i++) for (let k=0;k<6;k++) c.fillRect(x+w*.32+k*w*.066,y+h*.26+i*h*.1,w*.045,h*.06); c.strokeStyle = "#f0b52b"; c.lineWidth = 5; c.beginPath(); c.moveTo(x+w*.82,y+h*.78); c.lineTo(x+w*.82,y+h*.08); c.lineTo(x+w*.4,y+h*.08); c.stroke(); c.beginPath(); c.moveTo(x+w*.6,y+h*.08); c.lineTo(x+w*.6,y+h*.3); c.stroke(); }
  c.restore();
}
function posterTex(kind, title, wide){
  const tex = canvasTex(wide?720:360, wide?360:620, (c,w,h)=>{
    c.fillStyle = "#fbfbfa"; c.fillRect(0,0,w,h); c.direction = "rtl"; c.textAlign = "center";
    if (!wide) {
      drawLogo(c, w/2, 52, .16); goldText(c, NAME, w/2, 112, 30); c.fillStyle = "#7a6440"; c.font = '500 15px "IBM Plex Sans Arabic", Tahoma'; c.fillText(SUB, w/2, 136);
      scene2D(c, kind, 22, 150, w-44, 250);
      c.fillStyle = "#17191c"; c.fillRect(14,416,w-28,h-430); c.strokeStyle = "#c9953e"; c.lineWidth = 3; c.strokeRect(20,422,w-40,h-442);
      c.fillStyle = "#e9c77e"; c.font = '700 26px "Readex Pro", Tahoma'; c.fillText(title, w/2, 478); c.fillStyle = "#9aa2aa"; c.font = '500 15px "IBM Plex Sans Arabic", Tahoma'; c.fillText("تنفيذ " + NAME, w/2, 512);
      c.fillStyle = "#c9953e"; c.fillRect(w/2-40,540,80,3);
    } else {
      scene2D(c, kind, w*.38, 18, w*.6, h*.66);
      drawLogo(c, w*.19, 92, .2); goldText(c, NAME, w*.19, 170, 32); c.fillStyle = "#7a6440"; c.font = '500 15px "IBM Plex Sans Arabic", Tahoma'; c.fillText(SUB, w*.19, 196);
      c.fillStyle = "#17191c"; c.fillRect(0,h*.72,w,h*.28); c.strokeStyle = "#c9953e"; c.lineWidth = 3; c.strokeRect(8,h*.72+6,w-16,h*.28-14);
      c.fillStyle = "#e9c77e"; c.font = '700 34px "Readex Pro", Tahoma'; c.fillText(title, w/2, h*.72+58);
    }
  });
  later(tex); return tex;
}
const posters = grp(0,0,ZE-.012,Math.PI,W.ent);
POSTERS.forEach(([k,t],i)=>{ const p = plane(.36,.62,new THREE.MeshStandardMaterial({map:posterTex(k,t), roughness:.35}), -1.02+i*.44, 1.86, 0, posters); p.castShadow = false; });
plane(.74,.37,new THREE.MeshStandardMaterial({map:posterTex("tower","مشروع إنشاء مباني",true), roughness:.35}), -.14, 2.47, 0, posters);

// ---------- kitchenette: ركن الضيافة جنب الطابعة ----------
const AX = 1.75, AZ = 3.55;
const alcF = side(V(0,0,-1), V(0,0,AZ)), alcS = side(V(-1,0,0), V(AX,0,0)), alcT = side(V(0,-1,0), V(0,2.42,0));
const alcWall = new THREE.Mesh(new THREE.BoxGeometry(XF-AX,2.42,.08), wallMats); alcWall.position.set((AX+XF)/2,1.21,AZ+.04); alcWall.receiveShadow = alcWall.castShadow = true; alcF.add(alcWall);
const lintel = new THREE.Mesh(new THREE.BoxGeometry(.08,.26,ZE-AZ-.08), wallMats); lintel.position.set(AX+.04,2.29,(AZ+.08+ZE)/2); lintel.receiveShadow = true; alcS.add(lintel);
box(XF-AX,.05,ZE-AZ,M.wall,(AX+XF)/2,2.445,(AZ+ZE)/2,alcT).castShadow = false;
const vinylTex = canvasTex(256,256,(c,w,h)=>{ for (let i=0;i<8;i++){ c.fillStyle = ["#4a3a2e","#56443a","#3f3128","#5c4a3d"][i%4]; c.fillRect(0,i*32,w,32); c.fillStyle = "rgba(0,0,0,.25)"; c.fillRect(0,i*32,w,1.5); for (let k=0;k<40;k++){ c.fillStyle = "rgba(255,255,255,.04)"; c.fillRect(rnd()*w,i*32+rnd()*30,30+rnd()*60,1); } } });
const vin = plane(XF-AX-.08, ZE-AZ-.08, new THREE.MeshStandardMaterial({map:vinylTex, roughness:.55}), (AX+XF)/2+.04, .003, (AZ+ZE)/2+.04); vin.rotation.x = -Math.PI/2;
const shelfTex = canvasTex(256,64,(c,w,h)=>{ c.fillStyle = "#f3f3f1"; c.fillRect(0,0,w,h); veins(c,w,h,5,.6,1.2); });
const shelfM = [M.gloss,M.gloss,phys(0xffffff,{map:shelfTex, roughness:.25, clearcoat:.8}),M.gloss,M.gloss,M.gloss];
const SHX = XF-.15, SHZ = (AZ+.08+ZE)/2;
box(.3,.045,.98,shelfM,SHX,1.12,SHZ,scene,.006); box(.3,.045,.98,shelfM,SHX,1.58,SHZ,scene,.006);
// lower shelf: kettle, jars, water, cups, gold basket
const kettle = grp(SHX,1.143,SHZ+.12,0); cyl(.065,.075,.2,M.steel,0,.1,0,kettle,24); cyl(.08,.08,.025,M.black,0,.012,0,kettle,24); cyl(.04,.06,.03,M.black,0,.21,0,kettle,20); box(.025,.16,.07,M.black,0,.12,-.085,kettle,.01);
cyl(.05,.05,.13,M.glass,SHX+.02,1.21,SHZ-.02,scene,20); cyl(.035,.035,.1,mat(0x2a1a12),SHX+.02,1.195,SHZ-.02,scene,16);
cyl(.05,.05,.12,M.glass,SHX,1.2,SHZ-.17,scene,20); cyl(.042,.042,.08,M.paper,SHX,1.18,SHZ-.17,scene,16);
for (const dz of [-.3,-.36]) { cyl(.025,.025,.15,mat(0x9fd3f0,{transparent:true, opacity:.75, roughness:.1}),SHX+.03,1.22,SHZ+dz,scene,14); cyl(.012,.012,.02,mat(0x1d5fae),SHX+.03,1.305,SHZ+dz,scene,10); }
for (let i=0;i<4;i++) box(.1,.012,.1,M.paper,SHX-.02,1.15+i*.014,SHZ-.42,scene,.004);
const basket = grp(SHX,1.143,SHZ+.33,0); cyl(.09,.065,.07,M.gold,0,.035,0,basket,20); const bh = new THREE.Mesh(new THREE.TorusGeometry(.07,.006,8,24,Math.PI), M.gold); bh.position.y = .07; basket.add(bh);
// upper shelf: cleaning sprays, soap, towel
cyl(.035,.04,.2,mat(0x2f6fd6,{roughness:.3}),SHX,1.7,SHZ+.3,scene,16); cyl(.012,.012,.06,M.paper,SHX,1.83,SHZ+.3,scene,8);
cyl(.035,.04,.2,mat(0xcfe8f7,{roughness:.1, transparent:true, opacity:.85}),SHX,1.7,SHZ+.18,scene,16); cyl(.012,.012,.06,M.paper,SHX,1.83,SHZ+.18,scene,8);
cyl(.03,.03,.14,mat(0xf2c94c,{roughness:.2}),SHX,1.67,SHZ+.07,scene,14);
box(.2,.03,.14,mat(0x8a2a3a,{roughness:.9}),SHX,1.62,SHZ-.15,scene,.01); box(.12,.04,.06,mat(0x3db5e6,{roughness:.6}),SHX,1.62,SHZ-.38,scene,.01);
// mini fridge (TOYOSET) with the fruit sticker
const fruitTex = canvasTex(256,512,(c,w,h)=>{ c.fillStyle = "#f6f6f3"; c.fillRect(0,0,w,h); c.fillStyle = "#4a6a8a"; c.font = '700 24px Arial'; c.textAlign = "center"; c.fillText("TOYOSET", w/2, 46);
  const fr = [[.42,.42,.13,"#b0303a"],[.6,.47,.11,"#e8892b"],[.36,.6,.12,"#e05a28"],[.62,.64,.09,"#7cae3a"],[.5,.55,.08,"#5d2a4a"]];
  for (const [x,y,r,col] of fr){ const g = c.createRadialGradient(x*w-r*w*.3,y*h-r*w*.3,2,x*w,y*h,r*w); g.addColorStop(0,"#fff"); g.addColorStop(.2,col); g.addColorStop(1,"#3a1a10"); c.fillStyle = g; c.beginPath(); c.arc(x*w,y*h,r*w,0,Math.PI*2); c.fill(); }
  c.fillStyle = "#3f7a2a"; for (let i=0;i<5;i++){ c.beginPath(); c.ellipse(w*(.35+i*.08),h*.33,18,8,i*.6,0,Math.PI*2); c.fill(); } });
const fridge = grp(XF-.27,0,SHZ+.05,-Math.PI/2);
box(.48,.84,.5,mat(0xf4f4f1,{roughness:.3}),0,.42,0,fridge,.02);
const fd = new THREE.Mesh(new THREE.PlaneGeometry(.44,.8), new THREE.MeshStandardMaterial({map:fruitTex, roughness:.3})); fd.position.set(0,.43,.252); fridge.add(fd);
box(.02,.2,.02,M.steel,-.2,.6,.26,fridge,.008);
blob(.65,.65,0,0,.35,fridge);
const kbin = grp(AX+.38,0,AZ+.33,0); cyl(.15,.13,.46,mat(0x7d8187,{roughness:.5}),0,.23,0,kbin,24); cyl(.16,.16,.04,mat(0x5c6066),0,.47,0,kbin,24);
const bag = cyl(.155,.14,.3,mat(0x2f7fe0,{roughness:.5, transparent:true, opacity:.9}),0,.3,.015,kbin,16); bag.scale.z = 1.04; blob(.45,.45,0,0,.3,kbin);

// ---------- lighting ----------
const hemi = new THREE.HemisphereLight(0xffffff, 0xd5cfc4, .3); scene.add(hemi);
const key = new THREE.DirectionalLight(0xffffff, .55); key.position.set(1.4,12,1.2); key.target.position.set(0,0,-.45); scene.add(key.target);
key.castShadow = true; key.shadow.mapSize.set(touch?1024:2048, touch?1024:2048); Object.assign(key.shadow.camera,{left:-6.5,right:6.5,top:6.5,bottom:-6.5,near:2,far:16}); key.shadow.bias = -.0004; key.shadow.normalBias = .015; scene.add(key);
const warm = new THREE.PointLight(0xffd59a,.55,4.5,2); warm.position.set(0,1.9,ZB+.55); scene.add(warm);
const fills = [[-1.2,-2.6],[1.2,-2.6],[-1.2,2.2],[1.2,2.2]].map(([x,z]) => { const p = new THREE.PointLight(0xf4f8ff,.22,6.5,2); p.position.set(x,2.55,z); scene.add(p); return p; });
// الانعكاسات العامة أخف على الأشياء غير المعدنية حتى يبين التباين مثل الصور
const ENV = new Map(); scene.traverse(o => { if (!o.isMesh) return; (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => { if (m.isMeshStandardMaterial && !ENV.has(m)) ENV.set(m, m.metalness > .5 ? 1 : .55); }); });
ENV.forEach((v,m) => m.envMapIntensity = v);
let lightsOn = true;
function setLights(on){
  lightsOn = on;
  ENV.forEach((v,m) => m.envMapIntensity = on ? v : v*.25);
  leds.forEach(l => l.material = on ? ledOn : ledOff); glows.forEach(g => g.visible = on);
  hemi.intensity = on ? .3 : .05; key.intensity = on ? .55 : .04; fills.forEach(f => f.intensity = on ? .22 : 0);
  warm.intensity = on ? .55 : 1.5; renderer.toneMappingExposure = on ? EXPOSURE : .32;
  scene.background.set(on ? BG_DAY : BG_NIGHT);
  $("t-lights").classList.toggle("on", !on);
  dirty = true;
}

// ---------- الأجهزة: كل لابتوب أو شاشة تفتح شغلة حقيقية ----------
// view = القسم اللي ينفتح بشاشة الجهاز (نفس أقسام الموقع)، google = متصفح Google
const DEV = {
  hp:   {view:"devices",    frame:"laptop", title:"💻 لابتوب المكتب · العمليات", chin:"HP · لابتوب المكتب", pos:V(.98,1.3,4.05), look:V(.98,1.18,4.6)},
  prn:  {view:"print",      frame:"laptop", title:"🖨️ الطابعة · EPSON WF-5620", chin:"EPSON WF-5620", pos:V(.98,1.12,3.55), look:V(.98,.82,4.3)},
  dell: {view:"decisions",  frame:"laptop", title:"⚖️ مكتب الإدارة · القرارات", chin:"DELL · لابتوب المدير", pos:V(-.675,1.02,-4.91), look:V(-.6,.9,-4.42)},
  acc:  {view:"requests",   frame:"laptop", title:"📥 لابتوب المحاسب · طلبات البوت", chin:"لابتوب المحاسب", pos:V(2.38,1.15,1.375), look:V(1.8,.9,1.375)},
  staff:{view:"assistants", frame:"laptop", title:"✣ محطة NEXUS · المساعدين", chin:"لابتوب الميز الثاني · NEXUS", pos:V(-2.38,1.15,1.375), look:V(-1.8,.9,1.375)},
  tv:   {view:"overview",   frame:"tv",     title:"🏠 يحتاج انتباهك", chin:"ساعة كركوك", pos:V(-1.1,1.62,-1.22), look:V(-2.42,1.62,-1.22)},
  mon:  {view:"tenders",    frame:"tv",     title:"📊 جدار المناقصات", chin:"شاشة المناقصات", pos:V(1.0,1.62,-3.8), look:V(2.5,1.62,-3.8)},
  arch: {view:"documents",  frame:"laptop", title:"🗄️ خزانة الأرشيف", chin:"مجرّ الأرشيف", pos:V(.98,1.3,3.45), look:V(.98,.5,4.43)},
  wall: {view:"overview",   frame:"tv",     title:"🏠 أقصى الفرات · اليوم", chin:"أقصى الفرات", pos:V(0,1.7,-3.1), look:V(0,1.72,-5.6)},
  bell: {view:"inbox",      frame:"tv",     title:"🔔 الإشعارات", chin:"جهاز الإشعارات", pos:V(.25,1.08,-4.0), look:V(.38,.82,-4.4)}
};
const VIEW_DEV = {devices:"hp", print:"prn", decisions:"dell", google:"dell", requests:"acc", assistants:"staff", overview:"wall", tenders:"mon", documents:"arch", inbox:"bell"};
// ---------- جهاز الإشعارات: الشي الوحيد الجديد بالغرفة (جرس صغير على ميز المدير) ----------
const bellDev = grp(.38,.78,-4.4,Math.PI+.2);
box(.13,.022,.1,M.black,0,.011,0,bellDev,.01);
const bellDome = new THREE.Mesh(new THREE.SphereGeometry(.042,24,12,0,Math.PI*2,0,Math.PI/2), mat(0xc9953e,{roughness:.35,metalness:.85}));
bellDome.position.set(0,.022,0); bellDome.castShadow = true; bellDev.add(bellDome);
sph(.009,mat(0xe9c77e,{roughness:.3,metalness:.9}),0,.068,0,bellDev,12);
const bellLedM = new THREE.MeshBasicMaterial({color:0x3a3f45, toneMapped:false});
const bellLed = new THREE.Mesh(new THREE.CircleGeometry(.008,16), bellLedM); bellLed.rotation.x = -Math.PI/2; bellLed.position.set(.045,.0225,.03); bellDev.add(bellLed);
const bellGlow = new THREE.Mesh(new THREE.CircleGeometry(.09,24), new THREE.MeshBasicMaterial({color:0xff8a7e, transparent:true, opacity:.28, depthWrite:false, toneMapped:false}));
bellGlow.rotation.x = -Math.PI/2; bellGlow.position.y = .0235; bellGlow.visible = false; bellDev.add(bellGlow);
const HOT = {
  hp:{name:"💻 العمليات", at:V(.98,1.62,4.4), obj:hpLaptop, act:()=>openDevice("hp")},
  printer:{name:"🖨️ الطابعة", at:V(.98,.62,4.12), obj:epson, act:()=>openDevice("prn")},
  dell:{name:"⚖️ القرارات", at:V(-.62,1.1,-4.5), obj:dellLaptop, act:()=>openDevice("dell")},
  bell:{name:"🔔 الإشعارات", at:V(.38,1.0,-4.4), obj:bellDev, act:()=>openDevice("bell")},
  acc:{name:"📥 الطلبات", at:V(1.85,1.22,1.375), obj:accLap, act:()=>openDevice("acc")},
  staff:{name:"✣ NEXUS", at:V(-1.85,1.22,1.375), obj:staffLap, act:()=>openDevice("staff")},
  tv:{label:false, obj:tv, act:()=>openDevice("tv")},
  drawer:{name:"🗄️ الأرشيف", at:V(1.2,.3,4.12), obj:drawers, act:()=>openDevice("arch")},
  projects:{label:false, obj:posters, act:()=>openDevice("arch")},
  logo:{label:false, obj:marble, act:()=>openDevice("wall")},
  mon:{name:"📊 المناقصات", at:V(2.4,2.2,-3.8), obj:mon, act:()=>openDevice("mon")},
  boss:{label:false, obj:boss, act:()=>toast("👋 المدير المفوض: حسين حمود عبد")},
  lights:{label:false, obj:ledBackLeft, act:()=>setLights(!lightsOn)}
};
const spotsEl = $("spots");
Object.entries(HOT).forEach(([k,h])=>{
  h.obj.traverse(o => { o.userData.hot = k; });
  if (h.label === false) return;
  const b = document.createElement("button"); b.type = "button"; b.className = "spot"; b.textContent = h.name; b.hidden = true;
  b.addEventListener("click", h.act); spotsEl.appendChild(b); h.el = b;
});
function setBadge(n, k){ const h = HOT[k || "acc"]; if (h && h.el) h.el.innerHTML = esc(h.name) + (n ? ` <b class="sbadge">${n > 99 ? "99+" : n}</b>` : ""); }
const shown = o => { for (; o; o = o.parent) if (!o.visible) return false; return true; };
const meshes = []; scene.traverse(o => { if (o.isMesh) meshes.push(o); });
const floors = new Set([floorA, floorB, vin]);
const ray = new THREE.Raycaster(), ptr = new THREE.Vector2(); let down = null;
function firstHit(e){
  const r = canvas.getBoundingClientRect(); ptr.set(((e.clientX-r.left)/r.width)*2-1, -((e.clientY-r.top)/r.height)*2+1); ray.setFromCamera(ptr,camera);
  return ray.intersectObjects(meshes.filter(shown), false)[0] || null;
}
canvas.addEventListener("pointerdown", e => down = {x:e.clientX, y:e.clientY});
canvas.addEventListener("pointerup", e => {
  if (!down) return; const mv = Math.hypot(e.clientX-down.x, e.clientY-down.y); down = null; if (mv >= 6 || devKey) return;
  const hit = firstHit(e); if (!hit) return;
  const k = hit.object.userData.hot; if (k) { HOT[k].act(); return; }
  if (floors.has(hit.object)) walkHere(hit.point);
});
const hiMat = new THREE.MeshBasicMaterial({color:0xe9c77e, transparent:true, opacity:.13, depthWrite:false, toneMapped:false});
const hiBox = noPick(new THREE.Mesh(new THREE.BoxGeometry(1,1,1), hiMat)); hiBox.visible = false; scene.add(hiBox);
const hiEdge = noPick(new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1,1,1)), new THREE.LineBasicMaterial({color:0xe9c77e, transparent:true, opacity:.7, toneMapped:false}))); hiBox.add(hiEdge);
let hiKey = null; const bb = new THREE.Box3(), bs = new THREE.Vector3(), bc = new THREE.Vector3();
function highlight(k){ if (k === hiKey) return; hiKey = k; const h = k && HOT[k]; if (!h || h.label === false && k !== "tv" && k !== "mon") { hiBox.visible = false; dirty = true; return; }
  bb.setFromObject(h.obj); bb.getSize(bs); bb.getCenter(bc); hiBox.position.copy(bc); hiBox.scale.set(bs.x+.04, bs.y+.04, bs.z+.04); hiBox.visible = true; dirty = true; }
canvas.addEventListener("pointermove", e => { if (e.pointerType !== "mouse" || down) return; const hit = firstHit(e); const k = hit && hit.object.userData.hot; highlight(devKey ? null : k || null); canvas.style.cursor = k ? "pointer" : hit && floors.has(hit.object) ? "crosshair" : "grab"; });
canvas.addEventListener("pointerleave", () => highlight(null));
$("t-lights").addEventListener("click", () => setLights(!lightsOn));

// ---------- التحكم: من فوك، أو تتمشى بنفسك ----------
const TGT = V(0,.35,-.45);
const OVER_POS = V(5.6,8.2,7.6);
const LIM_OVER = {minDistance:6, maxDistance:20, minPolarAngle:.15, maxPolarAngle:1.22, minAzimuthAngle:-Infinity, maxAzimuthAngle:Infinity, enableZoom:true, enableRotate:true, rotateSpeed:.7};
const LIM_WALK = {minDistance:.01, maxDistance:.01, minPolarAngle:.3, maxPolarAngle:2.6, minAzimuthAngle:-Infinity, maxAzimuthAngle:Infinity, enableZoom:false, enableRotate:true, rotateSpeed:-.4};
const LIM_LOCK = {minDistance:.01, maxDistance:.01, enableZoom:false, enableRotate:false};
const EYE = 1.6;
const STANDS = [
  {name:"من الباب", pos:[-2.45,EYE,3.5], look:[0,1.2,-5.6]},
  {name:"قدام مكتب المدير", pos:[0,1.55,-2.5], look:[0,1.55,-5.6]},
  {name:"من كرسي المدير", pos:[0,EYE,-3.95], look:[-.1,1.05,4.7]},
  {name:"الطابعة والضيافة", pos:[.3,1.55,3.95], look:[2.95,1.05,4.05]},
  {name:"مكتب المحاسب", pos:[.05,EYE,-.25], look:[2.3,.9,1.6]},
  {name:"الجلسة", pos:[-1.3,1.3,-1.4], look:[2.4,.95,-2.7]}
];
const HINT_WALK = touch ? "حرّك العصا حتى تمشي · اسحب حتى تتلفت · دوس عالأرض وتمشي لهناك" : "امشي بالأسهم أو W A S D · اسحب حتى تتلفت · دوس عالأرض وتمشي لهناك";
const HINT_OVER = "دوس على الأرض حتى تنزل وتتمشى · اسحب حتى تدوّر · دوس على أي لابتوب";
let mode = "walk", standIx = 0, tween = null;
function glideTo(pos, tgt, lim, dur, done){
  controls.enabled = false;
  tween = {t0:performance.now(), dur:reduced ? 1 : (dur||1000), fp:camera.position.clone(), ft:controls.target.clone(), tp:pos.clone(), tt:tgt.clone(), lim, done};
  dirty = true;
}
const lookTarget = (pos, look) => pos.clone().add(look.clone().sub(pos).normalize().multiplyScalar(.01));
function modeUI(){
  $("t-over").classList.toggle("on", mode === "over"); $("t-walk").classList.toggle("on", mode === "walk");
  $("joy").hidden = !(touch && mode === "walk");
  $("hint").textContent = mode === "walk" ? HINT_WALK : HINT_OVER;
}
function standAt(i){
  closeDevice(true);
  standIx = (i + STANDS.length) % STANDS.length; walkTo = null; marker.visible = false;
  const s = STANDS[standIx], pos = V(...s.pos);
  mode = "walk"; modeUI();
  glideTo(pos, lookTarget(pos, V(...s.look)), LIM_WALK, 1100);
  $("t-stations").querySelectorAll("button").forEach((b,k) => b.classList.toggle("on", k === standIx));
  $("t-stations").hidden = true; $("t-places").classList.remove("on");
}
function setMode(m){
  closeDevice(true); walkTo = null; marker.visible = false;
  if (m === "walk") { if (mode !== "walk") standAt(standIx); return; }
  mode = "over"; modeUI();
  glideTo(OVER_POS.clone(), TGT.clone(), LIM_OVER, 1100);
}
$("t-stations").innerHTML = STANDS.map((s,i) => `<button class="tool" type="button" data-st="${i}">${esc(s.name)}</button>`).join("");
$("t-stations").addEventListener("click", e => { const b = e.target.closest("[data-st]"); if (b) standAt(+b.dataset.st); });
$("t-places").addEventListener("click", () => { const open = $("t-stations").hidden; $("t-stations").hidden = !open; $("t-places").classList.toggle("on", open); });
$("t-over").addEventListener("click", () => setMode("over"));
$("t-walk").addEventListener("click", () => setMode("walk"));

// ---------- المشي: الحيطان والأثاث يوكفوك ----------
const BODY = .26;
const ZONES = [{x0:-XB+BODY, x1:XB-BODY, z0:ZB+BODY, z1:ZC1}, {x0:-XF+BODY, x1:XF-BODY, z0:ZC0, z1:ZE-BODY}];
const BLOCK = [ // [x0, z0, x1, z1]
  [-1.1,ZB,1.1,-3.95], [1.1,-4.85,1.55,-4.38], [-.45,-3.8,.45,-3.25], [-2.5,-2.95,-1.58,-.7], [1.58,-2.95,2.5,-.7],
  [-2.95,.6,-1.45,2.2], [1.45,.6,2.95,2.2], [.15,4.15,1.72,4.7], [-.95,4.08,.12,4.7],
  [AX,AZ-.05,XF,AZ+.08], [1.72,2.75,2.3,3.48], [2.38,3.95,XF,4.55], [2.35,ZC0,XF,ZC1], [-XF,ZC0,-2.35,ZC1]
];
const ROUND = [[0,-2.66,.52],[-1.92,-3.74,.5],[1.92,-3.74,.5],[-1.45,-3.08,.24],[2.12,-3.12,.24],[-2.17,-5.2,.22],[2.17,-5.2,.22],[-2.62,.12,.17],[AX+.38,AZ+.33,.18]];
function resolve(p){
  for (let it=0; it<3; it++){
    for (const [x0,z0,x1,z1] of BLOCK){
      const cx = Math.max(x0,Math.min(p.x,x1)), cz = Math.max(z0,Math.min(p.z,z1)), dx = p.x-cx, dz = p.z-cz, d = Math.hypot(dx,dz);
      if (d >= BODY) continue;
      if (d < 1e-6) { const [g,sx,sz] = [[p.x-x0,-1,0],[x1-p.x,1,0],[p.z-z0,0,-1],[z1-p.z,0,1]].sort((a,b) => a[0]-b[0])[0]; p.x += sx*(g+BODY); p.z += sz*(g+BODY); }
      else { p.x = cx + dx/d*BODY; p.z = cz + dz/d*BODY; }
    }
    for (const [cx,cz,r] of ROUND){ const dx = p.x-cx, dz = p.z-cz, d = Math.hypot(dx,dz) || 1e-6, m = r+BODY; if (d < m) { p.x = cx + dx/d*m; p.z = cz + dz/d*m; } }
    let best = null, bd = Infinity;
    for (const Z of ZONES){ const x = Math.max(Z.x0,Math.min(p.x,Z.x1)), z = Math.max(Z.z0,Math.min(p.z,Z.z1)), d = (x-p.x)**2 + (z-p.z)**2; if (d < bd) { bd = d; best = [x,z]; } }
    p.x = best[0]; p.z = best[1];
  }
  return p;
}
function moveBy(dx, dz){
  const p = resolve(V(camera.position.x+dx, camera.position.y, camera.position.z+dz));
  const mx = p.x-camera.position.x, mz = p.z-camera.position.z;
  camera.position.x += mx; camera.position.z += mz; controls.target.x += mx; controls.target.z += mz; dirty = true;
  return Math.hypot(mx,mz);
}
function yaw(a){ const off = controls.target.clone().sub(camera.position).applyAxisAngle(UPV, a); controls.target.copy(camera.position).add(off); dirty = true; }
const marker = noPick(new THREE.Mesh(new THREE.RingGeometry(.11,.16,40), new THREE.MeshBasicMaterial({color:0xe9c77e, transparent:true, opacity:.9, depthWrite:false, toneMapped:false})));
marker.rotation.x = -Math.PI/2; marker.visible = false; scene.add(marker);
let walkTo = null, stuck = 0;
function walkHere(point){
  const p = resolve(V(point.x, 0, point.z));
  if (mode === "walk") { walkTo = p; stuck = 0; marker.position.set(p.x,.012,p.z); marker.visible = true; dirty = true; return; }
  // من فوك: تنزل بالمكان اللي دست عليه، ووجهك بنفس الاتجاه
  const pos = V(p.x, EYE, p.z), dir = V(p.x-camera.position.x, 0, p.z-camera.position.z).normalize();
  mode = "walk"; modeUI();
  glideTo(pos, pos.clone().add(V(dir.x, -.12, dir.z).normalize().multiplyScalar(.01)), LIM_WALK, 1200);
}
const keys = new Set();
const typing = e => /^(INPUT|TEXTAREA|SELECT)$/.test((e.target && e.target.tagName) || "") || (e.target && e.target.isContentEditable);
document.addEventListener("keydown", e => {
  if (!running || devKey || typing(e) || e.ctrlKey || e.metaKey || e.altKey) return;
  if (["KeyW","KeyA","KeyS","KeyD","ArrowUp","ArrowDown","ArrowLeft","ArrowRight","ShiftLeft","ShiftRight"].includes(e.code)) { keys.add(e.code); if (e.code.startsWith("Arrow")) e.preventDefault(); if (mode !== "walk" && !e.code.startsWith("Shift")) setMode("walk"); }
});
document.addEventListener("keyup", e => keys.delete(e.code));
window.addEventListener("blur", () => keys.clear());
// عصا التحكم بالموبايل
const joyEl = $("joy"), knob = joyEl.querySelector("i"), joy = {x:0, y:0}; let joyId = null;
function joyMove(e){ const r = joyEl.getBoundingClientRect(), max = r.width/2 - 20; let dx = e.clientX - (r.left + r.width/2), dy = e.clientY - (r.top + r.height/2); const d = Math.hypot(dx,dy); if (d > max) { dx *= max/d; dy *= max/d; } joy.x = dx/max; joy.y = dy/max; knob.style.transform = `translate(${dx}px,${dy}px)`; walkTo = null; marker.visible = false; }
joyEl.addEventListener("pointerdown", e => { joyId = e.pointerId; joyEl.setPointerCapture(e.pointerId); joyMove(e); });
joyEl.addEventListener("pointermove", e => { if (e.pointerId === joyId) joyMove(e); });
["pointerup","pointercancel","lostpointercapture"].forEach(t => joyEl.addEventListener(t, e => { if (e.pointerId !== joyId) return; joyId = null; joy.x = joy.y = 0; knob.style.transform = ""; }));
const fwd = new THREE.Vector3();
function stepWalk(dt){
  if (mode !== "walk" || tween || devKey) return;
  let f = -joy.y, s = joy.x, turn = 0;
  if (keys.has("KeyW") || keys.has("ArrowUp")) f += 1; if (keys.has("KeyS") || keys.has("ArrowDown")) f -= 1;
  if (keys.has("KeyD")) s += 1; if (keys.has("KeyA")) s -= 1;
  if (keys.has("ArrowLeft")) turn += 1; if (keys.has("ArrowRight")) turn -= 1;
  if (turn) yaw(turn*1.7*dt);
  if (Math.abs(f) > .05 || Math.abs(s) > .05) {
    walkTo = null; marker.visible = false;
    camera.getWorldDirection(fwd); fwd.y = 0; fwd.normalize();
    const sp = (keys.has("ShiftLeft") || keys.has("ShiftRight") ? 3 : 1.7) * dt, len = Math.min(1, Math.hypot(f,s)), n = Math.hypot(f,s) || 1;
    moveBy((fwd.x*f/n - fwd.z*s/n)*sp*len, (fwd.z*f/n + fwd.x*s/n)*sp*len);
  } else if (walkTo) {
    const dx = walkTo.x-camera.position.x, dz = walkTo.z-camera.position.z, d = Math.hypot(dx,dz);
    if (d < .06) { walkTo = null; marker.visible = false; dirty = true; return; }
    const st = Math.min(d, 1.9*dt), moved = moveBy(dx/d*st, dz/d*st);
    stuck = moved < st*.3 ? stuck+1 : 0; if (stuck > 8) { walkTo = null; marker.visible = false; }
  }
}

// ---------- شاشة الجهاز: القسم الحقيقي ينفتح داخل اللابتوب أو الشاشة ----------
// igu=1 يخلي Google ينفتح داخل الصفحة؛ إذا ما طلع، زر ↗ يفتحه بصفحة جديدة
const GHOME = "https://www.google.com/?igu=1&hl=ar";
const gsearch = (q, inside) => "https://www.google.com/search?" + (inside ? "igu=1&" : "") + "hl=ar&q=" + encodeURIComponent(q);
const APPS = [
  ["📧","Gmail","https://mail.google.com/"], ["🗂️","الأرشيف","@"+ARCHIVE_IN], ["📁","Drive ↗","https://drive.google.com/"],
  ["📄","Docs","https://docs.google.com/document/"], ["📊","Sheets","https://docs.google.com/spreadsheets/"], ["📅","التقويم","https://calendar.google.com/"],
  ["🗺️","الخرائط","https://www.google.com/maps"], ["🌐","الترجمة","https://translate.google.com/?sl=auto&tl=ar"], ["▶️","YouTube","https://www.youtube.com/"],
  ["📡","المنصة","https://itp.iq/"], ["✣","NEXUS","#staff"], ["⚖️","القرارات","#dell"], ["💻","العمليات","#hp"], ["🖨️","الطابعة","#prn"]
];
const devEl = $("dev"), devSlot = $("dev-slot"), lapFrame = $("lap-frame");
let devKey = null, devBack = null, devSection = null, lapQ = "", lapUrl = "";
// يفتح رابط داخل شاشة اللابتوب. مواقع كثيرة (Gmail، Drive الكامل...) ما تقبل تنفتح داخل موقع ثاني، فزر ↗ يفتحها بصفحة جديدة
function lapGo(u){ lapUrl = u; lapQ = ""; lapFrame.src = u; }
const extUrl = u => u === ARCHIVE_IN ? ARCHIVE : u.replace(/([?&])igu=1&?/, "$1");
/** يحوّل اللابتوب المفتوح لمتصفح (وزر ↩ يرجّعه لشغلته). */
function toBrowser(u){
  if (!devKey || DEV[devKey].frame !== "laptop") return;
  if (devSection) { app.detach(devSection); devSection = null; }
  devEl.className = "dev laptop google"; $("lap-sec").hidden = DEV[devKey].view === "google"; setView("google");
  if (u) lapGo(u); else if (!lapFrame.getAttribute("src")) lapGo(GHOME);
}
$("lap-dock").innerHTML = APPS.map(([ic,n,u]) => u[0] === "@"
  ? `<button type="button" class="lap-app" data-go="${esc(u.slice(1))}"><i>${ic}</i>${esc(n)}</button>`
  : u[0] === "#"
  ? `<button type="button" class="lap-app" data-in="${u.slice(1)}"><i>${ic}</i>${esc(n)}</button>`
  : `<a class="lap-app" href="${esc(u)}" target="_blank" rel="noopener"><i>${ic}</i>${esc(n)}</a>`).join("");
function setView(v){ app.onView(v); }
// زر الرجوع بالموبايل يسكّر شاشة الجهاز ويرجعك للمكتب، مو يطلعك من الموقع
let skipPop = false;
window.addEventListener("popstate", e => { if (skipPop) { skipPop = false; return; } if (devKey && !(e.state && e.state.dev)) closeDevice(false, "pop"); });
function openDevice(key){
  const D = DEV[key]; if (!D || devKey === key) return;
  if (!app.allowed(D.view)) { toast("هذا لحارث بس"); return; }
  highlight(null);
  if (devKey) closeDevice(true, "switch");
  walkTo = null; marker.visible = false; keys.clear();
  devKey = key;
  devBack = {pos:camera.position.clone(), tgt:controls.target.clone(), lim:mode === "walk" ? LIM_WALK : LIM_OVER};
  glideTo(D.pos, lookTarget(D.pos, D.look), LIM_LOCK, 850, () => { if (devKey === key) showDevice(key); });
}
function showDevice(key){
  const D = DEV[key], g = D.view === "google";
  devEl.className = "dev " + D.frame + (g ? " google" : "");
  $("dev-title").textContent = D.title; $("dev-name").textContent = D.chin;
  $("lap-sec").hidden = true; archDrawer.position.z = key === "arch" ? .22 : 0; dirty = true;
  if (g) { if (D.src) lapGo(D.src); else if (!lapFrame.getAttribute("src")) lapGo(GHOME); if (!touch && !D.src) setTimeout(() => $("lap-q").focus(), 60); setView("google"); }
  else { devSection = app.attach(D.view, devSlot); devSlot.scrollTop = 0; setView(D.view); }
  const h = "#office/" + (g ? "google" : D.view);
  if (history.state && history.state.dev) history.replaceState({dev:key}, "", h); else history.pushState({dev:key}, "", h);
  devEl.hidden = false;
}
function closeDevice(instant, why){
  if (!devKey) return; devKey = null; devEl.hidden = true; archDrawer.position.z = 0; dirty = true;
  if (devSection) { app.detach(devSection); devSection = null; }
  setView("office");
  if (!why && history.state && history.state.dev) { skipPop = true; history.back(); }
  if (!devBack) return;
  if (instant) { tween = null; camera.position.copy(devBack.pos); controls.target.copy(devBack.tgt); Object.assign(controls, devBack.lim); controls.enabled = true; controls.update(); dirty = true; }
  else glideTo(devBack.pos, devBack.tgt, devBack.lim, 800);
}
$("lap-f").addEventListener("submit", e => {
  e.preventDefault(); const q = $("lap-q").value.trim(); if (!q) return;
  if (!/\s/.test(q) && /^(https?:\/\/)?[\w-]+(\.[\w-]+)+([\/?#]\S*)?$/i.test(q)) { lapGo(/^https?:/i.test(q) ? q : "https://" + q); if (touch) $("lap-q").blur(); return; }
  lapUrl = ""; lapQ = q; lapFrame.src = gsearch(q, true); if (touch) $("lap-q").blur();
});
$("lap-home").addEventListener("click", () => { $("lap-q").value = ""; lapGo(GHOME); });
$("lap-out").addEventListener("click", () => window.open(lapQ ? gsearch(lapQ) : lapUrl ? extUrl(lapUrl) : "https://www.google.com/", "_blank", "noopener"));
$("dev-web").addEventListener("click", () => toBrowser());
$("lap-sec").addEventListener("click", () => { if (devKey) showDevice(devKey); });
$("dev-x").addEventListener("click", () => closeDevice());
devEl.addEventListener("click", e => { if (e.target === devEl) closeDevice(); });
$("lap-dock").addEventListener("click", e => { const go = e.target.closest("[data-go]"); if (go) return lapGo(go.dataset.go); const b = e.target.closest("[data-in]"); if (!b) return; const k = b.dataset.in; if (k === "dell") { $("lap-sec").click(); return; } closeDevice(true); setTimeout(() => openDevice(k), 30); });
document.addEventListener("keydown", e => { if (e.key === "Escape" && devKey) closeDevice(); });

// ---------- reactions to real commands ----------
function setScreen(m, text){ screenState = {mode:m, text:text||""}; redraw(screenTex); }
function printOnce(){ setScreen("busy","جاري الطباعة…"); ledM.color.set(0x2c6fae); printAnim = {t0:performance.now()+500, dur:reduced ? 10 : 2200}; paper.visible = false; dirty = true; }
const CMD_SCREEN = {lock:"🔒 الشاشة مقفولة", sleep:"🌙 نايم", restart:"🔄 إعادة تشغيل…", shutdown:"⏻ دا ينطفي…", status:"💻 تقرير الحالة…", docs:"⏰ فحص المستمسكات…", text:"📩 رسالة وصلت"};

// ---------- loop: يرسم بس لمّا يتغير شي، ويوقف لمّا تطلع من القسم ----------
function resize(){ const w = stage.clientWidth, h = stage.clientHeight; if (!w || !h) return; renderer.setSize(w,h,false); camera.aspect = w/h; camera.fov = w/h < 1 ? 66 : 50; camera.updateProjectionMatrix(); dirty = true; }
new ResizeObserver(resize).observe(stage); resize();
const v3 = new THREE.Vector3(), tmp = new THREE.Vector3();
let lastMin = -1, lastBusy = 0, lastT = 0, running = false;
function updateSides(){ for (const s of SIDES) s.g.visible = tmp.copy(camera.position).sub(s.p).dot(s.n) > 0; }
function updateLabels(){
  const r = canvas.getBoundingClientRect();
  Object.values(HOT).forEach(h => { if (!h.el) return; v3.copy(h.at).project(camera);
    const vis = !devKey && shown(h.obj) && v3.z < 1 && Math.abs(v3.x) < 1.02 && Math.abs(v3.y) < 1.02 && (mode !== "walk" || camera.position.distanceTo(h.at) < 6.5);
    h.el.hidden = !vis; if (vis) h.el.style.transform = `translate(${(v3.x*.5+.5)*r.width}px,${(-v3.y*.5+.5)*r.height}px) translate(-50%,-50%)`; });
}
function tick(now){
  if (!running) return;
  requestAnimationFrame(tick);
  const dt = Math.min(.05, lastT ? (now-lastT)/1000 : 0); lastT = now;
  if (tween) {
    const k = Math.min(1,(now-tween.t0)/tween.dur), e = k < .5 ? 2*k*k : 1-Math.pow(-2*k+2,2)/2;
    camera.position.lerpVectors(tween.fp,tween.tp,e); controls.target.lerpVectors(tween.ft,tween.tt,e); camera.lookAt(controls.target); dirty = true;
    if (k >= 1) { const done = tween.done; Object.assign(controls, tween.lim); tween = null; controls.enabled = true; controls.update(); if (done) done(); }
  } else {
    stepWalk(dt);
    if (controls.update()) dirty = true;
  }
  if (printAnim) { const k = (now-printAnim.t0)/printAnim.dur; dirty = true;
    if (k >= 0) { paper.visible = true; const e = Math.min(1,k); paper.position.set(0,.11,.06+.22*e); paper.rotation.x = .05*e; }
    if (k >= 1) { printAnim = null; ledM.color.set(0x2fbf71); setScreen("done","انرسلت للطابعة ✓"); setTimeout(()=>setScreen("home"), 2500); } }
  if (screenState.mode === "busy" && now - lastBusy > 100) { lastBusy = now; redraw(screenTex); }
  if (!reduced && now - lastTv > 140) { lastTv = now; redraw(monTex); }
  const t = kirkukNow();
  if (t.m !== lastMin) { lastMin = t.m; redraw(tvTex); redraw(staffTex); if (screenState.mode === "home") redraw(screenTex); }
  if (!dirty) return;
  dirty = false;
  updateSides();
  renderer.render(scene,camera);
  updateLabels();
}
renderer.shadowMap.needsUpdate = true;
// أول ما يفتح: واكف بباب المكتب
const s0 = STANDS[0], p0 = V(...s0.pos);
camera.position.copy(p0); controls.target.copy(lookTarget(p0, V(...s0.look))); Object.assign(controls, LIM_WALK); controls.update(); modeUI();
function refreshData(){ redraw(accTex); redraw(staffTex); setBadge((S.requests||[]).filter(r => r.status === "جديد").length); }
refreshData();
fontsReady.then(()=>{ redraw(screenTex); redraw(tvTex); redraw(monTex); refreshData(); });

// حالة الطابعة الحقيقية: الضوء يتبع آخر نتيجة مؤكدة، و«ما ندري» رمادي (أبداً ما يبين شغّالة بدون تأكيد)
const PRN_COL = {ok:0x2fbf71, busy:0x2c6fae, fail:0xd9534a, unknown:0x6b7076, off:0x3a3f45};
function printerState(st){ if (printAnim) return; ledM.color.set(PRN_COL[st] || PRN_COL.unknown); dirty = true; }
function notifyCount(n){ bellLedM.color.set(n ? 0xff6b5e : 0x3a3f45); bellGlow.visible = !!n; setBadge(n, "bell"); dirty = true; }
window.__office3d = {
  active(on){ if (on && !running) { running = true; lastT = 0; resize(); dirty = true; requestAnimationFrame(tick); } else if (!on) { running = false; keys.clear(); } },
  status(st){ laptopLine = st; if (screenState.mode === "home") redraw(screenTex); redraw(staffTex); },
  tenders(open, soon, top, all, stats){ tvData = {open, soon, top, all: all || [], stats: stats || null}; redraw(monTex); redraw(staffTex); },
  data: refreshData,
  openView(v){ const k = VIEW_DEV[v]; if (k) openDevice(k); },
  close(instant){ closeDevice(instant); },
  printer: printerState,
  notify: notifyCount,
  requests(n){ setBadge(n, "acc"); redraw(accTex); dirty = true; },
  decisions(n){ setBadge(n, "dell"); },
  newTenders(n){ setBadge(n, "mon"); },
  isOpen(){ return !!devKey; },
  cmd(c){ if (c === "print") return printOnce(); const s = CMD_SCREEN[c]; if (s) { setScreen("done", s); setTimeout(()=>setScreen("home"), 3000); } }
};
window.__office3d.active(true);
}
build3D();
return window.__office3d;
};
