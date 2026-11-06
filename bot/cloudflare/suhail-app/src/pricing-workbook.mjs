// The owner's pricing screen: bill of quantities, price offers, landing costs, and profit.
// Every total shown here comes from the server. The browser only sends the owner's choices.
const REGIONS={iraq:'العراق',regional:'إقليمي',global:'عالمي'};
const BASES={delivered:'واصل للموقع',ex_store:'من مخزن المجهز',EXW:'EXW من المعمل',FOB:'FOB',CFR:'CFR',CIF:'CIF',DAP:'DAP',DDP:'DDP واصل مخلص',unknown:'غير معروف'};
const TYPES={supplier_quote:'عرض مجهز',documented_invoice:'فاتورة',owner_reference:'سعر حارث',catalog_price:'سعر منشور',market_reference:'مؤشر سوق'};
const UNITS={piece:'عدد',set:'سيت',m:'متر',m2:'م²',m3:'م³',kg:'كغم',tonne:'طن',box:'علبة',l:'لتر',cm:'سم'};
const SCENARIOS={optimistic:'أقل سعر',likely:'الوسط',conservative:'أعلى سعر'};
const LINE_STATUS={priced:'مسعّر',unpriced:'بدون سعر',blocked:'ناقصه معلومة'};
const LANDING={freight_pct:'الشحن %',insurance_pct:'التأمين %',customs_pct:'الكمرك %',inland_pct:'النقل الداخلي %'};
const WARNINGS={single_offer:'سعر واحد بس',offer_old:'السعر أقدم من 3 أشهر',published_price_not_a_quote:'سعر منشور مو عرض مجهز'};
const REASONS={quote_basis_unknown:'حدد شرط التسليم',unit_conversion_required:'وحدة السعر غير وحدة البند؛ اكتب كم وحدة بند بكل وحدة سعر',
 offer_expired:'السعر أقدم من سنة',offer_in_future:'تاريخ السعر بالمستقبل',legacy_price_not_market_evidence:'سعر قديم موزّع، مو سعر سوق'};
