import teamsJson from '../../data/teams.json';
import poolJson from '../../data/auction_pool.json';
import rulesJson from '../../data/rules.json';
import teamNeedsJson from '../../data/team_needs.json';
import dossiersJson from '../../data/player_dossiers.json';
import anchorsJson from '../../data/price_anchors.json';
import type { PoolPlayer, RulesConfig, TeamState } from '../types';

export const TEAM_COLORS: Record<string, { primary: string; secondary: string }> = {
  CSK:  { primary: '#F9CD05', secondary: '#0081E9' },
  DC:   { primary: '#0078BC', secondary: '#EF1B23' },
  GT:   { primary: '#1B2133', secondary: '#B09F63' },
  KKR:  { primary: '#3A225D', secondary: '#B3A123' },
  LSG:  { primary: '#0057E2', secondary: '#A72056' },
  MI:   { primary: '#004BA0', secondary: '#D1AB3E' },
  PBKS: { primary: '#ED1B24', secondary: '#A7A9AC' },
  RR:   { primary: '#EA1A85', secondary: '#254AA5' },
  RCB:  { primary: '#EC1C24', secondary: '#2B2A29' },
  SRH:  { primary: '#FF822A', secondary: '#000000' },
};

export function loadInitialTeams(): TeamState[] {
  return Object.values(teamsJson).map((t: any) => ({
    code: t.code,
    name: t.name,
    color: TEAM_COLORS[t.code]?.primary || '#3b82f6',
    secondaryColor: TEAM_COLORS[t.code]?.secondary || '#1e293b',
    remaining_purse_cr: t.remaining_purse_cr,
    initial_purse_cr: t.remaining_purse_cr,
    retained_count: t.retained_count,
    overseas_count: t.overseas_count,
    available_slots: t.available_slots,
    available_overseas_slots: t.available_overseas_slots,
    squad: t.squad.map((p: any) => ({ ...p })),
  }));
}

export function loadInitialPool(): PoolPlayer[] {
  return (poolJson as any[]).map((p) => {
    const role = p.role || (String(p.set || '').includes('WK') ? 'WICKETKEEPER' : 'BATTER');
    if (!role) throw new Error(`Player ${p.name} has empty role`);
    return {
      ...p,
      role,
      isSold: false,
      isUnsold: false,
    };
  });
}

export function loadRules(): RulesConfig {
  return rulesJson as RulesConfig;
}

export function loadTeamNeeds(): Record<string, any> {
  return teamNeedsJson as Record<string, any>;
}

export function loadPlayerDossiers(): Record<string, any> {
  return dossiersJson as Record<string, any>;
}

export function loadPriceAnchors(): Record<string, any> {
  return anchorsJson as Record<string, any>;
}
