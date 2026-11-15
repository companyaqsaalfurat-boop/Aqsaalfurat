// حسابات الأرشيف الصافية (بدون صفحة) حتى تنفحص لوحدها. نفس منطق الشاشة القديمة.
import {fileKind,extension,archiveError} from '../../suhail-app/src/archive-core.mjs';

/** شارة نوع الملف: pdf أحمر، Word أزرق، والباقي رمادي. */
export function badgeOf(name){
 const ext=extension(name),kind=fileKind(name);
 if(kind==='pdf')return {cls:'pdf',label:'PDF'};
 if(kind==='docx'||ext==='doc')return {cls:'doc',label:'Word'};
 if(kind==='image')return {cls:'img',label:'صورة'};
 if(kind==='office')return {cls:'xls',label:(ext||'ملف').slice(0,4).toUpperCase()};
 return {cls:'oth',label:(ext||'ملف').slice(0,4).toUpperCase()};
}
/** نتيجة الخادم (بحث أو مجلد) ← صف جاهز. folderId = المجلد الحالي عند التصفح. */
export function rowModel(f,folderId=''){
 const folder=f.folder||folderId||'';
 return {id:String(f.id),name:String(f.name),sub:typeof f.folder_name==='string'?f.folder_name:'',badge:badgeOf(f.name),
  printable:f.printable===true,folder,folder_name:typeof f.folder_name==='string'?f.folder_name:undefined};
}
/** نفس شرط الشاشة القديمة: الطباعة بس إذا الملف قابل للطباعة ومعروف مجلده، والصلاحيتين. */
export const canPrint=(file,can)=>!!(file&&file.printable&&(file.folder||typeof file.folder_name==='string')&&can('op.print')&&can('op.archive'));
const FILTERS={all:()=>true,pdf:n=>fileKind(n)==='pdf',word:n=>{const k=fileKind(n);return k==='docx'||extension(n)==='doc';},other:n=>{const k=fileKind(n);return k!=='pdf'&&k!=='docx'&&extension(n)!=='doc';}};
export const FILTER_LABELS=[['all','الكل'],['pdf','PDF'],['word','Word'],['other','غيرها']];
export const applyFilter=(rows,key)=>rows.filter(r=>(FILTERS[key]||FILTERS.all)(r.name));
/** جسم طلب الطباعة (نفس القديم). */
export const printBody=file=>({file:file.id,folder:file.folder||'',folder_name:file.folder_name});
/** رد الخادم بعد إرسال الطباعة ← جملة. */
export const sentText=d=>d?.online?'انرسل الأمر للابتوب…':'اللابتوب مو متصل هسة. الأمر ينتظره. لا تعيد الطباعة.';
export const NO_ANSWER='اللابتوب ما رد بعد. لا تعيد الطباعة قبل ما تتأكد من الطابعة.';
export const failedText=s=>`ما وصل الأمر للطابعة: ${s?.error||'خلل باللابتوب'}`;
export const errText=code=>archiveError(code);
