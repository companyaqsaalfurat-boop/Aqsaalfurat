import {createTenderAdapter} from "./tenders-adapter.mjs";

"use strict";

const $ = id => document.getElementById(id);
const element = (tag, text = "", cls = "") => {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = cls;
  return node;
};

const state = {
  tenders: [],
  news: [],
  screen: "idle",
  interaction: "idle",
  governorate: "all",
  query: "",
  sort: "source",
  resultIds: [],
  selectedId: null,
  loading: false,
  error: null,
  stale: false,
  authRequired: false
};

const stack = [];
const allowedScreens = ["idle","active","results","detail","analysis","cost","job"];
const interactions = ["idle","listening","thinking","speaking","working"];

function snapshot() {
  return {
    screen: state.screen,
    governorate: state.governorate,
    query: state.query,
    sort: state.sort,
    resultIds: [...state.resultIds],
    selectedId: state.selectedId
  };
}

function navigate(changes) {
  stack.push(snapshot());
  history.pushState({suhail:true}, "");
  Object.assign(state, changes);
  render();
}

function goBack() {
  if (stack.length) history.back();
  else returnIdle();
}

window.addEventListener("popstate", () => {
  if (!stack.length) return;
  Object.assign(state, stack.pop());
  render();
});

function normalize(raw) {
  const seen = new Set();
  if (!Array.isArray(raw)) return [];
  return raw.filter(t => {
    if (!t || typeof t.id !== "string" ||
        typeof t.title !== "string" || !t.id.trim() ||
        !t.title.trim() || seen.has(t.id)) return false;
    seen.add(t.id);
    return true;
  });
}

function visible() {
  const byId = new Map(state.tenders.map(t => [t.id,t]));
  let rows = state.resultIds.map(id => byId.get(id)).filter(Boolean);

  if (state.governorate !== "all")
    rows = rows.filter(t => (t.governorate || "غير محددة") === state.governorate);

  if (state.query.trim()) {
    const q = state.query.toLowerCase();
    rows = rows.filter(t =>
      [t.title,t.governmentEntity,t.governorate,t.sector,t.tenderNumber]
        .some(v => String(v || "").toLowerCase().includes(q))
    );
  }

  if (state.sort === "deadline")
    rows.sort((a,b) =>
      (Date.parse(a.deadline) || Infinity) -
      (Date.parse(b.deadline) || Infinity)
    );

  if (state.sort === "title")
    rows.sort((a,b) => a.title.localeCompare(b.title,"ar"));

  return rows;
}

