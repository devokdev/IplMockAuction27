import urllib.request
import os
import re

os.makedirs('scratch', exist_ok=True)
urls = {
    'retentions.html': 'https://www.iplt20.com/news/article/tata-ipl-2027-player-retentions-announced',
    'register.html': 'https://www.iplt20.com/news/article/1-220-players-feature-on-auction-register-for-tata-ipl-2027-player-auction',
    'auction_hub.html': 'https://www.iplt20.com/auction/2027',
}
headers = {'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'}

for fname, url in urls.items():
    try:
        req = urllib.request.Request(url, headers=headers)
        with urllib.request.urlopen(req, timeout=20) as resp:
            data = resp.read().decode('utf-8', errors='replace')
        with open(os.path.join('scratch', fname), 'w', encoding='utf-8') as f:
            f.write(data)
        pdfs = list(set(re.findall(r'https?://[^\s"\'<>]+\.pdf', data, re.I)))
        print(f"{fname}: {len(data)} bytes | PDFs: {pdfs}")
    except Exception as e:
        print(f"{fname}: ERROR {e}")
