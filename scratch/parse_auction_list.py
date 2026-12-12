from pdfminer.high_level import extract_pages
from pdfminer.layout import LTTextContainer, LTTextLine
import json, re

players = []

for page_idx, page_layout in enumerate(extract_pages('scratch/auction_list_2027.pdf')):
    lines = []
    for el in page_layout:
        if isinstance(el, LTTextContainer):
            for tl in el:
                if isinstance(tl, LTTextLine):
                    txt = tl.get_text().strip()
                    if txt:
                        lines.append((round(tl.bbox[0], 1), round(tl.bbox[1], 1), txt))
    # Group by y (within 2.5 pt), skipping header y > 512
    rows = []
    for x, y, txt in sorted(lines, key=lambda t: (-t[1], t[0])):
        if y > 512 or y < 25:
            continue
        if not rows or abs(rows[-1][0][1] - y) > 2.5:
            rows.append([(x, y, txt)])
        else:
            rows[-1].append((x, y, txt))
    
    for row in rows:
        row.sort(key=lambda t: t[0])
        # Check if first item is a serial number (1..282)
        if not row or not re.fullmatch(r'\d+', row[0][2]) or row[0][0] > 72:
            continue
        
        rec = {
            'sr_no': int(row[0][2]),
            'set_no': None,
            'set': None,
            'first_name': '',
            'surname': '',
            'country': '',
            'state': '',
            'dob': '',
            'age': None,
            'role': '',
            'batting_style': '',
            'bowling_style': '',
            'ipl_2026_team': '',
            'status': '',
            'base_price_lakhs': None,
        }
        
        for x, y, txt in row[1:]:
            if 72 <= x < 95:
                rec['set_no'] = int(txt) if txt.isdigit() else txt
            elif 95 <= x < 125:
                rec['set'] = txt
            elif 125 <= x < 180:
                rec['first_name'] = (rec['first_name'] + ' ' + txt).strip()
            elif 180 <= x < 230:
                rec['surname'] = (rec['surname'] + ' ' + txt).strip()
            elif 230 <= x < 275:
                rec['country'] = (rec['country'] + ' ' + txt).strip()
            elif 275 <= x < 312:
                rec['state'] = (rec['state'] + ' ' + txt).strip()
            elif 312 <= x < 370:
                m = re.search(r'(\d{2}/\d{2}/\d{4})\s*(\d+)?', txt)
                if m:
                    rec['dob'] = m.group(1)
                    if m.group(2):
                        rec['age'] = int(m.group(2))
                elif txt.isdigit() and rec['age'] is None:
                    rec['age'] = int(txt)
            elif 370 <= x < 418:
                rec['role'] = txt
            elif 418 <= x < 440:
                rec['batting_style'] = txt
            elif 440 <= x < 520:
                rec['bowling_style'] = (rec['bowling_style'] + ' ' + txt).strip()
            elif 520 <= x < 675:
                # look for IPL team code (2-4 uppercase letters)
                m = re.search(r'\b(CSK|DC|GT|KKR|LSG|MI|PBKS|RR|RCB|SRH)\b', txt)
                if m:
                    rec['ipl_2026_team'] = m.group(1)
            elif 675 <= x < 710:
                rec['status'] = txt
            elif 710 <= x < 742:
                if txt.isdigit():
                    rec['base_price_lakhs'] = int(txt)
        
        rec['name'] = f"{rec['first_name']} {rec['surname']}".strip()
        rec['base_price_cr'] = round(rec['base_price_lakhs'] / 100.0, 2) if rec['base_price_lakhs'] is not None else None
        players.append(rec)

print(f"Total parsed players: {len(players)}")
ind = sum(1 for p in players if p['country'] == 'India')
os_cnt = len(players) - ind
capped = sum(1 for p in players if p['status'] == 'Capped')
uncapped = sum(1 for p in players if p['status'] == 'Uncapped')
assoc = sum(1 for p in players if p['status'] == 'Associate')
print(f"India: {ind}, Overseas: {os_cnt}")
print(f"Capped: {capped}, Uncapped: {uncapped}, Associate: {assoc}")
sets = sorted(list(set(p['set'] for p in players if p['set'])))
print(f"Sets ({len(sets)}): {sets}")

with open('scratch/auction_pool_parsed.json', 'w', encoding='utf-8') as f:
    json.dump(players, f, indent=2)
