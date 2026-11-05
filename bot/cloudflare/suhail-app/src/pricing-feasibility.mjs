// SUHAIL Plan P, isolated P6 view. Integration manager owns route mounting and API.
// This module never trusts a browser role for authorization; every mutation is a
// server callback that MUST re-authorize company + tender + expected version.
const say=x=>x===null||x===undefined?'غير محسوم':String(x);
const UI_CSS=`
.suhail-pricing{font-family:system-ui,sans-serif;direction:rtl;color:#182a38;background:#f6f9fc;padding:20px;border-radius:18px}
.suhail-pricing h2{color:#15334c;margin:8px 0}.suhail-pricing .p6-hint{border-inline-start:4px solid #c69231;padding:10px;background:#fff7e4}
.suhail-pricing .p6-panel{background:#fff;border:1px solid #d8e2e9;border-radius:12px;padding:12px;margin-block:12px}
.suhail-pricing .p6-scroll{overflow:auto}.suhail-pricing table{border-collapse:collapse;width:100%;min-width:670px;font-size:.91rem}
.suhail-pricing td,.suhail-pricing th{border-bottom:1px solid #e3e7ed;padding:9px;text-align:right}
.suhail-pricing button{padding:9px 13px;background:#183a56;border:0;border-radius:8px;color:white;cursor:pointer;margin:4px}
.suhail-pricing button[disabled]{opacity:.45;cursor:not-allowed}
.suhail-pricing input,.suhail-pricing select{padding:9px;max-width:100%;border:1px solid #ccd6dc;border-radius:7px}
.suhail-pricing .p6-bad{color:#8d211b;font-weight:600}.suhail-pricing .p6-status{margin-top:12px}
.suhail-pricing .p6-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px}
.suhail-pricing .p6-stat{background:#ebf2f9;border-radius:9px;padding:10px}
`;
function node(doc,tag,txt,attrs={}){
  const el=doc.createElement(tag);
  if(txt!==undefined&&txt!==null)el.textContent=String(txt);
  if(attrs.className)el.className=attrs.className;
  if(attrs.type)el.type=attrs.type;
  if(attrs.role)el.setAttribute('role',attrs.role);
  if(attrs['aria-label'])el.setAttribute('aria-label',attrs['aria-label']);
  return el;
}
function add(parent,...children){parent.append(...children);return parent;}
function panel(doc,parent,title){
  const section=node(doc,'section',null,{className:'p6-panel'});
  add(section,node(doc,'h3',title));parent.append(section);return section;
}
function table(doc,container,columns,records){
  const scroll=node(doc,'div',null,{className:'p6-scroll'}),tbl=node(doc,'table'),head=node(doc,'thead'),tr=node(doc,'tr');
  for(const col of columns)add(tr,node(doc,'th',col.label));
  add(head,tr);tbl.append(head);
  const body=node(doc,'tbody');
  for(const record of records){
    const row=node(doc,'tr');
    for(const col of columns)add(row,node(doc,'td',say(record[col.key])));
    body.append(row);
  }
  add(tbl,body);add(scroll,tbl);container.append(scroll);
}
export function pricingViewModel(result){
  if(!result)return {ready:false};
  return {ready:true,tender_id:result.tender_id,version:result.version,
    release_status:result.release_status,synthetic:result.synthetic===true,
    can_review:result.release_status==='priced_pending_review'&&result.synthetic!==true,
    completeness:result.total_point_iqd===null?'غير مكتمل - الربح النهائي محجوب':'محسوب للمراجعة الداخلية فقط',
    known_cost_iqd:result.known_cost_iqd??null,
    risk_count:result.risks?.length??0,can_submit:false,
    scenarios:(result.bid_scenarios??[]).map(s=>({...s}))};
}
/**
 * API contract to wire:
 * - load(tenderId) -> {result, candidates_by_boq: {BOQ_ID:[{id,source_id,observed_at,status}]}}
 * - selectEvidence({tender_id,boq_id,evidence_ids,expected_version})
 * - review({tender_id,action,reason,expected_version})
 * - download({tender_id,format,expected_version}) -> {blob,filename}
 * Server validates session, owner permissions, source and immutable version.
 */
