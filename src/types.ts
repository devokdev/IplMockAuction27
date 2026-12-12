export type GranularRole =
  | 'opener'
  | 'top_order'
  | 'middle_order'
  | 'finisher'
  | 'wicketkeeper'
  | 'spin_allrounder'
  | 'pace_allrounder'
  | 'pace_bowler'
  | 'death_bowler'
  | 'powerplay_bowler'
  | 'off_spin'
  | 'wrist_spin'
  | 'left_arm_spin';

export type AuctionPhase = 'Marquee' | 'Capped' | 'Uncapped' | 'Accelerated';

export interface RetainedPlayer {
  name: string;
  price_cr: number;
  price_lakhs: number;
  overseas: boolean;
  traded: boolean;
  role: string | null;
  batting_style: string | null;
  bowling_style: string | null;
  verified: boolean;
  boughtInAuction?: boolean;
  boughtSet?: string;
}

export interface PoolPlayer {
  sr_no: number;
  name: string;
  role: string; // BATTER | ALL-ROUNDER | WICKETKEEPER | BOWLER
  nationality: string;
  overseas: boolean;
  age: number | null;
  batting_style: string | null;
  bowling_style: string | null;
  bowling_subtype: string | null;
  base_price_cr: number;
  base_price_lakhs: number;
  set: string;
  set_no: number;
  status: string; // Capped | Uncapped | Associate
  previous_team: string | null;
  recent_stats: Record<string, number> | null;
  t20_rating: number | null;
  verified: boolean;
  // Runtime fields
  isSold?: boolean;
  soldTo?: string;
  soldPriceCr?: number;
  isUnsold?: boolean;
}

export interface TeamState {
  code: string;
  name: string;
  color: string;
  secondaryColor: string;
  remaining_purse_cr: number;
  initial_purse_cr: number;
  retained_count: number;
  overseas_count: number;
  available_slots: number;
  available_overseas_slots: number;
  squad: RetainedPlayer[];
}

export interface RulesConfig {
  season: number;
  auction_type: string;
  auction_date: string;
  auction_venue: string;
  purse_cap_cr: number;
  total_remaining_purse_cr: number;
  total_spent_cr: number;
  squad_min: number;
  squad_max: number;
  overseas_max: number;
  rtm_enabled: boolean;
  overseas_salary_cap: {
    enabled: boolean;
    max_player_payout_cr: number;
    full_bid_deducted_from_purse: boolean;
    note: string;
  };
  bid_increments_lakhs: Array<{
    min_lakhs: number;
    max_lakhs: number | null;
    increment_lakhs: number;
  }>;
}

export interface SquadAuditResult {
  roleCounts: Record<GranularRole, number>;
  needScores: Record<GranularRole, number>; // 0 to 1
  slotsLeft: number;
  minSlotsNeeded: number;
  overseasSlotsLeft: number;
  indianCoreCount: number;
  avgAge: number;
  lhbCount: number;
  rhbCount: number;
  usablePurseCr: number;
  reserveRequiredCr: number;
  xiHoles: number;
}

export interface TeamPersonality {
  aggression: number; // 0-1
  patience: number;   // 0-1
  starBias: number;   // 0-1
  youthBias: number;  // 0-1
  risk: number;       // 0-1
}

export interface PoolScarcity {
  roleCounts: Record<GranularRole, number>;
  scarcityIndex: Record<GranularRole, number>; // 0-1 (1 = very scarce)
}

export interface BidDecision {
  teamCode: string;
  shouldBid: boolean;
  maxWillingPriceCr: number;
  reason: string;
  isJumpBid?: boolean;
}

export interface HumanPlayerConfig {
  teamCode: string;
  label: string;
  watchlist: string[]; // player names
  maxBidAlarms: Record<string, number>; // player name -> Cr
}

export interface BidLogEntry {
  id: string;
  playerName: string;
  teamCode: string;
  amountCr: number;
  timestamp: number;
  isHuman: boolean;
  reason?: string;
}

export interface TickerItem {
  id: string;
  playerName: string;
  teamCode: string | null; // null = UNSOLD
  priceCr: number;
  set: string;
}

export type SpeedMode = 1 | 2 | 5 | 'instant';
