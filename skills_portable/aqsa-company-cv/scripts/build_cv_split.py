"""يقسم CV أقصى الفرات المحدّث (61 صفحة، ثنائي اللغة) لنسختين: عربي (52) وانگليزي (54).
الاستعمال: python build_cv_split.py <AqsaAlFurat_CV_updated-3.pdf> <عربي.pdf> <English.pdf>
أرقام الصفحات بالكود مضبوطة على النسخة updated-3 (6/11/2026)؛ إذا تغيّر الـ CV راجعها."""
import re, sys, statistics
import pymupdf

SRC = sys.argv[1]
OUT_AR = sys.argv[2]
OUT_EN = sys.argv[3]
import os
FD = os.environ.get('TAJAWAL_DIR', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'fonts')) + '/'
# خطوط Tajawal: curl -sL https://cdn.jsdelivr.net/gh/google/fonts@main/ofl/tajawal/Tajawal-<Regular|Bold|Black|Medium|Light>.ttf
SERIF = '/usr/share/fonts/truetype/liberation/LiberationSerif-Regular.ttf'
SERIF_B = '/usr/share/fonts/truetype/liberation/LiberationSerif-Bold.ttf'
import os
for c in ['/usr/share/fonts/truetype/liberation/', '/usr/share/fonts/liberation/', '/usr/share/fonts/truetype/liberation2/']:
    if os.path.exists(c + 'LiberationSerif-Regular.ttf'):
        SERIF = c + 'LiberationSerif-Regular.ttf'; SERIF_B = c + 'LiberationSerif-Bold.ttf'

AR = re.compile('[؀-ۿﭐ-﻿]')
EN = re.compile('[A-Za-z]{2}')
NAVY = (0x0a / 255, 0x3a / 255, 0x52 / 255)
DARK = (0x23 / 255, 0x1f / 255, 0x20 / 255)
TEAL = (0x06 / 255, 0x38 / 255, 0x4c / 255)
WHITE = (1, 1, 1)


def fonts(page):
    page.insert_font(fontname='tjk', fontfile=FD + 'Tajawal-Black.ttf')
    page.insert_font(fontname='tjb', fontfile=FD + 'Tajawal-Bold.ttf')
    page.insert_font(fontname='tjm', fontfile=FD + 'Tajawal-Medium.ttf')
    page.insert_font(fontname='tjr', fontfile=FD + 'Tajawal-Regular.ttf')
    page.insert_font(fontname='srf', fontfile=SERIF)
    page.insert_font(fontname='srb', fontfile=SERIF_B)


def lines(page):
    for b in page.get_text('dict')['blocks']:
        if b['type'] != 0:
            continue
        for l in b['lines']:
            t = ''.join(s['text'] for s in l['spans'])
            yield l, t


def redact_lines(page, pred, extra_rects=()):
    n = 0
    gone = []
    for l, t in lines(page):
        if t.strip() and pred(l, t):
            r = pymupdf.Rect(l['bbox']); hh = r.height * 0.3
            page.add_redact_annot(pymupdf.Rect(r.x0, r.y0 + hh, r.x1, r.y1 - hh), fill=None)
            n += 1
            if not is_pagenum(l, t):
                gone.append(r)
    bars = []
    if len(gone) >= 3:
        for dr in page.get_drawings():
            rr = dr['rect']
            if rr.width < 5 and rr.height > 40:
                for g in gone:
                    if g.y1 > rr.y0 and g.y0 < rr.y1 and (abs(rr.x0 - g.x0) < 25 or abs(rr.x0 - g.x1) < 25):
                        bars.append(rr); break
    for rr in bars:
        page.add_redact_annot(rr + (-1, -1, 1, 1), fill=None)
    for r in extra_rects:
        page.add_redact_annot(pymupdf.Rect(r), fill=None)
        n += 1
    if n:
        page.apply_redactions(images=pymupdf.PDF_REDACT_IMAGE_NONE,
                              graphics=pymupdf.PDF_REDACT_LINE_ART_REMOVE_IF_COVERED if bars else pymupdf.PDF_REDACT_LINE_ART_NONE,
                              text=pymupdf.PDF_REDACT_TEXT_REMOVE)
    return n


def is_pagenum(l, t):
    return bool(re.fullmatch(r'\s*\d{1,2}\s*', t)) and 'Montserrat' in l['spans'][0]['font']


