from PIL import Image, ImageDraw, ImageFont, ImageChops, ImageFilter
W,H=1654,2339
NAVY=(14,42,71); NAVY2=(26,64,104); OR=(232,137,42); SAND=(184,134,75); GREY=(95,105,118)
TJ='/root/.fonts/TajawalBlack-ar.ttf'; NS='/root/.fonts/NotoNaskhArabic-400.ttf'; NSB='/root/.fonts/NotoNaskhArabic-700.ttf'
EN='/usr/share/texmf/fonts/opentype/public/tex-gyre/texgyreheros-bold.otf'
ENR='/usr/share/texmf/fonts/opentype/public/tex-gyre/texgyreheros-regular.otf'
DJ='/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'
def F(p,s): return ImageFont.truetype(p,s,layout_engine=ImageFont.Layout.RAQM)
logo=Image.open('tk/word/media/image1.jpeg').convert('RGB')
bb=ImageChops.difference(logo,Image.new('RGB',logo.size,'white')).convert('L').point(lambda v:255 if v>18 else 0).getbbox()
L=logo.crop(bb).convert('RGBA'); px=L.load()
for y in range(L.height):
  for x in range(L.width):
    r,g,b,a=px[x,y]; m=min(r,g,b)
    if m>235: px[x,y]=(r,g,b,int(max(0,255-(m-235)*12.75)))
def lg(h):
  s=h/L.height; return L.resize((int(L.width*s),h),Image.LANCZOS)
