import type { GranularRole, PoolPlayer, PoolScarcity } from '../types';
import { ALL_GRANULAR_ROLES, classifyPlayerRoles } from './squadAudit';

export function analyzeRemainingPool(remainingPool: PoolPlayer[]): PoolScarcity {
  const roleCounts = Object.fromEntries(ALL_GRANULAR_ROLES.map((r) => [r, 0])) as Record<GranularRole, number>;

  for (const p of remainingPool) {
    if (p.isSold || p.isUnsold) continue;
    const roles = classifyPlayerRoles(p);
    for (const r of roles) {
      roleCounts[r]++;
    }
  }

  // Scarcity index: 1.0 when <= 2 players remain, decaying toward 0.1 as supply grows
  const scarcityIndex = {} as Record<GranularRole, number>;
  for (const r of ALL_GRANULAR_ROLES) {
    const count = roleCounts[r];
    if (count === 0) {
      scarcityIndex[r] = 1.0;
    } else {
      scarcityIndex[r] = Number(Math.min(1, Math.max(0.1, 4 / (count + 3))).toFixed(3));
    }
  }

  return { roleCounts, scarcityIndex };
}

export function getPlayerScarcity(player: PoolPlayer, scarcity: PoolScarcity): number {
  const roles = classifyPlayerRoles(player);
  if (roles.length === 0) return 0.3;
  return Math.max(...roles.map((r) => scarcity.scarcityIndex[r] ?? 0.3));
}
