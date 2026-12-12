import json

with open('data/teams.json', encoding='utf-8') as f:
    teams = json.load(f)
with open('data/team_needs.json', encoding='utf-8') as f:
    team_needs = json.load(f)
with open('data/player_dossiers.json', encoding='utf-8') as f:
    dossiers = json.load(f)

anchors = {}

for name, d in dossiers.items():
    meta = d['metadata']
    bp = meta['base_price_cr']
    is_os = meta['nationality'] != 'India'
    form = d['form_score']
    ability = d['ability_score']
    upside = d['upside_score']
    slots = d['role_slots']

    # Find demand teams from team_needs.json
    demand_teams = []
    max_affordable = 0.0
    for code, tn in team_needs.items():
        if tn['available_slots'] <= 0:
            continue
        if is_os and tn['available_overseas_slots'] <= 0:
            continue
        t = teams[code]
        min_needed = max(0, 18 - t['retained_count'])
        reserve = max(0, min_needed - 1) * 0.30
        usable = max(0.0, t['remaining_purse_cr'] - reserve)

        has_high_need = any(tn['slots'].get(s, {}).get('priority', 1) >= 3 for s in slots)
        if has_high_need or form >= 82:
            demand_teams.append(code)
            if usable > max_affordable:
                max_affordable = usable

    # Fair price calibrated from form, ability, upside, and demand count
    composite = form * 0.50 + ability * 0.30 + upside * 0.20
    mult = 1.0 + max(0, (composite - 52) / 10.0) ** 1.35 + min(3.5, len(demand_teams) * 0.35)
    raw_fair = bp * mult
    if not meta['capped'] and form >= 80:
        raw_fair = max(raw_fair, 3.5)

    if max_affordable > 0:
        fair_price = min(raw_fair, max_affordable * 0.72)
    else:
        fair_price = bp

    fair_price = round(max(bp, fair_price), 2)
    low = round(max(bp, fair_price * 0.70), 2)
    high = round(min(max_affordable if max_affordable > 0 else fair_price * 1.4, fair_price * 1.40), 2)

    form_adj = round((form - ability) * 0.05, 2)
    anchors[name] = {
        'fair_price_cr': fair_price,
        'price_range_low': low,
        'price_range_high': max(fair_price, high),
        'demand_teams': demand_teams,
        'form_adjustment': form_adj,
        'rationale': (
            f"Calibrated against {len(demand_teams)} high-need franchises (composite {composite:.1f}/100). "
            f"Form adjustment {form_adj:+.2f} Cr; capped by richest interested team's usable purse."
        ),
    }

with open('data/price_anchors.json', 'w', encoding='utf-8') as f:
    json.dump(anchors, f, indent=2)

print(f"Generated data/price_anchors.json for {len(anchors)} players.")
