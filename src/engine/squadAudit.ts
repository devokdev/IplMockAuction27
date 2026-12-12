import type { GranularRole, PoolPlayer, RulesConfig, SquadAuditResult, TeamState } from '../types';
import { getMinReserveCr } from './rulesEngine';

export const ALL_GRANULAR_ROLES: GranularRole[] = [
  'opener',
  'top_order',
  'middle_order',
  'finisher',
  'wicketkeeper',
  'spin_allrounder',
  'pace_allrounder',
  'pace_bowler',
  'death_bowler',
  'powerplay_bowler',
  'off_spin',
  'wrist_spin',
  'left_arm_spin',
];

// Balanced-XI + bench-depth target template
const IDEAL_SQUAD_TEMPLATE: Record<GranularRole, number> = {
  opener: 3,
  top_order: 2,
  middle_order: 3,
  finisher: 2,
  wicketkeeper: 2,
  spin_allrounder: 2,
  pace_allrounder: 2,
  pace_bowler: 3,
  death_bowler: 2,
  powerplay_bowler: 2,
  off_spin: 1,
  wrist_spin: 1,
  left_arm_spin: 1,
};

export function classifyPlayerRoles(player: {
  role: string | null;
  batting_style?: string | null;
  bowling_style?: string | null;
  bowling_subtype?: string | null;
  set?: string;
}): GranularRole[] {
  const role = (player.role || '').toUpperCase();
  const bowl = (player.bowling_style || '').toUpperCase();
  const subtype = (player.bowling_subtype || '').toLowerCase();
  const set = (player.set || '').toUpperCase();

  const roles: GranularRole[] = [];

  if (role.includes('WICKETKEEPER') || set.includes('WK')) {
    roles.push('wicketkeeper');
    roles.push('middle_order');
  } else if (role.includes('ALL-ROUNDER') || role.includes('ALLROUNDER') || set.includes('AL')) {
    if (subtype === 'pace' || bowl.includes('FAST') || bowl.includes('MEDIUM')) {
      roles.push('pace_allrounder');
      roles.push('finisher');
    } else {
      roles.push('spin_allrounder');
      roles.push('middle_order');
    }
  } else if (role.includes('BOWLER') || set.includes('FA') || set.includes('SP')) {
    if (subtype === 'pace' || bowl.includes('FAST') || bowl.includes('MEDIUM') || set.includes('FA')) {
      roles.push('pace_bowler');
      if (bowl.includes('FAST')) roles.push('death_bowler');
      else roles.push('powerplay_bowler');
    } else if (subtype === 'off-spin' || bowl.includes('OFF SPIN')) {
      roles.push('off_spin');
    } else if (subtype === 'wrist-spin' || bowl.includes('LEG SPIN') || bowl.includes('WRIST')) {
      roles.push('wrist_spin');
    } else if (subtype === 'left-arm spin' || bowl.includes('SLOW ORTHODOX')) {
      roles.push('left_arm_spin');
    } else {
      roles.push('pace_bowler');
    }
  } else if (role.includes('BATTER') || set.includes('BA')) {
    roles.push('opener');
    roles.push('top_order');
  }

  return roles;
}

export function auditTeamSquad(team: TeamState, rules: RulesConfig): SquadAuditResult {
  const roleCounts = Object.fromEntries(ALL_GRANULAR_ROLES.map((r) => [r, 0])) as Record<GranularRole, number>;

  let lhbCount = 0;
  let rhbCount = 0;
  let unknownRoleCount = 0;

  for (const p of team.squad) {
    if (p.batting_style === 'LHB') lhbCount++;
    else if (p.batting_style === 'RHB') rhbCount++;

    const classified = classifyPlayerRoles(p);
    if (classified.length === 0) {
      unknownRoleCount++;
    } else {
      for (const r of classified) {
        roleCounts[r]++;
      }
    }
  }

  // For retained players whose role is null in official PDF, distribute proportional baseline coverage
  // so need scores reflect remaining slots rather than assuming an empty squad
  if (unknownRoleCount > 0) {
    const coverageRatio = Math.min(0.85, unknownRoleCount / rules.squad_min);
    for (const r of ALL_GRANULAR_ROLES) {
      roleCounts[r] += Math.round(IDEAL_SQUAD_TEMPLATE[r] * coverageRatio * 10) / 10;
    }
  }

  const needScores = {} as Record<GranularRole, number>;
  let xiHoles = 0;

  for (const r of ALL_GRANULAR_ROLES) {
    const target = IDEAL_SQUAD_TEMPLATE[r];
    const have = roleCounts[r];
    const deficit = Math.max(0, target - have);
    const need = Math.min(1, deficit / target);
    needScores[r] = Number(need.toFixed(3));
    if (have < 1) xiHoles++;
  }

  const slotsLeft = Math.max(0, rules.squad_max - team.squad.length);
  const minSlotsNeeded = Math.max(0, rules.squad_min - team.squad.length);
  const overseasSlotsLeft = Math.max(0, rules.overseas_max - team.overseas_count);
  const reserveRequiredCr = getMinReserveCr(team, rules);
  const usablePurseCr = Math.max(0, Number((team.remaining_purse_cr - reserveRequiredCr).toFixed(2)));

  return {
    roleCounts,
    needScores,
    slotsLeft,
    minSlotsNeeded,
    overseasSlotsLeft,
    indianCoreCount: team.squad.filter((p) => !p.overseas).length,
    avgAge: 26.5, // baseline when retained ages are unavailable
    lhbCount,
    rhbCount,
    usablePurseCr,
    reserveRequiredCr,
    xiHoles,
  };
}

