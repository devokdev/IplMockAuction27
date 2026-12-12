import urllib.request

test_urls = [
    "https://www.iplt20.com/cms/files/2027/Auction-List/TATA-IPL-2027-Auction-List.pdf",
    "https://www.iplt20.com/news/article/tata-ipl-2027-player-auction-list-announced",
    "https://www.iplt20.com/news/article/282-players-shortlisted-for-tata-ipl-2027-player-auction",
]
headers = {'User-Agent': 'Mozilla/5.0'}
for u in test_urls:
    try:
        req = urllib.request.Request(u, headers=headers)
        with urllib.request.urlopen(req, timeout=10) as r:
            print("OK:", r.status, len(r.read()), u)
    except Exception as e:
        print("ERR:", e, u)
