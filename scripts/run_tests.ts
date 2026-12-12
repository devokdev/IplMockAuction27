import assert from 'node:assert/strict';
import fs from 'node:fs';
import { getNextBidCr, getMinReserveCr, canTeamAffordBid, getEffectivePlayerPayoutCr } from '../src/engine/rulesEngine.ts';
import { auditTeamSquad, classifyPlayerRoles } from '../src/engine/squadAudit.ts';
import { analyzeRemainingPool } from '../src/engine/poolAnalysis.ts';
import { resolvePlayerHeadless } from '../src/engine/headlessSim.ts';
import type { PoolPlayer, RulesConfig, TeamState } from '../src/types.ts';

const rules: RulesConfig = JSON.parse(fs.readFileSync('data/rules.json', 'utf8'));
const teamsRaw: Record<string, any> = JSON.parse(fs.readFileSync('data/teams.json', 'utf8'));
const poolRaw: PoolPlayer[] = JSON.parse(fs.readFileSync('data/auction_pool.json', 'utf8'));

// 1. Bid increment tests
assert.equal(getNextBidCr(0.30, rules), 0.35);
assert.equal(getNextBidCr(0.95, rules), 1.00);
assert.equal(getNextBidCr(1.00, rules), 1.10);
assert.equal(getNextBidCr(1.90, rules), 2.00);
assert.equal(getNextBidCr(2.00, rules), 2.20);
assert.equal(getNextBidCr(4.80, rules), 5.00);
assert.equal(getNextBidCr(5.00, rules), 5.25);
console.log('PASS: Bid increments');

// 2. Purse reserve & overseas cap tests
const mockTeam: TeamState = {
  code: 'TEST',
  name: 'Test Team',
  color: '#000',
  secondaryColor: '#fff',
  remaining_purse_cr: 5.0,
  initial_purse_cr: 5.0,
  retained_count: 16,
  overseas_count: 7,
  available_slots: 9,
  available_overseas_slots: 1,
  squad: Array.from({ length: 16 }, (_, i) => ({
    name: `P${i}`,
    price_cr: 1,
    price_lakhs: 100,
    overseas: i < 7,
    traded: false,
    role: null,
    batting_style: null,
    bowling_style: null,
    verified: false,
  })),
};
assert.equal(getMinReserveCr(mockTeam, rules), 0.30); // 18 - 16 = 2 slots needed; 1 after this * 0.30
assert.equal(canTeamAffordBid(mockTeam, poolRaw[0], 4.80, rules).ok, false);
assert.equal(canTeamAffordBid(mockTeam, poolRaw[0], 4.50, rules).ok, true);
assert.equal(getEffectivePlayerPayoutCr(24.0, true, rules), 18.0);
assert.equal(getEffectivePlayerPayoutCr(24.0, false, rules), 24.0);
console.log('PASS: Purse reserve, squad limits, and Rs 18 Cr overseas cap');

// 3. Squad audit & role classification
const roles = classifyPlayerRoles({ role: 'BOWLER', bowling_style: 'RIGHT ARM Off Spin', bowling_subtype: 'off-spin' });
assert.ok(roles.includes('off_spin'));
const audit = auditTeamSquad(mockTeam, rules);
assert.equal(audit.slotsLeft, 9);
assert.equal(audit.overseasSlotsLeft, 1);
console.log('PASS: Squad audit & role classification');

// 4. Headless 100-run calibration
const RUNS = 100;
const rolePrices: Record<string, number[]> = {};
const teamSpends: Record<string, number[]> = {};
let totalUnsoldPct = 0;

for (let run = 0; run < RUNS; run++) {
  const simTeams: TeamState[] = Object.values(teamsRaw).map((t: any) => ({
    ...t,
    color: '#000',
    secondaryColor: '#fff',
    initial_purse_cr: t.remaining_purse_cr,
    squad: t.squad.map((p: any) => ({ ...p })),
  }));
  const simPool: PoolPlayer[] = poolRaw.map((p) => ({ ...p, isSold: false, isUnsold: false }));
  const scarcity = analyzeRemainingPool(simPool);

  let soldCount = 0;
  for (const player of simPool) {
    const { soldTo, priceCr } = resolvePlayerHeadless(player, simTeams, scarcity, rules);
    if (soldTo) {
      soldCount++;
      const t = simTeams.find((x) => x.code === soldTo)!;
      t.remaining_purse_cr = Number((t.remaining_purse_cr - priceCr).toFixed(2));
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
      if (player.overseas) t.overseas_count++;
      rolePrices[player.role] = rolePrices[player.role] || [];
      rolePrices[player.role].push(priceCr);
    }
  }
  totalUnsoldPct += ((simPool.length - soldCount) / simPool.length) * 100;
  for (const t of simTeams) {
    teamSpends[t.code] = teamSpends[t.code] || [];
    teamSpends[t.code].push(Number((t.initial_purse_cr - t.remaining_purse_cr).toFixed(2)));
  }
}

console.log(`\n=== HEADLESS ${RUNS}-RUN CALIBRATION ===`);
console.log(`Avg Unsold %: ${(totalUnsoldPct / RUNS).toFixed(1)}%`);
for (const [role, prices] of Object.entries(rolePrices)) {
  const sorted = [...prices].sort((a, b) => a - b);
  const avg = prices.reduce((a, b) => a + b, 0) / prices.length;
  const med = sorted[Math.floor(sorted.length / 2)];
  const max = sorted[sorted.length - 1];
  console.log(`  ${role.padEnd(13)} | avg: Rs ${avg.toFixed(2)}Cr | med: Rs ${med.toFixed(2)}Cr | max: Rs ${max.toFixed(2)}Cr`);
}
