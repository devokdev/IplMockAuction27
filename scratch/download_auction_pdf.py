import urllib.request

url = "https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQFmid-9eM0TAKDooD5UPKCi83qH0sN2mJ5UjPRXaEfDzsAH2PdlbvRGo5R8iQa4KX9odfEDvmhgTRIOgmspS3TMTDQPUldSDuqiSd9PM6pdpF3f3L3q06JgXSnnHQzG7xnl3Mx3u_W48Dmu2ld_uatYTP5WRPLegPTcIChWzqnZuSP4kpZqXfwIuHE6VtDYd8fw_oDiSIzHm2lv4BbyV4n9Ffd90ymtenuphA-nYuLPmAr_EsqMN3qVffXZiLrdxXvcakHq7xM7zA__"
req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'})
with urllib.request.urlopen(req, timeout=20) as resp:
    final_url = resp.geturl()
    data = resp.read()
    print("Final URL:", final_url)
    print("Bytes:", len(data))
    with open("scratch/auction_list_2027.pdf", "wb") as f:
        f.write(data)
