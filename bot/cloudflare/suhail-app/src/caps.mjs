// تلميح عرض فقط: الخادم هو المرجع (policy.mjs). session.capabilities تجي من GET /api/aqsa/v1/session.
// إذا القائمة غايبة (خادم قديم) نرجع للسلوك القديم: حارث بس.
export const hasCap=(session,capability)=>
 Array.isArray(session?.capabilities)?session.capabilities.includes(capability):session?.role==='owner';
