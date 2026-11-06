// الصفحات تطلب مسارات المالك من الخدمة الكاملة، مو من وحدة المسارات لوحدها.
import test from 'node:test';
import assert from 'node:assert/strict';
import {startUnifiedPreview} from '../scripts/aqsa-one-dev.mjs';

test('owner health reaches the add-on routes through the full worker',async()=>{
 const app=await startUnifiedPreview({port:0,laptop:false});
 try{
  const login=await fetch(app.origin+'/api/aqsa/v1/session/login',{method:'POST',
   headers:{'content-type':'application/json',origin:app.origin},body:JSON.stringify({pin:'DEV-OWNER'})});
  assert.equal(login.status,200);
  const cookie=login.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ');
  const get=path=>fetch(app.origin+path,{headers:{cookie,origin:app.origin}});
  assert.equal((await get('/api/aqsa/v1/owner/health')).status,200);
  assert.equal((await get('/api/aqsa/v1/owner/tender-register')).status,503); // العلم مطفي، مو NOT_FOUND
  assert.equal((await get('/api/aqsa/v1/owner/ai-usage?month=2026-11')).status,200);
 }finally{await app.close();}
});
