// كل أوامر سُهيل كأزرار. الزر يدز نفس الجملة اللي تنگال بالصوت، فيمر بنفس الطريق ونفس حماية الخادم:
// ماكو زر يسوي شي ما يگدر سُهيل يسويه بالحچي.
// say = الجملة، fill = تنكتب بالمربع وإنت تكمّلها، action = شغلة بالواجهة نفسها.
// needsTender = تشتغل على المناقصة المفتوحة بالشاشة، owner = لحارث بس (الخادم يرفضها للمدير أصلاً).
export const COMMAND_GROUPS=Object.freeze([
 {id:'tenders',title:'المناقصات',items:[
  {label:'📋 كل المناقصات',say:'اعرض المناقصات'},
  {label:'كركوك',say:'مناقصات كركوك'},
  {label:'بغداد',say:'مناقصات بغداد'},
  {label:'نينوى',say:'مناقصات نينوى'},
  {label:'صلاح الدين',say:'مناقصات صلاح الدين'},
  {label:'🔎 دوّر بالمناقصات…',fill:'دور مناقصات '},
  {label:'↩ رجعني لسُهيل',say:'رجعني'}
 ]},
 {id:'tender',title:'المناقصة المفتوحة',needsTender:true,items:[
  {label:'🔎 حللها',say:'حللها'},
  {label:'💰 احسب الكلفة',say:'احسب كلفتها'},
  {label:'🔊 اقراها',say:'اقرا تفاصيل المناقصة'},
  {label:'⏰ شكد باقي',say:'موعد الغلق'},
  {label:'🏭 الموردين',say:'الموردين'},
  {label:'🤝 ندخل بيها؟',say:'ندخل بيها'},
  {label:'📦 جهّز الحزمة',say:'جهز حزمة العطاء',owner:true,cap:'op.package.build'},
  {label:'✍️ كتاب تخويل',say:'كتاب تخويل'},
  {label:'📅 كتاب تمديد',say:'كتاب تمديد'},
  {label:'🖨 اطبعها',say:'اطبع المناقصة'}
 ]},
 {id:'laptop',title:'اللابتوب',owner:true,cap:'op.laptop.basic',items:[
  {label:'💻 تقرير حالة اللابتوب',say:'تقرير حالة اللابتوب'},
  {label:'📶 متصل لو لا؟',say:'وين اللابتوب'},
  {label:'🖨 الطابعات',say:'الطابعات'},
  {label:'⏳ حالة آخر طلب',say:'حالة الطلب'}
 ]},
 {id:'suhail',title:'سُهيل',items:[
  {label:'🎙 احچي وياه',action:'listen'},
  {label:'🔔 الإشعارات',say:'شنو الاشعارات'},
  {label:'⏹ وكّف الكلام',say:'وقف'},
  {label:'⛶ ملء الشاشة',say:'ملء الشاشة'},
  {label:'📂 دوّر بالمستندات…',fill:'دور مستندات '}
 ]}
]);

// الأزرار السريعة تحت صورة سُهيل
export const QUICK=Object.freeze([
 {label:'📋 المناقصات',say:'اعرض المناقصات'},
 {label:'📍 كركوك',say:'مناقصات كركوك'},
 {label:'🔔 الإشعارات',say:'شنو الاشعارات'}
]);

// تلميح عرض فقط (الخادم يرفض أصلاً). capabilities (من الجلسة) تحكم الأزرار اللي لها cap؛ بدونها: حارث بس مثل قبل.
export function commandGroups(role,capabilities){
 const caps=Array.isArray(capabilities)?new Set(capabilities):null,owner=role==='owner'||!!caps?.has('admin.health');
 const shown=x=>x.cap&&caps?caps.has(x.cap):owner||!x.owner;
 return COMMAND_GROUPS.filter(shown).map(g=>({...g,items:g.items.filter(shown)}));
}
export function tenderCommands(role,capabilities){
 return commandGroups(role,capabilities).find(g=>g.id==='tender')?.items||[];
}

// باقي أقسام التطبيق الكامل (/hq). المدير يشوف القرارات بس، مثل ما التطبيق نفسه يسمحله.
export const APP_PAGES=Object.freeze([
 {label:'📊 لوحة التطبيق',page:'overview',owner:true},
 {label:'📋 المناقصات (جدول)',page:'tenders',owner:true},
 {label:'⚖️ القرارات',page:'decisions'},
 {label:'🔔 الإشعارات',page:'inbox',owner:true},
 {label:'💻 اللابتوب',page:'devices',owner:true},
 {label:'📂 الأرشيف',page:'documents',owner:true},
 {label:'🖨 الطابعة',page:'print',owner:true},
 {label:'📥 طلبات البوت',page:'requests',owner:true},
 {label:'🏢 المكتب 3D',page:'office',owner:true},
 {label:'📈 التقارير',page:'reports',owner:true},
 {label:'⚙️ حالة النظام',page:'settings',owner:true}
]);
export function appPages(role,capabilities){
 const full=role==='owner'||(Array.isArray(capabilities)&&capabilities.includes('admin.health'));
 return APP_PAGES.filter(p=>full||!p.owner).map(p=>({label:p.label,href:'/hq#'+p.page}));
}
