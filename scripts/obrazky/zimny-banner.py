import numpy as np, random
from PIL import Image, ImageDraw, ImageFont, ImageFilter
src=Image.open('assets/banner.jpg').convert('RGB'); W,H=src.size
a=np.asarray(src).astype(np.float32)/255
r,g,b=a[...,0],a[...,1],a[...,2]
lum=0.299*r+0.587*g+0.114*b
# greenness / vegetation & bare fields -> snow
red=np.clip((r-g)*5,0,1)
snow=np.clip((lum-0.26)*3.0,0,1)*(1-0.45*red)
snow=np.asarray(Image.fromarray((snow*255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(1.2))).astype(np.float32)/255
snowcol=np.stack([0.93+0.04*lum,0.95+0.03*lum,1.0*np.ones_like(lum)],-1)
# cool, desaturated base for houses/roads
grey=np.stack([lum]*3,-1)
base=0.55*a+0.45*grey
base=base*np.array([0.92,0.97,1.08])
out=base*(1-snow[...,None]*0.9)+snowcol*(snow[...,None]*0.9)
# keep dark tree rows darker green-blue (forest on right)
out=np.clip(out*1.02+0.03,0,1)
# winter haze toward top
yy=np.linspace(1,0,H)[:,None]
out=out*(1-0.18*yy[...,None])+np.array([0.90,0.94,1.0])*(0.18*yy[...,None])
img=Image.fromarray((out*255).astype(np.uint8))
# keep logo area original: horizontal mask
L=np.asarray(src.convert('L')).astype(np.float32)
keep=np.clip((175-L)/35,0,1)
reg=np.zeros((H,W),np.float32); reg[180:480,45:680]=1
keep=keep*reg
keep=np.asarray(Image.fromarray((keep*255).astype(np.uint8)).filter(ImageFilter.MaxFilter(3)).filter(ImageFilter.GaussianBlur(0.8))).astype(np.float32)/255
mask=Image.fromarray(((1-keep)*255).astype(np.uint8))
win=Image.composite(img,src,mask)
# warm window lights: small glow dots on roofs (sprinkle on dark pixels in house area)
glow=Image.new('RGBA',(W,H),(0,0,0,0)); gd=ImageDraw.Draw(glow)
random.seed(7)
arr=np.asarray(src.convert('L'))
cnt=0
while cnt<34:
    x=random.randint(760,1560); y=random.randint(120,560)
    if arr[y,x]<110:
        c=random.choice([(255,206,110),(255,224,150),(255,190,90),(235,70,60)])
        for rad,al in [(8,45),(4,90),(1.6,235)]:
            gd.ellipse([x-rad,y-rad,x+rad,y+rad],fill=c+(al,))
        cnt+=1
win=Image.alpha_composite(win.convert('RGBA'),glow.filter(ImageFilter.GaussianBlur(0.6)))
# snowflakes
fl=Image.new('RGBA',(W,H),(0,0,0,0)); fd=ImageDraw.Draw(fl)
for i in range(520):
    x=random.uniform(0,W); y=random.uniform(0,H); s=random.choice([1.2,1.6,2,2.5,3,3.8])
    if 40<x<700 and 170<y<600 and s>1.3: continue
    al=int(random.uniform(140,235))
    fd.ellipse([x-s,y-s,x+s,y+s],fill=(255,255,255,al))
fl=fl.filter(ImageFilter.GaussianBlur(0.5))
win=Image.alpha_composite(win,fl)

import math
def flake(d,cx,cy,R,col,w):
    for k in range(6):
        ang=k*math.pi/3; d.line([cx,cy,cx+R*math.cos(ang),cy+R*math.sin(ang)],fill=col,width=w)
        bx=cx+R*0.55*math.cos(ang); by=cy+R*0.55*math.sin(ang)
        for sg in (-1,1):
            a2=ang+sg*math.pi/4; d.line([bx,by,bx+R*0.3*math.cos(a2),by+R*0.3*math.sin(a2)],fill=col,width=max(2,w-1))
RED=(184,36,44)
v1=win.copy(); d=ImageDraw.Draw(v1)
d.text((236,492),'Príjemné sviatky',font=ImageFont.truetype('/tmp/Montserrat.ttf',46),fill=RED)
d.text((238,548),'a šťastný nový rok 2027',font=ImageFont.truetype('/tmp/SourceSans3.ttf',31),fill=(25,67,43))
flake(d,205,522,22,RED,4)
v1.convert('RGB').save('assets/banner-zima.jpg',quality=86)
v2=win.copy(); d=ImageDraw.Draw(v2)
d.text((150,486),'Príjemné sviatky',font=ImageFont.truetype('/tmp/Montserrat.ttf',68),fill=RED)
flake(d,108,530,32,RED,6)
v2.convert('RGB').resize((900,375),Image.LANCZOS).save('assets/banner-zima-900.jpg',quality=85)
