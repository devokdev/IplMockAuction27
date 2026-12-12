import type { PoolPlayer, PoolScarcity, RulesConfig, TeamState } from '../types';
import { evaluateAIBid } from './aiEngine';
import { getNextBidCr } from './rulesEngine';
import { recordSaleOutcome } from './brain';

export function resolvePlayerHeadless(
  player: PoolPlayer,
  teams: TeamState[],
  scarcity: PoolScarcity,
  rules: RulesConfig,
  humanTeamCodes: Set<string> = new Set(),
  isAccelerated = false
): { soldTo: string | null; priceCr: number } {
  let currentBidCr = player.base_price_cr;
  let currentBidder: string | null = null;
  const bidders = new Set<string>();
  let guard = 0;

  while (guard < 120) {
    guard++;
    const nextBidCr = currentBidder === null ? player.base_price_cr : getNextBidCr(currentBidCr, rules);
    const decisions = evaluateAIBid(
      player,
      nextBidCr,
      currentBidder,
      teams,
      humanTeamCodes,
      scarcity,
      rules,
      isAccelerated
    );
    const willing = decisions.filter((d) => d.shouldBid);
    if (willing.length === 0) break;

    const chosen = willing[Math.floor(Math.random() * willing.length)];
    currentBidder = chosen.teamCode;
    bidders.add(chosen.teamCode);
    currentBidCr = chosen.isJumpBid ? getNextBidCr(nextBidCr, rules) : nextBidCr;
  }

  recordSaleOutcome(currentBidder, [...bidders], player);
  return { soldTo: currentBidder, priceCr: currentBidder ? currentBidCr : 0 };
}
