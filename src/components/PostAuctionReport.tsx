import React, { useState } from 'react';
import { Trophy, RotateCcw, Play, Download } from 'lucide-react';
import type { PoolPlayer, RulesConfig, TeamState } from '../types';
import { auditTeamSquad } from '../engine/aiEngine';
import { TeamSquadModal } from './TeamSquadModal';
import { simulateSeason, type SeasonResult } from '../engine/seasonSim';

interface PostAuctionReportProps {
  teams: TeamState[];
  pool: PoolPlayer[];
  rules: RulesConfig;
  onRestart: () => void;
}

export const PostAuctionReport: React.FC<PostAuctionReportProps> = ({
  teams,
  pool,
  rules,
  onRestart,
}) => {
  const [inspectTeamCode, setInspectTeamCode] = useState<string | null>(null);
  const [showAllBuys, setShowAllBuys] = useState(true);
  const [seasonResult, setSeasonResult] = useState<SeasonResult | null>(null);
  const soldPlayers = pool
    .filter((p) => p.isSold && p.soldPriceCr)
    .sort((a, b) => (b.soldPriceCr || 0) - (a.soldPriceCr || 0));
  const topBuy = [...soldPlayers].sort((a, b) => (b.soldPriceCr || 0) - (a.soldPriceCr || 0))[0];

  const rankedTeams = [...teams]
    .map((t) => {
      const audit = auditTeamSquad(t, rules);
      const avgNeed =
        Object.values(audit.needScores).reduce((a, b) => a + b, 0) /
        Object.values(audit.needScores).length;
      const balanceScore = Math.round((1 - avgNeed) * 100);
      const spent = Number((t.initial_purse_cr - t.remaining_purse_cr).toFixed(2));
      const grade =
        balanceScore >= 80 ? 'A+' : balanceScore >= 70 ? 'A' : balanceScore >= 60 ? 'B+' : 'B';
      return { team: t, balanceScore, spent, grade };
    })
    .sort((a, b) => b.balanceScore - a.balanceScore);

  return (
    <div className="min-h-screen bg-[#070b14] text-slate-100 p-4 md:p-8">
      <div className="max-w-6xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 bg-slate-900/80 border border-slate-800 rounded-2xl p-6">
          <div>
            <span className="text-xs font-bold uppercase tracking-widest text-amber-400">
              TATA IPL 2027 • Post-Auction Report
            </span>
            <h1 className="text-2xl md:text-3xl font-extrabold mt-1 flex items-center gap-2">
              <Trophy className="w-7 h-7 text-amber-400" /> Auction Summary
            </h1>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => setSeasonResult(simulateSeason(teams))}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-sm cursor-pointer"
            >
              <Play className="w-4 h-4 fill-current" /> Simulate IPL 2027 Season
            </button>
            <button
              onClick={() => {
                const blob = new Blob([JSON.stringify(teams, null, 2)], { type: 'application/json' });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = 'ipl_2027_final_squads.json';
                a.click();
                URL.revokeObjectURL(url);
              }}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-sm cursor-pointer"
            >
              <Download className="w-4 h-4" /> Export Squads
            </button>
            <button
              onClick={onRestart}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-sm cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" /> New Auction
            </button>
          </div>
        </div>

        {seasonResult && (
          <div className="p-5 rounded-2xl bg-slate-900/90 border border-emerald-500/40 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-extrabold text-lg text-emerald-400">
                IPL 2027 Season Simulation — Champion: {seasonResult.champion.name}
              </h2>
              <span className="text-xs text-slate-400">
                Runner-Up: {seasonResult.runnerUp.name}
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="text-slate-400 border-b border-slate-800">
                  <tr>
                    <th className="py-2">#</th>
                    <th className="py-2">Team</th>
                    <th className="py-2">P</th>
                    <th className="py-2">W</th>
                    <th className="py-2">L</th>
                    <th className="py-2">NRR</th>
                    <th className="py-2">Pts</th>
                  </tr>
                </thead>
                <tbody>
                  {seasonResult.standings.map((r, i) => (
                    <tr key={r.code} className="border-b border-slate-800/50">
                      <td className="py-1.5 font-bold text-slate-400">{i + 1}</td>
                      <td className="py-1.5 font-bold text-white">{r.code}</td>
                      <td className="py-1.5">{r.played}</td>
                      <td className="py-1.5 text-emerald-400">{r.won}</td>
                      <td className="py-1.5 text-rose-400">{r.lost}</td>
                      <td className="py-1.5">{r.nrr >= 0 ? `+${r.nrr}` : r.nrr}</td>
                      <td className="py-1.5 font-black text-amber-400">{r.points}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {topBuy && (
          <div className="p-4 rounded-xl bg-gradient-to-r from-amber-500/15 to-orange-500/10 border border-amber-500/30 flex items-center justify-between">
            <div>
              <div className="text-xs uppercase font-bold text-amber-400">Top Buy of the Auction</div>
              <div className="text-lg font-extrabold text-white">
                {topBuy.name} → {topBuy.soldTo}
              </div>
            </div>
            <div className="text-2xl font-black text-amber-400">₹{topBuy.soldPriceCr?.toFixed(2)} Cr</div>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {rankedTeams.map(({ team, balanceScore, spent, grade }, idx) => (
            <div
              key={team.code}
              onClick={() => setInspectTeamCode(team.code)}
              title="Click to view full squad"
              className="p-5 rounded-2xl bg-slate-900/80 border border-slate-800 hover:border-amber-500/50 space-y-3 cursor-pointer transition"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <span className="text-xs font-bold px-2 py-1 rounded bg-slate-800 text-slate-300">
                    #{idx + 1}
                  </span>
                  <div>
                    <h2 className="font-extrabold text-lg">{team.name}</h2>
                    <p className="text-xs text-slate-400">
                      Squad: {team.squad.length}/25 • OS: {team.overseas_count}/8 • Spent: ₹{spent.toFixed(2)}Cr
                    </p>
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-2xl font-black text-amber-400">{grade}</div>
                  <div className="text-[11px] text-slate-400">Balance {balanceScore}%</div>
                </div>
              </div>
            </div>
          ))}
        </div>

        {/* All Auction Buys */}
        <div className="p-5 rounded-2xl bg-slate-900/80 border border-slate-800 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-extrabold text-lg text-white">
              All Auction Buys ({soldPlayers.length})
            </h2>
            <button
              onClick={() => setShowAllBuys((s) => !s)}
              className="px-3 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-300 cursor-pointer"
            >
              {showAllBuys ? 'Hide' : 'Show'}
            </button>
          </div>
          {showAllBuys && (
            <div className="max-h-96 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {soldPlayers.map((p) => (
                <div
                  key={p.sr_no}
                  className="p-2.5 rounded-xl bg-slate-950/80 border border-slate-800 flex items-center justify-between text-xs"
                >
                  <div className="min-w-0 pr-2">
                    <div className="font-bold text-slate-100 truncate">{p.name}</div>
                    <div className="text-[10px] text-slate-400">
                      {p.soldTo} • {p.role} • Set {p.set}
                    </div>
                  </div>
                  <span className="font-black text-amber-400 shrink-0">
                    ₹{(p.soldPriceCr || 0).toFixed(2)}Cr
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {inspectTeamCode && (
        <TeamSquadModal
          team={teams.find((t) => t.code === inspectTeamCode)!}
          onClose={() => setInspectTeamCode(null)}
        />
      )}
    </div>
  );
};