export function mountPricingFeasibility({container,tenderId,enabled=false,api={},ownerView=false}={}){
  if(!container?.ownerDocument)throw Error('pricing_container_required');
  const doc=container.ownerDocument,frame=node(doc,'section',null,{className:'suhail-pricing'});
  const style=node(doc,'style',UI_CSS);
  const header=node(doc,'h2','التسعير والجدوى');
  const hint=node(doc,'div','الأسعار تحتاج أدلة ومراجعة المالك. المعروض ليس عرضاً رسمياً ولا إذناً بالطباعة أو الإرسال.',{className:'p6-hint'});
  const content=node(doc,'div'),status=node(doc,'div','',{className:'p6-status',role:'status'});
  status.setAttribute('aria-live','polite');
  add(frame,style,header,hint,content,status);container.replaceChildren(frame);
  let active=true,busy=false,version=null;
  const message=(s,bad=false)=>{status.textContent=s;status.classList.toggle('p6-bad',bad);};
  function button(parent,title,fn,disabled=false){
    const b=node(doc,'button',title,{type:'button'});b.disabled=disabled;
    b.addEventListener('click',async()=>{
      if(busy||!active)return;busy=true;b.disabled=true;message('قيد التنفيذ…');
      try{await fn();if(active)message('تم التحديث. راجع الحالة الجديدة.');}
      catch(e){if(active)message('العملية لم تكتمل: '+(e?.message||'تعذر الاتصال'),true);}
      finally{busy=false;if(active)b.disabled=disabled;}
    });
    parent.append(b);return b;
  }
  async function refresh(){
    if(!enabled){content.replaceChildren(node(doc,'p','محرك P مطفأ افتراضياً (SUHAIL_PRICE_ENGINE_ENABLED=0).'));return;}
    if(typeof api.load!=='function'){content.replaceChildren(node(doc,'p','ربط خادم التسعير غير موجود بعد.'));return;}
    message('جاري قراءة أحدث نسخة داخلية…');
    const payload=await api.load(tenderId);
    if(!active)return;
    const r=payload?.result;if(!r||r.tender_id!==tenderId)throw Error('invalid_tender_scope_response');
    version=r.version;const view=pricingViewModel(r);
    const summary=node(doc,'div',null,{className:'p6-grid'});
    for(const [label,v] of [['المناقصة',r.tender_id],['النسخة',r.version],['حالة المراجعة',r.release_status],
      ['التغطية',`${r.coverage.priced_lines}/${r.coverage.total_lines}`],
      ['التكلفة المعلومة IQD',say(view.known_cost_iqd)],['النتيجة',view.completeness]]){
      add(summary,node(doc,'div',`${label}: ${v}`,{className:'p6-stat'}));
    }
    content.replaceChildren(summary);
    if(view.synthetic)add(content,node(doc,'p','بيانات تجريبية فقط؛ لا تمثل أسعار السوق العراقي.',{className:'p6-bad'}));
    const riskPanel=panel(doc,content,'التنبيهات والأدلة الناقصة');
    if(!r.risks?.length)add(riskPanel,node(doc,'p','لا توجد تنبيهات مسجلة في هذا الإصدار.'));
    else for(const risk of r.risks)add(riskPanel,node(doc,'p',`${risk.code} · ${risk.boq_id??risk.category??''}`,{className:'p6-bad'}));
    const linePanel=panel(doc,content,'بنود جدول الكميات');
    table(doc,linePanel,[{key:'boq_id',label:'البند'},{key:'original_description',label:'الوصف'},
      {key:'quantity',label:'الكمية'},{key:'unit',label:'الوحدة'},
      {key:'confidence_level',label:'الثقة'},{key:'selected_evidence_ids',label:'الأدلة المختارة'},
      {key:'line_point_iqd',label:'الكلفة المرجحة IQD'},{key:'status',label:'الحالة'}],
      r.lines.map(x=>({...x,selected_evidence_ids:x.selected_evidence_ids.join('، ')})));
    const evidencePanel=panel(doc,content,'المصادر والمطابقة (تعديل يتطلب صلاحية المالك على الخادم)');
    const candidates=payload.candidates_by_boq??{};
    for(const line of r.lines){
      const wrap=node(doc,'div');
      const label=node(doc,'label',line.boq_id+' — مصدر السعر: ');
      const select=node(doc,'select');
      const empty=node(doc,'option','اختار دليلاً موثقاً');empty.value='';select.append(empty);
      for(const e of candidates[line.boq_id]??[]){
        const opt=node(doc,'option',`${e.source_id} · ${e.observed_at} · ${e.status}`);
        opt.value=e.id;select.append(opt);
      }
      label.append(select);wrap.append(label);
      button(wrap,'ثبت اختيار المصدر',async()=>{
        if(!select.value)throw Error('اختر المصدر أولاً.');
        if(typeof api.selectEvidence!=='function')throw Error('وحدة مراجعة المصدر غير مربوطة بالخادم.');
        await api.selectEvidence({tender_id:tenderId,boq_id:line.boq_id,
          evidence_ids:[select.value],expected_version:version});
        await refresh();
      },!ownerView||!enabled);
      evidencePanel.append(wrap);
    }
    const scenarioPanel=panel(doc,content,'السيناريوهات الثلاثة (حسابات لا تمثل عرضاً رسمياً)');
    table(doc,scenarioPanel,[{key:'scenario',label:'السيناريو'},{key:'status',label:'الحالة'},
      {key:'cost_iqd',label:'التكلفة IQD'},{key:'bid_iqd',label:'سعر البيع الحسابي IQD'},
      {key:'profit_iqd',label:'الربح الحسابي IQD'},
      {key:'actual_margin_on_sale_percent',label:'الهامش على البيع %'},
      {key:'actual_markup_on_cost_percent',label:'الزيادة على التكلفة %'}],r.bid_scenarios);
    const control=panel(doc,content,'المراجعة والتصدير الداخلي');
    const reason=node(doc,'input');reason.type='text';reason.placeholder='سبب الموافقة/الإرجاع';
    reason.maxLength=800;reason.setAttribute('aria-label','سبب قرار المالك');
    control.append(reason);
    for(const [action,title] of [['approve_internal','اعتماد للاستخدام الداخلي فقط'],['return_to_draft','إرجاع للمراجعة']]){
      button(control,title,async()=>{
        if(!reason.value.trim())throw Error('اذكر سبب القرار.');
        if(typeof api.review!=='function')throw Error('خادم المراجعة غير مربوط.');
        await api.review({tender_id:tenderId,action,reason:reason.value.trim(),expected_version:version});
        await refresh();
      },!ownerView||(action==='approve_internal'&&!view.can_review));
    }
    for(const format of ['csv','xlsx']){
      button(control,'تنزيل '+format.toUpperCase()+' للمراجعة',async()=>{
        if(typeof api.download!=='function')throw Error('خادم التصدير غير مربوط.');
        const response=await api.download({tender_id:tenderId,format,expected_version:version});
        if(!(response?.blob instanceof Blob)||!response.filename)throw Error('invalid_export_response');
        const url=URL.createObjectURL(response.blob);
        try{
          const a=node(doc,'a');a.href=url;a.download=response.filename;
          control.append(a);a.click();a.remove();
        }finally{URL.revokeObjectURL(url);}
      },!ownerView||typeof api.download!=='function');
    }
    message('تم عرض آخر نسخة. أي اعتماد أو تصدير يخضع لإعادة تحقق الخادم.');
  }
  const ready=refresh().catch(e=>{if(active)message('تعذر عرض الأسعار: '+e.message,true);});
  return {ready,refresh,destroy(){active=false;frame.remove();}};
}
