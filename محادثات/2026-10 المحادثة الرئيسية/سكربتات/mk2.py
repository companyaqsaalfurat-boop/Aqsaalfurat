import sys; sys.path.insert(0,'.')
from lib import *
for n,name in (('A','قالب_ترويسة_اقصى_الفرات_تصميم_1'),('B','قالب_ترويسة_اقصى_الفرات_تصميم_2')):
  top,bot=map(int,open(f'm_{n}.txt').read().split())
  font="Arial"; size=14
  d=Document(); s=d.sections[0]
  s.page_width=Pt(PW); s.page_height=Pt(PH)
  s.left_margin=s.right_margin=Pt(62); s.top_margin=Pt(top); s.bottom_margin=Pt(bot)
  s.header_distance=Pt(0); s.footer_distance=Pt(0)
  hp=s.header.paragraphs[0]; ppr(hp,line=240); anchor(hp.add_run(),f'lh_{n}.png',PW,PH,101,'letterhead')
  p=d.paragraphs[0] if d.paragraphs else d.add_paragraph(); ppr(p,jc='right',line=280); run(p,"العدد : ",font,size)
  p=d.add_paragraph(); ppr(p,jc='right',after=14,line=280); run(p,"التاريخ :      /      / 2026",font,size)
  p=d.add_paragraph(); ppr(p,jc='left',after=10,line=280); run(p,"الى / ",font,size+1)
  p=d.add_paragraph(); ppr(p,jc='center',after=10,line=280); run(p,"م / ",font,size+1)
  p=d.add_paragraph(); ppr(p,jc='left',after=6,line=300); run(p,"تحية طيبة ...",font,size)
  p=d.add_paragraph(); ppr(p,jc='both',after=6,line=320,first=480); run(p,"نص الكتاب هنا .",font,size)
  for _ in range(6): p=d.add_paragraph(); ppr(p,jc='both',line=320)
  p=d.add_paragraph(); ppr(p,jc='center',before=6,after=30,line=280); run(p,"مع فائق الشكر والتقدير ...",font,size)
  p=d.add_paragraph(); ppr(p,jc='right',line=280); run(p,"المدير المفوض",font,size)
  p=d.add_paragraph(); ppr(p,jc='right',line=280); run(p,"حسين حمود عبد",font,size)
  d.save(name+'.docx')
