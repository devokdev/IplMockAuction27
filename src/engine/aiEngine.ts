import type {
  BidDecision,
  PoolPlayer,
  PoolScarcity,
  RulesConfig,
  SquadAuditResult,
  TeamPersonality,
  TeamState,
} from '../types';
import { getPlayerNeedScore } from './squadAudit';
import { getPlayerScarcity } from './poolAnalysis';
import { decide } from './brain';

export const AI_CONFIG = {
  aggressionWeight: 1.0,
  scarcityWeight: 0.45,
  needThreshold: 0.18,
  eliteValueThreshold: 78,
  jumpBidChance: 0.08,
  dropOutNoiseRange: 0.08, // +/- 8%
  acceleratedDiscount: 0.65,
};

function seededHash(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 1000) / 1000;
}

export function deriveTeamPersonality(
  team: TeamState,
  audit: SquadAuditResult,
  leagueAvgPursePerSlot: number
): TeamPersonality {
  const slots = Math.max(1, audit.slotsLeft);
  const pursePerSlot = audit.usablePurseCr / slots;
  const purseRatio = Math.min(2, pursePerSlot / Math.max(1, leagueAvgPursePerSlot));
  const variance = (seededHash(team.code) - 0.5) * 0.16;

  const aggression = Math.min(1, Math.max(0.15, 0.35 + (purseRatio - 1) * 0.35 + variance));
  const patience = Math.min(1, Math.max(0.15, 1 - aggression * 0.6 + (audit.minSlotsNeeded > 3 ? 0.15 : 0)));
  const starBias = Math.min(1, Math.max(0.2, 0.3 + (pursePerSlot > 5 ? 0.35 : 0.1) + variance));
  const youthBias = Math.min(1, Math.max(0.2, 0.45 + (pursePerSlot < 3 ? 0.25 : 0) - variance));
  const risk = Math.min(1, Math.max(0.15, 0.3 + (audit.xiHoles / 13) * 0.4 + variance));

  return {
    aggression: Number(aggression.toFixed(2)),
    patience: Number(patience.toFixed(2)),
    starBias: Number(starBias.toFixed(2)),
    youthBias: Number(youthBias.toFixed(2)),
    risk: Number(risk.toFixed(2)),
  };
}

export function estimatePlayerQuality(player: PoolPlayer): number {
  if (player.t20_rating !== null) return player.t20_rating;
  // Derive deterministic quality proxy from official PDF fields: status, base_price_cr, age, previous_team
  let base = 54;
  if (player.status === 'Capped') base = 66;
  else if (player.status === 'Associate') base = 58;
  else if (!player.overseas && player.status === 'Uncapped') base = 58; // Indian uncapped domestic talent

  if (player.base_price_cr >= 2.0) base += 12;
  else if (player.base_price_cr >= 1.5) base += 9;
  else if (player.base_price_cr >= 1.0) base += 6;
  else if (player.base_price_cr >= 0.75) base += 4;
  else if (!player.overseas && player.base_price_cr <= 0.5) base += 4; // High-upside Indian domestic value

  // Age curve: prime 22-29, progressive penalty for aging/washed 33+, upside for <=24
  if (player.age !== null) {
    if (player.age <= 24) base += 6;
    else if (player.age >= 33) base -= (player.age - 32) * 3;
  }

  if (player.previous_team) base += 3;
  return Math.min(95, Math.max(40, base));
}

export function computeMaxWillingPrice(
  player: PoolPlayer,
  _team: TeamState,
  audit: SquadAuditResult,
  personality: TeamPersonality,
  scarcity: PoolScarcity,
  rules: RulesConfig,
  isAccelerated: boolean
): { maxPriceCr: number; needScore: number; scarcityScore: number; quality: number } {
  const quality = estimatePlayerQuality(player);
  const needScore = getPlayerNeedScore(player, audit);
  const scarcityScore = getPlayerScarcity(player, scarcity);

  const fairPrice = player.base_price_cr;
  const formScore = quality;
  const riskScore = 30;

  // Anchor to fair_price_cr from price_anchors.json, modulated by live need, form, risk & scarcity
  let rawValue = fairPrice * (0.60 + needScore * 0.85);
  rawValue *= 1 + scarcityScore * AI_CONFIG.scarcityWeight * 0.5;
  rawValue *= 1 + (formScore - 65) * 0.006 - (riskScore - 30) * 0.003;

  // Boost affordable Indian uncapped players when team has slots left
  if (!player.overseas && player.status === 'Uncapped' && player.base_price_cr <= 0.5 && audit.slotsLeft > 0) {
    rawValue = Math.max(rawValue, player.base_price_cr * (1.4 + audit.slotsLeft * 0.15));
  }

  // Personality & Age adjustments
  if (quality >= 78) rawValue *= 0.9 + personality.starBias * 0.35;
  if (player.age !== null && player.age <= 24) rawValue *= 0.95 + personality.youthBias * 0.2;
  rawValue *= 0.85 + personality.aggression * 0.3 * AI_CONFIG.aggressionWeight;

  // War-chest & purse-per-slot cap: never blow >55% of usable purse on one player unless 1-2 slots left
  const slots = Math.max(1, audit.slotsLeft);
  const maxShare = slots <= 2 ? 0.92 : slots <= 4 ? 0.65 : 0.48;
  const budgetCap = Math.min(audit.usablePurseCr * maxShare, rules.purse_cap_cr);

  if (isAccelerated) {
    rawValue *= AI_CONFIG.acceleratedDiscount;
  }

  const maxPriceCr = Number(Math.min(budgetCap, Math.max(0, rawValue)).toFixed(2));
  return { maxPriceCr, needScore, scarcityScore, quality };
}

export function evaluateAIBid(
  player: PoolPlayer,
  nextBidCr: number,
  currentBidderCode: string | null,
  teams: TeamState[],
  humanTeamCodes: Set<string>,
  scarcity: PoolScarcity,
  rules: RulesConfig,
  isAccelerated: boolean
): BidDecision[] {
  const decisions: BidDecision[] = [];

  for (const team of teams) {
    if (humanTeamCodes.has(team.code)) continue;
    const res = decide(team, {
      player,
      nextBidCr,
      currentBidderCode,
      scarcity,
      rules,
      isAccelerated,
    });
    decisions.push({
      teamCode: team.code,
      shouldBid: res.action === 'bid' || res.action === 'jump',
      maxWillingPriceCr: res.ceiling,
      reason: res.reason,
      isJumpBid: res.action === 'jump',
    });
  }

  return decisions;
}

// Re-export auditTeamSquad for convenience
import { auditTeamSquad } from './squadAudit';
export { auditTeamSquad };
