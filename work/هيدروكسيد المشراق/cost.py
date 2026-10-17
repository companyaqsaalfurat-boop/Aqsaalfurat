"""كلفة وأرباح عقد هيدروكسيد الألمنيوم (المشراق) – أرقام حارث 2026-10-17:
الدولار 1,320 (سعر المنصة 132 لكل 100$)، المادة 369$/طن، النقل والكمرك 100$/طن، الضريبة 2.7%، العقد 830,000,000.
"""
TONS = 1000
BATCHES = [300, 300, 400]
PAY = [0.30, 0.30, 0.40]
CONTRACT = 830_000_000
USD = 1320
PRICE_USD = 369
FREIGHT_USD = 100   # النقل والكمرك
TAX = 0.027

mat = TONS * PRICE_USD * USD
freight = TONS * FREIGHT_USD * USD
tax = CONTRACT * TAX
total = mat + freight + tax
profit = CONTRACT - total
batches = []
for tn, pc in zip(BATCHES, PAY):
    pay = CONTRACT * pc
    c = tn * (PRICE_USD + FREIGHT_USD) * USD + pay * TAX
    batches.append((tn, c, pay, pay - c))
assert round(sum(b[1] for b in batches)) == round(total)
