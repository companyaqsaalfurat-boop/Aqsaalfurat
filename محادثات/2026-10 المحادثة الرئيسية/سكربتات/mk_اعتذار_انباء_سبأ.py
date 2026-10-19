import sys; sys.path.insert(0,'.')
from lib import *
TO="الى / الشركة العامة لتوزيع كهرباء الوسط / قسم الشؤون التجارية"
paras=["نحن شركة أنباء سبأ للمقاولات والتجارة العامة والنقل العام والخدمات النفطية المحدودة، واشارة الى كتابكم المرقم 23186 في 24/9/2026 و المتضمن توجيه الدعوة المباشرة المرقمة ( DI/LMD-015/2026 ) و الخاص بتجهيز قابلو نحاس 1*95 ملم2 ض . و .",
"نود اعلامكم انه بعد تقديم عرضنا التجاري و الفني عند تاريخ الغلق للدعوة اعلاه تم صعود سعر النحاس بشكل عالي و سريع عالميا بالاضافة الى صعود سعر الدولار وفقا لقرار مجلس الوزراء رقم (544) لسنة 2026 و اعتبارا من 7/10/2026 و الذي أثر بشكل مباشر على تعاملاتنا المالية داخليا و خارجيا .",
"و بهذا الخصوص نود ان نقدم لكم اعتذارنا عن الاستمرار باستكمال اجراءات الدعوة اعلاه و لحين استقرار سوق النحاس عالميا تلافيا لدخول اي تلكؤ مع شركتكم الموقرة",
"علما اننا مستعدون للعمل مع شركتكم الموقرة بعد استقرار سعر صرف الدولار و تعديل سعر الكلف التخمينية ."]
close="راجين قبول اعتذارنا … مع التقدير"
size=14; font="Arial"; side=84; top=210; bottom=842-1365*0.48
d=Document(); s=d.sections[0]
s.page_width=Pt(PW); s.page_height=Pt(PH)
s.left_margin=s.right_margin=Pt(side); s.top_margin=Pt(top); s.bottom_margin=Pt(bottom)
s.header_distance=Pt(0); s.footer_distance=Pt(0)
hp=s.header.paragraphs[0]; ppr(hp,line=240); anchor(hp.add_run(),'lh_final.png',PW,PH,101,'letterhead')
p=d.paragraphs[0] if d.paragraphs else d.add_paragraph(); ppr(p,jc='left',after=8,line=280); run(p,TO,font,size+1)
p=d.add_paragraph(); ppr(p,jc='center',after=8,line=280); run(p,"م/ اعتذار",font,size+1)
for t in paras:
    p=d.add_paragraph(); ppr(p,jc='both',after=5,line=300,first=480); run(p,t,font,size)
p=d.add_paragraph(); ppr(p,jc='center',before=8,line=280); run(p,close,font,size)
d.save('اعتذار_انباء_سبأ_دعوة_015.docx')
