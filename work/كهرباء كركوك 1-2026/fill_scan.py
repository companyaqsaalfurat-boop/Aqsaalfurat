import sys
sys.path.insert(0, '/home/user/Aqsaalfurat/work/كهرباء كركوك 1-2026')
sys.path.insert(0, '/home/user/Aqsaalfurat/bot/laptop/factory')
from PIL import Image, ImageDraw, ImageFont
import boq
from tafqit import number_words
FONT = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'
P = {k: dict(v) for k, v in boq.PRICES.items()}
P['K-W'][7] = P['S-W'][8]; P['K-W'][8] = P['S-W'][9]   # القاطع الأول مرجع للأعمدة

def words(n): return number_words(n) + ' دينار'

def fit(d, box, text, rtl, maxsize=24):
    x0, y0, x1, y1 = box; W = x1 - x0 - 10; H = y1 - y0 - 6
    for size in range(maxsize, 9, -1):
        f = ImageFont.truetype(FONT, size)
        lines, cur = [], ''
        for w in text.split(' '):
            t = (cur + ' ' + w).strip()
            if d.textlength(t, font=f, direction='rtl' if rtl else None) <= W: cur = t
            else: lines.append(cur); cur = w
        lines.append(cur)
        lh = size * 1.25
        if len(lines) * lh <= H and all(d.textlength(l, font=f, direction='rtl' if rtl else None) <= W for l in lines):
            y = y0 + (y1 - y0 - len(lines) * lh) / 2
            for l in lines:
                tw = d.textlength(l, font=f, direction='rtl' if rtl else None)
                d.text((x0 + (x1 - x0 - tw) / 2, y), l, font=f, fill=(10, 30, 120), direction='rtl' if rtl else None)
                y += lh
            return
    raise SystemExit('ما ينطبع: ' + text)

def page(img, out, mat_key, work_key, mat_rows, mat_total_row, work_rows, tot_rows, cols):
    im = Image.open(img).convert('RGB'); d = ImageDraw.Draw(im)
    TOT, WRD, UNIT = cols
    def fill(key, rows):
        s = 0
        for (n, desc, u, q), (ya, yb) in zip(boq.TABLES[key][1], rows):
            p = P[key][n]; a = q * p; assert a == q * p; s += a
            fit(d, (UNIT[0], ya, UNIT[1], yb), f'{p:,}', False)
            fit(d, (WRD[0], ya, WRD[1], yb), words(p), True, 20)
            fit(d, (TOT[0], ya, TOT[1], yb), f'{a:,}', False)
        return s
    m = fill(mat_key, mat_rows)
    fit(d, (TOT[0], *mat_total_row[:1], TOT[1], mat_total_row[1]), f'{m:,}', False)
    w = fill(work_key, work_rows)
    for val, (ya, yb) in zip((w, m, w + m), tot_rows):
        fit(d, (TOT[0], ya, TOT[1], yb), f'{val:,}', False)
    im.save(out)
    return m, w

def pairs(ys): return list(zip(ys[:-1], ys[1:]))
r1 = page('g-1.png', 'f-1.png', 'S-M', 'S-W',
          pairs([245, 293, 361, 427, 494, 542, 591, 651, 708]), (708, 755),
          pairs([940, 1059, 1174, 1296, 1455, 1534, 1611, 1690, 1730, 1769, 1826, 1889, 1927]),
          pairs([1927, 1965, 2005, 2044]), ((175, 425), (425, 639), (639, 801)))
r2 = page('g-2.png', 'f-2.png', 'K-M', 'K-W',
          pairs([273, 338, 403, 452, 500, 560]), (560, 609),
          pairs([704, 823, 944, 1100, 1180, 1260, 1339, 1379, 1418, 1457, 1496, 1536, 1576]),
          pairs([1576, 1615, 1656, 1697]), ((132, 397), (397, 617), (617, 779)))
ims = [Image.open('f-1.png'), Image.open('f-2.png')]
ims[0].save(sys.argv[1], save_all=True, append_images=ims[1:], resolution=250)
print(r1, r2, f'{sum(r1)+sum(r2):,}')
