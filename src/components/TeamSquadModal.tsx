import React, { useState } from 'react';
import { X, Users, GripVertical, Sparkles, Trash2, Download } from 'lucide-react';
import type { RetainedPlayer, TeamState } from '../types';

interface TeamSquadModalProps {
  team: TeamState;
  onClose: () => void;
}

const ROLE_GROUPS = [
  { key: 'WICKETKEEPER', label: 'Wicketkeepers' },
  { key: 'BATTER', label: 'Batters' },
  { key: 'ALL-ROUNDER', label: 'All-Rounders' },
  { key: 'BOWLER', label: 'Bowlers' },
  { key: 'RETAINED', label: 'Retained Core' },
] as const;

function getRoleGroup(p: RetainedPlayer): string {
  const r = (p.role || '').toUpperCase();
  if (r.includes('WICKETKEEPER')) return 'WICKETKEEPER';
  if (r.includes('ALL-ROUNDER')) return 'ALL-ROUNDER';
  if (r.includes('BOWLER')) return 'BOWLER';
  if (r.includes('BATTER')) return 'BATTER';
  return 'RETAINED';
}

export const TeamSquadModal: React.FC<TeamSquadModalProps> = ({ team, onClose }) => {
  const [xiSlots, setXiSlots] = useState<(RetainedPlayer | null)[]>(() =>
    Array.from({ length: 12 }, (_, i) => team.squad[i] || null)
  );
  const [draggedPlayer, setDraggedPlayer] = useState<RetainedPlayer | null>(null);

  const xiNames = new Set(xiSlots.filter(Boolean).map((p) => p!.name));
  const xiOverseas = xiSlots.slice(0, 11).filter((p) => p?.overseas).length;

  const handleDropOnSlot = (slotIdx: number) => {
    if (!draggedPlayer) return;
    setXiSlots((prev) => {
      const next = prev.map((p) => (p?.name === draggedPlayer.name ? null : p));
      next[slotIdx] = draggedPlayer;
      return next;
    });
    setDraggedPlayer(null);
  };

  const handleQuickAdd = (player: RetainedPlayer) => {
    if (xiNames.has(player.name)) return;
    const emptyIdx = xiSlots.findIndex((p) => p === null);
    if (emptyIdx === -1) return;
    setXiSlots((prev) => {
      const next = [...prev];
      next[emptyIdx] = player;
      return next;
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="max-w-5xl w-full bg-slate-900 border border-slate-700/70 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className="p-4 border-b border-slate-800 flex items-center justify-between shrink-0"
          style={{ borderTop: `4px solid ${team.color}` }}
        >
          <div className="flex items-center gap-3">
            <span
              className="px-2.5 py-1 rounded-lg text-xs font-black text-white"
              style={{ backgroundColor: team.color }}
            >
              {team.code}
            </span>
            <div>
              <h2 className="font-bold text-white text-base flex items-center gap-2">
                <Users className="w-4 h-4 text-amber-400" /> {team.name}
              </h2>
              <p className="text-xs text-slate-400">
                Squad: {team.squad.length}/25 • Overseas: {team.overseas_count}/8 • Purse: ₹
                {team.remaining_purse_cr.toFixed(2)} Cr
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body: Left = Categorized Squad, Right = Drag & Drop Probable XI + Impact */}
        <div className="flex-1 grid grid-cols-1 md:grid-cols-12 gap-4 p-4 overflow-hidden min-h-0">
          {/* Categorized Squad */}
          <div className="md:col-span-7 overflow-y-auto pr-1 space-y-4">
            {ROLE_GROUPS.map((group) => {
              const players = team.squad.filter((p) => getRoleGroup(p) === group.key);
              if (players.length === 0) return null;
              return (
                <div key={group.key}>
                  <h3 className="text-[11px] font-extrabold uppercase tracking-wider text-amber-400 mb-2">
                    {group.label} ({players.length})
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {players.map((p, idx) => {
                      const inXI = xiNames.has(p.name);
                      return (
                        <div
                          key={`${p.name}-${idx}`}
                          draggable
                          onDragStart={() => setDraggedPlayer(p)}
                          onClick={() => handleQuickAdd(p)}
                          title="Drag to Probable XI or click to add"
                          className={`p-2.5 rounded-xl border flex items-center justify-between text-xs cursor-grab active:cursor-grabbing transition ${
                            inXI
                              ? 'bg-emerald-950/30 border-emerald-700/50'
                              : 'bg-slate-950/80 border-slate-800 hover:border-slate-600'
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0 pr-2">
                            <GripVertical className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                            <div className="min-w-0">
                              <div className="font-bold text-slate-100 truncate flex items-center gap-1">
                                {p.name}
                                {p.overseas && (
                                  <span className="text-[9px] px-1 py-0.5 rounded bg-purple-500/20 text-purple-300">
                                    OS
                                  </span>
                                )}
                                {p.boughtInAuction && (
                                  <span className="text-[9px] px-1 py-0.5 rounded bg-emerald-500/20 text-emerald-300">
                                    NEW
                                  </span>
                                )}
                              </div>
                              <div className="text-[10px] text-slate-400">
                                ₹{p.price_cr.toFixed(2)}Cr
                              </div>
                            </div>
                          </div>
                          {inXI && (
                            <span className="text-[9px] font-bold text-emerald-400 shrink-0">
                              IN XI
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Probable XI + Impact Player */}
          <div className="md:col-span-5 bg-slate-950/70 border border-slate-800 rounded-2xl p-3 flex flex-col overflow-hidden">
            <div className="flex items-center justify-between mb-2 shrink-0">
              <div className="text-xs font-extrabold uppercase tracking-wider text-white flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-amber-400" /> Probable XI + Impact
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => {
                    const rows = [
                      'Slot,Player,Role,Overseas,Price_Cr',
                      ...xiSlots.map((p, i) =>
                        p
                          ? `${i === 11 ? 'IMPACT' : i + 1},"${p.name}",${p.role || 'Retained'},${p.overseas},${p.price_cr}`
                          : `${i === 11 ? 'IMPACT' : i + 1},EMPTY,,,`
                      ),
                    ].join('\n');
                    const blob = new Blob([rows], { type: 'text/csv' });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = `${team.code}_probable_xi.csv`;
                    a.click();
                    URL.revokeObjectURL(url);
                  }}
                  className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[10px] font-bold text-slate-200 flex items-center gap-1 cursor-pointer"
                  title="Export Probable XI as CSV"
                >
                  <Download className="w-3 h-3" /> CSV
                </button>
                <span
                  className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                    xiOverseas > 4
                      ? 'bg-rose-500/20 text-rose-300'
                      : 'bg-emerald-500/20 text-emerald-300'
                  }`}
                >
                  XI OS: {xiOverseas}/4
                </span>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto space-y-1.5 pr-1">
              {xiSlots.map((slotPlayer, idx) => {
                const isImpact = idx === 11;
                return (
                  <div
                    key={idx}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => handleDropOnSlot(idx)}
                    className={`px-2.5 py-1.5 rounded-xl border text-xs flex items-center justify-between transition ${
                      isImpact
                        ? 'bg-amber-500/10 border-amber-500/40'
                        : 'bg-slate-900/80 border-slate-800'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-[10px] font-black text-slate-500 w-6 shrink-0">
                        {isImpact ? 'IMP' : `#${idx + 1}`}
                      </span>
                      {slotPlayer ? (
                        <span className="font-bold text-slate-100 truncate flex items-center gap-1.5">
                          {slotPlayer.name}
                          {slotPlayer.overseas && (
                            <span className="text-[9px] px-1 rounded bg-purple-500/20 text-purple-300">
                              OS
                            </span>
                          )}
                        </span>
                      ) : (
                        <span className="text-slate-600 italic">Drop player here</span>
                      )}
                    </div>
                    {slotPlayer && (
                      <button
                        onClick={() =>
                          setXiSlots((prev) => {
                            const next = [...prev];
                            next[idx] = null;
                            return next;
                          })
                        }
                        className="text-slate-500 hover:text-rose-400 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
