const ROOT='/api/aqsa/v1/pricing';
const messages={UNAUTHENTICATED:'سجّل الدخول إلى سُهيل أولاً.',NOT_AUTHORIZED:'التسعير متاح لصاحب الشركة فقط.',
 PRICING_DISABLED:'خدمة التسعير غير مفعّلة بهذه البيئة.',STALE_PRICING_VERSION:'تغيرت النسخة. حدّث الصفحة قبل التعديل.',
 PRICING_SOURCES_DISABLED:'البحث الخارجي غير مفعّل بهذه البيئة.',SOURCE_SEARCH_RATE_LIMITED:'انتظر دقيقة بين عمليتَي بحث للمناقصة نفسها.',
 approval_blocked_incomplete_evidence:'الاعتماد محجوب لأن الأدلة غير مكتملة أو البيانات تجريبية.',
 BUDGET_EXCEEDED:'خلص سقف الذكاء لهذا الشهر. البحث موقوف، وتكدر تدخل الأسعار بإيدك.',BUDGET_NOT_CONFIGURED:'سقف الذكاء لهذا الشهر غير مضبوط.',
 AI_PROVIDER_UNAVAILABLE:'خدمة البحث ما ردّت. جرّب بعد شوية.',INVALID_OFFER_AMOUNT:'اكتب السعر رقم أكبر من صفر.',INVALID_OFFER_SUPPLIER:'اكتب اسم المجهز.',
 INVALID_OFFER_CURRENCY:'العملة ثلاث حروف إنكليزية مثل USD.',INVALID_OFFER_URL:'الرابط لازم يبدي بـ https.',INVALID_LANDING:'النسبة لازم بين 0 و100.',
 INVALID_COST_LINES:'راجع أرقام كلف المناقصة.',INVALID_MARGIN:'نسبة الهامش لازم أقل من 100.',INVALID_FX_RATES:'راجع أسعار الصرف.',INVALID_ESTIMATE:'راجع رقم التخميني.',
 INVALID_PRICING_INPUT:'راجع رمز المناقصة والبنود.',invalid_quantity:'كمية بند غير صالحة.',invalid_boq_unit:'وحدة بند غير صالحة.'};
export function createPricingClient({fetchImpl=fetch}={}){
 async function call(path,{body,blob=false}={}){
  const headers={};
  if(body){
   const s=await fetchImpl('/api/aqsa/v1/session',{credentials:'same-origin',cache:'no-store'});
   if(!s.ok)throw Error(messages.UNAUTHENTICATED);
   const session=await s.json();if(!session.csrf_token)throw Error(messages.UNAUTHENTICATED);
   headers['content-type']='application/json';headers['x-aqsa-csrf']=session.csrf_token;
  }
  const res=await fetchImpl(ROOT+path,{method:body?'POST':'GET',credentials:'same-origin',cache:'no-store',headers,
   ...(body?{body:JSON.stringify(body)}:{})});
  if(!res.ok){const data=await res.json().catch(()=>({}));throw Error(messages[data.error]??data.error??'تعذر الاتصال بالتسعير');}
  return blob?res:res.json();
 }
 const tender=id=>'/tenders/'+encodeURIComponent(id);
 return {
  status:()=>call('/status'),list:()=>call('/drafts'),
  load:id=>call(tender(id)),
  compute:(input,expected_version=null,estimate_iqd)=>call('/drafts',{body:{input,expected_version,estimate_iqd}}),
  selectEvidence:body=>call(tender(body.tender_id)+'/select',{body}),
  searchSources:body=>call(tender(body.tender_id)+'/search',{body}),
  editWorkbook:body=>call(tender(body.tender_id)+'/workbook',{body}),
  findPrices:body=>call(tender(body.tender_id)+'/find',{body}),
  review:body=>call(tender(body.tender_id)+'/review',{body}),
  async download({tender_id,format,expected_version}){
   const res=await call(tender(tender_id)+'/export?'+new URLSearchParams({format,expected_version}),{blob:true});
   const name=res.headers.get('content-disposition')?.match(/filename="([^"]+)"/)?.[1];
   if(!name)throw Error('تعذر تحديد اسم الملف');
   return {blob:await res.blob(),filename:name};
  }
 };
}
