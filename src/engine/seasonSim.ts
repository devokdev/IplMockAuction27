import type { TeamState } from '../types';

export interface StandingsRow {
  code: string;
  name: string;
  color: string;
  played: number;
  won: number;
  lost: number;
  points: number;
  nrr: number;
  strength: number;
}

export interface SeasonResult {
  standings: StandingsRow[];
  champion: StandingsRow;
  runnerUp: StandingsRow;
}

function getTeamStrength(team: TeamState): number {
  const spent = team.squad.reduce((s, p) => s + p.price_cr, 0);
  const sizeBonus = Math.min(25, team.squad.length) * 0.8;
  return 50 + spent * 0.35 + sizeBonus;
}

export function simulateSeason(teams: TeamState[]): SeasonResult {
  const rows: Record<string, StandingsRow> = {};
  for (const t of teams) {
    rows[t.code] = {
      code: t.code,
      name: t.name,
      color: t.color,
      played: 0,
      won: 0,
      lost: 0,
      points: 0,
      nrr: 0,
      strength: getTeamStrength(t),
    };
  }

  const codes = teams.map((t) => t.code);
  // 14-match league stage (each pair plays ~1.5x -> round-robin + 50% return)
  for (let i = 0; i < codes.length; i++) {
    for (let j = i + 1; j < codes.length; j++) {
      const matches = (i + j) % 2 === 0 ? 2 : 1;
      for (let m = 0; m < matches; m++) {
        const a = rows[codes[i]];
        const b = rows[codes[j]];
        const probA = a.strength / (a.strength + b.strength);
        const aWins = Math.random() < probA;
        const margin = Number((0.15 + Math.random() * 0.65).toFixed(2));
        a.played++;
        b.played++;
        if (aWins) {
          a.won++;
          a.points += 2;
          a.nrr += margin;
          b.lost++;
          b.nrr -= margin;
        } else {
          b.won++;
          b.points += 2;
          b.nrr += margin;
          a.lost++;
          a.nrr -= margin;
        }
      }
    }
  }

  const standings = Object.values(rows)
    .map((r) => ({ ...r, nrr: Number((r.nrr / Math.max(1, r.played)).toFixed(3)) }))
    .sort((a, b) => b.points - a.points || b.nrr - a.nrr);

  // Playoffs: Top 4
  const playMatch = (t1: StandingsRow, t2: StandingsRow) =>
    Math.random() < t1.strength / (t1.strength + t2.strength) ? t1 : t2;

  const q1Winner = playMatch(standings[0], standings[1]);
  const q1Loser = q1Winner.code === standings[0].code ? standings[1] : standings[0];
  const elimWinner = playMatch(standings[2], standings[3]);
  const q2Winner = playMatch(q1Loser, elimWinner);
  const champion = playMatch(q1Winner, q2Winner);
  const runnerUp = champion.code === q1Winner.code ? q2Winner : q1Winner;

  return { standings, champion, runnerUp };
}
