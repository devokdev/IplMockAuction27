import type { PoolPlayer, PoolScarcity, RulesConfig, TeamState } from '../types';
import { canTeamAffordBid, getMinReserveCr } from './rulesEngine';
import { auditTeamSquad, classifySubRole, getSubRoleNeed } from './squadAudit';
import { computeDynamicFairPriceCr } from './fairPrice';
import franchiseProfilesJson from '../../data/franchise_profiles.json';
import brainParamsJson from '../../data/brain_params.json';
import teamPrioritiesJson from '../../data/team_priorities.json';
import teamSecondaryPrioritiesJson from '../../data/team_secondary_priorities.json';

export interface BrainAuctionState {
  player: PoolPlayer;
  nextBidCr: number;
  currentBidderCode: string | null;
  scarcity: PoolScarcity;
  rules: RulesConfig;
  isAccelerated?: boolean;
  seedOffset?: number;
}

export interface BrainDecision {
  action: 'bid' | 'pass' | 'jump';
  ceiling: number;
  reason: string;
}

const missedTargetsByRole: Record<string, Record<string, number>> = {};
const filledCategories: Record<string, Set<string>> = {};
const missedCategories: Record<string, Record<string, number>> = {};

function findTargetEntry(
  map: Record<string, Record<string, any>>,
  teamCode: string,
  playerName: string
): any | undefined {
  const teamMap = map[teamCode];
  if (!teamMap) return undefined;
  if (teamMap[playerName]) return teamMap[playerName];
  const norm = playerName.trim().toLowerCase();
  for (const [k, v] of Object.entries(teamMap)) {
    if (k.trim().toLowerCase() === norm) return v;
  }
  return undefined;
}

export function recordSaleOutcome(
  buyerCode: string | null,
  losingBidders: string[],
  player: PoolPlayer
): void {
  const subRole = classifySubRole(player);
  if (buyerCode) {
    const pEntry =
      findTargetEntry(teamPrioritiesJson as any, buyerCode, player.name) ??
      findTargetEntry(teamSecondaryPrioritiesJson as any, buyerCode, player.name);
    if (pEntry?.category) {
      filledCategories[buyerCode] = filledCategories[buyerCode] || new Set();
      filledCategories[buyerCode].add(pEntry.category);
    }
    if (typeof window !== 'undefined') {
      console.log(
        `[TARGET_SALE] ${player.name} -> ${buyerCode} | Source=${pEntry?.priority || 'Opportunistic'} | Category=${pEntry?.category || subRole}`
      );
    }
  }
  for (const loser of losingBidders) {
    if (loser === buyerCode) continue;
    missedTargetsByRole[loser] = missedTargetsByRole[loser] || {};
    const nextMisses = (missedTargetsByRole[loser][subRole] || 0) + 1;
    missedTargetsByRole[loser][subRole] = nextMisses;

    const lEntry = findTargetEntry(teamPrioritiesJson as any, loser, player.name);
    if (lEntry?.category) {
      missedCategories[loser] = missedCategories[loser] || {};
      missedCategories[loser][lEntry.category] = (missedCategories[loser][lEntry.category] || 0) + 1;
    }
  }
}

