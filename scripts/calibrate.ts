import fs from 'node:fs';
import { analyzeRemainingPool } from '../src/engine/poolAnalysis.ts';
import { resolvePlayerHeadless } from '../src/engine/headlessSim.ts';
import type { PoolPlayer, RulesConfig, TeamState } from '../src/types.ts';

const N = Number(process.argv[2] || 1000);
const rules: RulesConfig = JSON.parse(fs.readFileSync('data/rules.json', 'utf8'));
const teamsRaw: Record<string, any> = JSON.parse(fs.readFileSync('data/teams.json', 'utf8'));
const poolRaw: PoolPlayer[] = JSON.parse(fs.readFileSync('data/auction_pool.json', 'utf8'));
const anchors: Record<string, any> = JSON.parse(fs.readFileSync('data/price_anchors.json', 'utf8'));

const playerPrices: Record<string, number[]> = {};
const teamSpends: Record<string, number[]> = {};
let brokenSquads = 0;

for (let run = 0; run < N; run++) {
  const simTeams: TeamState[] = Object.values(teamsRaw).map((t: any) => ({
    ...t,
    color: '#000',
    secondaryColor: '#fff',
    initial_purse_cr: t.remaining_purse_cr,
    squad: t.squad.map((p: any) => ({ ...p })),
  }));
  const simPool: PoolPlayer[] = poolRaw.map((p) => ({ ...p, isSold: false, isUnsold: false }));
  const scarcity = analyzeRemainingPool(simPool);

  for (const player of simPool) {
    const { soldTo, priceCr } = resolvePlayerHeadless(player, simTeams, scarcity, rules);
    if (soldTo) {
      const t = simTeams.find((x) => x.code === soldTo)!;
      t.remaining_purse_cr = Number((t.remaining_purse_cr - priceCr).toFixed(2));
      if (player.overseas) t.overseas_count++;
      t.squad.push({
        name: player.name,
        price_cr: priceCr,
        price_lakhs: Math.round(priceCr * 100),
        overseas: player.overseas,
        traded: false,
        role: player.role,
        batting_style: player.batting_style,
        bowling_style: player.bowling_style,
        verified: true,
      });
      playerPrices[player.name] = playerPrices[player.name] || [];
      playerPrices[player.name].push(priceCr);
    }
  }

  for (const t of simTeams) {
    if (t.remaining_purse_cr < 0 || t.squad.length > rules.squad_max || t.overseas_count > rules.overseas_max) {
      brokenSquads++;
    }
    teamSpends[t.code] = teamSpends[t.code] || [];
    teamSpends[t.code].push(Number((t.initial_purse_cr - t.remaining_purse_cr).toFixed(2)));
  }
}

const flagged: string[] = [];
for (const [name, prices] of Object.entries(playerPrices)) {
  if (prices.length < 5) continue;
  const mean = prices.reduce((a, b) => a + b, 0) / prices.length;
  const anchor = anchors[name]?.fair_price_cr || 0.3;
  const dev = Math.abs(mean - anchor) / Math.max(0.3, anchor);
  if (dev > 0.25) {
    flagged.push(`- **${name}**: mean ₹${mean.toFixed(2)}Cr vs anchor ₹${anchor.toFixed(2)}Cr (${(dev * 100).toFixed(0)}% dev)`);
  }
}

const lines = [
  `# IPL 2027 Auction Calibration Report (${N} Simulations)`,
  ``,
  `- **Simulations Run**: ${N}`,
  `- **Broken Squads / Overspends**: ${brokenSquads}`,
  `- **Players Deviating >25% from Anchor**: ${flagged.length}`,
  ``,
  `## Team Average Spend`,
  ...Object.entries(teamSpends).map(([code, sp]) => {
    const avg = sp.reduce((a, b) => a + b, 0) / sp.length;
    return `- **${code}**: avg ₹${avg.toFixed(2)} Cr`;
  }),
  ``,
  `## Flagged Deviations (>25% from Anchor, min 5 sales)`,
  ...(flagged.length ? flagged.slice(0, 30) : ['- None']),
];

fs.writeFileSync('calibration_report.md', lines.join('\n'), 'utf8');
console.log(`Wrote calibration_report.md (${N} runs, ${brokenSquads} broken squads, ${flagged.length} flagged).`);
