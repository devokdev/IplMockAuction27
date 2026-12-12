# Changelog — IPL 2027 Auction Simulator

## Bug Fixes & Refactoring
- **Replaced hardcoded/outdated 2025–26 squads & players** with verified **TATA IPL 2027** post-retention/post-trade squads (`data/teams.json`) and the official 282-player shortlist (`data/auction_pool.json`).
- **Fixed broken bid increments** in `bidding.ts` (`+0.1 Cr` up to 2 Cr, `+0.25 Cr` up to 10 Cr) to match official IPL rules (`5L` up to 1 Cr, `10L` 1–2 Cr, `20L` 2–5 Cr, `25L` above 5 Cr) in `src/engine/rulesEngine.ts`.
- **Fixed `PlayerStats` property mismatch** (`sr`/`econ` vs `batting_sr`/`bowling_econ`) that caused `NaN`/undefined valuations.
- **Removed hardcoded team strategies & requirements** (`Aggressive`/`Balanced`/`Conservative` and static role targets). Replaced with data-driven `auditTeamSquad`, `analyzeRemainingPool`, and `deriveTeamPersonality`.
- **Added missing IPL mini-auction constraints**: max 8 overseas limit, min-18 squad base-price reserve, and the 2025–27 ₹18 Cr overseas player payout cap.