export function decide(teamState: TeamState, auctionState: BrainAuctionState): BrainDecision {
  const { player, nextBidCr, currentBidderCode, rules, isAccelerated = false } = auctionState;

  if (teamState.code === currentBidderCode) {
    return { action: 'pass', ceiling: 0, reason: 'Already leading bid (never bid against self)' };
  }

  const afford = canTeamAffordBid(teamState, player, nextBidCr, rules);
  if (!afford.ok) {
    return { action: 'pass', ceiling: 0, reason: afford.reason || 'Cannot afford bid' };
  }

  const audit = auditTeamSquad(teamState, rules);
  const subNeed = getSubRoleNeed(teamState, player);
  let needScore = subNeed.need;

  // Overseas slot scarcity tax: if <= 2 OS slots left, only bid on Starter Gaps or XI Upgrades
  if (player.overseas && audit.overseasSlotsLeft <= 2 && subNeed.tier !== 'STARTER_GAP' && subNeed.tier !== 'XI_UPGRADE') {
    return {
      action: 'pass',
      ceiling: 0,
      reason: `Passed: scarce OS slot (${audit.overseasSlotsLeft} left) reserved for Starter Gap`,
    };
  }

  if (subNeed.tier === 'SURPLUS' && audit.minSlotsNeeded === 0) {
    return {
      action: 'pass',
      ceiling: 0,
      reason: `Passed: sub-role surplus (${subNeed.count} already in squad)`,
    };
  }

  const { fairPriceCr, formScore, isBreakout, recentSummary } = computeDynamicFairPriceCr(player);
  const profile = (franchiseProfilesJson as Record<string, any>)[teamState.code] || { analyticsTrust: 0.7, starChasing: 0.6 };
  const params = brainParamsJson;
  const primaryEntry = findTargetEntry(teamPrioritiesJson as any, teamState.code, player.name);
  const secondaryEntry = findTargetEntry(teamSecondaryPrioritiesJson as any, teamState.code, player.name);
  const priorityEntry = primaryEntry ?? secondaryEntry;

  // Tighter lognormal dispersion for proven IPL players (0.12), wider for uncapped (0.22)
  const isProven = player.status === 'Capped' && Boolean(player.previous_team);
  const sigma = (isProven ? 0.12 : 0.22) * (1.15 - profile.analyticsTrust * 0.25);
  const noise = Math.exp((Math.random() * 2 - 1) * sigma);

  let privateValue: number;
  if (priorityEntry) {
    const isFilled = filledCategories[teamState.code]?.has(priorityEntry.category);
    if (isFilled && audit.minSlotsNeeded === 0) {
      return {
        action: 'pass',
        ceiling: 0,
        reason: `Passed: category ${priorityEntry.category} already filled`,
      };
    }

    const range = Math.max(0, priorityEntry.max_price_cr - priorityEntry.min_price_cr);
    const prio = priorityEntry.priority as string;
    const catMisses = missedCategories[teamState.code]?.[priorityEntry.category] || 0;

    // Purse-pressure multiplier
    const avgBudgetPerSlot = teamState.remaining_purse_cr / Math.max(1, audit.slotsLeft);
    let purseAggression = 1.0;
    if (avgBudgetPerSlot >= 5.0) {
      purseAggression = prio === 'P1' || prio === 'P2' ? 1.40 : 1.25;
    } else if (avgBudgetPerSlot >= 2.5) {
      purseAggression = prio === 'P1' || prio === 'P2' ? 1.20 : 1.10;
    } else {
      purseAggression = 1.08;
    }

    if (primaryEntry) {
      const weight = prio === 'P1' ? 0.90 : prio === 'P2' ? 0.70 : prio === 'P3' ? 0.55 : 0.35;
      privateValue = priorityEntry.min_price_cr + range * weight;
      if (prio === 'P1' && catMisses > 0) {
        privateValue *= Math.min(1.25, 1 + catMisses * 0.12);
      }
    } else {
      // Secondary target: active at 0.75-1.00x even before losing P1; promoted on miss
      const isPromoted = catMisses > 0;
      privateValue = isPromoted
        ? priorityEntry.min_price_cr + range * 1.05
        : priorityEntry.min_price_cr + range * 0.80;
    }

    privateValue *= purseAggression;
    if (audit.slotsLeft <= 3 && teamState.remaining_purse_cr > teamState.initial_purse_cr * 0.35) {
      privateValue *= 1.20;
    }

    privateValue = Math.max(player.base_price_cr, privateValue * noise * (isAccelerated ? params.accelerated_discount : 1.0));
  } else {
    // Opportunistic value bidding on unfilled roles when team has excess cash
    const { fairPriceCr } = computeDynamicFairPriceCr(player);
    if (nextBidCr < 0.65 * fairPriceCr && teamState.remaining_purse_cr > 10.0 && subNeed.tier !== 'SURPLUS') {
      privateValue = 0.75 * fairPriceCr;
    } else if (!isAccelerated && audit.minSlotsNeeded === 0) {
      return {
        action: 'pass',
        ceiling: 0,
        reason: 'Passed: not on team target list',
      };
    } else {
      privateValue = player.base_price_cr * (1.0 + Math.random() * 0.25);
    }
  }

  // Overseas 18 Cr fee-cap penalty
  if (player.overseas && nextBidCr > rules.overseas_salary_cap.max_player_payout_cr) {
    privateValue *= 1 - params.overseas_18cr_penalty;
  }

  // Forward-looking starter budget reservation
  const reserve = getMinReserveCr(teamState, rules);
  const remainingStarterGaps = Math.max(0, audit.xiHoles - (subNeed.tier === 'STARTER_GAP' ? 1 : 0));
  const reservedStarterBudget = Math.min(teamState.remaining_purse_cr * 0.45, remainingStarterGaps * 1.8);
  const feasibleMax = Math.max(0, teamState.remaining_purse_cr - reserve - reservedStarterBudget);
  const ceiling = Number(Math.min(feasibleMax, privateValue).toFixed(2));

  if (needScore <= 0.05 && audit.minSlotsNeeded === 0) {
    return {
      action: 'pass',
      ceiling,
      reason: `Passed: redundant role (need ${(needScore * 100).toFixed(0)}%)`,
    };
  }

  if (nextBidCr <= ceiling) {
    const isJump = currentBidderCode !== null && ceiling - nextBidCr > 1.5 && Math.random() < params.jump_bid_chance;
    const formTag = recentSummary ? ` | ${recentSummary}` : ` | form ${(formScore * 100).toFixed(0)}%`;
    if (typeof window !== 'undefined') {
      console.log(
        `[BID] ${player.name} | base: ${player.base_price_cr} | fair: ${fairPriceCr} | ${teamState.code} | subRole: ${classifySubRole(player)} | incumbentCount: ${subNeed.count} | needMultiplier: ${needScore} | finalMaxBid: ${ceiling}`
      );
    }
    return {
      action: isJump ? 'jump' : 'bid',
      ceiling,
      reason: priorityEntry
        ? `[${priorityEntry.priority}] ${priorityEntry.tactical_fit}`
        : `Bid: need ${(needScore * 100).toFixed(0)}%${isBreakout ? ' [BREAKOUT]' : ''}${formTag}`,
    };
  }

  return {
    action: 'pass',
    ceiling,
    reason: `Passed: ₹${nextBidCr.toFixed(2)}Cr > private val ₹${ceiling.toFixed(2)}Cr`,
  };
}