def box(page, rect, text, font, size, color, align=0, lh=None, fill=None, minsize=5, vc=False):
    r = pymupdf.Rect(rect)
    if fill is not None:
        page.draw_rect(r, color=None, fill=fill, overlay=True)
    s = size
    fmap = {'tjk': 'Tajawal-Black', 'tjb': 'Tajawal-Bold', 'tjm': 'Tajawal-Medium', 'tjr': 'Tajawal-Regular'}
    while s >= minsize:
        tmp = pymupdf.open(); tp = tmp.new_page(width=page.rect.width, height=page.rect.height)
        if font in fmap:
            tp.insert_font(fontname=font, fontfile=FD + fmap[font] + '.ttf')
        else:
            tp.insert_font(fontname=font, fontfile=SERIF if font == 'srf' else SERIF_B)
        rc = tp.insert_textbox(r, text, fontname=font, fontsize=s, align=align, lineheight=lh)
        if rc >= 0:
            rr = pymupdf.Rect(r.x0, r.y0 + rc / 2, r.x1, r.y1 + rc / 2) if vc else r
            page.insert_textbox(rr, text, fontname=font, fontsize=s, color=color, align=align, lineheight=lh, overlay=True)
            return s
        s -= 0.25
    raise RuntimeError(f'text does not fit: {text[:40]} on page {page.number}')


def bgcolor(page, rect):
    """median color of the border ring of rect, from a render (works on images)."""
    r = pymupdf.Rect(rect)
    pm = page.get_pixmap(clip=r + (-3, -3, 3, 3), dpi=60)
    px = []
    w, h = pm.width, pm.height
    for x in range(w):
        for y in (0, 1, h - 2, h - 1):
            px.append(pm.pixel(x, y))
    for y in range(h):
        for x in (0, 1, w - 2, w - 1):
            px.append(pm.pixel(x, y))
    return tuple(statistics.median(p[i] for p in px) / 255 for i in range(3))


# ------------------------------------------------------------------ Arabic edition
src = pymupdf.open(SRC)
AR_PAGES = [1, 2, 3, 5, 7, 9, 10, 11, 17, 19, 20, 21, 22, 23, 24] + list(range(25, 62))
ar = pymupdf.open()
ar.insert_pdf(src)
ar.select([p - 1 for p in AR_PAGES])
for page in ar:
    redact_lines(page, lambda l, t: (EN.search(t) and not AR.search(t) and '@' not in t) or is_pagenum(l, t))
ar.save(OUT_AR, garbage=4, deflate=True)

# ------------------------------------------------------------------ English edition
en = pymupdf.open()
en.insert_pdf(src)
pg = lambda n: en[n - 1]  # original page numbers until reorder at the end

# mixed / Arabic pages: drop Arabic text (keep numbers/emails that are not Arabic)
for n in [1, 2, 4, 19, 20, 21, 22, 23, 24]:
    redact_lines(pg(n), lambda l, t: bool(AR.search(t)) or (n in (1, 2, 24) and re.search(r'^\s*[/0-9 ]+\s*$', t) and 'Tajawal' in l['spans'][0]['font']) or is_pagenum(l, t))
for n in [6, 8, 12, 13, 14, 15, 16, 18]:
    redact_lines(pg(n), is_pagenum)

ADDR = ['Address: Kirkuk – Al-Ihtifalat Square – Al-Madina Al-Munawwara Building',
        'Second Address: Baghdad – Al-Mansour – 14 Ramadan Street',
        'Phone: 07716428069 / 07700994911 / 07832220332',
        'E-mail: info@aqsaalfurat.com']


def address(page, x, y, size, step, width=400):
    for i, t in enumerate(ADDR):
        label, val = t.split(': ', 1)
        page.insert_text((x, y + i * step), label + ': ', fontname='tjk', fontsize=size, color=NAVY)
        lw = pymupdf.Font(fontfile=FD + 'Tajawal-Black.ttf').text_length(label + ': ', size)
        page.insert_text((x + lw, y + i * step), val, fontname='tjk', fontsize=size, color=(0.07, 0.07, 0.07))


# p1 cover
p = pg(1); fonts(p)
box(p, (30, 362, 352, 425), 'AQSA AL-FURAT', 'tjk', 38, WHITE, align=2)
box(p, (30, 431, 352, 484), 'Contracting, General Trading, Supply and Installation of\nRenewable Energy, On-Site Cleaning Services and Public Transport',
    'tjb', 11.5, WHITE, align=2, lh=1.35)
address(p, 39, 703, 10.2, 19.5)

# p2 contact
p = pg(2); fonts(p)
address(p, 10, 490, 9.6, 18.5)

# p4 MD signature
p = pg(4); fonts(p)
box(p, (300, 474, 500, 495), 'Hussein Hammood Abed', 'tjk', 15, TEAL, align=1)
box(p, (300, 495, 500, 510), 'Managing Director', 'tjk', 10.4, TEAL, align=1)

# p12 heading fix
p = pg(12)
redact_lines(p, lambda l, t: l['bbox'][1] < 118 and l['bbox'][1] > 50 and 'Montserrat' not in l['spans'][0]['font'])
fonts(p)
box(p, (47, 58, 470, 92), 'Company Capabilities and Services', 'srf', 23.5, DARK)

