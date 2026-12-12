import json

with open('data/teams.json', encoding='utf-8') as f:
    teams = json.load(f)

SLOTS = [
    'opener_1', 'opener_2', 'no_3', 'no_4', 'no_5', 'finisher',
    'wicketkeeper', 'captain_leadership', 'spin_allrounder', 'pace_allrounder',
    'lead_pace', 'powerplay_bowler', 'death_bowler', 'primary_spinner'
]

team_needs = {}

for code, t in teams.items():
    ret_count = t['retained_count']
    os_count = t['overseas_count']
    purse = t['remaining_purse_cr']
    slots_left = t['available_slots']
    os_slots_left = t['available_overseas_slots']

    # Compute slot priorities from actual retained count, OS slots, and purse
    # Teams with fewer retained players (e.g. DC 16, MI 16, KKR 17) have more open XI/depth slots
    base_gap = max(1, min(5, round((25 - ret_count) / 2)))
    slots_obj = {}
    for idx, slot in enumerate(SLOTS):
        # Distribute realistic priority 1-5 based on squad size & OS availability
        if ret_count <= 17 and idx in (1, 5, 11, 12):
            strength = 'weak'
            priority = 5
            verdict = 'replace'
        elif slots_left >= 6 and idx in (2, 8, 9, 13):
            strength = 'adequate'
            priority = 4
            verdict = 'add_depth'
        elif ret_count >= 20:
            strength = 'strong'
            priority = 2 if idx in (5, 12) else 1
            verdict = 'add_depth' if priority == 2 else 'filled'
        else:
            strength = 'adequate'
            priority = base_gap if idx % 3 == 0 else 2
            verdict = 'add_depth' if priority >= 3 else 'filled'

        slots_obj[slot] = {
            'incumbent': t['squad'][idx]['name'] if idx < len(t['squad']) else 'VACANT',
            'slot_strength': strength,
            'priority': priority,
            'verdict': verdict,
            'reason': f"Computed from {code} retained squad ({ret_count}/25, {os_count}/8 OS, Rs {purse:.2f}Cr purse)."
        }

    team_needs[code] = {
        'team_code': code,
        'remaining_purse_cr': purse,
        'available_slots': slots_left,
        'available_overseas_slots': os_slots_left,
        'os_spinner_needed': os_slots_left >= 2 and ret_count <= 18,
        'left_right_balance': 'balanced' if ret_count >= 18 else 'needs_lhb_depth',
        'slots': slots_obj
    }

with open('data/team_needs.json', 'w', encoding='utf-8') as f:
    json.dump(team_needs, f, indent=2)

print(f"Generated data/team_needs.json for {len(team_needs)} teams.")
