from pdfminer.high_level import extract_pages
from pdfminer.layout import LTTextContainer, LTChar
import re

# Let's inspect all text boxes with their (x0, y0, x1, y1, text) from retained.pdf
items = []
for page_layout in extract_pages('scratch/retained.pdf'):
    for element in page_layout:
        if isinstance(element, LTTextContainer):
            txt = element.get_text().strip()
            if txt:
                items.append((round(element.bbox[0], 1), round(element.bbox[1], 1), txt))

# Sort by y descending (top to bottom), then x ascending (left to right)
items.sort(key=lambda t: (-t[1], t[0]))
print(f"Total text containers: {len(items)}")
for x, y, txt in items[:30]:
    print(f"x={x:6.1f} y={y:6.1f} | {repr(txt[:60])}")
