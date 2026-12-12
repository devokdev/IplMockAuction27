import json

with open('data/teams.json', encoding='utf-8') as f:
    teams = json.load(f)
with open('data/rules.json', encoding='utf-8') as f:
    rules = json.load(f)
with open('data/auction_pool.json', encoding='utf-8') as f:
    pool = json.load(f)
with open('data/player_dossiers.json', encoding='utf-8') as f:
    dossiers = json.load(f)
with open('data/price_anchors.json', encoding='utf-8') as f:
    anchors = json.load(f)

# 1. data/auction_2027.json
auction_2027 = {
    'season': 2027,
    'auction_type': 'mini',
    'date': '2026-12-16',
    'venue': 'Goa',
    'rtm_enabled': False,
    'squad_min': rules['squad_min'],
    'squad_max': rules['squad_max'],
    'overseas_max': rules['overseas_max'],
    'min_reserve_per_slot_cr': 0.30,
    'overseas_fee_cap_cr': 18.0,
    'bid_increments_cr': [
        {'min': 0.30, 'max': 1.00, 'inc': 0.05},
        {'min': 1.00, 'max': 2.00, 'inc': 0.10},
        {'min': 2.00, 'max': 3.00, 'inc': 0.20},
        {'min': 3.00, 'max': None, 'inc': 0.25},
    ],
    'totals': {
        'retained': sum(t['retained_count'] for t in teams.values()),
        'retained_overseas': sum(t['overseas_count'] for t in teams.values()),
        'open_slots': sum(t['available_slots'] for t in teams.values()),
        'open_overseas_slots': sum(t['available_overseas_slots'] for t in teams.values()),
        'total_purse_cr': round(sum(t['remaining_purse_cr'] for t in teams.values()), 2),
        'pool_size': len(pool),
    },
    'teams': teams,
}
with open('data/auction_2027.json', 'w', encoding='utf-8') as f:
    json.dump(auction_2027, f, indent=2)

# 2. data/league_weights.json
league_weights = {
    'IPL': 1.00,
    'SMAT': 0.72,
    'SA20': 0.85,
    'ILT20': 0.82,
    'BBL': 0.82,
    'The_Hundred': 0.78,
    'MLC': 0.76,
    'CPL': 0.75,
    'PSL': 0.74,
    'LPL': 0.58,
    'BPL': 0.55,
    'Vijay_Hazare': 0.55,
    'Ranji': 0.45,
}
with open('data/league_weights.json', 'w', encoding='utf-8') as f:
    json.dump(league_weights, f, indent=2)

# 3. data/history_mini_auctions.json
history_mini = {
    'mini_auction_benchmarks': [
        {'season': 2024, 'avg_sold': 72, 'unsold_pct': 0.78, 'over_15cr_count': 2, 'avg_sale_to_fair': 1.08},
        {'season': 2026, 'avg_sold': 64, 'unsold_pct': 0.76, 'over_15cr_count': 2, 'avg_sale_to_fair': 1.10},
    ],
    'target_distributions': {
        'sold_min': 55,
        'sold_max': 66,
        'unsold_pct_min': 0.70,
        'unsold_pct_max': 0.78,
        'avg_sale_over_fair_min': 1.0,
        'avg_sale_over_fair_max': 1.2,
        'over_1_7x_fair_pct': [0.08, 0.12],
        'under_0_8x_fair_pct': [0.10, 0.15],
        'over_15cr_players': [0, 3],
    },
}
with open('data/history_mini_auctions.json', 'w', encoding='utf-8') as f:
    json.dump(history_mini, f, indent=2)

