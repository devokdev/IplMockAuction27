import re

with open('scratch/auction_hub.html', encoding='utf-8') as f:
    html = f.read()

print('Length:', len(html))
for kw in ['282', 'shortlist', 'auction', 'set', 'basePrice', 'BasePrice', 'playerList', 'squad']:
    print(kw, len(re.findall(kw, html, re.I)))

apis = set(re.findall(r'https?://[^\s"\'<>]+(?:json|api|auction|2027)[^\s"\'<>]*', html, re.I))
print('--- URLs ---')
for a in sorted(apis)[:30]:
    print(a)
