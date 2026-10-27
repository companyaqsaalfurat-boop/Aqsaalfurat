// R17 browser interactions: local-only; document bytes are not persisted in browser storage.
export function initVaultUi({api,$,asBase64}){
 let current=null,revisionId=null;
 const status=(text,isError=false)=>{
  const el=$('vaultStatus');el.textContent=text;el.className=isError?'error':'hint';
 };
 async function download(route,name){
  const response=await api(route);
  const url=URL.createObjectURL(await response.blob());
  const a=document.createElement('a');a.href=url;a.download=name;
  document.body.append(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
 }
 async function show(id){
  current=null;revisionId=null;
  const area=$('vaultHistory');area.replaceChildren();
  if(!id)return;
  const item=await api('/api/office/vault/'+id);
  current=item;
  const heading=document.createElement('p');
  heading.textContent=`${item.name} — ${item.versions.length} نسخ محفوظة، بدون اعتماد أو طباعة.`;
  area.append(heading);
  for(const version of item.versions){
   const row=document.createElement('div');row.className='vault-version';
   const label=document.createElement('span');
   label.textContent=`${version.number===0?'الأصل':'تعديل '+version.number} · ${new Date(version.created).toLocaleString('ar-IQ')} · بصمة ${version.sha256.slice(0,14)}…`;
   const word=document.createElement('button');word.type='button';word.textContent='تنزيل Word';
   word.addEventListener('click',async()=>{
    word.disabled=true;
    try{await download(`/api/office/vault/${id}/versions/${version.number}/word`,`SUHAIL_REVIEW_${version.number}.docx`);}
    catch(e){status(e.message,true);}finally{word.disabled=false;}
   });
   const pdf=document.createElement('button');pdf.type='button';
   pdf.textContent=version.preview_available?'تنزيل PDF للمعاينة':'تجهيز معاينة PDF';
   pdf.addEventListener('click',async()=>{
    pdf.disabled=true;status('جارٍ تحويل Word إلى معاينة PDF، بدون تعديل Word…');
    try{
     await download(`/api/office/vault/${id}/versions/${version.number}/preview`,`SUHAIL_REVIEW_${version.number}.pdf`);
     status('✓ المعاينة جاهزة؛ افحصها قبل أي طباعة.');
     await refresh(id);
    }catch(e){status(e.message==='VAULT_PDF_PREVIEW_UNAVAILABLE'?
     'تحويل PDF غير متوفر. تحقق من LibreOffice وPyMuPDF؛ Word محفوظ.':e.message,true);}
    finally{pdf.disabled=false;}
   });
   row.append(label,word,pdf);area.append(row);
  }
 }
 async function refresh(selectId){
  const result=await api('/api/office/vault');
  const select=$('vaultSelect'),id=selectId||select.value;
  select.replaceChildren();
  const none=document.createElement('option');none.value='';none.textContent='اختر ملفاً';select.append(none);
  for(const item of result.items){
   const opt=document.createElement('option');opt.value=item.id;
   opt.textContent=item.damaged?'⚠ ملف يحتاج فحصاً':`${item.name} — ${item.versions.length} نسخ`;
   select.append(opt);
  }
  select.value=result.items.some(x=>x.id===id)?id:'';
  await show(select.value);
 }
 $('vaultSelect').addEventListener('change',async()=>{
  try{await show($('vaultSelect').value);}catch(e){status(e.message,true);}
 });
 $('vaultRefresh').addEventListener('click',async()=>{
  try{await refresh();}catch(e){status(e.message,true);}
 });
 $('vaultCreateForm').addEventListener('submit',async e=>{
  e.preventDefault();
  const file=$('vaultNewFile').files[0],button=$('vaultCreateButton');
  if(!file||!/\.docx$/i.test(file.name)||file.size>8*1024*1024){
   status('اختر ملف Word بصيغة DOCX بحجم أقصاه 8MB.',true);return;
  }
  button.disabled=true;status('جارٍ فحص Word وحفظ الأصل…');
  try{
   const record=await api('/api/office/vault',{method:'POST',
    headers:{'content-type':'application/json'},
    body:JSON.stringify({name:file.name,base64:await asBase64(file),source:'upload'})});
   $('vaultNewFile').value='';await refresh(record.id);
   status('✓ الأصل محفوظ. نزّله، عدّله ببرنامج Word، وارفع النسخة المعدّلة.');
  }catch(e){status(e.message,true);}finally{button.disabled=false;}
 });
 $('vaultRevisionForm').addEventListener('submit',async e=>{
  e.preventDefault();
  const file=$('vaultEditedFile').files[0],button=$('vaultRevisionButton');
  if(!current){status('اختَر سجل الملف اللي تريد تضيف له نسخة.',true);return;}
  if(!file||!/\.docx$/i.test(file.name)||file.size>8*1024*1024){
   status('اختر Word معدل بصيغة DOCX بحجم أقصاه 8MB.',true);return;
  }
  button.disabled=true;status('جارٍ فحص التعديل وحفظ نسخة منفصلة…');
  if(!revisionId)revisionId=crypto.randomUUID();
  try{
   const record=await api(`/api/office/vault/${current.id}/revisions`,{
    method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({name:file.name,base64:await asBase64(file),
     expected_sha256:current.versions.at(-1).sha256,request_id:revisionId})});
   $('vaultEditedFile').value='';revisionId=null;await refresh(record.id);
   status('✓ انحفظت نسخة جديدة؛ الأصل وكل النسخ السابقة ما تغيّرت.');
  }catch(e){status(e.message==='VAULT_OUTDATED_REVISION'?
   'آخر نسخة تغيّرت؛ حدّث السجل وراجعها قبل رفع التعديل.':e.message,true);}
  finally{button.disabled=false;}
 });
 void refresh().catch(e=>status(e.message,true));
 return {refresh,status};
}
