import re

with open('scratch/auction_hub.html', encoding='utf-8') as f:
    html = f.read()

for m in re.finditer(r'282', html):
    start = max(0, m.start() - 200)
    end = min(len(html), m.end() + 200)
    print('--- MATCH ---')
    print(html[start:end])
