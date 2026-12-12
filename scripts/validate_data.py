import json
import sys

def main():
    with open('data/teams.json', encoding='utf-8') as f:
        teams = json.load(f)
    with open('data/auction_pool.json', encoding='utf-8') as f:
        pool = json.load(f)
    with open('data/rules.json', encoding='utf-8') as f:
        rules = json.load(f)

    # 1. Exact per-team targets
    targets = {
        'LSG':  (18, 5, 7, 3, 47.45),
        'KKR':  (17, 5, 8, 3, 41.65),
        'SRH':  (18, 5, 7, 3, 40.15),
        'DC':   (16, 4, 9, 4, 39.50),
        'MI':   (16, 6, 9, 2, 30.25),
        'CSK':  (19, 6, 6, 2, 28.05),
        'RR':   (19, 5, 6, 3, 27.05),
        'PBKS': (19, 6, 6, 2, 18.60),
        'RCB':  (20, 7, 5, 1, 14.15),
        'GT':   (22, 6, 3, 2, 8.75),
    }

    assert set(teams.keys()) == set(targets.keys()), "Team keys mismatch"

    tot_ret = 0
    tot_os = 0
    tot_slots = 0
    tot_os_slots = 0
    tot_purse = 0.0
    all_retained_names = []

    for code, (exp_ret, exp_os, exp_slots, exp_os_slots, exp_purse) in targets.items():
        t = teams[code]
        squad = t['squad']
        act_ret = len(squad)
        act_os = sum(1 for p in squad if p['overseas'])
        assert act_ret == exp_ret, f"{code}: retained {act_ret} != {exp_ret}"
        assert act_os == exp_os, f"{code}: overseas {act_os} != {exp_os}"
        assert t['available_slots'] == exp_slots, f"{code}: slots {t['available_slots']} != {exp_slots}"
        assert t['available_overseas_slots'] == exp_os_slots, f"{code}: os_slots {t['available_overseas_slots']} != {exp_os_slots}"
        assert abs(t['remaining_purse_cr'] - exp_purse) < 1e-6, f"{code}: purse {t['remaining_purse_cr']} != {exp_purse}"
        assert act_ret + exp_slots <= rules['squad_max'], f"{code}: exceeds max squad {rules['squad_max']}"
        assert act_os + exp_os_slots <= rules['overseas_max'], f"{code}: exceeds max overseas {rules['overseas_max']}"

        tot_ret += act_ret
        tot_os += act_os
        tot_slots += exp_slots
        tot_os_slots += exp_os_slots
        tot_purse += t['remaining_purse_cr']
        all_retained_names.extend((code, p['name']) for p in squad)

    assert tot_ret == 184, f"Total retained {tot_ret} != 184"
    assert tot_os == 55, f"Total overseas {tot_os} != 55"
    assert tot_slots == 66, f"Total slots {tot_slots} != 66"
    assert tot_os_slots == 25, f"Total OS slots {tot_os_slots} != 25"
    assert round(tot_purse, 2) == 295.60, f"Total purse {tot_purse:.2f} != 295.60"

    # 2. Verify all major pre-auction trades
    def has_player(team_code, name_substr):
        return any(name_substr.lower() in p['name'].lower() for p in teams[team_code]['squad'])

    trades = [
        ('PBKS', 'Hardik Pandya'),
        ('MI',   'Arshdeep Singh'),
        ('DC',   'Rishabh Pant'),
        ('LSG',  'Kuldeep Yadav'),
        ('RR',   'Mohammed Shami'),
        ('RR',   'Manimaran Siddharth'),
        ('LSG',  'Sam Curran'),
        ('GT',   'Harshal Patel'),
        ('CSK',  'Liam Livingstone'),
        ('CSK',  'Jack Edwards'),
        ('SRH',  'Khaleel Ahmed'),
        ('SRH',  'Nathan Ellis'),
        ('SRH',  'T. Natarajan'),
        ('DC',   'Zeeshan Ansari'),
    ]
    for team_code, pname in trades:
        assert has_player(team_code, pname), f"Trade missing: {pname} in {team_code}"

    # 3. No duplicate players in retained squads
    ret_names_only = [n.lower() for _, n in all_retained_names]
    assert len(ret_names_only) == len(set(ret_names_only)), "Duplicate player in retained squads"

    # 4. Auction pool checks (282 players, every player assigned to exactly one set, no duplicates)
    assert len(pool) == 282, f"Pool size {len(pool)} != 282"
    pool_names = [p['name'].lower() for p in pool]
    assert len(pool_names) == len(set(pool_names)), "Duplicate player in auction pool"

    for p in pool:
        assert isinstance(p['set'], str) and len(p['set']) >= 2, f"Invalid set for {p['name']}: {p['set']}"
        assert p['base_price_cr'] is not None and p['base_price_cr'] > 0, f"Invalid base price for {p['name']}"

    print("ALL VALIDATION CHECKS PASSED!")
    print(f"  Retained: {tot_ret} ({tot_os} OS) | Slots: {tot_slots} ({tot_os_slots} OS)")
    print(f"  Total Purse: Rs {tot_purse:.2f} Cr | Auction Pool: {len(pool)} players")

if __name__ == '__main__':
    main()
