import csv, json

out = {}
with open('data/team_secondary_priorities.csv', encoding='utf-8') as f:
    for row in csv.DictReader(f):
        t = row['team'].strip()
        p = row['player'].strip()
        out.setdefault(t, {})[p] = {
            'priority': row['priority'].strip(),
            'category': row['category'].strip(),
            'min_price_cr': float(row['min_price_cr']),
            'max_price_cr': float(row['max_price_cr']),
            'tactical_fit': row['tactical_fit'].strip(),
        }

with open('data/team_secondary_priorities.json', 'w', encoding='utf-8') as f:
    json.dump(out, f, indent=2)

print(f"Generated data/team_secondary_priorities.json for {len(out)} teams ({sum(len(v) for v in out.values())} entries).")
