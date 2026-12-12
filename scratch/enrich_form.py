import json

with open('data/auction_pool.json', encoding='utf-8') as f:
    pool = json.load(f)

smat_stars = {
    'atharva taide': {'t20_rating': 85, 'recent_stats': {'smat_runs': 537, 'avg': 67.12, 'sr': 151.69}},
    'priyansh arya': {'t20_rating': 87, 'recent_stats': {'smat_runs': 479, 'avg': 53.22, 'sr': 193.93}},
    'mohammed azharuddeen': {'t20_rating': 84, 'recent_stats': {'smat_runs': 448, 'avg': 64.00, 'sr': 172.31}},
    'yash dhull': {'t20_rating': 83, 'recent_stats': {'smat_runs': 447, 'avg': 49.67, 'sr': 178.09}},
    'satyanarayana raju': {'t20_rating': 86, 'recent_stats': {'smat_wickets': 23, 'avg': 12.00, 'econ': 8.28}},
    'md nidheesh': {'t20_rating': 82, 'recent_stats': {'smat_wickets': 22, 'avg': 16.85, 'econ': 8.87}},
    'raj limbani': {'t20_rating': 81, 'recent_stats': {'econ': 8.00}},
}

matched = []
for p in pool:
    key = p['name'].lower().strip()
    if key in smat_stars:
        p['t20_rating'] = smat_stars[key]['t20_rating']
        p['recent_stats'] = smat_stars[key]['recent_stats']
        matched.append(p['name'])

with open('data/auction_pool.json', 'w', encoding='utf-8') as f:
    json.dump(pool, f, indent=2)

print('Enriched SMAT 2026-27 stars in pool:', matched)
