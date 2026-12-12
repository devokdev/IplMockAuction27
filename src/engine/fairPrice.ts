import type { PoolPlayer } from '../types';
import playerFormJson from '../../data/player_form.json';
import playerHypeJson from '../../data/player_hype.json';

export function formCurve(formScore: number, confidence: number, sampleInnings: number): number {
  let mult = 1.0;
  if (formScore < 0.40) {
    mult = 0.70 + (formScore / 0.40) * 0.20;
  } else if (formScore <= 0.58) {
    mult = 0.90 + ((formScore - 0.40) / 0.18) * 0.25;
  } else {
    // Confirmed breakout curve up to ~2.8x
    const excess = (formScore - 0.58) / 0.42;
    mult = 1.15 + Math.pow(excess, 1.25) * 1.75 * (0.4 + 0.6 * confidence);
  }
  // Small-sample guard: < 5 innings/spells cannot exceed 1.5x from form alone
  if (sampleInnings < 5) {
    mult = Math.min(1.5, mult);
  }
  return Number(Math.min(3.0, Math.max(0.65, mult)).toFixed(3));
}

export function computeDynamicFairPriceCr(player: PoolPlayer): {
  fairPriceCr: number;
  formScore: number;
  confidence: number;
  isBreakout: boolean;
  recentSummary: string;
} {
  const formEntry = (playerFormJson as Record<string, any>)[player.name];
  const hypeEntry = (playerHypeJson as Record<string, any>)[player.name];

  const formScore: number = formEntry?.form_score ?? hypeEntry?.hype ?? 0.52;
  const confidence: number = formEntry?.confidence ?? 0.75;
  const sampleInnings: number = formEntry?.sample_innings ?? 8;
  const isBreakout: boolean = Boolean(formEntry?.flags?.breakout);
  const recentSummary: string = formEntry?.recent_summary ?? '';

  // True Market Tiering: proven IPL match-winners vs established vs fringe/unproven overseas
  let profileBase = player.base_price_cr;
  if (player.status === 'Capped' && player.previous_team && player.base_price_cr >= 2.0) {
    // Tier 1: Proven IPL match-winner
    profileBase = 7.5;
  } else if (player.status === 'Capped' && player.previous_team) {
    // Tier 2: Established IPL-experienced international/domestic
    profileBase = Math.max(player.base_price_cr * 2.0, 3.2);
  } else if (player.status === 'Capped') {
    // Tier 3: Unproven in IPL (even at 2 Cr base) -> conservative anchor
    profileBase = Math.min(2.6, Math.max(player.base_price_cr, 1.5));
  } else if (!player.overseas && formScore >= 0.68) {
    profileBase = Math.max(player.base_price_cr, 1.25);
  }

  const mult = formCurve(formScore, confidence, sampleInnings);
  let fairPriceCr = Math.max(player.base_price_cr, profileBase * mult);

  // Age & Trajectory Curve
  const age = player.age ?? 26;
  if (age >= 33) {
    fairPriceCr *= 0.62;
    if (profileBase < 7.0) fairPriceCr = Math.min(fairPriceCr, 4.5);
  } else if (age >= 30) {
    fairPriceCr *= 0.95;
  } else if (age >= 22 && age <= 29) {
    fairPriceCr *= 1.08;
  }

  // Indian-slot premium for proven young IPL-experienced Indian starters or domestic form breakouts
  if (!player.overseas && (player.previous_team || formScore >= 0.75) && age <= 29) {
    fairPriceCr = Math.max(fairPriceCr * 1.65, 3.0);
  }

  // Fringe / Unproven Overseas: keep anchor naturally low (1.0-2.25 Cr) without a flat wall
  const isUnprovenOverseas = player.overseas && !player.previous_team;
  if (isUnprovenOverseas) {
    fairPriceCr = Math.min(fairPriceCr, 2.25);
  }

  // Marquee Ceiling Guard: > 12 Cr only for proven Tier-1 or confirmed elite breakout
  const isProvenTier1 = player.status === 'Capped' && Boolean(player.previous_team) && player.base_price_cr >= 2.0 && age <= 31;
  const isConfirmedElite = formScore >= 0.85 && confidence >= 0.75;
  if (!isProvenTier1 && !isConfirmedElite) {
    fairPriceCr = Math.min(fairPriceCr, 11.5);
  }

  fairPriceCr = Number(Math.max(player.base_price_cr, fairPriceCr).toFixed(2));

  return { fairPriceCr, formScore, confidence, isBreakout, recentSummary };
}

export function printFairPriceHistogram(pool: PoolPlayer[]): Record<string, number> {
  const buckets: Record<string, number> = {
    '0.30-1.00': 0,
    '1.01-3.00': 0,
    '3.01-8.00': 0,
    '8.01+': 0,
  };
  for (const p of pool) {
    const { fairPriceCr } = computeDynamicFairPriceCr(p);
    if (fairPriceCr <= 1.0) buckets['0.30-1.00']++;
    else if (fairPriceCr <= 3.0) buckets['1.01-3.00']++;
    else if (fairPriceCr <= 8.0) buckets['3.01-8.00']++;
    else buckets['8.01+']++;
  }
  return buckets;
}
