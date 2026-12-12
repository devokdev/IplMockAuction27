# IPL 2027 Auction Simulator

A data-driven **TATA IPL 2027 Mini-Auction** simulator (December 16, 2026, Goa) built with React 19, TypeScript, Vite, and Framer Motion.

## Run Instructions
```bash
npm install
npm run dev
```

## Build & Tests
```bash
# Production build
npm run build

# Data checksum validation
python scripts/validate_data.py

# Engine unit tests & 100-run headless calibration
npx esbuild scripts/run_tests.ts --bundle --platform=node --format=esm --outfile=scratch/run_tests.mjs
node scratch/run_tests.mjs
```

## Editing JSON Data
- `data/teams.json`: Retained & traded squads, remaining purses, and available slots.
- `data/auction_pool.json`: 282 shortlisted players with sets, base prices, roles, and styles.
- `data/rules.json`: Purse cap, squad limits, overseas salary cap, and bid increments.

## Tuning AI Parameters
Edit `AI_CONFIG` in `src/engine/aiEngine.ts` (`aggressionWeight`, `scarcityWeight`, `needThreshold`, `eliteValueThreshold`, `jumpBidChance`, `dropOutNoiseRange`, `acceleratedDiscount`).
