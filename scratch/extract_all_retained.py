from pdfminer.high_level import extract_pages
from pdfminer.layout import LTTextContainer, LTTextLine, LTChar
import re, json

lines = []
for page_layout in extract_pages('scratch/retained.pdf'):
    for element in page_layout:
        if isinstance(element, LTTextContainer):
            for text_line in element:
                if isinstance(text_line, LTTextLine):
                    txt = text_line.get_text().strip()
                    if txt:
                        lines.append((round(text_line.bbox[0], 1), round(text_line.bbox[1], 1), txt))

# Top half: y > 350, Bottom half: y < 330
# Column boundaries: Salary x-positions are ~130, 223, 323, 415, 507
# So col 0: x < 148, col 1: 148 <= x < 240, col 2: 240 <= x < 338, col 3: 338 <= x < 430, col 4: x >= 430
def get_col(x):
    if x < 148: return 0
    if x < 240: return 1
    if x < 338: return 2
    if x < 430: return 3
    return 4

top_teams = ['CSK', 'DC', 'GT', 'KKR', 'LSG']
bot_teams = ['MI', 'PBKS', 'RR', 'RCB', 'SRH']

def parse_half(half_lines, team_names):
    cols = [[] for _ in range(5)]
    for x, y, txt in half_lines:
        if (txt in ('Player', 'Salary', 'TATA IPL 2027 - Retained Player List')
                or txt.startswith('No of ')
                or 'Total' in txt
                or 'Retention Deduction' in txt
                or 'Salary cap available' in txt
                or 'Overseas player' in txt
                or 'Traded player' in txt):
            continue
        # Check if txt has both a leading/trailing number and a name
        m = re.match(r'^(\d+)\s+(.+)$', txt)
        if m:
            cols[get_col(x)].append((x, y, m.group(1)))
            cols[get_col(x + 20)].append((x + 20, y, m.group(2)))
        else:
            cols[get_col(x)].append((x, y, txt))
    
    result = {}
    for i, tname in enumerate(team_names):
        names = []
        salaries = []
        for x, y, txt in cols[i]:
            if re.fullmatch(r'\d+', txt):
                salaries.append((y, int(txt)))
            else:
                names.append((y, txt))
        names.sort(key=lambda t: -t[0])
        salaries.sort(key=lambda t: -t[0])
        
        players = []
        for ny, ntxt in names:
            best_s = None
            best_diff = 999
            for sy, sval in salaries:
                if abs(sy - ny) < best_diff:
                    best_diff = abs(sy - ny)
                    best_s = sval
            is_os = ntxt.startswith('*')
            is_traded = '(T)' in ntxt
            clean_name = ntxt.lstrip('* ').replace('(T)', '').strip()
            players.append({
                'name': clean_name,
                'overseas': is_os,
                'traded': is_traded,
                'price_lakhs': best_s,
                'price_cr': round(best_s / 100.0, 2) if best_s is not None else None
            })
        result[tname] = players
    return result

top_res = parse_half([l for l in lines if l[1] > 350], top_teams)
bot_res = parse_half([l for l in lines if l[1] < 330], bot_teams)
all_teams = {**top_res, **bot_res}

tot_p = 0
tot_os = 0
for t, plist in all_teams.items():
    os_cnt = sum(1 for p in plist if p['overseas'])
    tot_p += len(plist)
    tot_os += os_cnt
    print(f"{t:4s}: {len(plist):2d} players ({os_cnt} OS) | sum_price = {sum(p['price_cr'] for p in plist):.2f} Cr")
print(f"TOTAL: {tot_p} players ({tot_os} OS)")

with open('scratch/retained_parsed.json', 'w', encoding='utf-8') as f:
    json.dump(all_teams, f, indent=2)