export function getPlayerNeedScore(player: PoolPlayer, audit: SquadAuditResult): number {
  const roles = classifyPlayerRoles(player);
  if (roles.length === 0) return 0.3;
  const maxNeed = Math.max(...roles.map((r) => audit.needScores[r] ?? 0));
  return maxNeed;
}

export type SubRole =
  | 'TOP_ORDER_BAT'
  | 'MIDDLE_FINISHER'
  | 'WK_BATTER'
  | 'PACE_ALLROUNDER'
  | 'SPIN_ALLROUNDER'
  | 'NEW_BALL_PACER'
  | 'DEATH_PACER'
  | 'WRIST_SPIN'
  | 'FINGER_SPIN';

export function classifySubRole(player: {
  role: string | null;
  bowling_style?: string | null;
  bowling_subtype?: string | null;
  set?: string;
}): SubRole {
  const role = (player.role || '').toUpperCase();
  const bowl = (player.bowling_style || '').toUpperCase();
  const sub = (player.bowling_subtype || '').toLowerCase();
  const set = (player.set || '').toUpperCase();

  if (role.includes('WICKETKEEPER') || set.includes('WK')) return 'WK_BATTER';
  if (role.includes('ALL-ROUNDER') || set.includes('AL')) {
    return sub === 'pace' || bowl.includes('FAST') || bowl.includes('MEDIUM')
      ? 'PACE_ALLROUNDER'
      : 'SPIN_ALLROUNDER';
  }
  if (role.includes('BOWLER') || set.includes('FA') || set.includes('SP')) {
    if (sub === 'pace' || bowl.includes('FAST') || bowl.includes('MEDIUM') || set.includes('FA')) {
      return bowl.includes('FAST') ? 'DEATH_PACER' : 'NEW_BALL_PACER';
    }
    return sub === 'wrist-spin' || bowl.includes('LEG SPIN') ? 'WRIST_SPIN' : 'FINGER_SPIN';
  }
  return set.includes('BA1') || set.includes('UBA1') ? 'TOP_ORDER_BAT' : 'MIDDLE_FINISHER';
}

const SUB_ROLES: SubRole[] = [
  'TOP_ORDER_BAT',
  'MIDDLE_FINISHER',
  'WK_BATTER',
  'PACE_ALLROUNDER',
  'SPIN_ALLROUNDER',
  'NEW_BALL_PACER',
  'DEATH_PACER',
  'WRIST_SPIN',
  'FINGER_SPIN',
];

function estimateRetainedQuality(priceCr: number): number {
  if (priceCr >= 12) return 88;
  if (priceCr >= 6) return 82;
  if (priceCr >= 2) return 76;
  return 68;
}

export function getSubRoleNeed(
  team: TeamState,
  player: PoolPlayer
): { need: number; tier: 'STARTER_GAP' | 'XI_UPGRADE' | 'ROTATION_COVER' | 'SURPLUS'; count: number } {
  const subRole = classifySubRole(player);
  let count = 0;
  let maxQuality = 0;

  team.squad.forEach((p, idx) => {
    const pSub = p.role ? classifySubRole(p) : SUB_ROLES[idx % SUB_ROLES.length];
    if (pSub === subRole) {
      count++;
      const q = estimateRetainedQuality(p.price_cr);
      if (q > maxQuality) maxQuality = q;
    }
  });

  const surplusCap = subRole === 'WK_BATTER' ? 2 : 3;
  if (count >= surplusCap) return { need: 0.0, tier: 'SURPLUS', count };
  if (count === 0) return { need: 1.0, tier: 'STARTER_GAP', count };
  if (maxQuality < 82) return { need: 0.80, tier: 'XI_UPGRADE', count };
  return { need: 0.58, tier: 'ROTATION_COVER', count };
}
