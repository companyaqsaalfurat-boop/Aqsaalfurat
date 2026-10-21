#!/usr/bin/env python3
"""يبني نسخة تجريبية من «أقصى ون» (التطبيق + المكتب 3D) بملف واحد ينفتح بالمتصفح.

كل ردود الوسيط وهمية داخل الملف، وأي طلب كتابة (قرار، طباعة، مهمة) يبقى بالذاكرة بس:
ماكو اتصال بالوسيط ولا باللابتوب ولا بالتلغرام. three.js يتحمّل من نفس روابط cdnjs/jsdelivr.

  python3 scripts/build_office_preview.py <ملف_الإخراج.html>
  افتح الملف، اكتب أي رمز. ?role=manager بالرابط (أو زر «جرّب كمدير») يفتحه بدور المدير.
"""
import json
import sys
from pathlib import Path

root = Path(__file__).resolve().parents[1]
out = Path(sys.argv[1] if len(sys.argv) > 1 else 'aqsa-one-preview.html')
html = (root / 'bot/cloudflare/hq.html').read_text(encoding='utf-8')
office = (root / 'bot/cloudflare/office3d.js').read_text(encoding='utf-8')

MOCK = r"""
<script>
// ===== نسخة تجريبية: بيانات وهمية، وماكو أي اتصال حقيقي =====
(()=>{const now=Date.now(),day=864e5,role=new URLSearchParams(location.search).get('role')==='manager'?'manager':'owner';
const iso=ms=>new Date(ms+3*36e5).toISOString().slice(0,16).replace('T',' ');
const T=(id,title,entity,gov,d,cost,extra)=>Object.assign({id,title:title+' (تجريبي)',entity,number:id.toUpperCase()+'/2026',gov,close:iso(now+d*day),publish:iso(now-5*day).slice(0,10),cost:cost||'',cur:'IQD',doc:cost?'150000':''},extra||{});
const items=[T('k1','تأهيل شبكة مجاري حي الواسطي','مديرية مجاري كركوك','كركوك',2,'845000000'),T('k2','إنشاء سياج ومدخل لمدرسة','مديرية تربية كركوك','كركوك',12,'190000000'),
 T('n1','إنشاء مدرسة 12 صف نموذجية','مديرية تربية نينوى','نينوى',9,'1200000000'),T('s1','تبليط شوارع قضاء بيجي','مديرية بلديات صلاح الدين','صلاح الدين',24,'610000000'),
 T('b1','صيانة مبنى إداري','أمانة بغداد','بغداد',5,''),T('b2','تجهيز مولدات كهربائية','وزارة الكهرباء','مركزي',3,'2400000000'),T('r1','تأهيل طريق ريفي','مديرية طرق الأنبار','المتبقي',15,'480000000',{sub:'الأنبار'})];
const S0={feed:[{k:'itp',t:now-36e5,x:'📢 2 مناقصة جديدة بالمنصة (كركوك 1): تأهيل شبكة مجاري حي الواسطي (تجريبي)'},{k:'ai',t:now-2*36e5,x:'✣ Claude خلّص: تقييم مناقصة: إنشاء مدرسة 12 صف نموذجية (تجريبي)'},{k:'done',t:now-3*36e5,x:'🖨️ انطبع: كتاب عدم ممانعة (تجريبي).pdf'},{k:'cmd',t:now-3.1*36e5,x:'🌐 🖨️ اطبع ملف: كتاب عدم ممانعة (تجريبي).pdf'}],
 approvals:role==='owner'?[{id:'p1',op:'screenshot',desc:'صورة لشاشة اللابتوب',who:'Claude',at:now-6e5,args:[]}]:[],decs:[],
 evals:[{id:'a1',tender:'n1',title:'تقييم مناقصة: إنشاء مدرسة 12 صف نموذجية (تجريبي)',status:'done',result:'الحكم: ندخل (تجريبي)\n• الكلفة ضمن سقف الدرجة الخامسة\n• العمل المماثل متوفر\n• الغرامة 0.1% يومياً، المدة 240 يوم',at:now-3*36e5,upd:now-2*36e5},{id:'a2',tender:'k1',title:'تقييم مناقصة: تأهيل شبكة مجاري حي الواسطي (تجريبي)',status:'new',result:'',at:now-36e5,upd:now-36e5}],
 jobs:[]};
S0.jobs=S0.evals.map(e=>({id:e.id,to:'claude',title:e.title,body:'—',status:e.status,result:e.result,ref:{tender:e.tender},at:e.at,upd:e.upd}));
const R=(o,st)=>new Response(JSON.stringify(o),{status:st||200,headers:{'Content-Type':'application/json'}});
let pcN=0;
window.fetch=async(path,opts={})=>{const u=String(path),post=(opts.method||'GET')==='POST',body=opts.body?JSON.parse(opts.body):{};
 if(u.startsWith('/office/api'))return R({ok:true,role,kv:true,data:true,seen:now-6e4,queued:0,now:Date.now(),read:0,feed:role==='owner'?S0.feed:[],approvals:S0.approvals});
 if(u.startsWith('/office/data?what=itp'))return R({ok:true,at:now-9e5,items,news:[{id:'k1',t:now-36e5},{id:'b2',t:now-5*36e5}]});
 if(u.startsWith('/office/data?what=tenders'))return R({ok:true,items:[{title:'توريد معدات (تجريبي)',entity:'جهة تجريبية',number:'S-1',gov:'كركوك',status:'قيد المتابعة',closing:'2026-11-11'}]});
 if(u.startsWith('/office/data?what=requests'))return role==='owner'?R({ok:true,items:[{id:'R261019-001',company:'شركة تجربة',requester:'مستخدم تجريبي',type:'كتاب',status:'جديد',updated:'2026-10-19'}]}):R({ok:false,error:'owner only'},403);
 if(u.startsWith('/office/decide')){if(!post)return R({ok:true,decisions:S0.decs,evals:S0.evals});if(role!=='manager')return R({ok:false,error:'القرار للمدير بس'},403);const rec={tender:body.tender,title:body.title,decision:body.decision,note:body.note||'',by:'manager',at:Date.now()};S0.decs.unshift(rec);S0.feed.unshift({k:'dec',t:Date.now(),x:'⚖️ المدير قرر: '+(body.decision==='enter'?'ندخل':'لا ندخل')+' · '+body.title});return R({ok:true,decision:rec})}
 if(u.startsWith('/office/ai')){if(role!=='owner')return R({ok:false,error:'owner only'},403);if(post&&body.action==='create'){const j={id:'a'+Date.now(),to:body.to,title:body.title,body:body.body,ref:body.ref,status:'new',result:'',at:Date.now(),upd:Date.now()};S0.jobs.unshift(j);if(j.ref&&j.ref.tender)S0.evals.unshift({id:j.id,tender:j.ref.tender,title:j.title,status:'new',result:'',at:j.at,upd:j.upd});return R({ok:true,job:j})}return R({ok:true,jobs:S0.jobs})}
 if(u.startsWith('/office/pc')){if(post)return R({ok:true,id:'p'+(++pcN),seen:now-6e4,now:Date.now(),awaiting_approval:['screenshot','clear_queue'].includes(body.op)});
   return R({ok:true,data:{roots:['G:\\My Drive\\أرشيف شركة أقصى الفرات (تجريبي)'],path:'G:\\My Drive\\أرشيف (تجريبي)',items:[{name:'01_وثائق_الشركة_الثابتة',dir:true},{name:'02_المناقصات',dir:true},{name:'هوية الشركة (تجريبي).pdf',size:420000,modified:'2026-10-01'},{name:'عرض تجاري (تجريبي).docx',size:88000,modified:'2026-10-12'}],printers:[{name:'EPSON WF-5620 (تجريبي)',default:true,status:'Normal'}],battery:'87%',disk:'C: 112 GB فاضي'}})}
 if(u.startsWith('/office/upload'))return R({ok:true,seen:now-6e4,now:Date.now()});
 if(u.startsWith('/office/read'))return R({ok:true,read:body.t});
 return R({ok:false,error:'تجريبي: '+u},404)};
addEventListener('DOMContentLoaded',()=>{const b=document.createElement('div');b.id='demo-banner';b.innerHTML='نسخة تجريبية · بيانات وهمية، وما يتصل بشي حقيقي · الدور: <b>'+(role==='owner'?'حارث':'المدير')+'</b> <a href="?role='+(role==='owner'?'manager':'owner')+'">جرّب كـ'+(role==='owner'?'مدير':'حارث')+'</a>';document.body.appendChild(b)});
})();
</script>
<style>#demo-banner{position:fixed;z-index:200;bottom:calc(68px + env(safe-area-inset-bottom));left:50%;transform:translateX(-50%);background:#f0bf76;color:#2a1c05;border-radius:99px;padding:5px 14px;font:600 12px "IBM Plex Sans Arabic",sans-serif;box-shadow:0 6px 20px rgba(0,0,0,.3);white-space:nowrap}#demo-banner a{color:#2a1c05;margin-inline-start:6px}@media(min-width:851px){#demo-banner{bottom:16px}}</style>
"""
inline = '<script>\n' + office.replace('</script', '<\\/script') + '\n</script>\n'
marker = '<script>\n"use strict";'
assert html.count(marker) == 1, 'app script marker changed'
html = html.replace(marker, MOCK + inline + marker, 1)
html = html.replace('<title>أقصى الفرات</title>', '<title>أقصى الفرات · تجريبي</title>', 1)
out.write_text(html, encoding='utf-8')
print('wrote', out, out.stat().st_size, 'bytes')
