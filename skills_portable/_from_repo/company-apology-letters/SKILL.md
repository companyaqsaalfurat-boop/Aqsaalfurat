---
name: "company-apology-letters"
description: "Use when Harith asks for apology (اعتذار) letters for one or more companies, each in its own letterhead and stamp, delivered as a single PDF plus Word files."
---

# Apology letters for companies (رسائل الاعتذار)

Harith works at a bid-submission office. For direct invitations that a company will not bid on, he needs a short apology letter to the Central Electricity Distribution Company, in the company's own design, with its stamp and manager's signature. He usually asks for several companies at once and wants one PDF.

## Reply style
- Iraqi Arabic, short and direct. Do not ask questions he can't answer; take the most reasonable reading and say it in one line.
- Write the word zip in English ("zip"), never in Arabic letters.
- Do not mention the invitation number.
- Deliver: one combined PDF (one page per company) plus a zip of the Word files. Say in one line what is in them and what is left blank.

## Letter content (fixed model, fresh wording)
- Addressee line: «الى / الشركة العامة لتوزيع كهرباء الوسط / قسم الشؤون التجارية»
- Subject: «م/ اعتذار»
- «تحية طيبة...»
- 3 short paragraphs: (1) thanks for the invitation and apology for not submitting a bid; (2) the reason: disruption of navigation in the Strait of Hormuz and the large rise in raw-material, shipping and insurance prices, so the company cannot commit to prices or the delivery period; (3) readiness to take part in later invitations once markets settle.
- Closing line («مع فائق الشكر والتقدير ...» or similar), centred.
- Use the company's full legal name in the first paragraph. Write each company's letter with different wording and a different closing; never copy a sibling letter.
- العدد is left blank (their sequence is unknown). التاريخ is blank with 2026 printed: «التاريخ :   /   / 2026». If the letterhead already prints blank العدد/التاريخ fields, keep them and add nothing.
- Never add facts he didn't give (bank, numbers, staff). Never forge or back-date. Signing and stamping stay with the company, and the existing stamp/signature on the letterhead is kept.

## Finding the letterhead
1. Search the uploads folder (/root/.claude/uploads/<session>/) first, then the project docs and Drive, for the company's earlier one-page letters («ابداء رغبة» / «رسالة استعداد»). Match by rendering candidates to a contact sheet (pdftoppm -r 40, then PIL) and reading the header text, since extracted Arabic text is often garbled.
2. If a company's letterhead cannot be found, say so in one line and ask him for its page.

## Building the page background
1. Render the source page at 150 dpi: `pdftoppm -r 150 -png -singlefile file.pdf p_x`. Resize to 1240x1754.
2. Draw a grid every 100 px, view it, and pick the body box(es) to remove: everything between the header (and baked العدد/التاريخ fields, if present) and the stamp/signature block. Keep header, stamp, manager name and footer untouched.
3. Remove text but keep the faded watermark: for each box, crop, apply `ImageFilter.MaxFilter(13)` then `GaussianBlur(1)`, paste back. Do not paint white rectangles.
4. If the old letter has a closing line beside the stamp, add a second small box for it (right side only).
5. If the source page had a baked number/date (for example 91 or 200), clear that line too and print blank العدد/التاريخ lines in the new text instead.
6. Check the cleaned image: header lines not clipped (start the box a few px below the last header line), no leftover text.

## Building the Word file (python-docx)
- A4 (595.32 x 841.92 pt). Page margins from pixels: points = px x 0.48. top = first free y; bottom = 842 - last free y.
- Put the cleaned background as a page-wide anchored picture in the header: wp:anchor, behindDoc=1, relativeFrom=page, posOffset 0, extent = full page, wrapNone. Header distance 0.
- Paragraphs bidi RTL, runs with w:rtl, font Arial bold 13 pt (12.5 if tight), line spacing about 318 twips, justified paragraphs with a small first-line indent. In a bidi paragraph jc='left' means visually right.
- Free text area is often only about 250-350 pt tall: keep paragraphs short and confirm each letter stays on one page.
- Convert with `FONTCONFIG_FILE=/tmp/fc_q.conf soffice --headless --convert-to pdf` (the fontconfig file must include /etc/fonts/fonts.conf and alias Arial/Times New Roman to a Noto Naskh Arabic font; if soffice says 'No fonts could be found', recreate it).

## Finishing
1. `pdfunite` the single-page PDFs into one file (name like اعتذارات_N_شركات.pdf).
2. Render a contact sheet of the final pages and look at it: stamp visible, no overlap with text, header intact, one page each.
3. Build the zip of the .docx files with Python's zipfile (keep Arabic names).
4. Send both with SendUserFile, then a short reply listing the companies and noting anything unusual (for example a faint stamp mark in a watermark).
5. Drive upload is manual: he uploads the files himself.

## Known company stamps / letterhead sources seen so far
أقصى الفرات, قوس البرج, تاج السراي, آفاق المدينة, أنباء سبأ, الحارث الدولية, شمس الهمام, نور الدعاء, كرم الخليل, عبير الفرات. The Saraay and Afaq letterheads carry baked-in wet signatures, and the Anba Saba page was cleaned from a photo (lower quality).