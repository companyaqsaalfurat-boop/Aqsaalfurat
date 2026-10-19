import sys; sys.path.insert(0,'.')
from lib import *
TO="الى / الشركة العامة لتوزيع كهرباء الوسط / قسم الشؤون التجارية"
paras=["تود شركة قوس البرج للتجارة والمقاولات العامة والخدمات والنقل العام محدودة المسؤولية إعلامكم، بالإشارة إلى كتابكم المرقم 23186 في 24/9/2026 المتضمن توجيه الدعوة المباشرة المرقمة (DI/LMD-015/2026) والخاصة بتجهيز قابلو نحاس 1*95 ملم2 ض . و .",
"فبعد أن قدمنا عرضينا الفني والتجاري في موعد غلق الدعوة، شهد سعر النحاس عالمياً ارتفاعاً كبيراً وسريعاً، تزامن مع ارتفاع سعر صرف الدولار بموجب قرار مجلس الوزراء رقم 544 لسنة 2026 اعتباراً من 7/10/2026، وقد انعكس ذلك مباشرة على تعاملاتنا المالية داخلياً وخارجياً.",
"وعليه نعتذر عن مواصلة إجراءات الدعوة المذكورة إلى حين استقرار سوق النحاس عالمياً، تجنباً لأي تأخير أو تلكؤ مع شركتكم الموقرة.",
"ونبدي استعدادنا للتعاقد معكم متى ما استقر سعر صرف الدولار وجرى تعديل الكلف التخمينية."]
close="نرجو قبول اعتذارنا، مع فائق التقدير"
size=14; font="Times New Roman"; side=64; top=135; bottom=842-905*0.762
d=Document(); s=d.sections[0]
s.page_width=Pt(PW); s.page_height=Pt(PH)
s.left_margin=s.right_margin=Pt(side); s.top_margin=Pt(top); s.bottom_margin=Pt(bottom)
s.header_distance=Pt(0); s.footer_distance=Pt(0)
hp=s.header.paragraphs[0]; ppr(hp,line=240); anchor(hp.add_run(),'bgq.png',PW,PH,101,'letterhead')
p=d.paragraphs[0] if d.paragraphs else d.add_paragraph(); ppr(p,jc='left',after=8,line=280); run(p,TO,font,size+1)
p=d.add_paragraph(); ppr(p,jc='center',after=8,line=280); run(p,"م/ اعتذار",font,size+1)
for t in paras:
    p=d.add_paragraph(); ppr(p,jc='both',after=5,line=300,first=480); run(p,t,font,size)
p=d.add_paragraph(); ppr(p,jc='center',before=8,line=280); run(p,close,font,size)
d.save('اعتذار_قوس_البرج_دعوة_015.docx')
