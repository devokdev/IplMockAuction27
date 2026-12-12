import fs from 'node:fs';
import path from 'node:path';

interface StatRow {
  player_id: string;
  date: string;
  competition: string;
  phase: string;
  runs: number;
  balls: number;
  dismissals: number;
  overs: number;
  runs_conceded: number;
  wickets: number;
  role: string;
}

const PHASE_PAR_SR: Record<string, number> = {
  powerplay: 138,
  middle: 132,
  death: 165,
};

const PHASE_PAR_ECON: Record<string, number> = {
  powerplay: 7.8,
  middle: 7.5,
  death: 9.6,
};

const PHASE_BOWL_WEIGHT: Record<string, number> = {
  death: 1.25,
  powerplay: 1.15,
  middle: 0.95,
};

function parseCsv(filePath: string): StatRow[] {
  const raw = fs.readFileSync(filePath, 'utf8').trim();
  const lines = raw.split(/\r?\n/);
  const headers = lines[0].split(',');
  return lines.slice(1).map((line) => {
    const cols = line.split(',');
    const obj: any = {};
    headers.forEach((h, i) => (obj[h.trim()] = cols[i]?.trim() ?? ''));
    return {
      player_id: obj.player_id,
      date: obj.date,
      competition: obj.competition,
      phase: obj.phase || 'middle',
      runs: Number(obj.runs) || 0,
      balls: Number(obj.balls) || 0,
      dismissals: Number(obj.dismissals) || 0,
      overs: Number(obj.overs) || 0,
      runs_conceded: Number(obj.runs_conceded) || 0,
      wickets: Number(obj.wickets) || 0,
      role: obj.role || 'BATTER',
    };
  });
}

export function buildPlayerForm() {
  const weights: Record<string, number> = JSON.parse(fs.readFileSync('data/league_weights.json', 'utf8'));
  const csvDir = 'data/domestic_stats';
  const files = fs.existsSync(csvDir) ? fs.readdirSync(csvDir).filter((f) => f.endsWith('.csv')) : [];

  const allRows: StatRow[] = [];
  for (const f of files) {
    allRows.push(...parseCsv(path.join(csvDir, f)));
  }

  const byPlayer = new Map<string, StatRow[]>();
  for (const r of allRows) {
    if (!byPlayer.has(r.player_id)) byPlayer.set(r.player_id, []);
    byPlayer.get(r.player_id)!.push(r);
  }

  const refDate = new Date('2026-12-08').getTime();
  const halfLifeDays = 75;
  const out: Record<string, any> = {};

  for (const [playerId, rows] of byPlayer.entries()) {
    rows.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
    const recentRows = rows.slice(0, 15);

    let weightedPerf = 0;
    let totalWeight = 0;
    let totalRuns = 0;
    let totalBalls = 0;
    let totalOvers = 0;
    let totalConceded = 0;
    let totalWickets = 0;

    for (const r of recentRows) {
      const daysAgo = Math.max(0, (refDate - new Date(r.date).getTime()) / (1000 * 60 * 60 * 24));
      const recencyW = Math.pow(0.5, daysAgo / halfLifeDays);
      const compW = weights[r.competition] ?? 0.6;
      const w = recencyW * compW;

      let perf = 0.5;
      if (r.balls > 0) {
        const sr = (r.runs / r.balls) * 100;
        const par = PHASE_PAR_SR[r.phase] ?? 135;
        const srRatio = sr / par;
        const avgBonus = r.dismissals === 0 ? 0.12 : Math.min(0.15, (r.runs / r.dismissals) / 200);
        perf = Math.min(1, Math.max(0.1, 0.45 * srRatio + avgBonus));
      } else if (r.overs > 0) {
        const econ = r.runs_conceded / r.overs;
        const par = PHASE_PAR_ECON[r.phase] ?? 8.0;
        const econRatio = par / Math.max(4.0, econ);
        const phaseW = PHASE_BOWL_WEIGHT[r.phase] ?? 1.0;
        const wktBonus = Math.min(0.25, (r.wickets / r.overs) * 0.45);
        perf = Math.min(1, Math.max(0.1, 0.42 * econRatio * phaseW + wktBonus));
      }

      weightedPerf += perf * w;
      totalWeight += w;
      totalRuns += r.runs;
      totalBalls += r.balls;
      totalOvers += r.overs;
      totalConceded += r.runs_conceded;
      totalWickets += r.wickets;
    }

    const rawScore = totalWeight > 0 ? weightedPerf / totalWeight : 0.5;
    const sampleSize = totalBalls > 0 ? recentRows.length : totalOvers / 4;
    const minSample = 8;
    const confidence = Number(Math.min(1, sampleSize / minSample).toFixed(3));
    // Bayesian shrinkage toward 0.52 role baseline
    const formScore = Number((confidence * rawScore + (1 - confidence) * 0.52).toFixed(3));
    const zScore = (formScore - 0.52) / 0.14;

    const breakout = zScore >= 1.5 && confidence >= 0.6;
    const slump = zScore <= -1.5 && confidence >= 0.6;
    const emerging = !breakout && zScore >= 0.8 && recentRows.length >= 5;

    let recentSummary = '';
    if (totalBalls > 0) {
      const sr = ((totalRuns / totalBalls) * 100).toFixed(0);
      recentSummary = `SMAT ${totalRuns}r @ SR ${sr} vs par 138`;
    } else if (totalOvers > 0) {
      const econ = (totalConceded / totalOvers).toFixed(2);
      recentSummary = `SMAT ${totalWickets}w @ Econ ${econ}`;
    }

    out[playerId] = {
      form_score: formScore,
      form_trend: Number(zScore.toFixed(2)),
      confidence,
      sample_innings: recentRows.length,
      flags: { breakout, emerging, slump },
      recent_summary: recentSummary,
    };
  }

  fs.writeFileSync('data/player_form.json', JSON.stringify(out, null, 2), 'utf8');
  console.log(`Built data/player_form.json for ${Object.keys(out).length} players.`);
}

buildPlayerForm();
