// اتصال التطبيق الجديد بالخادم: نفس الجلسة (كوكي HttpOnly) ونفس CSRF مال التطبيق القديم.
// ماكو تخزين أسرار بالمتصفح؛ رمز CSRF يجي من GET /session ويبقى بالذاكرة بس.
export class AuthRequired extends Error{constructor(){super('AUTH_REQUIRED');this.name='AuthRequired';}}
export class HttpError extends Error{
 constructor(code,status){super(code);this.name='HttpError';this.code=code;this.status=status;}
}
let csrf='';
const TIMEOUT_MS=30000;

async function call(path,{method='GET',body,timeoutMs=TIMEOUT_MS}={}){
 const headers={accept:'application/json'};
 if(method!=='GET'){
  headers['content-type']='application/json';
  if(!csrf)await session();
  headers['x-aqsa-csrf']=csrf;
 }
 let r;
 try{
  r=await fetch(path,{method,headers,credentials:'same-origin',cache:'no-store',
   body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout?.(timeoutMs)});
 }catch(e){throw new HttpError(e?.name==='TimeoutError'?'TIMEOUT':'NETWORK',0);}
 let data=null;
 try{data=await r.json();}catch{data=null;}
 if(r.status===401)throw new AuthRequired();
 if(!r.ok)throw new HttpError(typeof data?.error==='string'?data.error:'HTTP_'+r.status,r.status);
 return data;
}
export async function session(){
 const s=await call('/api/aqsa/v1/session');
 if(s?.role!=='owner'&&s?.role!=='director')throw new AuthRequired();
 csrf=typeof s.csrf_token==='string'?s.csrf_token:'';
 return s;
}
export const get=(path,opts)=>call(path,opts);
/** طلب يغيّر شي: إذا رمز CSRF انتهى نجيب جديد ونعيد مرة وحدة بس. */
export async function post(path,body,opts={}){ // opts: {timeoutMs}
 try{return await call(path,{...opts,method:'POST',body});}
 catch(e){
  if(e instanceof HttpError&&e.status===403&&/CSRF/.test(e.code)){csrf='';return call(path,{...opts,method:'POST',body});}
  throw e;
 }
}
export async function login(pin,remember){
 const r=await fetch('/api/aqsa/v1/session/login',{method:'POST',credentials:'same-origin',cache:'no-store',
  headers:{'content-type':'application/json'},body:JSON.stringify({pin,remember_device:remember===true})});
 if(r.status===429)throw new HttpError('LOGIN_LOCKED',429);
 if(!r.ok)throw new HttpError('LOGIN_FAILED',r.status);
 csrf='';
}
export async function logout(){
 try{await post('/api/aqsa/v1/session/logout',{});}catch(e){if(!(e instanceof AuthRequired))throw e;}
 csrf='';
}

const TEXT=Object.freeze({
 NETWORK:'ما وصلنا للخادم. تأكد من النت وجرّب مرة ثانية.',TIMEOUT:'الخادم تأخر بالرد. جرّب بعد شوية.',
 LOGIN_LOCKED:'الدخول مقفول ربع ساعة بسبب محاولات غلط.',LOGIN_FAILED:'الرمز مو صحيح.',
 NOT_FOUND:'هالشي مو موجود أو مطفي.',FORBIDDEN:'هالشي مو من صلاحيتك.',
 CSRF_VERIFICATION_REQUIRED:'انتهت صلاحية الصفحة. حدّثها.',ORIGIN_REQUIRED:'الطلب مو من صفحة التطبيق.',
 TENDER_NOT_FOUND:'المناقصة مو بالسجل بعد.',ALREADY:'انعالجت قبل (من التلغرام أو من التطبيق).',SEND_FAILED:'ما انرسل للطابعة. تأكد اللابتوب شغّال.',LIVE_DISABLED:'الخدمة مطفية حالياً.'
});
/** نص عربي مفهوم لأي خطأ؛ ما نعرض رموز تقنية للمستخدم. */
export function errorText(e){
 if(e instanceof AuthRequired)return 'لازم تدخل من جديد.';
 if(e instanceof HttpError)return TEXT[e.code]||(e.status===403?TEXT.FORBIDDEN:e.status===404?TEXT.NOT_FOUND:'صار خلل. جرّب مرة ثانية.');
 return 'صار خلل. جرّب مرة ثانية.';
}
