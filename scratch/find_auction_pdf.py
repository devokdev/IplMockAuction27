import urllib.request, re

url = 'https://www.iplt20.com/news/article/tata-ipl-2027-player-auction-list-announced'
html = urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'}), timeout=15).read().decode('utf-8', 'replace')
pdfs = list(set(re.findall(r'https?://[^\s"\'<>]+\.pdf', html, re.I)))
print('PDFs:', pdfs)
if pdfs:
    req = urllib.request.Request(pdfs[0], headers={'User-Agent': 'Mozilla/5.0'})
    data = urllib.request.urlopen(req, timeout=20).read()
    with open('scratch/auction_list_2027.pdf', 'wb') as f:
        f.write(data)
    print('Downloaded:', len(data), 'bytes')