# p15: "Health business" -> Sanitary Works; remove the duplicated fire-alarm section (already on p14)
p = pg(15)
redact_lines(p, lambda l, t: ('Health business' in t) or ('various health works' in t) or l['bbox'][1] >= 378)
p.add_redact_annot(pymupdf.Rect(5, 376, 62, 525), fill=None)
p.apply_redactions(images=pymupdf.PDF_REDACT_IMAGE_NONE, graphics=pymupdf.PDF_REDACT_LINE_ART_REMOVE_IF_COVERED, text=pymupdf.PDF_REDACT_TEXT_REMOVE)
fonts(p)
box(p, (45, 55, 330, 82), 'Sanitary (Water and Sewage) Works', 'srf', 18.7, DARK)
box(p, (100, 110, 460, 135), 'managing and implementing various sanitary works', 'srf', 18.7, DARK, align=1)

# p19-22: Arabic removed only (English already on page)

# p23 org chart
p = pg(23); fonts(p)
box(p, (120, 46, 430, 82), 'Organizational Structure', 'tjb', 22, (0, 0, 0), align=2)
box(p, (192, 102, 372, 140), 'Managing Director', 'tjm', 18, WHITE, align=1, vc=True)
cols = [(460, 545), (373, 458), (286, 372), (200, 284), (113, 198), (27, 111)]  # admin..security
mgr = ['Administration\nManager', 'Planning &\nFollow-up Manager', 'Finance\nManager', 'Legal\nManager', 'Projects\nManager', 'Security &\nProtection Manager']
r1 = ['Relations &\nAdministrative\nOrders Div.', 'Stores &\nProcurement\nDiv.', 'Disbursement\nDiv.', 'Lawyers &\nLegal Advisors',
      'Engineers\n(Architectural, Civil,\nElectrical, Mechanical,\nSurveying)', 'Security Guards\n& Drivers']
r2 = ['Personnel\nDiv.', 'Project\nFollow-up', 'Audit Div.', 'Accountants &\nLegal Staff', 'Technicians', None]
r3 = [None, None, 'Revenues &\nExpenses', None, 'Building\nMaintenance', None]
for i, (x0, x1) in enumerate(cols):
    box(p, (x0 + 3, 245, x1 - 3, 288), mgr[i], 'tjm', 10, TEAL, align=1, lh=1.2, vc=True)
    box(p, (x0 + 3, 326, x1 - 3, 392), r1[i], 'tjm', 9.5, WHITE, align=1, lh=1.2, vc=True)
    if r2[i]:
        box(p, (x0 + 3, 396, x1 - 3, 462), r2[i], 'tjm', 9.5, WHITE, align=1, lh=1.2, vc=True)
    if r3[i]:
        box(p, (x0 + 3, 469, x1 - 3, 533), r3[i], 'tjm', 9.5, WHITE, align=1, lh=1.2, vc=True)

# p24 documents divider: replace company-name images and the red Arabic title
p = pg(24)
for im in p.get_image_info(xrefs=True):
    x0, y0, x1, y1 = im['bbox']
    if 120 < y0 < 270 and (y1 - y0) < 30:
        p.delete_image(im['xref'])
p.add_redact_annot(pymupdf.Rect(120, 328, 450, 393), fill=None)
p.add_redact_annot(pymupdf.Rect(100, 105, 458, 292), fill=None)
p.apply_redactions(images=pymupdf.PDF_REDACT_IMAGE_NONE, graphics=pymupdf.PDF_REDACT_LINE_ART_REMOVE_IF_COVERED,
                   text=pymupdf.PDF_REDACT_TEXT_REMOVE)
fonts(p)
box(p, (90, 130, 470, 292), 'Aqsa Al-Furat Company for Contracting, General Trading,\nSupply and Installation of Renewable Energy,\nOn-Site Cleaning Services and Public Transportation\nLimited Liability Company',
    'tjb', 15, (0.33, 0.47, 0.66), align=1, lh=1.55)
box(p, (90, 330, 480, 395), "Managing Director's Documents\nand Company Incorporation Papers", 'tjm', 19, (0.86, 0.05, 0.1), align=1, lh=1.3)
address(p, 161, 689, 10, 19.5)


def med(page, rect):
    pm = page.get_pixmap(clip=pymupdf.Rect(rect), dpi=60)
    px = [pm.pixel(x, y) for x in range(pm.width) for y in range(pm.height)]
    return tuple(statistics.median(p[i] for p in px) / 255 for i in range(3))


def fb(page, rect, text, font, size, color, align=1, fill=None, lh=1.15):
    if fill is None:
        fill = bgcolor(page, rect)
    box(page, rect, text, font, size, color, align=align, lh=lh, fill=fill, vc=True)


