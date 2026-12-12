import { useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import NumberFlow from '@number-flow/react';
import confetti from 'canvas-confetti';
import {
  Bug,
  FastForward,
  Gavel,
  Pause,
  Play,
  Save,
  SkipForward,
  Star,
  Volume2,
  VolumeX,
  Flag,
  User,
  Zap,
} from 'lucide-react';
import { loadInitialPool, loadInitialTeams, loadPlayerDossiers, loadRules } from './data/loader';
import type {
  BidDecision,
  BidLogEntry,
  HumanPlayerConfig,
  PoolPlayer,
  SpeedMode,
  TeamState,
  TickerItem,
} from './types';
import { canTeamAffordBid, getNextBidCr } from './engine/rulesEngine';
import { analyzeRemainingPool } from './engine/poolAnalysis';
import { auditTeamSquad, estimatePlayerQuality, evaluateAIBid } from './engine/aiEngine';
import { getPlayerNeedScore } from './engine/squadAudit';
import { resolvePlayerHeadless } from './engine/headlessSim';
import { soundEngine } from './utils/sound';
import { SetupScreen } from './components/SetupScreen';
import { DebugPanel } from './components/DebugPanel';
import { PostAuctionReport } from './components/PostAuctionReport';
import { TeamSquadModal } from './components/TeamSquadModal';

const SAVE_KEY = 'ipl_2027_auction_state_v1';

export function App() {
  const shouldReduceMotion = useReducedMotion();
  const rules = useMemo(() => loadRules(), []);
  const dossiers = useMemo(() => loadPlayerDossiers(), []);

  const [screen, setScreen] = useState<'setup' | 'auction' | 'report'>('setup');
  const [teams, setTeams] = useState<TeamState[]>(() => loadInitialTeams());
  const [pool, setPool] = useState<PoolPlayer[]>(() => loadInitialPool());
  const [humans, setHumans] = useState<HumanPlayerConfig[]>([]);
  const [hotSeat, setHotSeat] = useState(false);

  const [currentIndex, setCurrentIndex] = useState(0);
  const [currentBidCr, setCurrentBidCr] = useState(0);
  const [currentBidder, setCurrentBidder] = useState<string | null>(null);
  const [bidLog, setBidLog] = useState<BidLogEntry[]>([]);
  const [lastDecisions, setLastDecisions] = useState<BidDecision[]>([]);
  const [ticker, setTicker] = useState<TickerItem[]>([]);
  const [rightTab, setRightTab] = useState<'log' | 'upcoming' | 'watchlist'>('log');

  const [status, setStatus] = useState<'bidding' | 'sold' | 'unsold'>('bidding');
  const [countdown, setCountdown] = useState(6);
  const [isPaused, setIsPaused] = useState(false);
  const [speed, setSpeed] = useState<SpeedMode>(1);
  const [isSkipping, setIsSkipping] = useState(false);

  const [showDebug, setShowDebug] = useState(false);
  const [inspectTeamCode, setInspectTeamCode] = useState<string | null>(null);
  const [isUnsoldRound, setIsUnsoldRound] = useState(false);
  const [roomCode] = useState(() => Math.random().toString(36).substring(2, 7).toUpperCase());
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(0.5);
  const bidLockRef = useRef(false);

  const hasSavedState = useMemo(() => {
    try {
      return Boolean(localStorage.getItem(SAVE_KEY));
    } catch {
      return false;
    }
  }, []);

  const humanCodes = useMemo(() => new Set(humans.map((h) => h.teamCode)), [humans]);
  const currentPlayer = pool[currentIndex] || null;
  const scarcity = useMemo(() => analyzeRemainingPool(pool), [pool]);

  useEffect(() => {
    soundEngine.muted = muted;
    soundEngine.volume = volume;
  }, [muted, volume]);

  const startAuction = (selectedHumans: HumanPlayerConfig[], enableHotSeat: boolean) => {
    const initTeams = loadInitialTeams();
    const initPool = loadInitialPool();
    setTeams(initTeams);
    setPool(initPool);
    setHumans(selectedHumans);
    setHotSeat(enableHotSeat);
    setCurrentIndex(0);
    setCurrentBidCr(initPool[0]?.base_price_cr || 0.3);
    setCurrentBidder(null);
    setBidLog([]);
    setTicker([]);
    setStatus('bidding');
    setCountdown(6);
    setIsPaused(false);
    setScreen('auction');
  };

  const saveState = () => {
    try {
      localStorage.setItem(
        SAVE_KEY,
        JSON.stringify({ teams, pool, humans, hotSeat, currentIndex, ticker })
      );
    } catch {
      // ignore
    }
  };

  const loadSaved = () => {
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (!raw) return;
      const data = JSON.parse(raw);
      setTeams(data.teams);
      setPool(data.pool);
      setHumans(data.humans || []);
      setHotSeat(Boolean(data.hotSeat));
      setCurrentIndex(data.currentIndex || 0);
      setTicker(data.ticker || []);
      const p = data.pool[data.currentIndex || 0];
      setCurrentBidCr(p ? p.base_price_cr : 0.3);
      setCurrentBidder(null);
      setStatus('bidding');
      setCountdown(3);
      setScreen('auction');
    } catch {
      // ignore
    }
  };

  const applySale = (playerIdx: number, buyerCode: string | null, priceCr: number) => {
    const p = pool[playerIdx];
    if (!p) return;

    setPool((prev) => {
      const next = [...prev];
      next[playerIdx] = {
        ...p,
        isSold: Boolean(buyerCode),
        isUnsold: !buyerCode,
        soldTo: buyerCode || undefined,
        soldPriceCr: buyerCode ? priceCr : undefined,
      };
      return next;
    });

    if (buyerCode) {
      if (priceCr >= 10 && !shouldReduceMotion) {
        confetti({ particleCount: 70, spread: 65, origin: { y: 0.6 } });
      }
      setTeams((prev) =>
        prev.map((t) => {
          if (t.code !== buyerCode) return t;
          return {
            ...t,
            remaining_purse_cr: Number((t.remaining_purse_cr - priceCr).toFixed(2)),
            overseas_count: t.overseas_count + (p.overseas ? 1 : 0),
            available_slots: Math.max(0, t.available_slots - 1),
            available_overseas_slots: Math.max(0, t.available_overseas_slots - (p.overseas ? 1 : 0)),
            squad: [
              ...t.squad,
              {
                name: p.name,
                price_cr: priceCr,
                price_lakhs: Math.round(priceCr * 100),
                overseas: p.overseas,
                traded: false,
                role: p.role,
                batting_style: p.batting_style,
                bowling_style: p.bowling_style,
                verified: true,
                boughtInAuction: true,
                boughtSet: p.set,
              },
            ],
          };
        })
      );
    }

    setTicker((prev) => [
      { id: `${p.sr_no}-${Date.now()}`, playerName: p.name, teamCode: buyerCode, priceCr, set: p.set },
      ...prev.slice(0, 19),
    ]);
  };

  const advanceToNextPlayer = (fromIdx: number) => {
    // Find next eligible player
    let nextIdx = fromIdx + 1;
    if (isUnsoldRound) {
      while (nextIdx < pool.length && !pool[nextIdx].isUnsold) {
        nextIdx++;
      }
    }
    if (nextIdx >= pool.length) {
      // If finishing main round, check if we should start Accelerated Unsold Round
      if (!isUnsoldRound) {
        const firstUnsoldIdx = pool.findIndex((p, idx) => idx !== fromIdx && p.isUnsold);
        const anySlotsLeft = teams.some((t) => t.available_slots > 0);
        if (firstUnsoldIdx !== -1 && anySlotsLeft) {
          setIsUnsoldRound(true);
          setCurrentIndex(firstUnsoldIdx);
          setCurrentBidCr(pool[firstUnsoldIdx].base_price_cr);
          setCurrentBidder(null);
          setBidLog([]);
          setLastDecisions([]);
          setStatus('bidding');
          setCountdown(6);
          return;
        }
      }
      setScreen('report');
      return;
    }
    setCurrentIndex(nextIdx);
    setCurrentBidCr(pool[nextIdx].base_price_cr);
    setCurrentBidder(null);
    setBidLog([]);
    setLastDecisions([]);
    setStatus('bidding');
    setCountdown(6);
  };

  const placeBid = (teamCode: string, isHuman: boolean, reason?: string) => {
    if (!currentPlayer || status !== 'bidding' || bidLockRef.current) return;
    if (currentBidder === teamCode) return;

    const team = teams.find((t) => t.code === teamCode);
    if (!team) return;

    const nextBid = currentBidder === null ? currentPlayer.base_price_cr : getNextBidCr(currentBidCr, rules);
    const afford = canTeamAffordBid(team, currentPlayer, nextBid, rules);
    if (!afford.ok) return;

    bidLockRef.current = true;
    setTimeout(() => {
      bidLockRef.current = false;
    }, 120);

    setCurrentBidCr(nextBid);
    setCurrentBidder(teamCode);
    setCountdown(6);
    soundEngine.playBid();

    setBidLog((prev) => [
      {
        id: `${Date.now()}-${Math.random()}`,
        playerName: currentPlayer.name,
        teamCode,
        amountCr: nextBid,
        timestamp: Date.now(),
        isHuman,
        reason,
      },
      ...prev.slice(0, 24),
    ]);
  };

  // AI bidding loop
  useEffect(() => {
    if (screen !== 'auction' || !currentPlayer || status !== 'bidding' || isPaused || isSkipping) return;

    const delay = speed === 'instant' ? 40 : Math.round(900 / speed);
    const timer = setTimeout(() => {
      const nextBid = currentBidder === null ? currentPlayer.base_price_cr : getNextBidCr(currentBidCr, rules);
      const decisions = evaluateAIBid(
        currentPlayer,
        nextBid,
        currentBidder,
        teams,
        humanCodes,
        scarcity,
        rules,
        isUnsoldRound
      );
      setLastDecisions(decisions);

      const willing = decisions.filter((d) => d.shouldBid);
      if (willing.length > 0) {
        const chosen = willing[Math.floor(Math.random() * willing.length)];
        placeBid(chosen.teamCode, false, chosen.reason);
      } else {
        if (countdown > 1) {
          setCountdown((c) => c - 1);
        } else {
          if (currentBidder) {
            setStatus('sold');
            soundEngine.playSold();
            applySale(currentIndex, currentBidder, currentBidCr);
          } else {
            setStatus('unsold');
            soundEngine.playUnsold();
            applySale(currentIndex, null, 0);
          }
          setTimeout(() => advanceToNextPlayer(currentIndex), speed === 'instant' ? 120 : 1100);
        }
      }
    }, delay);

    return () => clearTimeout(timer);
  }, [screen, currentPlayer, status, isPaused, isSkipping, speed, currentBidder, currentBidCr, countdown]);

  // Keyboard shortcuts 1-9, 0
  useEffect(() => {
    if (screen !== 'auction') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      const idx = e.key === '0' ? 9 : Number(e.key) - 1;
      if (idx >= 0 && idx < humans.length) {
        placeBid(humans[idx].teamCode, true, 'Human keyboard bid');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [screen, humans, currentPlayer, currentBidder, currentBidCr, status]);

  const handleSkipPlayer = () => {
    if (!currentPlayer || status !== 'bidding') return;
    const { soldTo, priceCr } = resolvePlayerHeadless(currentPlayer, teams, scarcity, rules, humanCodes);
    applySale(currentIndex, soldTo, priceCr);
    if (soldTo) soundEngine.playSold();
    else soundEngine.playUnsold();
    advanceToNextPlayer(currentIndex);
  };

  const handleFastForwardSet = () => {
    if (!currentPlayer) return;
    setIsSkipping(true);
    const targetSet = currentPlayer.set;
    let idx = currentIndex;
    const simTeams = teams.map((t) => ({ ...t, squad: [...t.squad] }));
    const simPool = [...pool];

    while (idx < simPool.length && simPool[idx].set === targetSet) {
      const p = simPool[idx];
      const { soldTo, priceCr } = resolvePlayerHeadless(p, simTeams, scarcity, rules, humanCodes);
      simPool[idx] = {
        ...p,
        isSold: Boolean(soldTo),
        isUnsold: !soldTo,
        soldTo: soldTo || undefined,
        soldPriceCr: soldTo ? priceCr : undefined,
      };
      if (soldTo) {
        const t = simTeams.find((x) => x.code === soldTo)!;
        t.remaining_purse_cr = Number((t.remaining_purse_cr - priceCr).toFixed(2));
        if (p.overseas) t.overseas_count++;
        t.available_slots = Math.max(0, t.available_slots - 1);
        t.squad.push({
          name: p.name,
          price_cr: priceCr,
          price_lakhs: Math.round(priceCr * 100),
          overseas: p.overseas,
          traded: false,
          role: p.role,
          batting_style: p.batting_style,
          bowling_style: p.bowling_style,
          verified: true,
        });
      }
      idx++;
    }

    setTeams(simTeams);
    setPool(simPool);
    setIsSkipping(false);
    if (idx >= simPool.length) setScreen('report');
    else {
      setCurrentIndex(idx);
      setCurrentBidCr(simPool[idx].base_price_cr);
      setCurrentBidder(null);
      setStatus('bidding');
      setCountdown(3);
    }
  };

  const handleSkipUntilInterest = () => {
    if (!currentPlayer || humans.length === 0) return;
    const primaryHuman = humans[0];
    const simTeams = teams.map((t) => ({ ...t, squad: [...t.squad] }));
    const simPool = [...pool];
    let idx = currentIndex;

    while (idx < simPool.length) {
      const p = simPool[idx];
      const humanTeam = simTeams.find((t) => t.code === primaryHuman.teamCode)!;
      const audit = auditTeamSquad(humanTeam, rules);
      const need = getPlayerNeedScore(p, audit);
      const onWatchlist = primaryHuman.watchlist.includes(p.name);
      if (idx > currentIndex && (onWatchlist || need >= 0.45)) break;

      const { soldTo, priceCr } = resolvePlayerHeadless(p, simTeams, scarcity, rules, humanCodes);
      simPool[idx] = {
        ...p,
        isSold: Boolean(soldTo),
        isUnsold: !soldTo,
        soldTo: soldTo || undefined,
        soldPriceCr: soldTo ? priceCr : undefined,
      };
      if (soldTo) {
        const t = simTeams.find((x) => x.code === soldTo)!;
        t.remaining_purse_cr = Number((t.remaining_purse_cr - priceCr).toFixed(2));
        if (p.overseas) t.overseas_count++;
        t.available_slots = Math.max(0, t.available_slots - 1);
        t.squad.push({
          name: p.name,
          price_cr: priceCr,
          price_lakhs: Math.round(priceCr * 100),
          overseas: p.overseas,
          traded: false,
          role: p.role,
          batting_style: p.batting_style,
          bowling_style: p.bowling_style,
          verified: true,
        });
      }
      idx++;
    }

    setTeams(simTeams);
    setPool(simPool);
    if (idx >= simPool.length) setScreen('report');
    else {
      setCurrentIndex(idx);
      setCurrentBidCr(simPool[idx].base_price_cr);
      setCurrentBidder(null);
      setStatus('bidding');
      setCountdown(3);
    }
  };

  if (screen === 'setup') {
    return (
      <SetupScreen
        teams={teams}
        hasSavedState={hasSavedState}
        onStart={startAuction}
        onLoadSaved={loadSaved}
      />
    );
  }

  if (screen === 'report') {
    return (
      <PostAuctionReport
        teams={teams}
        pool={pool}
        rules={rules}
        onRestart={() => setScreen('setup')}
      />
    );
  }

  const leadingTeam = teams.find((t) => t.code === currentBidder);
  const upcomingInSet = currentPlayer
    ? pool.slice(currentIndex + 1).filter((p) => p.set === currentPlayer.set)
    : [];
  const playerQuality = currentPlayer ? estimatePlayerQuality(currentPlayer) : 0;

  return (
    <div className="min-h-screen lg:h-screen lg:overflow-hidden flex flex-col bg-[#050811] bg-[radial-gradient(ellipse_at_top,_rgba(245,158,11,0.08),_transparent_50%)] text-slate-100">
      {/* TOP BAR (56px fixed on desktop, wraps cleanly on mobile) */}
      <header className="min-h-14 lg:h-14 shrink-0 border-b border-slate-800/80 bg-slate-950/90 backdrop-blur-xl px-3 md:px-4 py-2 lg:py-0 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-rose-500/15 border border-rose-500/30 text-rose-400 text-xs font-black tracking-wider">
            <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse" />
            IPL 2027 LIVE
          </div>
          <span className="px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-300 text-xs font-bold">
            {isUnsoldRound ? 'UNSOLD ROUND' : `SET ${currentPlayer?.set}`}
          </span>
          <span className="px-2 py-0.5 rounded bg-sky-500/15 border border-sky-500/30 text-sky-300 text-[11px] font-bold hidden md:inline">
            ROOM {roomCode}
          </span>
          <span className="text-xs font-semibold text-slate-400 hidden sm:inline">
            Player {currentIndex + 1} / {pool.length}
          </span>
        </div>

        {/* Center Controls */}
        <div className="flex items-center gap-1.5">
          <div className="flex items-center bg-slate-900 border border-slate-800 rounded-lg p-0.5">
            {([1, 2, 5, 'instant'] as SpeedMode[]).map((s) => (
              <button
                key={String(s)}
                onClick={() => setSpeed(s)}
                className={`px-2 py-1 rounded-md text-xs font-bold transition cursor-pointer ${
                  speed === s
                    ? 'bg-amber-500 text-slate-950'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {s === 'instant' ? (
                  <span className="flex items-center gap-0.5">
                    <Zap className="w-3 h-3" /> Instant
                  </span>
                ) : (
                  `${s}x`
                )}
              </button>
            ))}
          </div>

          <button
            onClick={() => setIsPaused((p) => !p)}
            className="px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 hover:border-slate-700 text-xs font-bold flex items-center gap-1 text-slate-200 cursor-pointer"
          >
            {isPaused ? <Play className="w-3.5 h-3.5 text-emerald-400" /> : <Pause className="w-3.5 h-3.5 text-amber-400" />}
            <span className="hidden md:inline">{isPaused ? 'Resume' : 'Pause'}</span>
          </button>

          <button
            onClick={handleSkipPlayer}
            className="px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 hover:border-slate-700 text-xs font-bold flex items-center gap-1 text-slate-200 cursor-pointer"
          >
            <SkipForward className="w-3.5 h-3.5" />
            <span className="hidden md:inline">Skip</span>
          </button>

          <button
            onClick={handleFastForwardSet}
            className="px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 hover:border-slate-700 text-xs font-bold flex items-center gap-1 text-slate-200 cursor-pointer"
          >
            <FastForward className="w-3.5 h-3.5" />
            <span className="hidden md:inline">Skip Set</span>
          </button>

          {humans.length > 0 && (
            <button
              onClick={handleSkipUntilInterest}
              className="px-2.5 py-1.5 rounded-lg bg-indigo-500/20 border border-indigo-500/40 text-indigo-200 hover:bg-indigo-500/30 text-xs font-bold cursor-pointer hidden sm:inline-flex"
            >
              Skip to Interest
            </button>
          )}
        </div>

        {/* Right Controls */}
        <div className="flex items-center gap-2">
          <div className="hidden md:flex items-center gap-1.5 bg-slate-900 border border-slate-800 rounded-lg px-2 py-1">
            <button onClick={() => setMuted((m) => !m)} className="text-slate-300 hover:text-white cursor-pointer">
              {muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.1}
              value={volume}
              onChange={(e) => setVolume(Number(e.target.value))}
              className="w-14 custom-slider"
            />
          </div>

          <button
            onClick={saveState}
            className="p-1.5 rounded-lg bg-slate-900 border border-slate-800 hover:border-slate-700 text-slate-300 cursor-pointer"
            title="Save Auction"
          >
            <Save className="w-4 h-4" />
          </button>

          <button
            onClick={() => setShowDebug((d) => !d)}
            className="px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 hover:border-amber-500/50 text-amber-400 text-xs font-bold flex items-center gap-1 cursor-pointer"
          >
            <Bug className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Debug</span>
          </button>

          <button
            onClick={() => setScreen('report')}
            className="px-2.5 py-1.5 rounded-lg bg-rose-500/15 border border-rose-500/40 text-rose-300 hover:bg-rose-500/25 text-xs font-bold flex items-center gap-1 cursor-pointer"
          >
            <Flag className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">End</span>
          </button>
        </div>
      </header>

      {/* MAIN WORKSPACE (responsive 1-col on mobile, 12-col locked 100vh on desktop) */}
      <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 gap-3 md:gap-4 p-3 md:p-4 lg:overflow-hidden min-h-0">
        {/* LEFT SIDEBAR: 10 Franchises */}
        <aside className="lg:col-span-3 grid grid-cols-2 lg:flex lg:flex-col gap-1.5 lg:overflow-y-auto lg:pr-1 min-h-0 order-2 lg:order-1">
          {teams.map((t) => {
            const pct = Math.min(100, (t.remaining_purse_cr / 50) * 100);
            const isHuman = humanCodes.has(t.code);
            const isLeading = currentBidder === t.code;
            return (
              <div
                key={t.code}
                onClick={() => setInspectTeamCode(t.code)}
                title="Click to view current squad"
                className={`relative rounded-xl px-3 py-2 bg-slate-900/80 backdrop-blur-md border transition-all cursor-pointer hover:border-slate-600 ${
                  isLeading ? 'shadow-lg' : 'border-slate-800/80'
                }`}
                style={
                  isLeading
                    ? { borderColor: t.color, boxShadow: `0 0 18px ${t.color}40` }
                    : undefined
                }
              >
                <div
                  className="absolute left-0 top-1.5 bottom-1.5 w-1 rounded-r-full"
                  style={{ backgroundColor: t.color }}
                />
                <div className="flex items-center justify-between pl-1.5">
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-black text-white">{t.code}</span>
                    {isHuman && (
                      <span className="text-[10px] font-bold px-1.5 py-0.2 rounded bg-sky-500/20 text-sky-300 border border-sky-500/30">
                        YOU
                      </span>
                    )}
                    {isLeading && (
                      <span className="flex items-center gap-1 text-[10px] font-bold text-emerald-400">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-ping" />
                        LEADING
                      </span>
                    )}
                  </div>
                  <div className="text-xs font-extrabold text-amber-400">
                    ₹<NumberFlow value={t.remaining_purse_cr} format={{ minimumFractionDigits: 2, maximumFractionDigits: 2 }} />Cr
                  </div>
                </div>

                <div className="w-full h-1 bg-slate-800 rounded-full overflow-hidden mt-1.5 ml-1">
                  <div
                    className="h-full transition-all duration-300 rounded-full"
                    style={{ width: `${pct}%`, backgroundColor: t.color }}
                  />
                </div>

                <div className="flex justify-between text-[10px] text-slate-400 mt-1 pl-1.5">
                  <span>Squad {t.squad.length}/25</span>
                  <span>OS {t.overseas_count}/8</span>
                </div>
              </div>
            );
          })}
        </aside>

        {/* CENTER STAGE: Hero Card + Podium + Human Dock */}
        <main className="lg:col-span-6 flex flex-col justify-between gap-3 min-h-0 order-1 lg:order-2">
          {currentPlayer && (
            <AnimatePresence mode="wait">
              <motion.div
                key={currentPlayer.sr_no}
                initial={shouldReduceMotion ? false : { opacity: 0, scale: 0.96, y: 12 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={shouldReduceMotion ? undefined : { opacity: 0, scale: 0.96, y: -12 }}
                transition={{ duration: 0.25 }}
                className="relative flex-1 rounded-3xl bg-slate-900/80 backdrop-blur-xl border border-slate-700/60 p-5 flex flex-col justify-between overflow-hidden shadow-2xl"
                style={
                  leadingTeam
                    ? { boxShadow: `0 0 40px ${leadingTeam.color}25` }
                    : undefined
                }
              >
                {/* Top: Player Header */}
                <div className="flex items-start justify-between gap-4">
                  <div className="flex items-center gap-4">
                    <div className="w-16 h-16 rounded-2xl bg-slate-800/90 border border-slate-700 flex items-center justify-center shrink-0">
                      <User className="w-8 h-8 text-slate-400" />
                    </div>
                    <div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider">
                        <span className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-300">
                          SET {currentPlayer.set}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-300">
                          {currentPlayer.status}
                        </span>
                        {currentPlayer.overseas && (
                          <span className="px-2 py-0.5 rounded bg-purple-500/20 text-purple-300">
                            OVERSEAS
                          </span>
                        )}
                        <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300">
                          T20 RTG {playerQuality}
                        </span>
                      </div>
                      <h1 className="font-display text-4xl md:text-5xl font-bold uppercase text-white leading-none mt-1.5">
                        {currentPlayer.name}
                      </h1>
                      <p className="text-xs text-slate-400 mt-1">
                        {currentPlayer.role} • {currentPlayer.nationality}
                        {currentPlayer.age ? ` • Age ${currentPlayer.age}` : ''}
                        {currentPlayer.previous_team ? ` • Prev: ${currentPlayer.previous_team}` : ''}
                      </p>
                    </div>
                  </div>

                  {humans.length > 0 && (
                    <button
                      onClick={() => {
                        setHumans((prev) =>
                          prev.map((h, i) =>
                            i === 0
                              ? {
                                  ...h,
                                  watchlist: h.watchlist.includes(currentPlayer.name)
                                    ? h.watchlist.filter((n) => n !== currentPlayer.name)
                                    : [...h.watchlist, currentPlayer.name],
                                }
                              : h
                          )
                        );
                      }}
                      className="p-2.5 rounded-xl bg-slate-800/80 hover:bg-slate-700 text-amber-400 border border-slate-700/50 cursor-pointer"
                      title="Toggle Watchlist"
                    >
                      <Star
                        className={`w-5 h-5 ${
                          humans[0].watchlist.includes(currentPlayer.name) ? 'fill-amber-400' : ''
                        }`}
                      />
                    </button>
                  )}
                </div>

                {/* Middle: Stats Pills & Dossier */}
                <div className="grid grid-cols-3 gap-3 my-2">
                  <div className="p-2.5 rounded-2xl bg-slate-950/70 border border-slate-800/80">
                    <div className="text-[10px] text-slate-400 uppercase font-semibold">Base Price</div>
                    <div className="text-base font-black text-white mt-0.5">
                      ₹{currentPlayer.base_price_cr.toFixed(2)} Cr
                    </div>
                  </div>
                  <div className="p-2.5 rounded-2xl bg-slate-950/70 border border-slate-800/80">
                    <div className="text-[10px] text-slate-400 uppercase font-semibold">Batting</div>
                    <div className="text-xs font-bold text-slate-200 mt-1">
                      {currentPlayer.batting_style || 'N/A'}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-2xl bg-slate-950/70 border border-slate-800/80">
                    <div className="text-[10px] text-slate-400 uppercase font-semibold">Bowling</div>
                    <div className="text-xs font-bold text-slate-200 mt-1">
                      {currentPlayer.bowling_subtype || 'N/A'}
                    </div>
                  </div>
                </div>

                {dossiers[currentPlayer.name] && (
                  <div className="mb-2 p-2.5 rounded-xl bg-slate-950/60 border border-slate-800/70 text-[11px] space-y-1.5">
                    <div className="grid grid-cols-3 gap-2">
                      <div>
                        <div className="flex justify-between text-slate-400">
                          <span>Form</span>
                          <span className="text-emerald-400 font-bold">{dossiers[currentPlayer.name].form_score}</span>
                        </div>
                        <div className="h-1 bg-slate-800 rounded-full mt-0.5">
                          <div className="h-full bg-emerald-400 rounded-full" style={{ width: `${dossiers[currentPlayer.name].form_score}%` }} />
                        </div>
                      </div>
                      <div>
                        <div className="flex justify-between text-slate-400">
                          <span>Ability</span>
                          <span className="text-sky-400 font-bold">{dossiers[currentPlayer.name].ability_score}</span>
                        </div>
                        <div className="h-1 bg-slate-800 rounded-full mt-0.5">
                          <div className="h-full bg-sky-400 rounded-full" style={{ width: `${dossiers[currentPlayer.name].ability_score}%` }} />
                        </div>
                      </div>
                      <div>
                        <div className="flex justify-between text-slate-400">
                          <span>Upside</span>
                          <span className="text-amber-400 font-bold">{dossiers[currentPlayer.name].upside_score}</span>
                        </div>
                        <div className="h-1 bg-slate-800 rounded-full mt-0.5">
                          <div className="h-full bg-amber-400 rounded-full" style={{ width: `${dossiers[currentPlayer.name].upside_score}%` }} />
                        </div>
                      </div>
                    </div>
                    <p className="text-slate-400 line-clamp-2">{dossiers[currentPlayer.name].scouting_note}</p>
                  </div>
                )}

                {/* Broadcast Price Podium */}
                <div
                  className="p-4 rounded-2xl bg-slate-950/90 border-2 transition-colors"
                  style={{ borderColor: leadingTeam ? leadingTeam.color : '#1e293b' }}
                >
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-[11px] uppercase font-bold tracking-wider text-slate-400">
                        {currentBidder ? 'Current Highest Bid' : 'Opening Bid'}
                      </div>
                      <div className="font-display text-5xl font-bold text-amber-400 leading-none mt-1 flex items-baseline gap-1">
                        <span>₹</span>
                        <NumberFlow
                          value={currentBidCr}
                          format={{ minimumFractionDigits: 2, maximumFractionDigits: 2 }}
                        />
                        <span className="text-2xl text-amber-300/80">CR</span>
                      </div>
                    </div>

                    <div className="text-right">
                      {leadingTeam ? (
                        <motion.div
                          key={leadingTeam.code + currentBidCr}
                          initial={shouldReduceMotion ? false : { scale: 1.12 }}
                          animate={{ scale: 1 }}
                          className="inline-block px-4 py-1.5 rounded-xl font-black text-white text-lg shadow-lg"
                          style={{ backgroundColor: leadingTeam.color }}
                        >
                          {leadingTeam.code}
                        </motion.div>
                      ) : (
                        <span className="text-xs font-semibold text-slate-500">Awaiting opening bid</span>
                      )}
                      <div className="text-xs font-bold text-slate-300 mt-1.5">
                        {countdown >= 4 ? 'Bidding Open' : countdown >= 2 ? 'Going Once...' : 'Going Twice...'}
                      </div>
                    </div>
                  </div>

                  {/* Countdown Bar */}
                  <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden mt-3">
                    <div
                      className="h-full bg-amber-400 transition-all duration-300"
                      style={{ width: `${(countdown / 6) * 100}%` }}
                    />
                  </div>

                  {/* Redesigned Human Bid Controls inside Podium */}
                  {humans.length > 0 && (
                    <div className="mt-4 pt-3 border-t border-slate-800/80 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {humans.map((h, i) => {
                        const t = teams.find((x) => x.code === h.teamCode)!;
                        const nextBid =
                          currentBidder === null ? currentPlayer.base_price_cr : getNextBidCr(currentBidCr, rules);
                        const afford = canTeamAffordBid(t, currentPlayer, nextBid, rules);
                        const disabled = status !== 'bidding' || currentBidder === h.teamCode || !afford.ok;
                        return (
                          <button
                            key={h.teamCode}
                            disabled={disabled}
                            onClick={() => placeBid(h.teamCode, true, 'Human bid')}
                            className="px-4 py-3 rounded-xl font-black text-sm text-white flex items-center justify-between gap-2 transition hover:brightness-110 active:scale-[0.98] disabled:opacity-35 cursor-pointer shadow-lg"
                            style={{
                              backgroundColor: t.color,
                              boxShadow: disabled ? undefined : `0 6px 20px ${t.color}55`,
                            }}
                          >
                            <span className="flex items-center gap-2">
                              <span className="px-1.5 py-0.5 rounded bg-black/30 text-[11px] font-bold">
                                {i + 1}
                              </span>
                              <span>BID {h.teamCode}</span>
                            </span>
                            <span className="text-base font-black">₹{nextBid.toFixed(2)} Cr</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* SOLD / UNSOLD Overlay */}
                {status !== 'bidding' && (
                  <motion.div
                    initial={shouldReduceMotion ? false : { scale: 1.4, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    className="absolute inset-0 bg-slate-950/85 backdrop-blur-md flex flex-col items-center justify-center z-20 p-6 text-center"
                  >
                    <Gavel className={`w-12 h-12 mb-3 ${status === 'sold' ? 'text-emerald-400' : 'text-rose-400'}`} />
                    <div
                      className={`font-display text-6xl font-black uppercase tracking-widest px-6 py-2 rounded-2xl border-4 -rotate-3 ${
                        status === 'sold'
                          ? 'border-emerald-400 text-emerald-300 bg-emerald-500/15'
                          : 'border-rose-500 text-rose-400 bg-rose-500/15'
                      }`}
                    >
                      {status === 'sold' ? 'SOLD' : 'UNSOLD'}
                    </div>
                    {status === 'sold' && (
                      <p className="text-lg font-bold text-white mt-4">
                        {currentBidder} • ₹{currentBidCr.toFixed(2)} Cr
                      </p>
                    )}
                  </motion.div>
                )}
              </motion.div>
            </AnimatePresence>
          )}
        </main>

        {/* RIGHT PANEL: Live Log / Upcoming / Watchlist */}
        <aside className="lg:col-span-3 flex flex-col gap-2 lg:overflow-hidden min-h-0 order-3">
          <div className="flex bg-slate-900 border border-slate-800 rounded-xl p-1 shrink-0">
            {(['log', 'upcoming', 'watchlist'] as const).map((tab) => (
              <button
                key={tab}
                onClick={() => setRightTab(tab)}
                className={`flex-1 py-1.5 rounded-lg text-xs font-bold capitalize transition cursor-pointer ${
                  rightTab === tab ? 'bg-slate-800 text-amber-400' : 'text-slate-400 hover:text-white'
                }`}
              >
                {tab === 'log' ? 'Live Log' : tab === 'upcoming' ? 'In Set' : 'Watchlist'}
              </button>
            ))}
          </div>

          <div className="flex-1 bg-slate-900/80 border border-slate-800 rounded-2xl p-3 overflow-y-auto space-y-2 min-h-0">
            {rightTab === 'log' && (
              <>
                {bidLog.length === 0 ? (
                  <p className="text-xs text-slate-500 text-center py-8">Awaiting bids...</p>
                ) : (
                  bidLog.map((b) => (
                    <div
                      key={b.id}
                      className="p-2.5 rounded-xl bg-slate-950/70 border border-slate-800/80 flex items-center justify-between text-xs"
                    >
                      <div className="min-w-0 pr-2">
                        <span className="font-bold text-white">{b.teamCode}</span>
                        {b.isHuman && (
                          <span className="ml-1.5 text-[10px] px-1 py-0.5 rounded bg-sky-500/20 text-sky-300">
                            YOU
                          </span>
                        )}
                        {b.reason && <div className="text-[10px] text-slate-400 truncate mt-0.5">{b.reason}</div>}
                      </div>
                      <span className="font-black text-amber-400 shrink-0">₹{b.amountCr.toFixed(2)}Cr</span>
                    </div>
                  ))
                )}
              </>
            )}

            {rightTab === 'upcoming' && (
              <>
                {upcomingInSet.length === 0 ? (
                  <p className="text-xs text-slate-500 text-center py-8">Last player in set</p>
                ) : (
                  upcomingInSet.map((p) => (
                    <div
                      key={p.sr_no}
                      className="p-2.5 rounded-xl bg-slate-950/70 border border-slate-800/80 flex items-center justify-between text-xs"
                    >
                      <div className="truncate pr-2">
                        <div className="font-bold text-slate-200 truncate">{p.name}</div>
                        <div className="text-[10px] text-slate-400">{p.role}</div>
                      </div>
                      <span className="font-bold text-amber-400 shrink-0">₹{p.base_price_cr.toFixed(2)}Cr</span>
                    </div>
                  ))
                )}
              </>
            )}

            {rightTab === 'watchlist' && (
              <>
                {humans.length === 0 || humans[0].watchlist.length === 0 ? (
                  <p className="text-xs text-slate-500 text-center py-8">No players in watchlist</p>
                ) : (
                  humans[0].watchlist.map((name) => (
                    <div
                      key={name}
                      className="p-2.5 rounded-xl bg-slate-950/70 border border-slate-800/80 text-xs font-bold text-amber-300"
                    >
                      ★ {name}
                    </div>
                  ))
                )}
              </>
            )}
          </div>

          {/* Mini Recent Results Ticker */}
          {ticker.length > 0 && (
            <div className="shrink-0 p-2.5 rounded-xl bg-slate-950/90 border border-slate-800 text-[11px] space-y-1 max-h-24 overflow-y-auto">
              <div className="text-[10px] font-bold uppercase text-slate-500">Recent Results</div>
              {ticker.slice(0, 4).map((item) => (
                <div key={item.id} className="flex justify-between text-slate-300">
                  <span className="truncate pr-2">{item.playerName}</span>
                  {item.teamCode ? (
                    <span className="text-emerald-400 font-bold shrink-0">
                      {item.teamCode} ₹{item.priceCr.toFixed(2)}Cr
                    </span>
                  ) : (
                    <span className="text-rose-400 shrink-0">UNSOLD</span>
                  )}
                </div>
              ))}
            </div>
          )}
        </aside>
      </div>

      {showDebug && (
        <DebugPanel
          teams={teams}
          rules={rules}
          decisions={lastDecisions}
          onClose={() => setShowDebug(false)}
        />
      )}

      {inspectTeamCode && (
        <TeamSquadModal
          team={teams.find((t) => t.code === inspectTeamCode)!}
          onClose={() => setInspectTeamCode(null)}
        />
      )}
    </div>
  );
}

export default App;
