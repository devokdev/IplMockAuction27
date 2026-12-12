import json, os, re

os.makedirs('data', exist_ok=True)

# 1. Build teams.json
with open('scratch/retained_parsed.json', encoding='utf-8') as f:
    retained = json.load(f)

team_meta = {
    'LSG':  {'name': 'Lucknow Super Giants',        'purse_cr': 47.45, 'slots': 7, 'os_slots': 3},
    'KKR':  {'name': 'Kolkata Knight Riders',       'purse_cr': 41.65, 'slots': 8, 'os_slots': 3},
    'SRH':  {'name': 'Sunrisers Hyderabad',         'purse_cr': 40.15, 'slots': 7, 'os_slots': 3},
    'DC':   {'name': 'Delhi Capitals',              'purse_cr': 39.50, 'slots': 9, 'os_slots': 4},
    'MI':   {'name': 'Mumbai Indians',              'purse_cr': 30.25, 'slots': 9, 'os_slots': 2},
    'CSK':  {'name': 'Chennai Super Kings',         'purse_cr': 28.05, 'slots': 6, 'os_slots': 2},
    'RR':   {'name': 'Rajasthan Royals',            'purse_cr': 27.05, 'slots': 6, 'os_slots': 3},
    'PBKS': {'name': 'Punjab Kings',                'purse_cr': 18.60, 'slots': 6, 'os_slots': 2},
    'RCB':  {'name': 'Royal Challengers Bengaluru', 'purse_cr': 14.15, 'slots': 5, 'os_slots': 1},
    'GT':   {'name': 'Gujarat Titans',              'purse_cr': 8.75,  'slots': 3, 'os_slots': 2},
}

teams_out = {}
for code, meta in team_meta.items():
    squad = []
    for p in retained[code]:
        squad.append({
            'name': p['name'],
            'price_cr': p['price_cr'],
            'price_lakhs': p['price_lakhs'],
            'overseas': p['overseas'],
            'traded': p['traded'],
            'role': None,
            'batting_style': None,
            'bowling_style': None,
            'verified': False,
        })
    os_count = sum(1 for p in squad if p['overseas'])
    teams_out[code] = {
        'code': code,
        'name': meta['name'],
        'remaining_purse_cr': meta['purse_cr'],
        'retained_count': len(squad),
        'overseas_count': os_count,
        'available_slots': meta['slots'],
        'available_overseas_slots': meta['os_slots'],
        'squad': squad,
    }

with open('data/teams.json', 'w', encoding='utf-8') as f:
    json.dump(teams_out, f, indent=2)

# 2. Build auction_pool.json
with open('scratch/auction_pool_parsed.json', encoding='utf-8') as f:
    pool = json.load(f)

def get_bowling_subtype(style):
    if not style:
        return None
    s = style.upper()
    if any(k in s for k in ('FAST', 'MEDIUM', 'PACE')):
        return 'pace'
    if 'OFF SPIN' in s:
        return 'off-spin'
    if 'LEFT ARM SLOW ORTHODOX' in s or 'SLOW LEFT ARM' in s:
        return 'left-arm spin'
    if 'LEG SPIN' in s or 'WRIST' in s or 'CHINAMAN' in s or 'UNORTHODOX' in s:
        return 'wrist-spin'
    return style.lower()

pool_out = []
for p in pool:
    # Fix the two set-merging edge cases
    s = p['set']
    name = p['name']
    if s == 'UBA2 Balasubramaniam':
        s = 'UBA2'
        if not name.startswith('Balasubramaniam'):
            name = 'Balasubramaniam ' + name
    elif s == 'Allah Mohammad':
        s = 'SP1'
        if not name.startswith('Allah'):
            name = 'Allah Mohammad ' + name

    pool_out.append({
        'sr_no': p['sr_no'],
        'name': name.strip(),
        'role': p['role'],
        'nationality': p['country'],
        'overseas': p['country'] != 'India',
        'age': p['age'],
        'batting_style': p['batting_style'] or None,
        'bowling_style': p['bowling_style'] or None,
        'bowling_subtype': get_bowling_subtype(p['bowling_style']),
        'base_price_cr': p['base_price_cr'],
        'base_price_lakhs': p['base_price_lakhs'],
        'set': s,
        'set_no': p['set_no'],
        'status': p['status'],
        'previous_team': p['ipl_2026_team'] or None,
        'recent_stats': None,
        't20_rating': None,
        'verified': True,
    })

with open('data/auction_pool.json', 'w', encoding='utf-8') as f:
    json.dump(pool_out, f, indent=2)

# 3. Build rules.json
rules_out = {
    'season': 2027,
    'auction_type': 'mini',
    'auction_date': '2026-12-16',
    'auction_venue': 'Goa',
    'purse_cap_cr': 130.0,
    'total_remaining_purse_cr': 295.60,
    'total_spent_cr': 1004.40,
    'squad_min': 18,
    'squad_max': 25,
    'overseas_max': 8,
    'rtm_enabled': False,
    'overseas_salary_cap': {
        'enabled': True,
        'max_player_payout_cr': 18.0,
        'full_bid_deducted_from_purse': True,
        'note': '2025-27 mini-auction rule: overseas player payout capped at Rs 18 Cr; full winning bid deducted from team purse.'
    },
    'bid_increments_lakhs': [
        {'min_lakhs': 30, 'max_lakhs': 100, 'increment_lakhs': 5},
        {'min_lakhs': 100, 'max_lakhs': 200, 'increment_lakhs': 10},
        {'min_lakhs': 200, 'max_lakhs': 500, 'increment_lakhs': 20},
        {'min_lakhs': 500, 'max_lakhs': None, 'increment_lakhs': 25}
    ]
}

with open('data/rules.json', 'w', encoding='utf-8') as f:
    json.dump(rules_out, f, indent=2)

print("Generated data/teams.json, data/auction_pool.json, data/rules.json")
