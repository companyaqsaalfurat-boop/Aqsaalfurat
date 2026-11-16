// أدواتي (حارث بس)، الأرشيف، والحساب. بهالمرحلة الأدوات تفتح شاشاتها الموجودة حتى ولا وظيفة تضيع؛
// كل وحدة تنتقل لشكل التطبيق الجديد ببطاقتها.
import {createApi} from '/aqsa-live/src/api.mjs';
import {errorText,AuthRequired} from './http.mjs';
import {el,icon,offNote,appBar} from './ui.mjs';
export {renderArchive} from './archive.mjs';
import {pushCard,pushTestButton,approvalsBlock} from './push.mjs';

const TOOLS=[
 {label:'ارفع مناقصة وادرسها',note:'الدراسة بـ Opus',href:'#/upload',icon:'up',cap:'op.tenders.study'},
 {label:'الدراسة (الشاشة القديمة)',note:'نفس الدراسة بالتطبيق القديم',href:'/suhail-app/study.html',icon:'up',cap:'op.tenders.study'},
 {label:'سجل المناقصات',note:'من ما تنشاف لحد النتيجة',href:'/suhail-app/register.html',icon:'book',cap:'op.register'},
 {label:'التسعير',note:'دفتر التسعير',href:'/suhail-app/pricing.html',icon:'calc',cap:'op.pricing'},
 {label:'الملفات والمراجعة',note:'رفع وتسليم الملفات',href:'/suhail-app/files.html',icon:'folder',cap:'op.files'},
 {label:'تعديل الكتب',note:'Word على اللابتوب',href:'/suhail-app/edit.html',icon:'pen',cap:'op.documents.edit'},
 {label:'كلفة الذكاء',note:'الصرف والسقف',href:'/suhail-app/costs.html',icon:'coin',cap:'admin.ai.budget',admin:true},
 {label:'الأجهزة والدخول',note:'الأجهزة المتذكَّرة والسجل',href:'/suhail-app/devices.html',icon:'phone',cap:'op.devices.self'},
 {label:'فحص المنظومة',note:'الخدمات والأخطاء',href:'/suhail-app/health.html',icon:'pulse',cap:'admin.health',admin:true},
 {label:'تكملة ملف وتسليمه',note:'ملف من الأرشيف للمراجعة',href:'/suhail-app/finish.html',icon:'check',cap:'op.files'},
 {label:'خدمات الذكاء',note:'الخدمة المفعّلة وتجربتها',href:'/suhail-app/ai-providers.html',icon:'gear',cap:'admin.integrations',admin:true},
 {label:'الصفحات القديمة',note:'شغلات بعدها ما انتقلت (لابتوب، طلبات البوت، تقارير)',href:'/hq',icon:'tools',admin:true}
];
const LAPTOP=[
 {label:'حالة اللابتوب',say:'تقرير حالة اللابتوب'},{label:'متصل لو لا؟',say:'وين اللابتوب'},
 {label:'الطابعات',say:'الطابعات'},{label:'حالة آخر طلب',say:'حالة الطلب'},{label:'الإشعارات',say:'شنو الاشعارات'}
];

function laptopBlock(ctx){
 const api=createApi({useSessionCsrf:true}),conversation=crypto.randomUUID();
 const reply=el('div',{class:'note',role:'status','aria-live':'polite',hidden:true});
 let busy=false;
 const run=async a=>{
  if(busy)return;busy=true;reply.hidden=false;reply.replaceChildren(icon('clock',20),'لحظة، دا أسأل…');
  try{const r=await api.turn({request_id:crypto.randomUUID(),conversation_id:conversation,text:a.say,client:'aqsa-live'});
   reply.replaceChildren(icon('info',20),r?.speech_text||'ماكو جواب.');}
  catch(e){if(e?.name==='AuthRequired'||e instanceof AuthRequired)return ctx.onAuthLost();reply.replaceChildren(icon('warn',20),e?.message||errorText(e));}
  finally{busy=false;}
 };
 return el('section',{class:'section'},el('div',{class:'section-head'},el('h2',{},'اللابتوب والطابعة')),
  el('div',{class:'filters'},...LAPTOP.map(a=>el('button',{type:'button',on:{click:()=>run(a)}},a.label))),reply,
  offNote('الطباعة نفسها تبقى بموافقة المدير («✅ اطبعه»)، واللابتوب يگول «انطبع» بس إذا الطابعة أكّدت.'));
}

/** بلاطات أدواتي المسموحة: الإدارية (admin) للمالك بس، والتشغيلية بحسب القدرة. */
export const toolsFor=ctx=>TOOLS.filter(t=>(!t.admin||ctx.admin)&&(!t.cap||ctx.can(t.cap)));

export async function renderTools(ctx){
 const tools=toolsFor(ctx),laptop=ctx.can('op.laptop.basic');
 if(!tools.length&&!laptop)return el('div',{class:'app'},appBar({title:'أدواتي',back:'#/'}),el('div',{class:'state'},el('b',{},'ماكو أدوات متاحة لحسابك'),''));
 return el('div',{class:'app'},
  appBar({title:'أدواتي',sub:'كل الأدوات بمكان واحد'}),
  el('div',{class:'tiles'},...tools.map(t=>el('a',{class:'tile',href:t.href},el('span',{class:'ic'},icon(t.icon,26)),el('b',{},t.label),el('span',{},t.note)))),
  laptop?laptopBlock(ctx):null,
  await approvalsBlock(ctx),
  ctx.admin?el('div',{class:'actions mt14'},pushTestButton(ctx)):null);
}

export async function renderAccount(ctx,{logout}){
 const owner=ctx.role==='owner',who=owner?'حارث (المالك)':'المدير';
 return el('div',{class:'app'},
  appBar({title:'حسابي',back:'#/'}),
  el('div',{class:'card mt14'},el('div',{class:'who'},el('span',{class:'avatar'},owner?'ح':'م'),
   el('div',{},el('h3',{},who),el('p',{class:'meta'},'داخل على أقصى الفرات')))),
  await pushCard(ctx),
  el('div',{class:'list mt14'},
   el('a',{class:'row',href:'/suhail-app/devices.html'},icon('phone',24),el('div',{class:'txt'},el('div',{class:'t'},'أجهزتي'),el('div',{class:'s'},'الموبايلات المتذكَّرة، وتكدر تطلّع أي واحد')),icon('go',22,'go'))),
  el('div',{class:'actions mt14'},el('button',{class:'btn bad big',type:'button',on:{click:logout}},'اطلع من الحساب')));
}
