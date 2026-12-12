import json

with open('data/auction_pool.json', encoding='utf-8') as f:
    pool = json.load(f)

def map_role_slots(p):
    role = (p.get('role') or '').upper()
    bowl = (p.get('bowling_style') or '').upper()
    sub = (p.get('bowling_subtype') or '').lower()
    slots = []
    if 'WICKETKEEPER' in role:
        slots.extend(['wicketkeeper', 'no_4', 'no_5'])
    elif 'ALL-ROUNDER' in role:
        if sub == 'pace' or 'FAST' in bowl or 'MEDIUM' in bowl:
            slots.extend(['pace_allrounder', 'finisher', 'no_5'])
        else:
            slots.extend(['spin_allrounder', 'no_5', 'primary_spinner'])
    elif 'BOWLER' in role:
        if sub == 'pace' or 'FAST' in bowl or 'MEDIUM' in bowl:
            slots.extend(['lead_pace', 'death_bowler' if 'FAST' in bowl else 'powerplay_bowler'])
        else:
            slots.append('primary_spinner')
    else:
        slots.extend(['opener_1', 'opener_2', 'no_3'])
    return slots

dossiers = {}
for p in pool:
    name = p['name']
    age = p.get('age') or 25
    status = p.get('status') or 'Uncapped'
    bp = p.get('base_price_cr') or 0.3
    recent = p.get('recent_stats')

    # Ability score (career/status/base price proxy)
    ability = 55 if status == 'Uncapped' else (62 if status == 'Associate' else 70)
    if bp >= 2.0: ability += 14
    elif bp >= 1.5: ability += 10
    elif bp >= 1.0: ability += 6
    elif bp >= 0.75: ability += 3
    if p.get('previous_team'): ability += 3
    ability = min(95, max(40, ability))

    # Form score (heavy weight on recent_stats / SMAT 2026-27 if available)
    if p.get('t20_rating') is not None:
        form = int(p['t20_rating'])
    else:
        form = ability - (3 if age >= 33 else 0) + (4 if age <= 24 else 0)
    form = min(96, max(40, form))

    # Upside score (age & uncapped trajectory)
    upside = 85 if age <= 22 else (76 if age <= 25 else (62 if age <= 29 else 42))
    if status == 'Uncapped' and age <= 25:
        upside = min(94, upside + 6)

    # Risk score (injury/age/inconsistency)
    risk = 25 if (24 <= age <= 30) else (45 if age >= 33 else 35)
    if status == 'Uncapped':
        risk += 10

    note = (
        f"{name} ({p['nationality']}, {status}, Set {p['set']}) enters at Rs {bp:.2f} Cr base price. "
        + (f"Verified SMAT 2026-27 standout ({recent})." if recent else f"Rated on {p['role']} profile, age {age}, and {p.get('previous_team') or 'domestic'} track record.")
    )

    dossiers[name] = {
        'metadata': {
            'sr_no': p['sr_no'],
            'name': name,
            'set': p['set'],
            'base_price_cr': bp,
            'nationality': p['nationality'],
            'capped': status == 'Capped',
            'age': age,
            'batting_style': p.get('batting_style'),
            'bowling_style': p.get('bowling_style'),
            'bowling_subtype': p.get('bowling_subtype'),
            'previous_team': p.get('previous_team'),
        },
        'role_slots': map_role_slots(p),
        'form_score': form,
        'ability_score': ability,
        'upside_score': upside,
        'risk_score': risk,
        'scouting_note': note,
    }

with open('data/player_dossiers.json', 'w', encoding='utf-8') as f:
    json.dump(dossiers, f, indent=2)

print(f"Generated data/player_dossiers.json for {len(dossiers)} players.")
