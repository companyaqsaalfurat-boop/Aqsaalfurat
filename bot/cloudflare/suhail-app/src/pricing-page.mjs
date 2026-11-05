import {createPricingClient} from './pricing-api.mjs';
import {mountPricingFeasibility} from './pricing-feasibility.mjs';
const $=id=>document.getElementById(id),api=createPricingClient();let view=null,enabled=false,busy=false,sourceSearchEnabled=false;
const status=text=>{$('pricingStatus').textContent=text;};
async function list(){
 const data=await api.list(),select=$('pricingTender'),selected=select.value;
 select.replaceChildren(new Option('اختر مناقصة',''));
 for(const item of data.items)select.add(new Option(item.tender_id+' — النسخة '+item.revision,item.tender_id));
 if([...select.options].some(x=>x.value===selected))select.value=selected;
}
async function show(id){
 view?.destroy();if(!id)return;
 view=mountPricingFeasibility({container:$('pricingView'),tenderId:id,enabled,api,ownerView:true,sourceSearchEnabled});await view.ready;
}
$('pricingTender').addEventListener('change',()=>void show($('pricingTender').value).catch(e=>status(e.message)));
$('pricingRefresh').addEventListener('click',()=>void list().catch(e=>status(e.message)));
$('pricingImport').addEventListener('submit',async e=>{
 e.preventDefault();if(!enabled||busy)return;busy=true;$('pricingCompute').disabled=true;
 try{
  const f=$('pricingFile').files[0];if(!f||f.size>131072)throw Error('اختر ملف JSON أصغر من 128 كيلوبايت.');
  const parsed=JSON.parse(await f.text()),input=parsed.input??parsed;
  const saved=await api.compute(input,null);await list();$('pricingTender').value=saved.result.tender_id;
  await show(saved.result.tender_id);status('حُسبت المسودة وحُفظت. راجع الأسعار والأدلة الناقصة.');
 }catch(e){status(e.message);}finally{busy=false;$('pricingCompute').disabled=!enabled;}
});
async function start(){
 try{
  const state=await api.status();enabled=state.enabled===true;
  sourceSearchEnabled=state.source_search_enabled===true;
  $('pricingCompute').disabled=!enabled;$('pricingRefresh').disabled=!enabled;
  if(!enabled){status('خدمة التسعير غير مفعّلة في هذه البيئة.');return;}
  await list();status('جلسة الشركة موثّقة. اختر مناقصة محفوظة أو استورد ملف مراجعة البنود.');
  const id=new URL(location.href).searchParams.get('tender');if(id){$('pricingTender').value=id;await show(id);}
 }catch(e){status(e.message);}
}
void start();
