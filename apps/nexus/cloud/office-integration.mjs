// Add only launch/lifecycle hooks to the live office HTML. The scene and controls remain upstream.
const OFFICE_LIMIT = 1024 * 1024;
const style = `<style id="nexus-bridge-style">
.dev.nexus-active #dev-slot,.dev.nexus-active #lap-frame,.dev.nexus-active #lap-dock,.dev.nexus-active .lap-g,.dev.nexus-active #dev-web{display:none!important}
.dev.nexus-active .dev-title{display:block!important}
.nexus-frame{flex:1;min-height:0;width:100%;border:0;background:#09141e}
.nexus-tools{display:flex;gap:4px;align-items:center}.nexus-tools button{font:inherit;font-size:12px;cursor:pointer;border:1px solid #b7bec4;border-radius:6px;padding:5px 8px;background:#fff;color:#1d2124}
</style>`;
// This code runs inside the existing office closure, without exposing credentials or scene internals.
const authBridge = `
// nexus-bridge: shared-origin session exchange; no PIN in URLs, messages or frame storage.
let nexusAuthEpoch = 0, nexusAuthChain = Promise.resolve();
function nexusEndSession(){
  nexusAuthEpoch++;
  window.dispatchEvent(new Event('aqsa-nexus:clear'));
  const cleanup = async ()=>{
    try {
      const me = await fetch('/api/me', {credentials:'same-origin'});
      if (me.ok) { const a = await me.json(); await fetch('/api/logout', {method:'POST',credentials:'same-origin',headers:{'X-CSRF-Token':a.csrf}}); }
    } catch (_) {}
  };
  nexusAuthChain = nexusAuthChain.catch(()=>{}).then(cleanup);
  return nexusAuthChain;
}
function nexusEnsureSession(){
  const epoch = nexusAuthEpoch, pin = getPin();
  const ensure = async ()=>{
    if (epoch !== nexusAuthEpoch || !pin || !S.status) throw new Error('سجل الدخول إلى المكتب أولاً');
    const expected = S.owner === false ? 'manager' : 'owner';
    const me = await fetch('/api/me',{credentials:'same-origin'});
    if (me.ok) { const a = await me.json(); if (epoch !== nexusAuthEpoch) throw new Error('تغيّرت الجلسة'); if (a.user.username === expected) return; }
    if (epoch !== nexusAuthEpoch) throw new Error('تغيّرت الجلسة');
    const login = await fetch('/api/login',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:pin})});
    if (epoch !== nexusAuthEpoch) throw new Error('تغيّرت الجلسة');
    if (!login.ok) throw new Error(login.status === 429 ? 'انتظر قبل محاولة الدخول مجدداً' : 'تعذر فتح جلسة NEXUS؛ تحقق من رمز المكتب');
  };
  const task = nexusAuthChain.catch(()=>{}).then(ensure);
  nexusAuthChain = task.catch(()=>{});
  return task;
}
`;
const deviceBridge = `
// nexus-bridge: reuse showDevice/openDevice/closeDevice and their camera/history lifecycle.
const NEXUS_DEVICES = {hp:'command', staff:'command', mon:'tenders', arch:'archive'};
const nexusFrame = document.createElement('iframe');
nexusFrame.id = 'nexus-frame'; nexusFrame.className = 'nexus-frame';
nexusFrame.title = 'AQSA NEXUS — نظام أقصى الفرات'; nexusFrame.hidden = true;
nexusFrame.setAttribute('referrerpolicy','same-origin');
devSlot.before(nexusFrame);
const nexusTools = document.createElement('div'); nexusTools.className = 'nexus-tools'; nexusTools.hidden = true;
const nexusLaunch = document.createElement('button'); nexusLaunch.type = 'button'; nexusLaunch.textContent = 'NEXUS';
const nexusOriginal = document.createElement('button'); nexusOriginal.type = 'button';
nexusTools.append(nexusLaunch,nexusOriginal); devEl.querySelector('.dev-bar').append(nexusTools);
let nexusSkip = false, nexusTarget = 'command', nexusReady = false, nexusTicket = 0;
function nexusDeactivate(){ nexusTicket++; devEl.classList.remove('nexus-active'); nexusFrame.hidden = true; }
function nexusNavigate(){ if (nexusReady && !nexusFrame.hidden) nexusFrame.contentWindow.postMessage({type:'aqsa-nexus:navigate',page:nexusTarget},location.origin); }
async function nexusMount(key){
  const page = NEXUS_DEVICES[key]; nexusTools.hidden = !page;
  if (!page) { nexusDeactivate(); return; }
  nexusOriginal.textContent = key === 'hp' ? 'الأوامر والطباعة' : key === 'mon' ? 'شاشة المكتب الأصلية' : key === 'arch' ? 'أرشيف Drive' : 'لوحة المكتب الأصلية';
  if (nexusSkip) { nexusSkip = false; nexusDeactivate(); return; }
  const ticket = ++nexusTicket;
  try {
    await nexusEnsureSession();
    if (ticket !== nexusTicket || devKey !== key || devEl.hidden) return;
    nexusTarget = page; devEl.classList.add('nexus-active'); nexusFrame.hidden = false;
    $('dev-title').textContent = 'AQSA NEXUS';
    if (!nexusFrame.hasAttribute('src')) nexusFrame.src = '/nexus';
    else nexusNavigate();
  } catch (error) { if (ticket === nexusTicket) { nexusDeactivate(); toast(error.message,true); } }
}
nexusLaunch.addEventListener('click',()=>{ if (devKey) void nexusMount(devKey); });
nexusOriginal.addEventListener('click',()=>{ if (devKey) { nexusSkip = true; nexusDeactivate(); showDevice(devKey); } });
// The NEXUS dock tile must also work when hp already shows its original commands.
$('lap-dock').addEventListener('click',e=>{
  if(!e.target.closest('[data-in="nexus"]'))return;
  e.stopImmediatePropagation();if(NEXUS_DEVICES[devKey])void nexusMount(devKey);else openDevice('hp');
},true);
new MutationObserver(()=>{ if (devEl.hidden) { nexusDeactivate(); nexusTools.hidden = true; } }).observe(devEl,{attributes:true,attributeFilter:['hidden']});
window.addEventListener('aqsa-nexus:clear',()=>{ nexusDeactivate(); nexusReady = false; nexusFrame.removeAttribute('src'); });
window.addEventListener('message', e=>{
  if (e.origin !== location.origin || e.source !== nexusFrame.contentWindow || !e.data) return;
  if (e.data.type === 'aqsa-nexus:ready') { nexusReady = true; nexusNavigate(); }
  if (e.data.type === 'aqsa-nexus:close') closeDevice();
  if (e.data.type === 'aqsa-nexus:auth-lost') { store(PIN_KEY,''); S.owner = undefined; S.status = null; showGate('انتهت جلسة NEXUS. ادخل رمز المكتب مجدداً.'); }
});
`;
function once(html,marker,replacement){const pos=html.indexOf(marker);if(pos<0||html.indexOf(marker,pos+marker.length)>=0)throw new Error('Office integration anchor changed');return html.slice(0,pos)+replacement+html.slice(pos+marker.length)}
export function integrateOffice(html){
  html=once(html,'</head>',style+'</head>');
  html=once(html,'// ---------- state ----------',authBridge+'\n// ---------- state ----------');
  html=once(html,'function showGate(msg){','function showGate(msg){\n  void nexusEndSession();');
  html=once(html,'// زر الرجوع بالموبايل يسكّر شاشة الجهاز ويرجعك للمكتب، مو يطلعك من الموقع',deviceBridge+'\n// زر الرجوع بالموبايل يسكّر شاشة الجهاز ويرجعك للمكتب، مو يطلعك من الموقع');
  html=once(html,'  devEl.hidden = false;','  devEl.hidden = false;\n  void nexusMount(key);');
  html=once(html,'obj:epson, act:()=>openDevice("hp")','obj:epson, act:()=>{ nexusSkip = true; openDevice("hp"); }');
  // The existing owner PIN form never hid its gate after a successful login.
  html=once(html,'try { await refreshStatus(); toast("أهلاً، انربط هذا الجهاز ✓"); startApp(); }','try { await refreshStatus(); $("v-gate").hidden = true; toast("أهلاً، انربط هذا الجهاز ✓"); startApp(); }');
  html=once(html,'if (g) { if (D.src) lapGo(D.src); else if (!lapFrame.getAttribute("src")) lapGo(GHOME);','if (g) { if (!NEXUS_DEVICES[key] || nexusSkip) { if (D.src) lapGo(D.src); else if (!lapFrame.getAttribute("src")) lapGo(GHOME); }');
  html=once(html,'const APPS = [','const APPS = [\n  ["✣","AQSA NEXUS","#nexus"],');
  return html;
}
async function boundedText(response){const reader=response.body.getReader();const chunks=[];let size=0;try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>OFFICE_LIMIT)throw new Error('Office HTML exceeds safe transformation limit');chunks.push(value)}}finally{await reader.cancel()}const bytes=new Uint8Array(size);let at=0;for(const c of chunks){bytes.set(c,at);at+=c.length}return new TextDecoder().decode(bytes)}
export async function officeRoute(request,env){
  const url=new URL(request.url);
  if(url.pathname==='/')return new Response(null,{status:302,headers:{Location:'/office'+url.search}});
  if(url.pathname!=='/office'&&!url.pathname.startsWith('/office/'))return null;
  if(!env.LEGACY)return new Response('Office service unavailable',{status:503});
  // Preserve existing route authentication and stream uploads/downloads without reading them.
  const response=await env.LEGACY.fetch(request);
  if(!['/office','/office/'].includes(url.pathname)||request.method!=='GET'||!response.ok)return response;
  const html=integrateOffice(await boundedText(response));
  const headers=new Headers(response.headers);headers.delete('Content-Length');headers.delete('Content-Encoding');headers.delete('ETag');headers.set('Cache-Control','no-store');headers.set('X-Frame-Options','DENY');
  return new Response(html,{status:response.status,headers});
}
