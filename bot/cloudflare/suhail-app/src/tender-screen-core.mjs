// حسابات شاشة المناقصات بدون شبكة ولا صفحة، حتى تنفحص لوحدها.
export const SCREEN_GOVS=['كركوك','نينوى','صلاح الدين','بغداد','مركزي','المتبقي'];
const GOV_AR={Kirkuk:'كركوك',Baghdad:'بغداد',Nineveh:'نينوى','Salah al-Din':'صلاح الدين'};
const text=v=>String(v??'').trim();
const https=v=>/^https:\/\//.test(text(v))?text(v):'';

/** يحوّل مناقصة خادم سُهيل لشكل الشاشة. أي محافظة خارج القائمة تروح «المتبقي» حتى ما تختفي. */
export function toScreenItem(raw){
 const gov=GOV_AR[raw?.governorate]??text(raw?.governorate);
 return {id:text(raw?.id),title:text(raw?.title),entity:text(raw?.issuer),ministry:text(raw?.ministry),
  number:text(raw?.number),type:text(raw?.sector),subject:text(raw?.subject),place:text(raw?.place),
  cost:text(raw?.estimated_cost),cur:text(raw?.currency)||'IQD',doc:text(raw?.document_price),
  publish:text(raw?.publish_date),close:text(raw?.closing_date),gov:SCREEN_GOVS.includes(gov)?gov:'المتبقي',
  sub:text(raw?.sub),pdf:https(raw?.pdf_url)};
}

/** الشاشة تفتح على المحافظة أو الرقم اللي طلبه المستخدم من سُهيل. */
export function screenStart(search){
 const p=new URLSearchParams(search),gov=text(p.get('gov')),open=Number(p.get('open'));
 return {gov:SCREEN_GOVS.includes(gov)?gov:'الكل',open:Number.isSafeInteger(open)&&open>0?open:0};
}
