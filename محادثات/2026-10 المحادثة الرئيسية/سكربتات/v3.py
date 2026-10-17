exec(open('v2.py').read().split('# ---------- A')[0])
def bigwm(im,w,x,y,op):
  wm=lg(int(L.height*w/L.width)); wm.putalpha(wm.split()[3].point(lambda v:int(v*op))); im.paste(wm,(x,y),wm)
def contacts(d,y,col_lbl,col_val,M=95,x_right=None):
  fa=F(NS,24); fl=F(TJ,22); x=x_right or W-M
  w=rtl(d,x,y+8,"المقر الرئيسي",fl,col_lbl); rtl(d,x-w-12,y,"كركوك ، ساحة الاحتفالات ، عمارة المدينة المنورة",fa,col_val)
  w=rtl(d,x,y+56,"مكتب بغداد",fl,col_lbl); baghdad(d,x-w-12,y+48,fa,col_val)
  fe=F(ENR,23); fb=F(EN,22)
  d.text((M,y+8),"Tel",font=fb,fill=col_lbl); d.text((M+55,y+8),"07700994911  /  07832220332",font=fe,fill=col_val)
  d.text((M,y+56),"Email",font=fb,fill=col_lbl); d.text((M+80,y+56),"companyaqsaalfurat@gmail.com",font=fe,fill=col_val)
# ---- C: sidebar ----
def C():
  im=Image.new('RGB',(W,H),'white')
  bigwm(im,1500,-300,1150,0.06)
  d=ImageDraw.Draw(im)
  d.rectangle([W-58,0,W,H],fill=NAVY); d.rectangle([W-70,0,W-62,H],fill=OR)
  l=lg(250); im.paste(l,(W-110-l.width,35),l)
  xr=W-110-l.width-35; y=70
  for t,sz,c in (("شركة أقصى الفرات",46,NAVY),("للمقاولات والتجارة العامة وتجهيز وتنصيب",25,NAVY),("الطاقة المتجددة وخدمات التنظيف الموقعي",25,NAVY),("والنقل العام محدودة المسؤولية",25,NAVY)):
    rtl(d,xr,y,t,F(TJ,sz),c); y+=sz+(20 if sz>40 else 12)
  d.text((80,y+14),"AQSA AL-FURAT CO.  |  CONTRACTING · TRADING · RENEWABLE ENERGY · TRANSPORT",font=F(EN,19),fill=SAND)
  d.line([80,330,W-110,330],fill=NAVY,width=3)
  fy=H-190; d.line([80,fy,W-110,fy],fill=OR,width=3)
  contacts(d,fy+30,OR,NAVY,M=80,x_right=W-110)
  return im,(130,78)
# ---- D: navy band + logo card ----
def D():
  im=Image.new('RGB',(W,H),'white')
  bigwm(im,1250,W-900,1000,0.06)
  d=ImageDraw.Draw(im)
  d.rectangle([0,0,W,250],fill=NAVY); d.rectangle([0,250,W,262],fill=OR)
  # logo card right
  cw,ch=400,330; cx=W-80-cw; cy=35
  sh=Image.new('RGBA',(cw+40,ch+40),(0,0,0,0)); ImageDraw.Draw(sh).rounded_rectangle([20,24,cw+20,ch+24],28,fill=(0,0,0,70)); sh=sh.filter(ImageFilter.GaussianBlur(10))
  im.paste(sh,(cx-20,cy-20),sh); d=ImageDraw.Draw(im)
  d.rounded_rectangle([cx,cy,cx+cw,cy+ch],28,fill='white',outline=OR,width=4)
  l=lg(270); im.paste(l,(cx+(cw-l.width)//2,cy+30),l)
  xr=cx-45; y=48
  for t,sz,c in (("شركة أقصى الفرات",48,'white'),("للمقاولات والتجارة العامة وتجهيز وتنصيب الطاقة المتجددة",24,(225,232,240)),("وخدمات التنظيف الموقعي والنقل العام محدودة المسؤولية",24,(225,232,240))):
    rtl(d,xr,y,t,F(TJ,sz),c); y+=sz+(22 if sz>40 else 12)
  d.text((80,y+8),"AQSA AL-FURAT CO. LTD.",font=F(EN,24),fill=OR)
  fy=H-175
  d.rectangle([0,fy,W,H],fill=NAVY); d.rectangle([0,fy,W,fy+8],fill=OR)
  contacts(d,fy+40,OR,'white')
  return im,(150,72)
for n,fn in (('C',C),('D',D)):
  im,m=fn(); im.save(f'lh_{n}.png',dpi=(200,200)); open(f'm_{n}.txt','w').write(f'{m[0]} {m[1]}')