# 4. data/franchise_profiles.json
franchise_profiles = {
    'CSK':  {'aggression': 0.45, 'starChasing': 0.50, 'veteranLoyalty': 0.85, 'youthBias': 0.45, 'overseasBias': 0.55, 'spinBias': 0.80, 'paceBias': 0.55, 'valueHunting': 0.75, 'riskTolerance': 0.40, 'patience': 0.85, 'analyticsTrust': 0.70},
    'MI':   {'aggression': 0.65, 'starChasing': 0.60, 'veteranLoyalty': 0.50, 'youthBias': 0.80, 'overseasBias': 0.60, 'spinBias': 0.50, 'paceBias': 0.82, 'valueHunting': 0.65, 'riskTolerance': 0.60, 'patience': 0.65, 'analyticsTrust': 0.85},
    'RCB':  {'aggression': 0.75, 'starChasing': 0.88, 'veteranLoyalty': 0.40, 'youthBias': 0.55, 'overseasBias': 0.70, 'spinBias': 0.50, 'paceBias': 0.72, 'valueHunting': 0.35, 'riskTolerance': 0.75, 'patience': 0.40, 'analyticsTrust': 0.60},
    'KKR':  {'aggression': 0.80, 'starChasing': 0.75, 'veteranLoyalty': 0.55, 'youthBias': 0.65, 'overseasBias': 0.72, 'spinBias': 0.75, 'paceBias': 0.65, 'valueHunting': 0.45, 'riskTolerance': 0.75, 'patience': 0.45, 'analyticsTrust': 0.75},
    'LSG':  {'aggression': 0.82, 'starChasing': 0.78, 'veteranLoyalty': 0.45, 'youthBias': 0.60, 'overseasBias': 0.65, 'spinBias': 0.60, 'paceBias': 0.75, 'valueHunting': 0.42, 'riskTolerance': 0.78, 'patience': 0.42, 'analyticsTrust': 0.72},
    'SRH':  {'aggression': 0.78, 'starChasing': 0.72, 'veteranLoyalty': 0.40, 'youthBias': 0.62, 'overseasBias': 0.82, 'spinBias': 0.48, 'paceBias': 0.72, 'valueHunting': 0.50, 'riskTolerance': 0.72, 'patience': 0.48, 'analyticsTrust': 0.70},
    'DC':   {'aggression': 0.68, 'starChasing': 0.58, 'veteranLoyalty': 0.45, 'youthBias': 0.82, 'overseasBias': 0.62, 'spinBias': 0.62, 'paceBias': 0.68, 'valueHunting': 0.62, 'riskTolerance': 0.65, 'patience': 0.58, 'analyticsTrust': 0.75},
    'RR':   {'aggression': 0.62, 'starChasing': 0.52, 'veteranLoyalty': 0.48, 'youthBias': 0.86, 'overseasBias': 0.60, 'spinBias': 0.68, 'paceBias': 0.65, 'valueHunting': 0.72, 'riskTolerance': 0.62, 'patience': 0.65, 'analyticsTrust': 0.85},
    'PBKS': {'aggression': 0.76, 'starChasing': 0.70, 'veteranLoyalty': 0.35, 'youthBias': 0.68, 'overseasBias': 0.68, 'spinBias': 0.52, 'paceBias': 0.74, 'valueHunting': 0.48, 'riskTolerance': 0.76, 'patience': 0.40, 'analyticsTrust': 0.62},
    'GT':   {'aggression': 0.42, 'starChasing': 0.40, 'veteranLoyalty': 0.60, 'youthBias': 0.65, 'overseasBias': 0.52, 'spinBias': 0.65, 'paceBias': 0.72, 'valueHunting': 0.88, 'riskTolerance': 0.38, 'patience': 0.82, 'analyticsTrust': 0.85},
}
with open('data/franchise_profiles.json', 'w', encoding='utf-8') as f:
    json.dump(franchise_profiles, f, indent=2)

# 5. data/player_hype.json
player_hype = {}
for p in pool:
    name = p['name']
    d = dossiers.get(name, {})
    a = anchors.get(name, {})
    form = d.get('form_score', 55)
    ability = d.get('ability_score', 55)
    upside = d.get('upside_score', 55)
    hype = round(min(0.98, max(0.15, (form * 0.55 + ability * 0.25 + upside * 0.20) / 100.0)), 3)
    is_uncapped = p.get('status') == 'Uncapped'
    player_hype[name] = {
        'hype': hype,
        'fair_price_cr': a.get('fair_price_cr', p['base_price_cr']),
        'buzz_modifier': 0.08 if p.get('recent_stats') else 0.0,
        'availability': 1.0,
        'variance_sigma': 0.28 if is_uncapped else 0.16,
    }
with open('data/player_hype.json', 'w', encoding='utf-8') as f:
    json.dump(player_hype, f, indent=2)

print('Generated auction_2027.json, league_weights.json, history_mini_auctions.json, franchise_profiles.json, player_hype.json')