function daysLeft(date) {
  if (typeof date!=="string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const [y,m,d]=date.split("-").map(Number);
  const end=Date.UTC(y,m-1,d);
  if (new Date(end).toISOString().slice(0,10)!==date) return null;
  const parts=new Intl.DateTimeFormat("en-US",{
    timeZone:"Asia/Baghdad",year:"numeric",month:"2-digit",day:"2-digit"
  }).formatToParts(new Date());
  const part=type=>Number(parts.find(x=>x.type===type)?.value);
  const today=Date.UTC(part("year"),part("month")-1,part("day"));
  return Math.round((end-today)/86400000);
}

function dueLabel(t) {
  const d = daysLeft(t.deadline);
  if (d === null) return "غير محدد";
  if (d < 0) return "منتهية";
  if (d === 0) return "تغلق اليوم";
  return `باقي ${d} يوم`;
}

function safeUrl(value) {
  try {
    const u = new URL(value);
    return u.protocol==="https:" && !u.username && !u.password ? u.href : null;
  } catch { return null; }
}

function addField(parent, label, value) {
  const box = element("div","","field");
  box.append(element("small",label),element("strong",String(value ?? "غير متوفر") || "غير متوفر"));
  parent.append(box);
}

function addButton(parent,label,callback) {
  const b = element("button",label);
  b.type = "button";
  b.addEventListener("click",callback);
  parent.append(b);
}

function renderTenders() {
  const root = $("results");
  root.replaceChildren();
  const rows = visible();

  if (state.loading && !state.tenders.length) {
    root.append(element("p","جارِ تحميل المناقصات..."));
    return;
  }

  if (!rows.length) {
    root.append(element("p",state.error || "ماكو نتائج مطابقة.","muted"));
    if (state.authRequired) {
      const a=element("a","سجّل الدخول حتى تشوف المناقصات");
      a.href="/aqsa-live/login.html";
      root.append(a);
    }
    return;
  }

  const list = element("div","","tender-list");
  list.id = "tender-list";

  rows.forEach((t,i) => {
    const card = element("button","","tender");
    card.type = "button";
    card.dataset.id = t.id;
    card.setAttribute("aria-label",`افتح المناقصة ${i+1}: ${t.title}`);

    const tag = element("span",t.governorate || "غير محددة","tag");
    const title = element("h3",`${i+1}. ${t.title}`);
    const entity = element("p",t.governmentEntity || "الجهة غير محددة","meta");
    const deadline = element("p",`الإغلاق: ${dueLabel(t)}`,"meta");

    card.append(tag,title,entity,deadline);
    card.addEventListener("click",() =>
      dispatchSuhailUIAction({type:"open_tender",payload:{id:t.id}})
    );
    list.append(card);
  });
  root.append(list);
}

function renderDetail() {
  const root = $("results");
  root.replaceChildren();

  const t = state.tenders.find(x => x.id === state.selectedId);
  if (!t) {
    root.append(element("p","المناقصة مو متوفرة."));
    return;
  }

  root.append(element("h3",t.title));
  const screen = state.screen;

  if (screen === "detail") {
    const fields = element("dl","","fields");
    addField(fields,"الجهة",t.governmentEntity);
    addField(fields,"المحافظة",t.governorate);
    addField(fields,"رقم المناقصة",t.tenderNumber);
    addField(fields,"الإغلاق",t.deadline);
    addField(fields,"القطاع",t.sector);
    addField(fields,"حالة التحليل",t.analysis?.status || "غير متوفر");
    root.append(fields);

    const source = safeUrl(t.sourceUrl);
    if (source) {
      const a = element("a","رابط المصدر ↗");
      a.href = source;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      root.append(a);
    }

    if (Array.isArray(t.documents)) {
      for (const doc of t.documents) {
        const url = safeUrl(doc.url);
        if (!url) continue;
        const p = element("p");
        const a = element("a",doc.title || "مستند");
        a.href = url; a.target = "_blank";
        a.rel = "noopener noreferrer";
        p.append(a); root.append(p);
      }
    }
  }

  if (screen === "analysis") {
    root.append(element("p",t.analysis?.summary || "ماكو تحليل متوفر.","notice"));
    for (const [key,label] of [
      ["eligibility","الأهلية"],["risks","المخاطر"],
      ["missingInformation","المعلومات الناقصة"]
    ]) {
      root.append(element("h3",label));
      const values = t.analysis?.[key];
      if (!Array.isArray(values) || !values.length) {
        root.append(element("p","لا توجد بيانات موثقة."));
      } else {
        const ul = element("ul");
        values.forEach(x => ul.append(element("li",String(x))));
        root.append(ul);
      }
    }
  }

  if (screen === "cost") {
    root.append(element("p","الكلفة تُعرض حسب بيانات المصدر فقط.","notice"));
    const fields = element("div","","fields");
    const items = Array.isArray(t.costBreakdown?.items)
      ? t.costBreakdown.items : [];
    items.forEach(x =>
      addField(fields,x.label,`${x.amount} ${t.costBreakdown.currency || ""}`)
    );
    root.append(items.length ? fields : element("p","ماكو تفاصيل كلفة."));
  }

  if (screen === "job") {
    root.append(element("p",`حالة العمل: ${t.job?.status || "غير متوفرة"}`));
    if (Number.isFinite(t.job?.progress)) {
      const progress = document.createElement("progress");
      progress.max = 100;
      progress.value = Math.max(0,Math.min(100,t.job.progress));
      progress.setAttribute("aria-label","تقدم العمل");
      root.append(progress);
    }
    if (t.job?.approvalPending)
      root.append(element("p","بانتظار موافقة مخوّلة.","notice"));
  }

  const actions = element("div","","controls");
  for (const [type,label] of [
    ["show_analysis","التحليل"],
    ["show_cost_breakdown","الكلفة"],
    ["show_job_status","سير العمل"]
  ]) {
    addButton(actions,label,() =>
      dispatchSuhailUIAction({type,payload:{id:t.id}})
    );
  }
  addButton(actions,"↩ رجعني",goBack);
  root.append(actions);
}

function render() {
  document.body.dataset.interaction = state.interaction;
  const names = {
    idle:"المناقصات المتاحة",active:"محادثة سهيل",
    results:"نتائج المناقصات",detail:"تفاصيل المناقصة",
    analysis:"التحليل",cost:"تفصيل الكلفة",job:"حالة العمل"
  };
  $("heading").textContent = names[state.screen];
  $("status").textContent = state.error ||
    (state.stale ? "بيانات قديمة — تعذر التحديث" :
    state.loading ? "جارِ التحميل..." : `${state.tenders.length} مناقصة من المصدر`);
  $("summary").textContent = `${visible().length} نتيجة معروضة`;
  $("search").value = state.query;
  $("sort").value = state.sort;
  $("back").hidden = !stack.length;

  const counts = $("governorates");
  counts.replaceChildren();
  const govs = new Map();
  state.tenders.forEach(t => {
    const g = t.governorate || "غير محددة";
    govs.set(g,(govs.get(g)||0)+1);
  });

  for (const [name,count] of [
    ["all",state.tenders.length],...govs.entries()
  ]) {
    const b = element("button");
    b.type = "button";
    b.append(element("span",name==="all"?"كل العراق":name),
             element("b",String(count)));
    b.setAttribute("aria-pressed",String(state.governorate===name));
    b.addEventListener("click",() =>
      dispatchSuhailUIAction({type:"filter_tenders",payload:{governorate:name}})
    );
    counts.append(b);
  }

  for (const [id,items] of [
    ["deadlines",state.tenders.filter(t => {
      const d=daysLeft(t.deadline);return d!==null&&d>=0;
    }).sort((a,b)=>Date.parse(a.deadline)-Date.parse(b.deadline)).slice(0,3)],
    ["priorities",state.tenders.filter(t=>t.priority).slice(0,3)]
  ]) {
    const root=$(id);
    root.replaceChildren();
    if (!items.length) root.append(element("p","ماكو بيانات.","muted"));
    items.forEach(t => {
      const row=element("p");
      row.append(element("strong",t.title),element("small",` — ${t.governorate || ""}`));
      root.append(row);
    });
  }
  $("news").textContent=state.news.length
    ? state.news.join(" ✦ ") : "ماكو أخبار موثقة مربوطة حالياً.";

  if (["detail","analysis","cost","job"].includes(state.screen))
    renderDetail();
  else renderTenders();
}

function returnIdle() {
  navigate({
    screen:"idle",selectedId:null,governorate:"all",
    query:"",sort:"source",resultIds:state.tenders.map(t=>t.id)
  });
  setSuhailInteractionState("idle");
}

window.dispatchSuhailUIAction = function(action) {
  if (!action || typeof action !== "object") return {ok:false};
  const p=action.payload ?? {};
  if (!p || typeof p!=="object" || Array.isArray(p)) return {ok:false};
  const isText=v=>typeof v==="string" && v.length<=1000;
  const known=id=>state.tenders.some(t=>t.id===id);
  const sorts=["source","deadline","title"];

  switch(action.type) {
    case "show_tenders": {
      if (p.ids!==undefined &&
          (!Array.isArray(p.ids)||!p.ids.every(id=>isText(id)&&known(id))))
        return {ok:false};
      if (p.governorate!==undefined&&!isText(p.governorate)) return {ok:false};
      if (p.query!==undefined&&!isText(p.query)) return {ok:false};
      if (p.sort!==undefined&&!sorts.includes(p.sort)) return {ok:false};
      navigate({
        screen:"results",selectedId:null,
        resultIds:p.ids ? [...new Set(p.ids)] : state.tenders.map(t=>t.id),
        governorate:p.governorate ?? "all",
        query:p.query ?? "",sort:p.sort ?? "source"
      });
      break;
    }
    case "filter_tenders": {
      if (p.governorate!==undefined&&!isText(p.governorate)) return {ok:false};
      if (p.query!==undefined&&!isText(p.query)) return {ok:false};
      if (p.sort!==undefined&&!sorts.includes(p.sort)) return {ok:false};
      Object.assign(state,{
        governorate:p.governorate ?? state.governorate,
        query:p.query ?? state.query,sort:p.sort ?? state.sort
      });
      if (state.screen==="idle"||state.screen==="active")
        navigate({screen:"results"});
      else render();
      break;
    }
    case "open_tender": {
      const rows=visible();
      const t=p.id!==undefined
        ? rows.find(t=>t.id===p.id)
        : Number.isInteger(p.index)&&p.index>0
          ? rows[p.index-1] : null;
      if (!t) return {ok:false};
      navigate({screen:"detail",selectedId:t.id});
      break;
    }
    case "show_analysis":
    case "show_cost_breakdown":
    case "show_job_status": {
      const id=p.id ?? state.selectedId;
      if (!known(id)) return {ok:false};
      navigate({
        screen:action.type==="show_analysis"?"analysis":
          action.type==="show_cost_breakdown"?"cost":"job",
        selectedId:id
      });
      break;
    }
    case "return_to_idle": returnIdle();break;
    case "show_notification": {
      if (!isText(p.message)||!p.message.trim()) return {ok:false};
      $("toast").textContent=p.message;
      $("toast").hidden=false;
      setTimeout(()=>$("toast").hidden=true,5000);
      break;
    }
    default:return {ok:false,error:"Unknown action"};
  }
  return {ok:true};
};

window.getSuhailUIContext = () => ({
  screen:state.screen,
  interaction:state.interaction,
  visibleTenderIds:visible().map(t=>t.id),
  selectedTenderId:state.selectedId,
  governorate:state.governorate,
  query:state.query,
  sort:state.sort,
  loading:state.loading,
  stale:state.stale,
  error:state.error
});

window.setSuhailInteractionState = function(value) {
  if (!interactions.includes(value)) return {ok:false};
  state.interaction=value;
  const captions={
    idle:"سهيل حاضر.",listening:"سهيل دا يسمع...",
    thinking:"سهيل دا يفكر...",speaking:"سهيل دا يجاوب...",
    working:"سهيل دا يشتغل..."
  };
  $("caption").textContent=captions[value];
  if(value!=="idle"&&state.screen==="idle")
    navigate({screen:"active"});
  else render();
  return {ok:true};
};

$("search").addEventListener("input",event=>
  dispatchSuhailUIAction({
    type:"filter_tenders",payload:{query:event.target.value}
  })
);
$("sort").addEventListener("change",event=>
  dispatchSuhailUIAction({
    type:"filter_tenders",payload:{sort:event.target.value}
  })
);
$("activate").onclick=()=>setSuhailInteractionState("listening");
$("idle").onclick=returnIdle;
$("back").onclick=goBack;
$("theme").onclick=()=>document.body.classList.toggle("light");

function tick() {
  const date=new Date();
  $("clock").textContent=new Intl.DateTimeFormat("en-GB",{
    timeZone:"Asia/Baghdad",hour:"2-digit",minute:"2-digit"
  }).format(date);
  $("date").textContent=new Intl.DateTimeFormat("ar-IQ",{
    timeZone:"Asia/Baghdad",dateStyle:"full"
  }).format(date);
}
tick();
setInterval(tick,30000);

document.addEventListener("keydown",e=>{
  if(e.key==="Escape"&&stack.length) goBack();
  if(e.key==="/"&&!["INPUT","TEXTAREA"].includes(document.activeElement.tagName)){
    e.preventDefault();$("search").focus();
  }
});

let paused=false;
$("results").addEventListener("pointerover",()=>paused=true);
$("results").addEventListener("pointerout",()=>paused=false);
$("results").addEventListener("focusin",()=>paused=true);
$("results").addEventListener("focusout",()=>paused=false);
$("results").addEventListener("touchstart",()=>paused=true,{passive:true});
$("results").addEventListener("touchend",()=>paused=false,{passive:true});

setInterval(()=>{
  if (paused || state.screen!=="idle" || document.hidden ||
      matchMedia("(prefers-reduced-motion:reduce)").matches) return;
  const list=$("tender-list");
  if (!list || list.scrollHeight<=list.clientHeight) return;
  const step=list.firstElementChild?.offsetHeight+10 || 140;
  const next=list.scrollTop+step;
  list.scrollTo({
    top:next>=list.scrollHeight-list.clientHeight?0:next,
    behavior:"smooth"
  });
},8000);

// The adapter uses the project's authenticated, paginated same-origin API.
// A static page cannot reveal real tenders without a valid server session.
const adapter=createTenderAdapter();
async function loadTenders() {
  if (!adapter || typeof adapter.listTenders!=="function") {
    state.error="ماكو مصدر مناقصات مربوط. الواجهة تنتظر الـ Adapter.";
    render();return;
  }
  const abort=new AbortController();
  const timeout=setTimeout(()=>abort.abort(),12000);
  state.loading=true;state.error=null;state.authRequired=false;render();
  try {
    const batch=await adapter.listTenders({signal:abort.signal});
    if (!batch || !Array.isArray(batch.items)) throw Error("Invalid data");
    state.tenders=normalize(batch.items);
    state.resultIds=state.tenders.map(t=>t.id);
    state.news=Array.isArray(batch.news)
      ? batch.news.filter(x=>typeof x==="string") : [];
    state.stale=batch.stale===true;
    state.error=null;
    state.authRequired=false;
  } catch (error) {
    state.authRequired=error?.name==="AuthRequired";
    if (state.authRequired) {
      state.tenders=[];
      state.resultIds=[];
      state.news=[];
      state.selectedId=null;
      state.stale=false;
    }
    state.error=state.authRequired
      ? "يلزم تسجيل الدخول لعرض المناقصات."
      : "تعذر تحميل المناقصات. افحص الاتصال أو إعدادات المصدر.";
    state.stale=!state.authRequired && state.tenders.length>0;
  } finally {
    clearTimeout(timeout);
    state.loading=false;render();
  }
}
$("reload").onclick=loadTenders;
loadTenders();