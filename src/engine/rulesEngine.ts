import type { RulesConfig, TeamState, PoolPlayer } from '../types';

export function getNextBidCr(currentBidCr: number, rules: RulesConfig): number {
  const currentLakhs = Math.round(currentBidCr * 100);
  let incLakhs = 25;
  for (const tier of rules.bid_increments_lakhs) {
    const inMin = currentLakhs >= tier.min_lakhs;
    const inMax = tier.max_lakhs === null || currentLakhs < tier.max_lakhs;
    if (inMin && inMax) {
      incLakhs = tier.increment_lakhs;
      break;
    }
  }
  return Number(((currentLakhs + incLakhs) / 100).toFixed(2));
}

export function getMinReserveCr(team: TeamState, rules: RulesConfig, minBasePriceCr = 0.3): number {
  const currentSize = team.squad.length;
  const minNeeded = Math.max(0, rules.squad_min - currentSize);
  // Reserve at least minBasePriceCr for each remaining mandatory slot (excluding the 1 slot being bid on)
  const slotsAfterThis = Math.max(0, minNeeded - 1);
  return Number((slotsAfterThis * minBasePriceCr).toFixed(2));
}

export function canTeamAffordBid(
  team: TeamState,
  player: PoolPlayer,
  bidCr: number,
  rules: RulesConfig
): { ok: boolean; reason?: string } {
  if (team.squad.length >= rules.squad_max) {
    return { ok: false, reason: `Squad full (${rules.squad_max}/${rules.squad_max})` };
  }
  if (player.overseas && team.overseas_count >= rules.overseas_max) {
    return { ok: false, reason: `Overseas limit reached (${rules.overseas_max}/${rules.overseas_max})` };
  }
  const reserve = getMinReserveCr(team, rules);
  if (team.remaining_purse_cr - bidCr < reserve) {
    return {
      ok: false,
      reason: `Purse reserve needed (₹${reserve.toFixed(2)} Cr for min squad ${rules.squad_min})`,
    };
  }
  if (bidCr > team.remaining_purse_cr) {
    return { ok: false, reason: 'Insufficient purse' };
  }
  return { ok: true };
}

export function getEffectivePlayerPayoutCr(bidCr: number, isOverseas: boolean, rules: RulesConfig): number {
  if (isOverseas && rules.overseas_salary_cap.enabled) {
    return Math.min(bidCr, rules.overseas_salary_cap.max_player_payout_cr);
  }
  return bidCr;
}

export function assertTeamConstraints(teams: TeamState[], rules: RulesConfig): void {
  for (const t of teams) {
    if (t.remaining_purse_cr < -1e-6) {
      throw new Error(`CONSTRAINT VIOLATION: ${t.code} purse negative (${t.remaining_purse_cr})`);
    }
    if (t.squad.length > rules.squad_max) {
      throw new Error(`CONSTRAINT VIOLATION: ${t.code} squad ${t.squad.length} > ${rules.squad_max}`);
    }
    if (t.overseas_count > rules.overseas_max) {
      throw new Error(`CONSTRAINT VIOLATION: ${t.code} overseas ${t.overseas_count} > ${rules.overseas_max}`);
    }
  }
}
