import {createPricingClient} from './pricing-api.mjs';
import {mountPricingWorkbook,parseBoqRows,buildTenderInput} from './pricing-workbook.mjs';
const $=id=>document.getElementById(id),api=createPricingClient();let view=null,enabled=false,busy=false,webSearchEnabled=false;
const status=text=>{$('pricingStatus').textContent=text;};
async function list(){
 const data=await api.list(),select=$('pricingTender'),selected=select.value;
 select.replaceChildren(new Option('اختر مناقصة',''));
 for(const item of data.items)select.add(new Option(item.tender_id+' — النسخة '+item.revision,item.tender_id));
 if([...select.options].some(x=>x.value===selected))select.value=selected;
}
async function show(id){
 view?.destroy();if(!id)return;
 view=mountPricingWorkbook({container:$('pricingView'),tenderId:id,api,webSearchEnabled});await view.ready;
}
$('pricingTender').addEventListener('change',()=>void show($('pricingTender').value).catch(e=>status(e.message)));
$('pricingRefresh').addEventListener('click',()=>void list().catch(e=>status(e.message)));
async function create(input,estimate){
 const saved=await api.compute(input,null,estimate);await list();$('pricingTender').value=saved.result.tender_id;
 await show(saved.result.tender_id);status('انحفظت المناقصة. دوّر أسعار البنود وأكمل الكلف.');
}
async function guarded(button,work){
 if(!enabled||busy)return;busy=true;button.disabled=true;
 try{await work();}catch(e){status(e.message);}finally{busy=false;button.disabled=!enabled;}
}
$('pricingNew').addEventListener('submit',e=>{
 e.preventDefault();
 void guarded($('pricingCreate'),async()=>{
  const id=$('pricingId').value.trim();
  if(!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(id))throw Error('رمز المناقصة حروف إنكليزية وأرقام بدون مسافات، مثل LMD-18.');
  const {rows,bad}=parseBoqRows($('pricingRows').value);
  if(bad.length)throw Error('راجع الأسطر: '+bad.join('، ')+'. كل سطر: الوصف، الوحدة، الكمية.');
  if(!rows.length)throw Error('الصق بنود جدول الكميات.');
  await create(buildTenderInput({tenderId:id,governorate:$('pricingGov').value.trim(),scope:$('pricingScope').value,
   itemClass:$('pricingClass').value,rows,asOf:new Date().toISOString().slice(0,10)}),$('pricingEstimate').value||undefined);
 });
});
$('pricingImport').addEventListener('submit',e=>{
 e.preventDefault();
 void guarded($('pricingCompute'),async()=>{
  const f=$('pricingFile').files[0];if(!f||f.size>131072)throw Error('اختر ملف JSON أصغر من 128 كيلوبايت.');
  const parsed=JSON.parse(await f.text());await create(parsed.input??parsed);
 });
});
async function start(){
 try{
  const state=await api.status();enabled=state.enabled===true;
  webSearchEnabled=state.web_search_enabled===true;
  for(const id of ['pricingCompute','pricingCreate','pricingRefresh'])$(id).disabled=!enabled;
  if(!enabled){status('خدمة التسعير غير مفعّلة في هذه البيئة.');return;}
  await list();status('اختر مناقصة محفوظة أو سجّل مناقصة جديدة.');
  const id=new URL(location.href).searchParams.get('tender');if(id){$('pricingTender').value=id;await show(id);}
 }catch(e){status(e.message);}
}
void start();
