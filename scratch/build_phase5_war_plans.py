import json

with open('data/teams.json', encoding='utf-8') as f:
    teams = json.load(f)
with open('data/team_needs.json', encoding='utf-8') as f:
    team_needs = json.load(f)
with open('data/player_dossiers.json', encoding='utf-8') as f:
    dossiers = json.load(f)
with open('data/price_anchors.json', encoding='utf-8') as f:
    anchors = json.load(f)

war_plans = {}

for code, t in teams.items():
    tn = team_needs[code]
    purse = t['remaining_purse_cr']
    slots = t['available_slots']
    os_slots = t['available_overseas_slots']
    min_needed = max(0, 18 - t['retained_count'])
    reserve_cr = round(min_needed * 0.30, 2)
    usable_cr = round(max(0.0, purse - reserve_cr), 2)

    # Rank pool players by fit for this team's slots & form
    candidates = []
    for name, d in dossiers.items():
        meta = d['metadata']
        is_os = meta['nationality'] != 'India'
        if is_os and os_slots <= 0:
            continue
        best_prio = max((tn['slots'].get(s, {}).get('priority', 1) for s in d['role_slots']), default=1)
        score = best_prio * 15 + d['form_score'] * 0.6 + d['upside_score'] * 0.25 - d['risk_score'] * 0.15
        fair = anchors[name]['fair_price_cr']
        if fair <= usable_cr * 0.85:
            candidates.append((score, name, best_prio, fair, meta['set']))

    candidates.sort(key=lambda x: -x[0])
    tier1 = [{'name': c[1], 'priority': c[2], 'max_price_cr': round(c[3] * 1.15, 2), 'set': c[4]} for c in candidates[:6]]
    tier2 = [{'name': c[1], 'priority': c[2], 'max_price_cr': round(c[3] * 1.0, 2), 'set': c[4]} for c in candidates[6:16]]
    tier3 = [{'name': c[1], 'priority': c[2], 'max_price_cr': round(c[3] * 0.85, 2), 'set': c[4]} for c in candidates[16:30]]

    # Rival map: teams with highest overlapping demand
    rivals = sorted(
        [c for c in teams.keys() if c != code],
        key=lambda r: teams[r]['remaining_purse_cr'],
        reverse=True
    )[:3]

    war_plans[code] = {
        'team_code': code,
        'usable_purse_cr': usable_cr,
        'min_squad_reserve_cr': reserve_cr,
        'budget_allocation': {
            'top_targets_pct': 0.55,
            'mid_tier_pct': 0.30,
            'depth_pct': 0.15,
        },
        'tiers': {
            'tier_1': tier1,
            'tier_2': tier2,
            'tier_3': tier3,
        },
        'contingency_tree': [
            {
                'if_lost': tier1[0]['name'] if tier1 else None,
                'switch_to': tier2[0]['name'] if tier2 else None,
                'trigger_price_cr': tier1[0]['max_price_cr'] if tier1 else 0,
            }
        ],
        'rival_map': rivals,
        'accelerated_shortlist': [c[1] for c in candidates if c[3] <= 1.0][:10],
    }

with open('data/war_plans.json', 'w', encoding='utf-8') as f:
    json.dump(war_plans, f, indent=2)

brain_params = {
    'need_weight': 0.85,
    'form_weight': 0.006,
    'risk_penalty': 0.003,
    'scarcity_weight': 0.225,
    'variance_pct': 0.08,
    'jump_bid_chance': 0.08,
    'accelerated_discount': 0.65,
    'min_need_threshold': 0.18,
}

with open('data/brain_params.json', 'w', encoding='utf-8') as f:
    json.dump(brain_params, f, indent=2)

print('Generated data/war_plans.json and data/brain_params.json')
