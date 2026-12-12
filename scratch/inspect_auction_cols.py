from pdfminer.high_level import extract_pages
from pdfminer.layout import LTTextContainer, LTTextLine
import json, re

# First, let's inspect the header x-coordinates on page 1
for page_idx, page_layout in enumerate(extract_pages('scratch/auction_list_2027.pdf')):
    if page_idx > 0:
        break
    lines = []
    for el in page_layout:
        if isinstance(el, LTTextContainer):
            for tl in el:
                if isinstance(tl, LTTextLine):
                    txt = tl.get_text().strip()
                    if txt:
                        lines.append((round(tl.bbox[0], 1), round(tl.bbox[1], 1), txt))
    lines.sort(key=lambda t: (-t[1], t[0]))
    for x, y, txt in lines[:40]:
        print(f"x={x:6.1f} y={y:6.1f} | {repr(txt[:50])}")