export function explainReason(code){
 const [kind,a,b]=String(code).split(':');
 if(kind==='fx_rate_missing')return 'سعر صرف '+a+' ناقص';
 if(kind==='fx_rate_conflict')return 'سعران مختلفان لـ '+a+' بنفس التاريخ';
 if(kind==='fx_rate_old')return 'سعر صرف '+a+' أقدم من شهر';
 if(kind==='landing_missing')return (LANDING[b]??b)+' ناقص لـ'+(REGIONS[a]??a);
 if(kind==='cost_value_missing')return 'قيمة «'+a+'» ناقصة';
 if(kind==='cost_lines_missing')return 'كلف المناقصة فارغة';
 if(kind==='margin_missing')return 'هامش الربح ناقص';
 return REASONS[code]??WARNINGS[code]??code;
}
const money=v=>v===null||v===undefined?'—':Number(v).toLocaleString('en-US');
/** Excel pastes tab-separated cells: description, unit, quantity, in that order. */
export function parseBoqRows(text){
 const rows=[],bad=[];
 for(const [i,raw] of String(text).split(/\r?\n/).entries()){
  if(!raw.trim())continue;
  const cells=raw.split('\t').map(c=>c.trim());
  const [description,unit,quantity]=cells.length>=3?cells:raw.split(/\s*[|،]\s*/).map(c=>c.trim());
  const q=String(quantity??'').replace(/[٠-٩]/g,d=>'٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[,٬]/g,'');
  if(!description||!unit||!/^\d+(?:\.\d+)?$/.test(q)||Number(q)<=0){bad.push(i+1);continue;}
  rows.push({description:description.slice(0,400),unit,quantity:q});
 }
 return {rows,bad};
}
export function buildTenderInput({tenderId,governorate,scope,itemClass,rows,asOf}){
 const metadata={},part=rows.map((r,i)=>{const id='B'+(i+1);metadata[id]={class:itemClass,scope_type:scope};
  return {boq_id:id,description:r.description,quantity:r.quantity,unit:r.unit,document_page_ref:'manual-entry'};});
 return {review:{kind:'suhail_tender_compiler_evidence_review',schema_version:2,tender_id:tenderId,
  status:'draft_requires_human_review',part_four:{rows:part}},governorate,metadata_by_boq_id:metadata,
  reviewed_boq_ids:[],evidence:[],as_of:asOf};
}
function el(doc,tag,text,cls){const n=doc.createElement(tag);if(text!==undefined&&text!==null)n.textContent=String(text);if(cls)n.className=cls;return n;}
function field(doc,label,control){const l=el(doc,'label',label+' ','w-field');l.append(control);return l;}
function input(doc,value,{type='text',placeholder=''}={}){const i=doc.createElement('input');i.type=type;i.value=value??'';i.placeholder=placeholder;return i;}
function select(doc,options,value){const s=doc.createElement('select');
 for(const [k,v] of Object.entries(options)){const o=el(doc,'option',v);o.value=k;s.append(o);}
 if(value!==undefined&&value!==null)s.value=value;return s;}
const CSS=`.w-wrap{direction:rtl;font-family:system-ui,sans-serif;color:#182a38}
.w-card{background:#fff;border:1px solid #d8e2e9;border-radius:12px;padding:14px;margin-block:12px}
.w-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px}
.w-stat{background:#ebf2f9;border-radius:9px;padding:10px}.w-stat strong{display:block;font-size:1.15rem}
.w-field{display:flex;flex-direction:column;gap:4px;font-size:.88rem}
.w-wrap input,.w-wrap select{padding:8px;border:1px solid #ccd6dc;border-radius:7px;max-width:100%;box-sizing:border-box}
.w-wrap button{padding:8px 12px;background:#183a56;border:0;border-radius:8px;color:#fff;cursor:pointer;margin:4px 0 4px 6px}
.w-wrap button.w-light{background:#e6edf3;color:#183a56}.w-wrap button[disabled]{opacity:.45;cursor:not-allowed}
.w-bad{color:#8d211b}.w-muted{color:#5a6b78;font-size:.85rem}.w-offer{border-top:1px solid #e3e7ed;padding-block:9px}
.w-scroll{overflow:auto}.w-wrap table{border-collapse:collapse;width:100%;min-width:560px;font-size:.9rem}
.w-wrap td,.w-wrap th{border-bottom:1px solid #e3e7ed;padding:8px;text-align:right}
.w-wrap details>summary{cursor:pointer;font-weight:600}`;

export function mountPricingWorkbook({container,tenderId,api,webSearchEnabled=false}){
 const doc=container.ownerDocument,wrap=el(doc,'section',null,'w-wrap'),body=el(doc,'div'),status=el(doc,'p','','w-muted');
 status.setAttribute('role','status');status.setAttribute('aria-live','polite');
 wrap.append(el(doc,'style',CSS),status,body);container.replaceChildren(wrap);
 let active=true,busy=false,version=null;const open=new Set();
 const say=(t,bad=false)=>{status.textContent=t;status.className=bad?'w-bad':'w-muted';};
 async function act(fn,done='تم الحفظ.'){
  if(busy||!active)return;busy=true;say('قيد التنفيذ…');
  try{const r=await fn();if(active&&r)draw(r);if(active)say(done);}
  catch(e){if(active)say(e?.message||'تعذر الاتصال',true);}
  finally{busy=false;}
 }
 const edit=b=>api.editWorkbook({tender_id:tenderId,expected_version:version,...b});
 function button(parent,text,fn,{light=false,disabled=false}={}){
  const b=el(doc,'button',text,light?'w-light':undefined);b.type='button';b.disabled=disabled;b.addEventListener('click',fn);parent.append(b);return b;}

 function summary(w,s){
  const card=el(doc,'section',null,'w-card'),grid=el(doc,'div',null,'w-grid');
  const stat=(k,v)=>{const d=el(doc,'div',k,'w-stat');d.append(el(doc,'strong',v));grid.append(d);};
  const likely=w.scenarios.find(x=>x.scenario==='likely');
  stat('البنود المسعّرة',w.coverage.priced_lines+' من '+w.coverage.total_lines);
  stat('كلفة المواد واصلة',money(w.goods_point_iqd));
  stat('الكلفة الكلية',money(likely?.cost_iqd));stat('سعر البيع',money(likely?.sale_iqd));stat('الربح',money(likely?.profit_iqd));
  if(w.at_estimate)stat('الربح على التخميني',money(w.at_estimate.profit_iqd)+' ('+w.at_estimate.margin_on_sale_percent+'%)');
  card.append(el(doc,'h2','النتيجة'),grid);
  const gaps=[...w.reason_codes.map(explainReason)];
  if(w.coverage.missing.length)gaps.unshift('بنود بدون سعر مقبول: '+w.coverage.missing.join('، '));
  for(const g of gaps)card.append(el(doc,'p',g,'w-bad'));
  if(w.scenarios.length&&w.scenarios[0].sale_iqd){
   const scroll=el(doc,'div',null,'w-scroll'),t=el(doc,'table'),h=el(doc,'tr');
   for(const c of ['الحالة','الكلفة','الضريبة والاستقطاعات','سعر البيع','الربح'])h.append(el(doc,'th',c));t.append(h);
   for(const x of w.scenarios){const r=el(doc,'tr');
    for(const c of [SCENARIOS[x.scenario],money(x.cost_iqd),money(x.sale_costs_iqd),money(x.sale_iqd),money(x.profit_iqd)])r.append(el(doc,'td',c));t.append(r);}
   scroll.append(t);card.append(scroll);
  }
  card.append(el(doc,'p','للمراجعة الداخلية فقط. هذا مو عرض رسمي ولا يروح لأي جهة.','w-muted'));
  button(card,'نزّل جدول الكلفة',()=>act(async()=>{
   const f=await api.download({tender_id:tenderId,format:'workbook',expected_version:version});
   const url=URL.createObjectURL(f.blob),a=el(doc,'a');a.href=url;a.download=f.filename;card.append(a);a.click();a.remove();URL.revokeObjectURL(url);
  },'نزل الملف.'),{light:true});
  return card;
 }

 function settings(s){
  const card=el(doc,'details',null,'w-card');card.open=open.has('settings');
  card.addEventListener('toggle',()=>card.open?open.add('settings'):open.delete('settings'));
  card.append(el(doc,'summary','الكلف وسعر الصرف والربح'));
  const estimate=input(doc,s.estimate_iqd,{type:'number',placeholder:'اختياري'});
  card.append(field(doc,'التخميني IQD',estimate));
  card.append(el(doc,'h3','سعر الصرف مقابل الدينار'));
  const rates=s.fx_rates.map(r=>({...r}));
  const rateBox=el(doc,'div',null,'w-grid');
  const rateRows=[];
  const addRate=r=>{const c=input(doc,r.currency,{placeholder:'CNY'}),v=input(doc,r.rate,{type:'number'});
   rateRows.push({c,v,r});rateBox.append(field(doc,'العملة',c),field(doc,'الدينار لكل وحدة',v));};
  rates.forEach(addRate);card.append(rateBox);
  button(card,'أضف عملة',()=>addRate({currency:'',rate:'',as_of:'',source:'حارث'}),{light:true});
  card.append(el(doc,'h3','كلف الوصول إلى الموقع (نسبة من قيمة المواد)'),
   el(doc,'p','الفارغ يبقى ناقص ويوكف الحساب، واكتب 0 إذا ما تنطبق. الكمرك ينحسب على القيمة مع الشحن والتأمين.','w-muted'));
  const landing={};
  for(const region of ['iraq','regional','global']){
   const grid=el(doc,'div',null,'w-grid');landing[region]={};
   for(const key of Object.keys(s.landing[region])){const i=input(doc,s.landing[region][key],{type:'number'});landing[region][key]=i;grid.append(field(doc,LANDING[key],i));}
   card.append(el(doc,'strong',REGIONS[region]),grid);
  }
  card.append(el(doc,'h3','كلف المناقصة'));
  const costs=s.cost_lines.map(c=>{const v=input(doc,c.value,{type:'number'}),m=select(doc,{percent_of_sale:'% من سعر البيع',amount:'مبلغ IQD'},c.mode);
   const g=el(doc,'div',null,'w-grid');g.append(field(doc,c.label,v),field(doc,'النوع',m));card.append(g);return {c,v,m};});
  card.append(el(doc,'h3','الربح'));
  const rate=input(doc,s.margin.rate_percent,{type:'number'}),mode=select(doc,{margin_on_sale:'% من سعر البيع',markup_on_cost:'% فوق الكلفة'},s.margin.mode);
  const mg=el(doc,'div',null,'w-grid');mg.append(field(doc,'الهامش',rate),field(doc,'يحسب',mode));card.append(mg);
  button(card,'احفظ الكلف',()=>act(()=>edit({op:'settings',settings:{estimate_iqd:estimate.value,
   fx_rates:rateRows.filter(x=>x.c.value.trim()).map(x=>({currency:x.c.value.trim().toUpperCase(),rate:x.v.value,
    as_of:x.v.value===String(x.r.rate)&&x.r.as_of?x.r.as_of:new Date().toISOString().slice(0,10),source:x.r.source||'حارث'})),
   landing:Object.fromEntries(Object.entries(landing).map(([r,f])=>[r,Object.fromEntries(Object.entries(f).map(([k,i])=>[k,i.value]))])),
   cost_lines:costs.map(x=>({label:x.c.label,mode:x.m.value,value:x.v.value,source:x.c.source})),
   margin:{mode:mode.value,rate_percent:rate.value}}})));
  return card;
 }

 function offerRow(line,o){
  const box=el(doc,'div',null,'w-offer');
  box.append(el(doc,'strong',o.supplier+' — '+o.amount+' '+o.currency+' / '+(UNITS[o.price_unit]??o.price_unit)));
  box.append(el(doc,'p',[REGIONS[o.region],TYPES[o.offer_type],o.observed_at,o.origin==='search'?'من البحث':'مدخل يدوي'].join(' · '),'w-muted'));
  if(o.product_title)box.append(el(doc,'p',o.product_title));
  if(o.note)box.append(el(doc,'p',o.note,'w-muted'));
  if(o.source_url){const a=el(doc,'a','افتح الصفحة');a.href=o.source_url;a.target='_blank';a.rel='noopener noreferrer';box.append(a);}
  const basis=select(doc,BASES,o.quote_basis),factor=input(doc,o.boq_units_per_price_unit,{type:'number',placeholder:'1'});
  const g=el(doc,'div',null,'w-grid');g.append(field(doc,'شرط التسليم',basis));
  if(o.price_unit!==line.unit)g.append(field(doc,'كم '+(UNITS[line.unit]??line.unit)+' بكل '+(UNITS[o.price_unit]??o.price_unit),factor));
  box.append(g);
  const decide=match=>act(()=>edit({op:'decide_offer',boq_id:line.boq_id,offer_id:o.id,match,quote_basis:basis.value,
   boq_units_per_price_unit:o.price_unit!==line.unit?factor.value:undefined}));
  if(o.match==='pending'){button(box,'يطابق البند، اعتمده',()=>decide('accepted'));button(box,'ما يطابق',()=>decide('rejected'),{light:true});}
  else if(o.match==='accepted'){box.append(el(doc,'p','معتمد'));button(box,'حدّث',()=>decide('accepted'),{light:true});button(box,'ألغِ الاعتماد',()=>decide('rejected'),{light:true});}
  else{box.append(el(doc,'p','مرفوض','w-muted'));button(box,'رجّعه',()=>decide('pending'),{light:true});}
  return box;
 }
 function manualForm(line){
  const f=el(doc,'details');f.append(el(doc,'summary','أضف سعر من عندك'));
  const supplier=input(doc,''),amount=input(doc,'',{type:'number'}),currency=input(doc,'IQD'),unit=select(doc,UNITS,line.unit),
   region=select(doc,REGIONS,'iraq'),basis=select(doc,BASES,'delivered'),type=select(doc,TYPES,'supplier_quote'),
   date=input(doc,new Date().toISOString().slice(0,10),{type:'date'}),url=input(doc,'',{placeholder:'https://'}),note=input(doc,'');
  const g=el(doc,'div',null,'w-grid');
  for(const [k,c] of [['المجهز',supplier],['السعر',amount],['العملة',currency],['الوحدة',unit],['السوق',region],['شرط التسليم',basis],['النوع',type],['تاريخ السعر',date],['الرابط',url],['ملاحظة',note]])g.append(field(doc,k,c));
  f.append(g);
  button(f,'احفظ السعر',()=>act(()=>edit({op:'add_offer',boq_id:line.boq_id,offer:{supplier:supplier.value,amount:amount.value,
   currency:currency.value.trim().toUpperCase(),price_unit:unit.value,region:region.value,quote_basis:basis.value,offer_type:type.value,
   observed_at:date.value,source_url:url.value,note:note.value}})));
  return f;
 }
 function lineCard(line,offers,regions){
  const card=el(doc,'details',null,'w-card');card.open=open.has(line.boq_id);
  card.addEventListener('toggle',()=>card.open?open.add(line.boq_id):open.delete(line.boq_id));
  card.append(el(doc,'summary',`${line.boq_id} — ${line.description} — ${money(line.quantity)} ${UNITS[line.unit]??line.unit??''} — ${LINE_STATUS[line.status]}`+
   (line.point_iqd?` — ${money(line.point_iqd)} للوحدة`:'')));
  for(const b of line.blocked)card.append(el(doc,'p',explainReason(b.reason),'w-bad'));
  for(const w of line.warnings)card.append(el(doc,'p',explainReason(w),'w-muted'));
  button(card,'ابحث عن سعر',()=>act(async()=>{const r=await api.findPrices({tender_id:tenderId,expected_version:version,boq_id:line.boq_id,regions:regions()});
   open.add(line.boq_id);return r;},'خلص البحث.'),{disabled:!webSearchEnabled});
  for(const o of offers)card.append(offerRow(line,o));
  if(!offers.length)card.append(el(doc,'p','ماكو أسعار بعد.','w-muted'));
  card.append(manualForm(line));
  return card;
 }
 function draw(p){
  version=p.result.version;
  const w=p.workbook_result,s=p.workbook.settings;
  const search=el(doc,'section',null,'w-card'),checks={};
  search.append(el(doc,'h2','الأسواق بالبحث'));
  for(const [k,v] of Object.entries(REGIONS)){const c=input(doc,'',{type:'checkbox'});c.checked=true;checks[k]=c;const l=el(doc,'label',' '+v+'  ');l.prepend(c);search.append(l);}
  search.append(el(doc,'p',webSearchEnabled?'كل بحث عن بند يكلف تقريباً 10 إلى 20 سنت من سقف الذكاء، والنتيجة تبقى مرشحة لحد ما تعتمدها.':'البحث على الإنترنت مطفي بهذه البيئة. تكدر تدخل الأسعار بإيدك.','w-muted'));
  const regions=()=>Object.keys(checks).filter(k=>checks[k].checked);
  const lines=el(doc,'section');lines.append(el(doc,'h2','البنود'));
  for(const line of w.lines)lines.append(lineCard(line,p.workbook.offers_by_boq[line.boq_id]??[],regions));
  body.replaceChildren(summary(w,s),settings(s),search,lines);
 }
 const ready=api.load(tenderId).then(p=>{if(active){draw(p);say('آخر نسخة: '+p.revision);}}).catch(e=>{if(active)say(e.message,true);});
 return {ready,destroy(){active=false;wrap.remove();}};
}