def wmark(im,w=820,op=0.05,dy=60):
  wm=lg(int(L.height*w/L.width)); wm.putalpha(wm.split()[3].point(lambda v:int(v*op)))
  im.paste(wm,((W-wm.width)//2,(H-wm.height)//2+dy),wm)
def rtl(d,xr,y,t,f,c):
  w=d.textlength(t,font=f,direction='rtl',language='ar'); d.text((xr-w,y),t,font=f,fill=c,direction='rtl',language='ar'); return w
def ctr(d,y,t,f,c,ar=True):
  if ar: w=d.textlength(t,font=f,direction='rtl',language='ar'); d.text(((W-w)/2,y),t,font=f,fill=c,direction='rtl',language='ar')
  else: w=d.textlength(t,font=f); d.text(((W-w)/2,y),t,font=f,fill=c)
def icon(d,x,y,ch,r=19):
  d.ellipse([x,y,x+2*r,y+2*r],fill=OR)
  if ch=="⌂":
    cx=x+r; d.ellipse([cx-8,y+8,cx+8,y+24],fill='white'); d.polygon([(cx-7,y+19),(cx+7,y+19),(cx,y+31)],fill='white'); d.ellipse([cx-3,y+13,cx+3,y+19],fill=OR); return
  f=ImageFont.truetype(DJ,22); w=d.textlength(ch,font=f)
  d.text((x+r-w/2,y+r-14),ch,font=f,fill='white')
AR1="شركة أقصى الفرات للمقاولات والتجارة العامة وتجهيز وتنصيب الطاقة المتجددة"
AR2="وخدمات التنظيف الموقعي والنقل العام محدودة المسؤولية"
ENL="AQSA AL-FURAT CO. FOR GENERAL CONTRACTING, TRADING, RENEWABLE ENERGY, CLEANING SERVICES & PUBLIC TRANSPORT LTD."
def baghdad(d,xr,y,f,c):
  x=xr
  for seg,ff in (("بغداد ، المنصور ، شارع ",f),("14",ImageFont.truetype(DJ,22)),(" رمضان",f)):
    if ff is f: w=d.textlength(seg,font=f,direction='rtl',language='ar'); x-=w; d.text((x,y),seg,font=f,fill=c,direction='rtl',language='ar')
    else: w=d.textlength(seg,font=ff); x-=w+8; d.text((x,y+8),seg,font=ff,fill=c)
  return xr-x
# ---------- A: diagonal modern ----------
def A():
  im=Image.new('RGB',(W,H),'white'); wmark(im); d=ImageDraw.Draw(im)
  # top-left navy slanted block
  d.polygon([(0,0),(700,0),(600,300),(0,300)],fill=NAVY)
  d.polygon([(712,0),(740,0),(640,300),(612,300)],fill=OR)
  d.rectangle([0,300,W,306],fill=NAVY)
  y=62
  d.text((70,y),"AQSA AL-FURAT",font=F(EN,50),fill='white'); y+=66
  for t in ["General Contracting & Trading","Renewable Energy Supply & Installation","On-Site Cleaning & Public Transport"]:
    d.text((72,y),t,font=F(ENR,25),fill=(220,228,238)); y+=36
  d.text((72,y+6),"LIMITED LIABILITY COMPANY",font=F(EN,21),fill=OR)
  l=lg(215); im.paste(l,(690,40),l)
  y=48
  for t,sz,c in (("شركة أقصى الفرات",44,NAVY),("للمقاولات والتجارة العامة",26,NAVY),("وتجهيز وتنصيب الطاقة المتجددة",26,NAVY),("وخدمات التنظيف الموقعي والنقل العام",26,NAVY),("محدودة المسؤولية",23,OR)):
    rtl(d,W-80,y,t,F(TJ,sz),c); y+=sz+(18 if sz>40 else 12)
  # footer
  fy=H-190
  d.polygon([(0,fy+40),(W,fy),(W,H),(0,H)],fill=NAVY)
  d.polygon([(0,fy+28),(W,fy-12),(W,fy-2),(0,fy+38)],fill=OR)
  fa=F(NS,26); fl=F(TJ,24)
  y=fy+70; x=W-95
  icon(d,x-38,y,"⌂"); w=rtl(d,x-52,y+4,"المقر الرئيسي",fl,OR); rtl(d,x-52-w-14,y-4,"كركوك ، ساحة الاحتفالات ، عمارة المدينة المنورة",fa,'white')
  y2=y+56; icon(d,x-38,y2,"⌂")
  w=rtl(d,x-52,y2+4,"مكتب بغداد",fl,OR); baghdad(d,x-52-w-14,y2-4,fa,'white')
  icon(d,95,y,"☎"); d.text((95+52,y+6),"07700994911  /  07832220332",font=F(ENR,25),fill='white')
  icon(d,95,y2,"✉"); d.text((95+52,y2+6),"companyaqsaalfurat@gmail.com",font=F(ENR,25),fill='white')
  return im,(125,90)  # top,bottom margins pt
# ---------- B: classic centered ----------
def B():
  im=Image.new('RGB',(W,H),'white'); wmark(im,op=0.045); d=ImageDraw.Draw(im)
  d.rectangle([0,0,W,16],fill=NAVY); d.rectangle([0,16,W,22],fill=OR)
  l=lg(215); im.paste(l,((W-l.width)//2,40),l)
  ctr(d,268,AR1,F(TJ,28),NAVY); ctr(d,310,AR2,F(TJ,28),NAVY)
  ctr(d,358,ENL,F(EN,17),GREY,ar=False)
  y=394; M=95
  d.line([M,y,W-M,y],fill=SAND,width=2); d.line([M,y+7,W-M,y+7],fill=SAND,width=1)
  d.rectangle([W//2-60,y-3,W//2+60,y+10],fill=OR)
  fy=H-150; d.line([M,fy,W-M,fy],fill=SAND,width=2)
  fa=F(NS,24)
  # row1 arabic addresses centered pieces
  fl=F(TJ,22); x=W-M
  w=rtl(d,x,fy+28,"المقر الرئيسي",fl,OR); rtl(d,x-w-12,fy+20,"كركوك ، ساحة الاحتفالات ، عمارة المدينة المنورة",fa,NAVY)
  x=M+620; w=rtl(d,x,fy+28,"مكتب بغداد",fl,OR); baghdad(d,x-w-12,fy+20,fa,NAVY)
  fe=F(ENR,23)
  t="Tel: 07700994911  /  07832220332      |      companyaqsaalfurat@gmail.com"
  ctr(d,fy+78,t,fe,GREY,ar=False)
  d.rectangle([0,H-22,W,H-16],fill=OR); d.rectangle([0,H-16,W,H],fill=NAVY)
  return im,(160,72)
for n,fn in (('A',A),('B',B)):
  im,m=fn(); im.save(f'lh_{n}.png',dpi=(200,200)); im.resize((W//3,H//3)).save(f'pv_{n}.png')
  open(f'm_{n}.txt','w').write(f'{m[0]} {m[1]}')