GOLD = (0.74, 0.56, 0.22)
NV = (0.07, 0.15, 0.30)
SERV = [('General Contracting', 'Integrated construction\nand civil works'),
        ('General Trading', 'Supply of quality\nmaterials and equipment'),
        ('Renewable Energy\nSupply & Installation', 'Modern solar power\nsystems'),
        ('On-Site Cleaning', 'Cleaning of sites and facilities\nto the highest standards'),
        ('Public Transport', 'Safe, reliable transport\nwithin and between cities')]
WHY = ['Client satisfaction\nis our priority', 'Integrated solutions\nfor client needs', 'On-time delivery and\nfast execution',
       'Experienced and\nefficient team', 'Commitment to quality\nand work safety']
SUB = 'Contracting, General Trading, Supply and Installation of Renewable Energy,\nOn-Site Cleaning Services and Public Transportation'


def flyer(p, sub, pill, pill_s, pill_t, ty, dy, wp, wp_s, wy, sl1, sl2, cs=(490, 384, 282, 175, 67), cw=(487, 381, 274, 170, 70)):
    fonts(p)
    fb(p, sub, SUB, 'tjk', 13, NV, lh=1.3)
    fb(p, pill, pill_t, 'tjk', 19, WHITE, fill=med(p, pill_s))
    for cx, (t, dsc) in zip(cs, SERV):
        fb(p, (cx - 53, ty[0], cx + 53, dy[1]), '', 'tjk', 9, NV)
        box(p, (cx - 53, ty[0], cx + 53, ty[1]), t, 'tjk', 9.5, NV, align=1, lh=1.1, vc=True)
        box(p, (cx - 53, dy[0], cx + 53, dy[1]), dsc, 'tjm', 8, (0.25, 0.25, 0.25), align=1, lh=1.15)
    fb(p, wp, 'Why Choose Us?', 'tjk', 12.5, WHITE, fill=med(p, wp_s))
    for cx, t in zip(cw, WHY):
        fb(p, (cx - 51, wy[0], cx + 51, wy[1]), t, 'tjm', 8.6, NV)
    fb(p, sl1, 'We commit to quality ... We work professionally ...', 'tjk', 14, NV)
    fb(p, sl2, 'Building the future with confidence', 'tjk', 15, GOLD)


flyer(pg(48), (55, 258, 505, 320), (165, 342, 405, 386), (138, 352, 152, 378), "Company Engineers' Contracts",
      (477, 503), (504, 550), (213, 566, 337, 594), (222, 574, 230, 586), (653, 696), (118, 723, 442, 752), (118, 753, 442, 790))
flyer(pg(53), (55, 274, 505, 330), (162, 349, 408, 391), (136, 356, 150, 384), "Company Completed Contracts",
      (468, 493), (494, 536), (213, 543, 337, 567), (222, 550, 230, 560), (621, 663), (118, 681, 442, 712), (118, 712, 442, 742))

p = pg(58); fonts(p)
fb(p, (125, 105, 440, 152), 'AQSA AL-FURAT COMPANY', 'tjk', 26, NV)
fb(p, (150, 157, 410, 181), 'for Contracting and General Trading', 'tjk', 13, GOLD)
fb(p, (150, 183, 410, 233), 'Supply and Installation of Renewable Energy,\nOn-Site Cleaning Services and Public Transportation', 'tjk', 10.5, NV, lh=1.3)
fb(p, (186, 252, 380, 281), 'Company Machinery & Equipment', 'tjk', 14, WHITE, fill=med(p, (180, 258, 186, 274)))
rows = [(402, 428), (540, 566), (677, 703)]
cols = [(80, 186), (252, 358), (407, 528)]
labels = [['Dump Trucks', 'Loaders', 'Hydraulic Excavators'], ['Water Tankers', 'Bulldozers', 'Rollers'],
          ['Street Sweepers', 'Public Transport Buses', 'Cranes']]
for ri, ((y0, y1), row) in enumerate(zip(rows, labels)):
    for ci, ((x0, x1), t) in enumerate(zip(cols, row)):
        if ci == 2 and ri > 0:
            x0 = 424
        fb(p, (x0, y0, x1, y1), t, 'tjk', 10, NV, align=0)
bot = ['Safety first\nin all works', 'Commitment to deadlines\nand quality execution', 'Qualified\ntechnical staff',
       'Regular, organized\nmaintenance', 'High project\nreadiness']
for cx, t in zip((468, 370, 274, 178, 83), bot):
    fb(p, (cx - 47, 750, cx + 47, 786), t, 'tjk', 7.6, NV)

EN_PAGES = [1, 2, 4, 6, 8, 12, 13, 14, 15, 16, 18, 19, 20, 21, 22, 23, 24] + list(range(25, 62))
en.select([n - 1 for n in EN_PAGES])
en.save(OUT_EN, garbage=4, deflate=True)
print('ok')
