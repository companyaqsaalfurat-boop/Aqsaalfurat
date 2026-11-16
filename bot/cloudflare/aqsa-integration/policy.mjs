/**
 * صلاحيات سُهيل من مكان واحد (RBAC على الخادم). إخفاء زر بالواجهة مو صلاحية؛ كل مسار يسأل can() هنا.
 *
 * Two roles today: owner (حارث) and director (المدير). Capabilities are split in two families:
 *   op.*    daily operations: the target policy gives them to BOTH roles (the owner's 2026-11-11 requirement).
 *   admin.* management and oversight: owner only, in every policy (audit log, devices, AI budget, health,
 *           integrations, sensitive laptop commands).
 *
 * LEGACY mirrors what the scattered `role!=='owner'` checks do today. V2 is the requested policy. V2 is active only
 * with SUHAIL_RBAC_V2=1 so merging this file changes nobody's access; switching the flag is the owner's decision.
 * Existing routes still carry their own checks until they are moved here (plan card RBAC-2); a route moved here
 * must keep failing closed for unknown roles and unknown capabilities.
 */
import {ApiError} from '../aqsa-executor/validation.mjs';

export const ROLES=Object.freeze(['owner','director']);

export const CAPABILITIES=Object.freeze({
 // ---- daily operations
 'op.tenders.read':'قراءة المناقصات والرصد',
 'op.tenders.decide':'قرار ندخل / لا ندخل',
 'op.tenders.study':'دراسة مناقصة (قد تستدعي ذكاء مدفوع ضمن السقف)',
 'op.tenders.batch':'«ادرسها الليلة»: وضع مناقصة بطابور الدراسة الليلية (Batch ضمن سقف الذكاء)',
 'op.register':'سجل المناقصات والكفالات',
 'op.pricing':'دفتر التسعير',
 'op.documents.edit':'تحرير الكتب والمستندات',
 'op.package.build':'بناء حزمة المناقصة',
 'op.files':'رفع الملفات واستلامها',
 'op.archive':'تصفح الأرشيف',
 'op.print':'طلب طباعة (يبقى بموافقة/تأكيد حسب نوعه)',
 'op.laptop.basic':'أوامر اللابتوب العادية (غير الحساسة)',
 'op.knowledge.approve':'اعتماد قاعدة/قالب تعلّمه سُهيل',
 'op.devices.self':'عرض وإبطال أجهزتي أنا',
 'op.jobs.others':'رؤية وإلغاء مهام الآخرين (المهمة تبقى لصاحبها بدونها)',
 // ---- management and oversight (owner only)
 'admin.audit':'سجل التدقيق: من سوّى شنو ومتى',
 'admin.devices':'أجهزة وجلسات كل الحسابات وإبطالها',
 'admin.ai.budget':'تكاليف الذكاء والسقف',
 'admin.ai.compare':'مقارنة المزودين',
 'admin.health':'فحص المنظومة',
 'admin.integrations':'إعدادات الربط (درايف، تلغرام، اللابتوب)',
 'admin.laptop.sensitive':'أوامر اللابتوب الحساسة (تنصيب، تحديث...)'
});

const ALL=Object.keys(CAPABILITIES);
const OPS=ALL.filter(c=>c.startsWith('op.'));
const freeze=o=>Object.freeze(Object.fromEntries(Object.entries(o).map(([k,v])=>[k,Object.freeze(new Set(v))])));

/** What the code enforces today (inventory of 2026-11-11; see docs/SUHAIL_WORLD_CLASS_PLAN_2026-11-11_AR.md §RBAC). */
export const LEGACY_POLICY=freeze({
 owner:ALL,
 director:['op.tenders.read','op.tenders.decide','op.tenders.batch','op.files','op.print','op.devices.self']
});
/** The owner's requirement: same daily operations for both; management stays with the owner. */
export const V2_POLICY=freeze({
 owner:ALL,
 director:OPS
});

export const policyName=(env={})=>env.SUHAIL_RBAC_V2==='1'?'v2':'legacy';
/** حارث 2026-11-16: حسين (director) ياخذ كل صلاحيات المالك التشغيلية (op.*)؛ الإدارية (admin.*) لحارث بس. مطفي افتراضياً (SUHAIL_DIRECTOR_FULL='1' يفعّله). */
export const directorFull=(env={})=>env?.SUHAIL_DIRECTOR_FULL==='1';
const table=(env={})=>{
 const t=policyName(env)==='v2'?V2_POLICY:LEGACY_POLICY;
 return directorFull(env)?{...t,director:new Set([...t.owner].filter(c=>c.startsWith('op.')))}:t;
};
const isObj=i=>!!i&&typeof i==='object';
/** مالك، أو مدير + العلم: للمسارات التشغيلية اللي كانت تفحص role==='owner' بس (رفع، لابتوب عادي، أرشيف...). */
export const isFullOperator=(identity,env={})=>isObj(identity)&&(identity.role==='owner'||(identity.role==='director'&&directorFull(env)));
/** المالك بس: للمسارات الإدارية (/admin، الأجهزة كلها، السجل، الفحص، كلفة الذكاء، الموافقات الحساسة). العلم ما يغيّرها. */
export const isAdmin=identity=>isObj(identity)&&identity.role==='owner';

/** True only for a server-verified identity whose role grants the capability. Unknown capability = false. */
export function can(identity,capability,env={}){
 if(identity?.verified!==true||!ROLES.includes(identity.role)||!Object.hasOwn(CAPABILITIES,capability))return false;
 return table(env)[identity.role].has(capability);
}
/**
 * Same table, for an identity that came straight out of a server-side verifySession() (which throws when the session
 * is not valid, so a result is verified by construction). Used by the routes whose pre-RBAC checks looked at `role`
 * only; routes that already insisted on `verified:true` keep using can(). Unknown roles still fail closed.
 */
export const canSession=(identity,capability,env={})=>!!identity&&typeof identity==='object'&&can({...identity,verified:true},capability,env);
export function requireCapability(identity,capability,env={}){
 if(!can(identity,capability,env))throw new ApiError('NOT_AUTHORIZED',403);
 return identity;
}
/**
 * Sensitive admin actions also need a fresh PIN on this session («أكد برمزك»), when AQSA_STEP_UP_ENABLED=1.
 * With the flag off nothing changes (the capability check alone applies), so pages keep working until they
 * learn to ask for the PIN: 403 STEP_UP_REQUIRED → POST /api/aqsa/v1/session/step-up {pin} → retry once.
 */
export function requireFreshStepUp(identity,env={}){
 if(env.AQSA_STEP_UP_ENABLED!=='1')return identity;
 if(identity?.stepUpVerified!==true)throw new ApiError('STEP_UP_REQUIRED',403);
 return identity;
}
/** For the UI only (show/hide); the server never trusts this list back. */
export function capabilitiesFor(role,env={}){
 return ROLES.includes(role)?[...table(env)[role]].sort():[];
}
