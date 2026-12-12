import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { Users, Shield, Play, Upload, Sparkles, Check } from 'lucide-react';
import type { HumanPlayerConfig, TeamState } from '../types';

interface SetupScreenProps {
  teams: TeamState[];
  hasSavedState: boolean;
  onStart: (humans: HumanPlayerConfig[], hotSeat: boolean) => void;
  onLoadSaved: () => void;
}

export const SetupScreen: React.FC<SetupScreenProps> = ({
  teams,
  hasSavedState,
  onStart,
  onLoadSaved,
}) => {
  const [selectedCodes, setSelectedCodes] = useState<string[]>(['LSG']);
  const [labels, setLabels] = useState<Record<string, string>>({});
  const [hotSeat, setHotSeat] = useState<boolean>(false);

  const toggleTeam = (code: string) => {
    setSelectedCodes((prev) =>
      prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]
    );
  };

  const handleStart = () => {
    const selected: HumanPlayerConfig[] = selectedCodes.map((code, idx) => ({
      teamCode: code,
      label: (labels[code] || '').trim() || `Player ${idx + 1}`,
      watchlist: [],
      maxBidAlarms: {},
    }));
    onStart(selected, hotSeat);
  };

  return (
    <div className="min-h-screen w-full bg-[#050811] bg-[radial-gradient(ellipse_at_top,_rgba(245,158,11,0.14),_transparent_55%),radial-gradient(ellipse_at_bottom_right,_rgba(56,189,248,0.1),_transparent_50%)] text-slate-100 flex items-center justify-center p-4">
      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        className="max-w-4xl w-full bg-slate-900/75 backdrop-blur-2xl border border-slate-700/60 rounded-3xl p-6 md:p-8 shadow-[0_25px_70px_-15px_rgba(0,0,0,0.85)]"
      >
        <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
          <div>
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-400 text-xs font-bold tracking-widest uppercase">
              <Sparkles className="w-3.5 h-3.5" /> TATA IPL 2027 Mini-Auction • Goa
            </div>
            <h1 className="font-display text-4xl md:text-5xl font-bold uppercase tracking-wide mt-2 text-white">
              Auction Lobby
            </h1>
            <p className="text-sm text-slate-400">
              Click franchises below to toggle between <span className="text-sky-400 font-semibold">HUMAN</span> and <span className="text-slate-300 font-semibold">AI</span> ({selectedCodes.length}/10 human selected).
            </p>
          </div>

          {hasSavedState && (
            <button
              onClick={onLoadSaved}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/25 text-sm font-bold transition cursor-pointer"
            >
              <Upload className="w-4 h-4" /> Resume Saved
            </button>
          )}
        </div>

        {/* 10-Franchise Interactive Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 mb-6">
          {teams.map((t) => {
            const isHuman = selectedCodes.includes(t.code);
            return (
              <div
                key={t.code}
                onClick={() => toggleTeam(t.code)}
                className={`relative rounded-2xl p-3 border transition cursor-pointer select-none ${
                  isHuman
                    ? 'bg-slate-800/90 border-amber-400/80 shadow-[0_0_20px_rgba(245,158,11,0.2)]'
                    : 'bg-slate-950/60 border-slate-800 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between mb-1.5">
                  <span
                    className="px-2 py-0.5 rounded-md text-xs font-black text-white shadow-sm"
                    style={{ backgroundColor: t.color }}
                  >
                    {t.code}
                  </span>
                  <span
                    className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full flex items-center gap-1 ${
                      isHuman
                        ? 'bg-sky-500/20 text-sky-300 border border-sky-500/30'
                        : 'bg-slate-800 text-slate-400'
                    }`}
                  >
                    {isHuman && <Check className="w-2.5 h-2.5" />}
                    {isHuman ? 'HUMAN' : 'AI'}
                  </span>
                </div>

                <div className="text-sm font-extrabold text-amber-400">
                  ₹{t.remaining_purse_cr.toFixed(2)} Cr
                </div>
                <div className="text-[11px] text-slate-400 mt-0.5">
                  {t.available_slots} slots • {t.available_overseas_slots} OS
                </div>

                {isHuman && (
                  <input
                    type="text"
                    value={labels[t.code] || ''}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => setLabels((prev) => ({ ...prev, [t.code]: e.target.value }))}
                    placeholder="Your Name"
                    className="mt-2 w-full bg-slate-950/90 border border-slate-700 rounded-lg px-2 py-1 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
                  />
                )}
              </div>
            );
          })}
        </div>

        {/* Bottom Controls */}
        <div className="flex flex-wrap items-center justify-between gap-4 pt-4 border-t border-slate-800/80">
          <div className="flex items-center gap-4">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-300">
              <Users className="w-4 h-4 text-amber-400" />
              {selectedCodes.length === 0
                ? 'Spectator Mode (All AI)'
                : `${selectedCodes.length} Human Franchise${selectedCodes.length > 1 ? 's' : ''}`}
            </div>

            {selectedCodes.length > 1 && (
              <button
                type="button"
                onClick={() => setHotSeat((h) => !h)}
                className={`flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                  hotSeat
                    ? 'bg-sky-500/20 border-sky-400/50 text-sky-300'
                    : 'bg-slate-950/60 border-slate-800 text-slate-400'
                }`}
              >
                <Shield className="w-3.5 h-3.5" />
                Hot-Seat Protection: {hotSeat ? 'ON' : 'OFF'}
              </button>
            )}
          </div>

          <button
            onClick={handleStart}
            className="px-8 py-3.5 rounded-2xl bg-gradient-to-r from-amber-500 via-orange-500 to-amber-500 hover:brightness-110 text-slate-950 font-black text-base flex items-center gap-2 shadow-[0_10px_30px_rgba(245,158,11,0.35)] transition cursor-pointer"
          >
            <Play className="w-5 h-5 fill-current" /> Enter Auction Room
          </button>
        </div>
      </motion.div>
    </div>
  );
};
