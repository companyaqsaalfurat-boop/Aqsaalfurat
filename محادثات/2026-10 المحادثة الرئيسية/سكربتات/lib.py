import os, subprocess, sys

from docx import Document
from docx.shared import Pt, Emu
from docx.oxml.ns import qn
from docx.oxml import OxmlElement
from lxml import etree
EMU=12700; PW,PH=595.32,841.92
def el(tag,**a):
    e=OxmlElement('w:'+tag)
    for k,v in a.items(): e.set(qn('w:'+k),str(v))
    return e
def anchor(run,path,w,h,idn,name):
    inl=run.add_picture(path,width=Emu(int(w*EMU)),height=Emu(int(h*EMU)))._inline
    WP='{http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing}'
    a=etree.SubElement(inl.getparent(),WP+'anchor')
    for k,v in dict(distT="0",distB="0",distL="0",distR="0",simplePos="0",relativeHeight="1",behindDoc="1",locked="0",layoutInCell="1",allowOverlap="1").items(): a.set(k,v)
    sp=etree.SubElement(a,WP+'simplePos'); sp.set('x','0'); sp.set('y','0')
    for tag in ('positionH','positionV'):
        p=etree.SubElement(a,WP+tag); p.set('relativeFrom','page'); o=etree.SubElement(p,WP+'posOffset'); o.text='0'
    a.append(inl.find(WP+'extent'))
    ee=etree.SubElement(a,WP+'effectExtent')
    for k in 'ltrb': ee.set(k,'0')
    etree.SubElement(a,WP+'wrapNone')
    dp=inl.find(WP+'docPr'); dp.set('id',str(idn)); dp.set('name',name); a.append(dp)
    a.append(inl.find(WP+'cNvGraphicFramePr'))
    a.append(inl.find('{http://schemas.openxmlformats.org/drawingml/2006/main}graphic'))
    inl.getparent().remove(inl)
def run(p,text,font,size,bold=True):
    r=p.add_run(text); rp=r._r.get_or_add_rPr()
    rp.append(el('rFonts',ascii=font,hAnsi=font,cs=font))
    if bold: rp.append(el('b')); rp.append(el('bCs'))
    rp.append(el('sz',val=int(size*2))); rp.append(el('szCs',val=int(size*2))); rp.append(el('rtl'))
def ppr(p,jc='both',before=0,after=0,line=300,first=0):
    pr=p._p.get_or_add_pPr()
    for c in list(pr): pr.remove(c)
    pr.append(el('bidi')); pr.append(el('spacing',before=int(before*20),after=int(after*20),line=line,lineRule='auto'))
    if first: pr.append(el('ind',firstLine=first))
    pr.append(el('jc',val=jc))
TO="الى / الشركة العامة لتوزيع كهرباء الوسط / قسم الشؤون التجارية"
