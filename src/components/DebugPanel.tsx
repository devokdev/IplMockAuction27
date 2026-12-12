import React from 'react';
import { Bug, X } from 'lucide-react';
import type { BidDecision, RulesConfig, TeamState } from '../types';
import { auditTeamSquad, deriveTeamPersonality } from '../engine/aiEngine';

interface DebugPanelProps {
  teams: TeamState[];
  rules: RulesConfig;
  decisions: BidDecision[];
  onClose: () => void;
}

export const DebugPanel: React.FC<DebugPanelProps> = ({ teams, rules, decisions, onClose }) => {
  const audits = teams.map((t) => ({ team: t, audit: auditTeamSquad(t, rules) }));
  const totalUsable = audits.reduce((s, a) => s + a.audit.usablePurseCr, 0);
  const totalSlots = audits.reduce((s, a) => s + a.audit.slotsLeft, 0);
  const avgPursePerSlot = totalUsable / Math.max(1, totalSlots);

  return (
    <div className="fixed inset-y-0 right-0 w-full max-w-md bg-slate-950/95 backdrop-blur-xl border-l border-slate-800 z-50 flex flex-col shadow-2xl">
      <div className="flex items-center justify-between p-4 border-b border-slate-800">
        <div className="flex items-center gap-2 text-amber-400 font-bold">
          <Bug className="w-4 h-4" /> AI Debug &amp; Analytics
        </div>
        <button onClick={onClose} className="p-1 rounded-lg hover:bg-slate-800 text-slate-400">
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
        <div>
          <h3 className="font-bold text-slate-300 uppercase tracking-wider mb-2">
            Current Player Bid Decisions
          </h3>
          <div className="space-y-1.5">
            {decisions.length === 0 ? (
              <p className="text-slate-500">No AI decisions yet for this player.</p>
            ) : (
              decisions.map((d) => (
                <div
                  key={d.teamCode}
                  className={`p-2 rounded-lg border ${
                    d.shouldBid
                      ? 'bg-emerald-950/40 border-emerald-700/50 text-emerald-200'
                      : 'bg-slate-900/70 border-slate-800 text-slate-400'
                  }`}
                >
                  <div className="flex justify-between font-bold">
                    <span>{d.teamCode}</span>
                    <span>{d.shouldBid ? 'BID' : 'PASS'}</span>
                  </div>
                  <div className="text-[11px] opacity-90 mt-0.5">{d.reason}</div>
                </div>
              ))
            )}
          </div>
        </div>

        <div>
          <h3 className="font-bold text-slate-300 uppercase tracking-wider mb-2">
            Derived Team Personalities &amp; Usable Purse
          </h3>
          <div className="space-y-2">
            {audits.map(({ team, audit }) => {
              const p = deriveTeamPersonality(team, audit, avgPursePerSlot);
              return (
                <div key={team.code} className="p-2.5 rounded-lg bg-slate-900/80 border border-slate-800">
                  <div className="flex justify-between font-bold text-slate-200">
                    <span>{team.code}</span>
                    <span>
                      Usable: ₹{audit.usablePurseCr.toFixed(2)}Cr (Res: ₹{audit.reserveRequiredCr.toFixed(2)}Cr)
                    </span>
                  </div>
                  <div className="grid grid-cols-5 gap-1 mt-1.5 text-[10px] text-slate-400">
                    <span>Agg: {p.aggression}</span>
                    <span>Pat: {p.patience}</span>
                    <span>Star: {p.starBias}</span>
                    <span>Yth: {p.youthBias}</span>
                    <span>Rsk: {p.risk}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
