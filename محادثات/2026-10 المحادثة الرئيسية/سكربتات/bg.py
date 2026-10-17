from PIL import Image, ImageDraw, ImageFont, ImageChops
W,H=1654,2339
NAVY=(14,42,71); OR=(232,137,42); SAND=(184,134,75); GREY=(90,100,112)
AR='/root/.fonts/TajawalBlack-ar.ttf'; ARM='/root/.fonts/NotoSansArabic500.ttf'
EN='/usr/share/texmf/fonts/opentype/public/tex-gyre/texgyreheros-bold.otf'
ENR='/usr/share/texmf/fonts/opentype/public/tex-gyre/texgyreheros-regular.otf'
def F(p,s,ar=True): return ImageFont.truetype(p,s,layout_engine=ImageFont.Layout.RAQM)
logo=Image.open('tk/word/media/image1.jpeg').convert('RGB')
bg=Image.new('RGB',logo.size,(255,255,255)); bb=ImageChops.difference(logo,bg).convert('L').point(lambda v:255 if v>18 else 0).getbbox()
logo=logo.crop(bb)
# make white transparent
L=logo.convert('RGBA'); px=L.load()
for y in range(L.height):
  for x in range(L.width):
    r,g,b,a=px[x,y]; m=min(r,g,b)
    if m>235: px[x,y]=(r,g,b,int(max(0,255-(m-235)*12.75)))
im=Image.new('RGB',(W,H),'white'); d=ImageDraw.Draw(im)
# watermark
wm=L.copy(); s=900/wm.width; wm=wm.resize((900,int(wm.height*s)),Image.LANCZOS)
a=wm.split()[3].point(lambda v:int(v*0.06)); wm.putalpha(a)
im.paste(wm,((W-900)//2,(H-wm.height)//2+40),wm)
# header
lh=250; s=lh/L.height; lg=L.resize((int(L.width*s),lh),Image.LANCZOS)
lx=(W-lg.width)//2; im.paste(lg,(lx,45),lg)
M=95
ar=["شركة أقصى الفرات","للمقاولات والتجارة العامة","وتجهيز وتنصيب الطاقة المتجددة","وخدمات التنظيف الموقعي والنقل العام","محدودة المسؤولية"]
sizes=[44,27,27,27,24]; cols=[NAVY,NAVY,NAVY,NAVY,SAND]; fonts=[AR,AR,AR,AR,AR]
y=58
for t,sz,c,fp in zip(ar,sizes,cols,fonts):
  f=F(fp,sz); w=d.textlength(t,font=f,direction='rtl',language='ar')
  d.text((W-M-w,y),t,font=f,fill=c,direction='rtl',language='ar'); y+=sz+(16 if sz>40 else 12)
en=["AQSA AL-FURAT COMPANY","for General Contracting & Trading,","Supply & Installation of Renewable","Energy, On-Site Cleaning Services","& Public Transport  -  Ltd."]
y=62
for i,t in enumerate(en):
  f=F(EN,40) if i==0 else F(ENR,25); c=NAVY if i<4 else SAND
  if i==4: f=F(EN,24)
  d.text((M,y),t,font=f,fill=c); y+=(58 if i==0 else 38)
# rule
ry=330
d.rectangle([M,ry,W-M,ry+5],fill=NAVY)
d.rectangle([W//2-170,ry-2,W//2+170,ry+7],fill=OR)
# footer
fy=H-205
d.rectangle([M,fy,W-M,fy+3],fill=OR)
d.rectangle([0,fy+22,W,H],fill=NAVY)
d.rectangle([0,H-14,W,H],fill=OR)
fa=F('/root/.fonts/NotoNaskhArabic-400.ttf',27); fl=F(AR,25); fe=F(ENR,25); feb=F(EN,25)
def arline(x_right,y,label,val):
  w1=d.textlength(label,font=fl,direction='rtl',language='ar')
  d.text((x_right-w1,y),label,font=fl,fill=OR,direction='rtl',language='ar')
  w2=d.textlength(val,font=fa,direction='rtl',language='ar')
  d.text((x_right-w1-12-w2,y-4),val,font=fa,fill='white',direction='rtl',language='ar')
arline(W-M,fy+58,"المقر الرئيسي:","كركوك ، ساحة الاحتفالات ، عمارة المدينة المنورة")
x=W-M; y=fy+108
w1=d.textlength("مكتب بغداد:",font=fl,direction='rtl',language='ar'); d.text((x-w1,y),"مكتب بغداد:",font=fl,fill=OR,direction='rtl',language='ar'); x-=w1+12
fdj=ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',24)
for seg,f in (("بغداد ، المنصور ، شارع ",fa),("14",fdj),(" رمضان",fa)):
  if f is fdj:
    w=d.textlength(seg,font=f); x-=w+8; d.text((x,y+2),seg,font=f,fill='white'); x-=0
  else:
    w=d.textlength(seg,font=f,direction='rtl',language='ar'); x-=w; d.text((x,y-4),seg,font=f,fill='white',direction='rtl',language='ar')
# left column
d.text((M,fy+56),"Tel:",font=feb,fill=OR); d.text((M+62,fy+56),"07700994911  |  07832220332",font=fe,fill='white')
d.text((M,fy+106),"Email:",font=feb,fill=OR); d.text((M+90,fy+106),"companyaqsaalfurat@gmail.com",font=fe,fill='white')
im.save('lh_aqsa.png',dpi=(200,200))
im.resize((W//3,H//3)).save('prev.png')
