#!/usr/bin/env python3
"""Draws Vela's logo: the owner's V ribbon in a ring on a disc, toned down at the owner's word (December 31, 2026) after
Firefox's and Edge's: each shape has one long, soft change of color, and a soft shadow only where another passes over it.
No streaks of light, no bright edges, no rim.
    draw-vela-logo.py    writes vela-logo-drawing.svg and vela-logo-small-drawing.svg, the drawings vela-logo.png and
                         vela-logo-small.png (1024 px) are made from; make-vela-logo.py makes the rest from those
"""
from pathlib import Path
here = Path(__file__).resolve().parent
TOP="M85 248 C128 176 206 63 355 63 C492 63 603 150 606 262 L580 290 L510 282 L492 268 C405 206 335 169 240 168 C170 168 122 196 85 248 Z"
V="M133 263 C150 254 165 252 180 253 C236 256 272 306 300 358 L345 443 C354 460 369 460 378 443 L420 364 C452 304 492 246 605 250 C606 322 548 326 510 372 C474 416 440 496 410 543 C388 574 338 575 313 540 C282 492 254 420 226 362 C202 312 176 270 133 263 Z"
LEFT="M133 263 C82 289 55 336 55 385 L30 430 C20 600 140 730 310 705 L300 688 C195 645 120 578 112 505 C108 435 160 380 228 367 C204 312 176 270 133 263 Z"
MID="M232 362 C160 372 100 430 100 505 C100 590 190 680 320 720 L296 690 C218 645 162 560 158 465 C157 425 180 388 232 362 Z"
BOT="M160 398 C130 450 120 560 200 690 C360 780 560 740 660 590 L592 592 C520 624 425 626 340 580 C268 540 208 480 160 398 Z"
RIGHT="M595 180 C634 268 652 372 540 474 C478 530 380 560 300 558 C392 640 540 680 640 610 C700 560 700 470 672 384 C670 306 640 236 595 180 Z"
def svg(disc=True, small=False):
    stops=lambda *a:''.join(f'<stop offset="{o}" stop-color="{c}"'+(f' stop-opacity="{p[0]}"' if p else '')+'/>' for o,c,*p in a)
    lin=lambda i,x1,y1,x2,y2,*s:f'<linearGradient id="{i}" gradientUnits="userSpaceOnUse" x1="{x1}" y1="{y1}" x2="{x2}" y2="{y2}">{stops(*s)}</linearGradient>'
    rad=lambda i,x,y,r,*s:f'<radialGradient id="{i}" gradientUnits="userSpaceOnUse" cx="{x}" cy="{y}" r="{r}">{stops(*s)}</radialGradient>'
    d=[lin('disc',200,60,520,720,(0,'#4a3021'),(1,'#22140d')),
       lin('top',110,230,600,230,(0,'#eda63c'),(.42,'#f8c665'),(.75,'#e79f38'),(1,'#cf7c20')),
       lin('v',0,255,0,566,(0,'#fdf1d9'),(.42,'#f9e2b6'),(.75,'#efc27a'),(1,'#df9a3b')),
       lin('left',90,280,230,670,(0,'#d38225'),(.42,'#f2b04a'),(1,'#c4823a')),
       lin('mid',150,400,260,670,(0,'#94602e'),(1,'#c08744')),
       lin('bot',170,430,560,640,(0,'#6a4028'),(.5,'#a06a3f'),(1,'#7a4a2d')),
       lin('right',640,230,380,590,(0,'#cb9762'),(.5,'#a8744a'),(1,'#6a4029')),
       rad('sv',133,300,120,(0,'#7a3f0c',.55),(1,'#7a3f0c',0)),
       rad('st',600,262,170,(0,'#8a4a10',.55),(1,'#8a4a10',0)),
       '<filter id="b" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="13"/></filter>']
    for n,p in dict(cl=LEFT,cm=MID,cb=BOT,cr=RIGHT,ct=TOP).items(): d.append(f'<clipPath id="{n}"><path d="{p}"/></clipPath>')
    sh=lambda clip,path,o=.42,dx=0,dy=0:f'<g clip-path="url(#{clip})"><path d="{path}" transform="translate({dx} {dy})" fill="#2a1206" opacity="{o}" filter="url(#b)"/></g>'
    g=''
    if disc: g+='<circle cx="370" cy="380" r="365" fill="url(#disc)"/>'
    f=lambda p,i:f'<path d="{p}" fill="url(#{i})"/>'
    d.append('<clipPath id="ring"><ellipse cx="363.5" cy="380" rx="308.5" ry="317"/></clipPath>')
    g+='<g clip-path="url(#ring)">'+f(RIGHT,'right')+sh('cr',BOT,.4,4,-10)+sh('cr',V,.38,4,8)
    g+=f(BOT,'bot')+sh('cb',MID,.4,8,-2)
    g+=f(MID,'mid')+sh('cm',LEFT,.4,8,2)
    g+=f(LEFT,'left')+f'<path d="{LEFT}" fill="url(#sv)"/>'+sh('cl',V,.3,-4,8)+'</g>'
    g+=f(TOP,'top')+f'<path d="{TOP}" fill="url(#st)"/>'
    g+=f(V,'v')
    if disc and not small: tr='translate(0 -10)'
    else:
        k=1.12 if disc else 1.15
        # The ring's own middle, brought to the middle of the picture.
        tr=f'translate(370 370) scale({k}) translate(-363 -380)'
        if disc: g=g.replace('<circle cx="370" cy="380" r="365"',f'<circle cx="363" cy="380" r="{365/k}"')
    return f'<svg xmlns="http://www.w3.org/2000/svg" width="740" height="740" viewBox="0 0 740 740"><defs>{"".join(d)}</defs><g transform="{tr}">{g}</g></svg>'
if __name__ == "__main__":
    (here / "vela-logo-drawing.svg").write_text(svg())
    (here / "vela-logo-small-drawing.svg").write_text(svg(small=True))
