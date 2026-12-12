// scripts/calibrate.ts
import fs from "node:fs";

// src/engine/rulesEngine.ts
function getNextBidCr(currentBidCr, rules2) {
  const currentLakhs = Math.round(currentBidCr * 100);
  let incLakhs = 25;
  for (const tier of rules2.bid_increments_lakhs) {
    const inMin = currentLakhs >= tier.min_lakhs;
    const inMax = tier.max_lakhs === null || currentLakhs < tier.max_lakhs;
    if (inMin && inMax) {
      incLakhs = tier.increment_lakhs;
      break;
    }
  }
  return Number(((currentLakhs + incLakhs) / 100).toFixed(2));
}
function getMinReserveCr(team, rules2, minBasePriceCr = 0.3) {
  const currentSize = team.squad.length;
  const minNeeded = Math.max(0, rules2.squad_min - currentSize);
  const slotsAfterThis = Math.max(0, minNeeded - 1);
  return Number((slotsAfterThis * minBasePriceCr).toFixed(2));
}
function canTeamAffordBid(team, player, bidCr, rules2) {
  if (team.squad.length >= rules2.squad_max) {
    return { ok: false, reason: `Squad full (${rules2.squad_max}/${rules2.squad_max})` };
  }
  if (player.overseas && team.overseas_count >= rules2.overseas_max) {
    return { ok: false, reason: `Overseas limit reached (${rules2.overseas_max}/${rules2.overseas_max})` };
  }
  const reserve = getMinReserveCr(team, rules2);
  if (team.remaining_purse_cr - bidCr < reserve) {
    return {
      ok: false,
      reason: `Purse reserve needed (\u20B9${reserve.toFixed(2)} Cr for min squad ${rules2.squad_min})`
    };
  }
  if (bidCr > team.remaining_purse_cr) {
    return { ok: false, reason: "Insufficient purse" };
  }
  return { ok: true };
}

// src/engine/squadAudit.ts
var ALL_GRANULAR_ROLES = [
  "opener",
  "top_order",
  "middle_order",
  "finisher",
  "wicketkeeper",
  "spin_allrounder",
  "pace_allrounder",
  "pace_bowler",
  "death_bowler",
  "powerplay_bowler",
  "off_spin",
  "wrist_spin",
  "left_arm_spin"
];
var IDEAL_SQUAD_TEMPLATE = {
  opener: 3,
  top_order: 2,
  middle_order: 3,
  finisher: 2,
  wicketkeeper: 2,
  spin_allrounder: 2,
  pace_allrounder: 2,
  pace_bowler: 3,
  death_bowler: 2,
  powerplay_bowler: 2,
  off_spin: 1,
  wrist_spin: 1,
  left_arm_spin: 1
};
function classifyPlayerRoles(player) {
  const role = (player.role || "").toUpperCase();
  const bowl = (player.bowling_style || "").toUpperCase();
  const subtype = (player.bowling_subtype || "").toLowerCase();
  const set = (player.set || "").toUpperCase();
  const roles = [];
  if (role.includes("WICKETKEEPER") || set.includes("WK")) {
    roles.push("wicketkeeper");
    roles.push("middle_order");
  } else if (role.includes("ALL-ROUNDER") || role.includes("ALLROUNDER") || set.includes("AL")) {
    if (subtype === "pace" || bowl.includes("FAST") || bowl.includes("MEDIUM")) {
      roles.push("pace_allrounder");
      roles.push("finisher");
    } else {
      roles.push("spin_allrounder");
      roles.push("middle_order");
    }
  } else if (role.includes("BOWLER") || set.includes("FA") || set.includes("SP")) {
    if (subtype === "pace" || bowl.includes("FAST") || bowl.includes("MEDIUM") || set.includes("FA")) {
      roles.push("pace_bowler");
      if (bowl.includes("FAST")) roles.push("death_bowler");
      else roles.push("powerplay_bowler");
    } else if (subtype === "off-spin" || bowl.includes("OFF SPIN")) {
      roles.push("off_spin");
    } else if (subtype === "wrist-spin" || bowl.includes("LEG SPIN") || bowl.includes("WRIST")) {
      roles.push("wrist_spin");
    } else if (subtype === "left-arm spin" || bowl.includes("SLOW ORTHODOX")) {
      roles.push("left_arm_spin");
    } else {
      roles.push("pace_bowler");
    }
  } else if (role.includes("BATTER") || set.includes("BA")) {
    roles.push("opener");
    roles.push("top_order");
  }
  return roles;
}
function auditTeamSquad(team, rules2) {
  const roleCounts = Object.fromEntries(ALL_GRANULAR_ROLES.map((r) => [r, 0]));
  let lhbCount = 0;
  let rhbCount = 0;
  let unknownRoleCount = 0;
  for (const p of team.squad) {
    if (p.batting_style === "LHB") lhbCount++;
    else if (p.batting_style === "RHB") rhbCount++;
    const classified = classifyPlayerRoles(p);
    if (classified.length === 0) {
      unknownRoleCount++;
    } else {
      for (const r of classified) {
        roleCounts[r]++;
      }
    }
  }
  if (unknownRoleCount > 0) {
    const coverageRatio = Math.min(0.85, unknownRoleCount / rules2.squad_min);
    for (const r of ALL_GRANULAR_ROLES) {
      roleCounts[r] += Math.round(IDEAL_SQUAD_TEMPLATE[r] * coverageRatio * 10) / 10;
    }
  }
  const needScores = {};
  let xiHoles = 0;
  for (const r of ALL_GRANULAR_ROLES) {
    const target = IDEAL_SQUAD_TEMPLATE[r];
    const have = roleCounts[r];
    const deficit = Math.max(0, target - have);
    const need = Math.min(1, deficit / target);
    needScores[r] = Number(need.toFixed(3));
    if (have < 1) xiHoles++;
  }
  const slotsLeft = Math.max(0, rules2.squad_max - team.squad.length);
  const minSlotsNeeded = Math.max(0, rules2.squad_min - team.squad.length);
  const overseasSlotsLeft = Math.max(0, rules2.overseas_max - team.overseas_count);
  const reserveRequiredCr = getMinReserveCr(team, rules2);
  const usablePurseCr = Math.max(0, Number((team.remaining_purse_cr - reserveRequiredCr).toFixed(2)));
  return {
    roleCounts,
    needScores,
    slotsLeft,
    minSlotsNeeded,
    overseasSlotsLeft,
    indianCoreCount: team.squad.filter((p) => !p.overseas).length,
    avgAge: 26.5,
    // baseline when retained ages are unavailable
    lhbCount,
    rhbCount,
    usablePurseCr,
    reserveRequiredCr,
    xiHoles
  };
}
function getPlayerNeedScore(player, audit) {
  const roles = classifyPlayerRoles(player);
  if (roles.length === 0) return 0.3;
  const maxNeed = Math.max(...roles.map((r) => audit.needScores[r] ?? 0));
  return maxNeed;
}

// src/engine/poolAnalysis.ts
function analyzeRemainingPool(remainingPool) {
  const roleCounts = Object.fromEntries(ALL_GRANULAR_ROLES.map((r) => [r, 0]));
  for (const p of remainingPool) {
    if (p.isSold || p.isUnsold) continue;
    const roles = classifyPlayerRoles(p);
    for (const r of roles) {
      roleCounts[r]++;
    }
  }
  const scarcityIndex = {};
  for (const r of ALL_GRANULAR_ROLES) {
    const count = roleCounts[r];
    if (count === 0) {
      scarcityIndex[r] = 1;
    } else {
      scarcityIndex[r] = Number(Math.min(1, Math.max(0.1, 4 / (count + 3))).toFixed(3));
    }
  }
  return { roleCounts, scarcityIndex };
}
function getPlayerScarcity(player, scarcity) {
  const roles = classifyPlayerRoles(player);
  if (roles.length === 0) return 0.3;
  return Math.max(...roles.map((r) => scarcity.scarcityIndex[r] ?? 0.3));
}

// data/player_dossiers.json
var player_dossiers_default = {
  "Bevon Jacobs": {
    metadata: {
      sr_no: 1,
      name: "Bevon Jacobs",
      set: "BA1",
      base_price_cr: 2,
      nationality: "New Zealand",
      capped: true,
      age: 24,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Medium Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 88,
    ability_score: 84,
    upside_score: 76,
    risk_score: 25,
    scouting_note: "Bevon Jacobs (New Zealand, Capped, Set BA1) enters at Rs 2.00 Cr base price. Rated on BATTER profile, age 24, and domestic track record."
  },
  "Daryl Mitchell": {
    metadata: {
      sr_no: 2,
      name: "Daryl Mitchell",
      set: "BA1",
      base_price_cr: 2,
      nationality: "New Zealand",
      capped: true,
      age: 35,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Medium Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 81,
    ability_score: 84,
    upside_score: 42,
    risk_score: 45,
    scouting_note: "Daryl Mitchell (New Zealand, Capped, Set BA1) enters at Rs 2.00 Cr base price. Rated on BATTER profile, age 35, and domestic track record."
  },
  "Jake Fraser-McGurk": {
    metadata: {
      sr_no: 3,
      name: "Jake Fraser-McGurk",
      set: "BA1",
      base_price_cr: 2,
      nationality: "Australia",
      capped: true,
      age: 24,
      batting_style: "RHB",
      bowling_style: null,
      bowling_subtype: null,
      previous_team: null
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 88,
    ability_score: 84,
    upside_score: 76,
    risk_score: 25,
    scouting_note: "Jake Fraser-McGurk (Australia, Capped, Set BA1) enters at Rs 2.00 Cr base price. Rated on BATTER profile, age 24, and domestic track record."
  },
  "Karun Nair": {
    metadata: {
      sr_no: 4,
      name: "Karun Nair",
      set: "BA1",
      base_price_cr: 0.75,
      nationality: "India",
      capped: true,
      age: 35,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Off Spin",
      bowling_subtype: "off-spin",
      previous_team: "DC"
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 73,
    ability_score: 76,
    upside_score: 42,
    risk_score: 45,
    scouting_note: "Karun Nair (India, Capped, Set BA1) enters at Rs 0.75 Cr base price. Rated on BATTER profile, age 35, and DC track record."
  },
  "Pathum Nissanka": {
    metadata: {
      sr_no: 5,
      name: "Pathum Nissanka",
      set: "BA1",
      base_price_cr: 0.75,
      nationality: "Sri Lanka",
      capped: true,
      age: 28,
      batting_style: "RHB",
      bowling_style: null,
      bowling_subtype: null,
      previous_team: "DC"
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 76,
    ability_score: 76,
    upside_score: 62,
    risk_score: 25,
    scouting_note: "Pathum Nissanka (Sri Lanka, Capped, Set BA1) enters at Rs 0.75 Cr base price. Rated on BATTER profile, age 28, and DC track record."
  },
  "Shimron Hetmyer": {
    metadata: {
      sr_no: 6,
      name: "Shimron Hetmyer",
      set: "BA1",
      base_price_cr: 2,
      nationality: "West Indies",
      capped: true,
      age: 30,
      batting_style: "LHB",
      bowling_style: null,
      bowling_subtype: null,
      previous_team: "RR"
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 87,
    ability_score: 87,
    upside_score: 42,
    risk_score: 25,
    scouting_note: "Shimron Hetmyer (West Indies, Capped, Set BA1) enters at Rs 2.00 Cr base price. Rated on BATTER profile, age 30, and RR track record."
  },
  "Sineth Jayawardena": {
    metadata: {
      sr_no: 7,
      name: "Sineth Jayawardena",
      set: "BA1",
      base_price_cr: 0.75,
      nationality: "Sri Lanka",
      capped: true,
      age: 22,
      batting_style: "LHB",
      bowling_style: "RIGHT ARM Off Spin",
      bowling_subtype: "off-spin",
      previous_team: null
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 77,
    ability_score: 73,
    upside_score: 85,
    risk_score: 35,
    scouting_note: "Sineth Jayawardena (Sri Lanka, Capped, Set BA1) enters at Rs 0.75 Cr base price. Rated on BATTER profile, age 22, and domestic track record."
  },
  "Ben Stokes": {
    metadata: {
      sr_no: 8,
      name: "Ben Stokes",
      set: "AL1",
      base_price_cr: 2,
      nationality: "England",
      capped: true,
      age: 35,
      batting_style: "LHB",
      bowling_style: "RIGHT ARM Medium Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "pace_allrounder",
      "finisher",
      "no_5"
    ],
    form_score: 81,
    ability_score: 84,
    upside_score: 42,
    risk_score: 45,
    scouting_note: "Ben Stokes (England, Capped, Set AL1) enters at Rs 2.00 Cr base price. Rated on ALL-ROUNDER profile, age 35, and domestic track record."
  },
  "Deepak Hooda": {
    metadata: {
      sr_no: 9,
      name: "Deepak Hooda",
      set: "AL1",
      base_price_cr: 0.75,
      nationality: "India",
      capped: true,
      age: 31,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Off Spin",
      bowling_subtype: "off-spin",
      previous_team: null
    },
    role_slots: [
      "spin_allrounder",
      "no_5",
      "primary_spinner"
    ],
    form_score: 73,
    ability_score: 73,
    upside_score: 42,
    risk_score: 35,
    scouting_note: "Deepak Hooda (India, Capped, Set AL1) enters at Rs 0.75 Cr base price. Rated on ALL-ROUNDER profile, age 31, and domestic track record."
  },
  "Dian Forrester": {
    metadata: {
      sr_no: 10,
      name: "Dian Forrester",
      set: "AL1",
      base_price_cr: 0.75,
      nationality: "South Africa",
      capped: true,
      age: 26,
      batting_style: "LHB",
      bowling_style: "RIGHT ARM Medium Fast",
      bowling_subtype: "pace",
      previous_team: "CSK"
    },
    role_slots: [
      "pace_allrounder",
      "finisher",
      "no_5"
    ],
    form_score: 76,
    ability_score: 76,
    upside_score: 62,
    risk_score: 25,
    scouting_note: "Dian Forrester (South Africa, Capped, Set AL1) enters at Rs 0.75 Cr base price. Rated on ALL-ROUNDER profile, age 26, and CSK track record."
  },
  "Duan Jansen": {
    metadata: {
      sr_no: 11,
      name: "Duan Jansen",
      set: "AL1",
      base_price_cr: 1,
      nationality: "South Africa",
      capped: true,
      age: 26,
      batting_style: "RHB",
      bowling_style: "LEFT ARM Fast Medium",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "pace_allrounder",
      "finisher",
      "no_5"
    ],
    form_score: 76,
    ability_score: 76,
    upside_score: 62,
    risk_score: 25,
    scouting_note: "Duan Jansen (South Africa, Capped, Set AL1) enters at Rs 1.00 Cr base price. Rated on ALL-ROUNDER profile, age 26, and domestic track record."
  },
  "Nathan Smith": {
    metadata: {
      sr_no: 12,
      name: "Nathan Smith",
      set: "AL1",
      base_price_cr: 1,
      nationality: "New Zealand",
      capped: true,
      age: 28,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast Medium",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "pace_allrounder",
      "finisher",
      "no_5"
    ],
    form_score: 76,
    ability_score: 76,
    upside_score: 62,
    risk_score: 25,
    scouting_note: "Nathan Smith (New Zealand, Capped, Set AL1) enters at Rs 1.00 Cr base price. Rated on ALL-ROUNDER profile, age 28, and domestic track record."
  },
  "Rachin Ravindra": {
    metadata: {
      sr_no: 13,
      name: "Rachin Ravindra",
      set: "AL1",
      base_price_cr: 2,
      nationality: "New Zealand",
      capped: true,
      age: 27,
      batting_style: "LHB",
      bowling_style: "LEFT ARM Slow Orthodox",
      bowling_subtype: "left-arm spin",
      previous_team: "KKR"
    },
    role_slots: [
      "spin_allrounder",
      "no_5",
      "primary_spinner"
    ],
    form_score: 87,
    ability_score: 87,
    upside_score: 62,
    risk_score: 25,
    scouting_note: "Rachin Ravindra (New Zealand, Capped, Set AL1) enters at Rs 2.00 Cr base price. Rated on ALL-ROUNDER profile, age 27, and KKR track record."
  },
  "Shamar Springer": {
    metadata: {
      sr_no: 14,
      name: "Shamar Springer",
      set: "AL1",
      base_price_cr: 0.75,
      nationality: "West Indies",
      capped: true,
      age: 29,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast Medium",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "pace_allrounder",
      "finisher",
      "no_5"
    ],
    form_score: 73,
    ability_score: 73,
    upside_score: 62,
    risk_score: 25,
    scouting_note: "Shamar Springer (West Indies, Capped, Set AL1) enters at Rs 0.75 Cr base price. Rated on ALL-ROUNDER profile, age 29, and domestic track record."
  },
  "Wanindu Hasaranga": {
    metadata: {
      sr_no: 15,
      name: "Wanindu Hasaranga",
      set: "AL1",
      base_price_cr: 2,
      nationality: "Sri Lanka",
      capped: true,
      age: 29,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Leg Spin",
      bowling_subtype: "wrist-spin",
      previous_team: "LSG"
    },
    role_slots: [
      "spin_allrounder",
      "no_5",
      "primary_spinner"
    ],
    form_score: 87,
    ability_score: 87,
    upside_score: 62,
    risk_score: 25,
    scouting_note: "Wanindu Hasaranga (Sri Lanka, Capped, Set AL1) enters at Rs 2.00 Cr base price. Rated on ALL-ROUNDER profile, age 29, and LSG track record."
  },
  "Connor Esterhuizen": {
    metadata: {
      sr_no: 16,
      name: "Connor Esterhuizen",
      set: "WK1",
      base_price_cr: 0.75,
      nationality: "South Africa",
      capped: true,
      age: 25,
      batting_style: null,
      bowling_style: null,
      bowling_subtype: null,
      previous_team: "GT"
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 76,
    ability_score: 76,
    upside_score: 76,
    risk_score: 25,
    scouting_note: "Connor Esterhuizen (South Africa, Capped, Set WK1) enters at Rs 0.75 Cr base price. Rated on  profile, age 25, and GT track record."
  },
  "Kusal Mendis": {
    metadata: {
      sr_no: 17,
      name: "Kusal Mendis",
      set: "WK1",
      base_price_cr: 1,
      nationality: "Sri Lanka",
      capped: true,
      age: 32,
      batting_style: null,
      bowling_style: null,
      bowling_subtype: null,
      previous_team: null
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 76,
    ability_score: 76,
    upside_score: 42,
    risk_score: 35,
    scouting_note: "Kusal Mendis (Sri Lanka, Capped, Set WK1) enters at Rs 1.00 Cr base price. Rated on  profile, age 32, and domestic track record."
  },
  "Rahul Tripathi": {
    metadata: {
      sr_no: 18,
      name: "Rahul Tripathi",
      set: "WK1",
      base_price_cr: 0.75,
      nationality: "India",
      capped: true,
      age: 36,
      batting_style: null,
      bowling_style: null,
      bowling_subtype: null,
      previous_team: "KKR"
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 73,
    ability_score: 76,
    upside_score: 42,
    risk_score: 45,
    scouting_note: "Rahul Tripathi (India, Capped, Set WK1) enters at Rs 0.75 Cr base price. Rated on  profile, age 36, and KKR track record."
  },
  "Shai Hope": {
    metadata: {
      sr_no: 19,
      name: "Shai Hope",
      set: "WK1",
      base_price_cr: 2,
      nationality: "West Indies",
      capped: true,
      age: 33,
      batting_style: null,
      bowling_style: null,
      bowling_subtype: null,
      previous_team: null
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 81,
    ability_score: 84,
    upside_score: 42,
    risk_score: 45,
    scouting_note: "Shai Hope (West Indies, Capped, Set WK1) enters at Rs 2.00 Cr base price. Rated on  profile, age 33, and domestic track record."
  },
  "Akash Deep": {
    metadata: {
      sr_no: 20,
      name: "Akash Deep",
      set: "FA1",
      base_price_cr: 1,
      nationality: "India",
      capped: true,
      age: 30,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast",
      bowling_subtype: "pace",
      previous_team: "KKR"
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 79,
    ability_score: 79,
    upside_score: 42,
    risk_score: 25,
    scouting_note: "Akash Deep (India, Capped, Set FA1) enters at Rs 1.00 Cr base price. Rated on BOWLER profile, age 30, and KKR track record."
  },
  "Anrich Nortje": {
    metadata: {
      sr_no: 21,
      name: "Anrich Nortje",
      set: "FA1",
      base_price_cr: 2,
      nationality: "South Africa",
      capped: true,
      age: 33,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast",
      bowling_subtype: "pace",
      previous_team: "LSG"
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 84,
    ability_score: 87,
    upside_score: 42,
    risk_score: 45,
    scouting_note: "Anrich Nortje (South Africa, Capped, Set FA1) enters at Rs 2.00 Cr base price. Rated on BOWLER profile, age 33, and LSG track record."
  },
  "Avesh Khan": {
    metadata: {
      sr_no: 22,
      name: "Avesh Khan",
      set: "FA1",
      base_price_cr: 2,
      nationality: "India",
      capped: true,
      age: 30,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast",
      bowling_subtype: "pace",
      previous_team: "LSG"
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 87,
    ability_score: 87,
    upside_score: 42,
    risk_score: 25,
    scouting_note: "Avesh Khan (India, Capped, Set FA1) enters at Rs 2.00 Cr base price. Rated on BOWLER profile, age 30, and LSG track record."
  },
  "Deepak Chahar": {
    metadata: {
      sr_no: 23,
      name: "Deepak Chahar",
      set: "FA1",
      base_price_cr: 2,
      nationality: "India",
      capped: true,
      age: 34,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast",
      bowling_subtype: "pace",
      previous_team: "MI"
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 84,
    ability_score: 87,
    upside_score: 42,
    risk_score: 45,
    scouting_note: "Deepak Chahar (India, Capped, Set FA1) enters at Rs 2.00 Cr base price. Rated on BOWLER profile, age 34, and MI track record."
  },
  "Jaydev Unadkat": {
    metadata: {
      sr_no: 24,
      name: "Jaydev Unadkat",
      set: "FA1",
      base_price_cr: 1,
      nationality: "India",
      capped: true,
      age: 35,
      batting_style: "RHB",
      bowling_style: "LEFT ARM Fast Medium",
      bowling_subtype: "pace",
      previous_team: "SRH"
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 76,
    ability_score: 79,
    upside_score: 42,
    risk_score: 45,
    scouting_note: "Jaydev Unadkat (India, Capped, Set FA1) enters at Rs 1.00 Cr base price. Rated on BOWLER profile, age 35, and SRH track record."
  },
  "Matheesha Pathirana": {
    metadata: {
      sr_no: 25,
      name: "Matheesha Pathirana",
      set: "FA1",
      base_price_cr: 2,
      nationality: "Sri Lanka",
      capped: true,
      age: 24,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast",
      bowling_subtype: "pace",
      previous_team: "KKR"
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 91,
    ability_score: 87,
    upside_score: 76,
    risk_score: 25,
    scouting_note: "Matheesha Pathirana (Sri Lanka, Capped, Set FA1) enters at Rs 2.00 Cr base price. Rated on BOWLER profile, age 24, and KKR track record."
  },
  "Trent Boult": {
    metadata: {
      sr_no: 26,
      name: "Trent Boult",
      set: "FA1",
      base_price_cr: 2,
      nationality: "New Zealand",
      capped: true,
      age: 37,
      batting_style: "RHB",
      bowling_style: "LEFT ARM Fast",
      bowling_subtype: "pace",
      previous_team: "MI"
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 84,
    ability_score: 87,
    upside_score: 42,
    risk_score: 45,
    scouting_note: "Trent Boult (New Zealand, Capped, Set FA1) enters at Rs 2.00 Cr base price. Rated on BOWLER profile, age 37, and MI track record."
  },
  "Tushar Deshpande": {
    metadata: {
      sr_no: 27,
      name: "Tushar Deshpande",
      set: "FA1",
      base_price_cr: 1,
      nationality: "India",
      capped: true,
      age: 31,
      batting_style: "LHB",
      bowling_style: "RIGHT ARM Fast",
      bowling_subtype: "pace",
      previous_team: "RR"
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 79,
    ability_score: 79,
    upside_score: 42,
    risk_score: 35,
    scouting_note: "Tushar Deshpande (India, Capped, Set FA1) enters at Rs 1.00 Cr base price. Rated on BOWLER profile, age 31, and RR track record."
  },
  "Allah Mohammad Ghazanfar": {
    metadata: {
      sr_no: 28,
      name: "Allah Mohammad Ghazanfar",
      set: "SP1",
      base_price_cr: 1.5,
      nationality: "Afghanistan",
      capped: true,
      age: 21,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Off Spin",
      bowling_subtype: "off-spin",
      previous_team: "MI"
    },
    role_slots: [
      "primary_spinner"
    ],
    form_score: 87,
    ability_score: 83,
    upside_score: 85,
    risk_score: 35,
    scouting_note: "Allah Mohammad Ghazanfar (Afghanistan, Capped, Set SP1) enters at Rs 1.50 Cr base price. Rated on BOWLER profile, age 21, and MI track record."
  },
  "Arab Gul": {
    metadata: {
      sr_no: 29,
      name: "Arab Gul",
      set: "SP1",
      base_price_cr: 0.75,
      nationality: "Afghanistan",
      capped: true,
      age: 21,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Leg Spin",
      bowling_subtype: "wrist-spin",
      previous_team: null
    },
    role_slots: [
      "primary_spinner"
    ],
    form_score: 77,
    ability_score: 73,
    upside_score: 85,
    risk_score: 35,
    scouting_note: "Arab Gul (Afghanistan, Capped, Set SP1) enters at Rs 0.75 Cr base price. Rated on BOWLER profile, age 21, and domestic track record."
  },
  "Maheesh Theekshana": {
    metadata: {
      sr_no: 30,
      name: "Maheesh Theekshana",
      set: "SP1",
      base_price_cr: 1,
      nationality: "Sri Lanka",
      capped: true,
      age: 26,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Off Spin",
      bowling_subtype: "off-spin",
      previous_team: null
    },
    role_slots: [
      "primary_spinner"
    ],
    form_score: 76,
    ability_score: 76,
    upside_score: 62,
    risk_score: 25,
    scouting_note: "Maheesh Theekshana (Sri Lanka, Capped, Set SP1) enters at Rs 1.00 Cr base price. Rated on BOWLER profile, age 26, and domestic track record."
  },
  "Mujeeb Ur Rahman": {
    metadata: {
      sr_no: 31,
      name: "Mujeeb Ur Rahman",
      set: "SP1",
      base_price_cr: 2,
      nationality: "Afghanistan",
      capped: true,
      age: 26,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Off Spin",
      bowling_subtype: "off-spin",
      previous_team: null
    },
    role_slots: [
      "primary_spinner"
    ],
    form_score: 84,
    ability_score: 84,
    upside_score: 62,
    risk_score: 25,
    scouting_note: "Mujeeb Ur Rahman (Afghanistan, Capped, Set SP1) enters at Rs 2.00 Cr base price. Rated on BOWLER profile, age 26, and domestic track record."
  },
  "Himmat Singh": {
    metadata: {
      sr_no: 32,
      name: "Himmat Singh",
      set: "UBA1",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 30,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Off Spin",
      bowling_subtype: "off-spin",
      previous_team: "LSG"
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 58,
    ability_score: 58,
    upside_score: 42,
    risk_score: 35,
    scouting_note: "Himmat Singh (India, Uncapped, Set UBA1) enters at Rs 0.30 Cr base price. Rated on BATTER profile, age 30, and LSG track record."
  },
  "Mahipal Lomror": {
    metadata: {
      sr_no: 33,
      name: "Mahipal Lomror",
      set: "UBA1",
      base_price_cr: 0.4,
      nationality: "India",
      capped: false,
      age: 27,
      batting_style: "LHB",
      bowling_style: "LEFT ARM Slow Orthodox",
      bowling_subtype: "left-arm spin",
      previous_team: "MI"
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 58,
    ability_score: 58,
    upside_score: 62,
    risk_score: 35,
    scouting_note: "Mahipal Lomror (India, Uncapped, Set UBA1) enters at Rs 0.40 Cr base price. Rated on BATTER profile, age 27, and MI track record."
  },
  "Nitish Rana": {
    metadata: {
      sr_no: 34,
      name: "Nitish Rana",
      set: "UBA1",
      base_price_cr: 0.5,
      nationality: "India",
      capped: false,
      age: 33,
      batting_style: "LHB",
      bowling_style: "RIGHT ARM Off Spin",
      bowling_subtype: "off-spin",
      previous_team: "DC"
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 55,
    ability_score: 58,
    upside_score: 42,
    risk_score: 55,
    scouting_note: "Nitish Rana (India, Uncapped, Set UBA1) enters at Rs 0.50 Cr base price. Rated on BATTER profile, age 33, and DC track record."
  },
  "Pukhraj Mann": {
    metadata: {
      sr_no: 35,
      name: "Pukhraj Mann",
      set: "UBA1",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 25,
      batting_style: "LHB",
      bowling_style: "RIGHT ARM Off Spin",
      bowling_subtype: "off-spin",
      previous_team: null
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 82,
    risk_score: 35,
    scouting_note: "Pukhraj Mann (India, Uncapped, Set UBA1) enters at Rs 0.30 Cr base price. Rated on BATTER profile, age 25, and domestic track record."
  },
  "Sahil Parakh": {
    metadata: {
      sr_no: 36,
      name: "Sahil Parakh",
      set: "UBA1",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 19,
      batting_style: "LHB",
      bowling_style: "RIGHT ARM Off Spin",
      bowling_subtype: "off-spin",
      previous_team: "DC"
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 62,
    ability_score: 58,
    upside_score: 91,
    risk_score: 45,
    scouting_note: "Sahil Parakh (India, Uncapped, Set UBA1) enters at Rs 0.30 Cr base price. Rated on BATTER profile, age 19, and DC track record."
  },
  "Shahrukh Khan": {
    metadata: {
      sr_no: 37,
      name: "Shahrukh Khan",
      set: "UBA1",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 31,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Off Spin",
      bowling_subtype: "off-spin",
      previous_team: "GT"
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 58,
    ability_score: 58,
    upside_score: 42,
    risk_score: 45,
    scouting_note: "Shahrukh Khan (India, Uncapped, Set UBA1) enters at Rs 0.30 Cr base price. Rated on BATTER profile, age 31, and GT track record."
  },
  "Uday Saharan": {
    metadata: {
      sr_no: 38,
      name: "Uday Saharan",
      set: "UBA1",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 22,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Off Spin",
      bowling_subtype: "off-spin",
      previous_team: null
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 91,
    risk_score: 45,
    scouting_note: "Uday Saharan (India, Uncapped, Set UBA1) enters at Rs 0.30 Cr base price. Rated on BATTER profile, age 22, and domestic track record."
  },
  "Yash Dhull": {
    metadata: {
      sr_no: 39,
      name: "Yash Dhull",
      set: "UBA1",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 24,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Off Spin",
      bowling_subtype: "off-spin",
      previous_team: null
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 83,
    ability_score: 55,
    upside_score: 82,
    risk_score: 35,
    scouting_note: "Yash Dhull (India, Uncapped, Set UBA1) enters at Rs 0.30 Cr base price. Verified SMAT 2026-27 standout ({'smat_runs': 447, 'avg': 49.67, 'sr': 178.09})."
  },
  "Khilan Patel": {
    metadata: {
      sr_no: 40,
      name: "Khilan Patel",
      set: "UAL1",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 20,
      batting_style: "LHB",
      bowling_style: "LEFT ARM Slow Orthodox",
      bowling_subtype: "left-arm spin",
      previous_team: null
    },
    role_slots: [
      "spin_allrounder",
      "no_5",
      "primary_spinner"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 91,
    risk_score: 45,
    scouting_note: "Khilan Patel (India, Uncapped, Set UAL1) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 20, and domestic track record."
  },
  "Krish Bhagat": {
    metadata: {
      sr_no: 41,
      name: "Krish Bhagat",
      set: "UAL1",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 22,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast Medium",
      bowling_subtype: "pace",
      previous_team: "MI"
    },
    role_slots: [
      "pace_allrounder",
      "finisher",
      "no_5"
    ],
    form_score: 62,
    ability_score: 58,
    upside_score: 91,
    risk_score: 45,
    scouting_note: "Krish Bhagat (India, Uncapped, Set UAL1) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 22, and MI track record."
  },
  "M Hemanth Reddy": {
    metadata: {
      sr_no: 42,
      name: "M Hemanth Reddy",
      set: "UAL1",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 24,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Leg Spin",
      bowling_subtype: "wrist-spin",
      previous_team: null
    },
    role_slots: [
      "spin_allrounder",
      "no_5",
      "primary_spinner"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 82,
    risk_score: 35,
    scouting_note: "M Hemanth Reddy (India, Uncapped, Set UAL1) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 24, and domestic track record."
  },
  "Manvanth Kumar": {
    metadata: {
      sr_no: 43,
      name: "Manvanth Kumar",
      set: "UAL1",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 23,
      batting_style: "LHB",
      bowling_style: "RIGHT ARM Medium Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "pace_allrounder",
      "finisher",
      "no_5"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 82,
    risk_score: 45,
    scouting_note: "Manvanth Kumar (India, Uncapped, Set UAL1) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 23, and domestic track record."
  },
  "Nehal Wadhera": {
    metadata: {
      sr_no: 44,
      name: "Nehal Wadhera",
      set: "UAL1",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 26,
      batting_style: "LHB",
      bowling_style: "RIGHT ARM Leg Spin",
      bowling_subtype: "wrist-spin",
      previous_team: "PBKS"
    },
    role_slots: [
      "spin_allrounder",
      "no_5",
      "primary_spinner"
    ],
    form_score: 58,
    ability_score: 58,
    upside_score: 62,
    risk_score: 35,
    scouting_note: "Nehal Wadhera (India, Uncapped, Set UAL1) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 26, and PBKS track record."
  },
  "Prashant Veer": {
    metadata: {
      sr_no: 45,
      name: "Prashant Veer",
      set: "UAL1",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 21,
      batting_style: "LHB",
      bowling_style: "LEFT ARM Slow Orthodox",
      bowling_subtype: "left-arm spin",
      previous_team: "CSK"
    },
    role_slots: [
      "spin_allrounder",
      "no_5",
      "primary_spinner"
    ],
    form_score: 62,
    ability_score: 58,
    upside_score: 91,
    risk_score: 45,
    scouting_note: "Prashant Veer (India, Uncapped, Set UAL1) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 21, and CSK track record."
  },
  "Sukhdeep Singh Bajwa": {
    metadata: {
      sr_no: 46,
      name: "Sukhdeep Singh Bajwa",
      set: "UAL1",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 26,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast Medium",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "pace_allrounder",
      "finisher",
      "no_5"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 62,
    risk_score: 35,
    scouting_note: "Sukhdeep Singh Bajwa (India, Uncapped, Set UAL1) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 26, and domestic track record."
  },
  "Vikalp Tiwari": {
    metadata: {
      sr_no: 47,
      name: "Vikalp Tiwari",
      set: "UAL1",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 17,
      batting_style: "LHB",
      bowling_style: "LEFT ARM Slow Orthodox",
      bowling_subtype: "left-arm spin",
      previous_team: null
    },
    role_slots: [
      "spin_allrounder",
      "no_5",
      "primary_spinner"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 91,
    risk_score: 45,
    scouting_note: "Vikalp Tiwari (India, Uncapped, Set UAL1) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 17, and domestic track record."
  },
  "Abishek Porel": {
    metadata: {
      sr_no: 48,
      name: "Abishek Porel",
      set: "UWK1",
      base_price_cr: 0.4,
      nationality: "India",
      capped: false,
      age: 24,
      batting_style: "LHB",
      bowling_style: "RIGHT ARM Off Spin",
      bowling_subtype: "off-spin",
      previous_team: "DC"
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 62,
    ability_score: 58,
    upside_score: 82,
    risk_score: 35,
    scouting_note: "Abishek Porel (India, Uncapped, Set UWK1) enters at Rs 0.40 Cr base price. Rated on  profile, age 24, and DC track record."
  },
  "Bipin Saurabh": {
    metadata: {
      sr_no: 49,
      name: "Bipin Saurabh",
      set: "UWK1",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 27,
      batting_style: null,
      bowling_style: null,
      bowling_subtype: null,
      previous_team: null
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 62,
    risk_score: 35,
    scouting_note: "Bipin Saurabh (India, Uncapped, Set UWK1) enters at Rs 0.30 Cr base price. Rated on  profile, age 27, and domestic track record."
  },
  "Mohammed Azharuddeen": {
    metadata: {
      sr_no: 50,
      name: "Mohammed Azharuddeen",
      set: "UWK1",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 33,
      batting_style: null,
      bowling_style: null,
      bowling_subtype: null,
      previous_team: null
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 84,
    ability_score: 55,
    upside_score: 42,
    risk_score: 55,
    scouting_note: "Mohammed Azharuddeen (India, Uncapped, Set UWK1) enters at Rs 0.30 Cr base price. Verified SMAT 2026-27 standout ({'smat_runs': 448, 'avg': 64.0, 'sr': 172.31})."
  },
  "Ravi Singh": {
    metadata: {
      sr_no: 51,
      name: "Ravi Singh",
      set: "UWK1",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 25,
      batting_style: "LHB",
      bowling_style: null,
      bowling_subtype: null,
      previous_team: "RR"
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 58,
    ability_score: 58,
    upside_score: 82,
    risk_score: 35,
    scouting_note: "Ravi Singh (India, Uncapped, Set UWK1) enters at Rs 0.30 Cr base price. Rated on  profile, age 25, and RR track record."
  },
  "SDNV Prasad": {
    metadata: {
      sr_no: 52,
      name: "SDNV Prasad",
      set: "UWK1",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 23,
      batting_style: "LHB",
      bowling_style: null,
      bowling_subtype: null,
      previous_team: null
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 82,
    risk_score: 45,
    scouting_note: "SDNV Prasad (India, Uncapped, Set UWK1) enters at Rs 0.30 Cr base price. Rated on  profile, age 23, and domestic track record."
  },
  "Siddharth Joon": {
    metadata: {
      sr_no: 53,
      name: "Siddharth Joon",
      set: "UWK1",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 20,
      batting_style: "LHB",
      bowling_style: null,
      bowling_subtype: null,
      previous_team: null
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 91,
    risk_score: 45,
    scouting_note: "Siddharth Joon (India, Uncapped, Set UWK1) enters at Rs 0.30 Cr base price. Rated on  profile, age 20, and domestic track record."
  },
  "Tejasvi Dahiya": {
    metadata: {
      sr_no: 54,
      name: "Tejasvi Dahiya",
      set: "UWK1",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 24,
      batting_style: null,
      bowling_style: "RIGHT ARM Off Spin",
      bowling_subtype: "off-spin",
      previous_team: "KKR"
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 62,
    ability_score: 58,
    upside_score: 82,
    risk_score: 35,
    scouting_note: "Tejasvi Dahiya (India, Uncapped, Set UWK1) enters at Rs 0.30 Cr base price. Rated on  profile, age 24, and KKR track record."
  },
  "Yash Dalal": {
    metadata: {
      sr_no: 55,
      name: "Yash Dalal",
      set: "UWK1",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 21,
      batting_style: null,
      bowling_style: null,
      bowling_subtype: null,
      previous_team: null
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 91,
    risk_score: 45,
    scouting_note: "Yash Dalal (India, Uncapped, Set UWK1) enters at Rs 0.30 Cr base price. Rated on  profile, age 21, and domestic track record."
  },
  "Abhilash Shetty": {
    metadata: {
      sr_no: 56,
      name: "Abhilash Shetty",
      set: "UFA1",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 28,
      batting_style: "LHB",
      bowling_style: "LEFT ARM Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 62,
    risk_score: 35,
    scouting_note: "Abhilash Shetty (India, Uncapped, Set UFA1) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 28, and domestic track record."
  },
  "Mohammed Izhar": {
    metadata: {
      sr_no: 57,
      name: "Mohammed Izhar",
      set: "UFA1",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 23,
      batting_style: "RHB",
      bowling_style: "LEFT ARM Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 82,
    risk_score: 45,
    scouting_note: "Mohammed Izhar (India, Uncapped, Set UFA1) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 23, and domestic track record."
  },
  "Money Grewal": {
    metadata: {
      sr_no: 58,
      name: "Money Grewal",
      set: "UFA1",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 26,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 62,
    risk_score: 35,
    scouting_note: "Money Grewal (India, Uncapped, Set UFA1) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 26, and domestic track record."
  },
  "Naman Tiwari": {
    metadata: {
      sr_no: 59,
      name: "Naman Tiwari",
      set: "UFA1",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 21,
      batting_style: "LHB",
      bowling_style: "LEFT ARM Fast",
      bowling_subtype: "pace",
      previous_team: "LSG"
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 62,
    ability_score: 58,
    upside_score: 91,
    risk_score: 45,
    scouting_note: "Naman Tiwari (India, Uncapped, Set UFA1) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 21, and LSG track record."
  },
  "Onkar Tarmale": {
    metadata: {
      sr_no: 60,
      name: "Onkar Tarmale",
      set: "UFA1",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 24,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast",
      bowling_subtype: "pace",
      previous_team: "SRH"
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 62,
    ability_score: 58,
    upside_score: 82,
    risk_score: 35,
    scouting_note: "Onkar Tarmale (India, Uncapped, Set UFA1) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 24, and SRH track record."
  },
  "Pratyush Kumar": {
    metadata: {
      sr_no: 61,
      name: "Pratyush Kumar",
      set: "UFA1",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 19,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 91,
    risk_score: 45,
    scouting_note: "Pratyush Kumar (India, Uncapped, Set UFA1) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 19, and domestic track record."
  },
  "Raj Limbani": {
    metadata: {
      sr_no: 62,
      name: "Raj Limbani",
      set: "UFA1",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 22,
      batting_style: "LHB",
      bowling_style: "RIGHT ARM Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 81,
    ability_score: 55,
    upside_score: 91,
    risk_score: 45,
    scouting_note: "Raj Limbani (India, Uncapped, Set UFA1) enters at Rs 0.30 Cr base price. Verified SMAT 2026-27 standout ({'econ': 8.0})."
  },
  "Satyanarayana Raju": {
    metadata: {
      sr_no: 63,
      name: "Satyanarayana Raju",
      set: "UFA1",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 27,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Medium Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 86,
    ability_score: 55,
    upside_score: 62,
    risk_score: 35,
    scouting_note: "Satyanarayana Raju (India, Uncapped, Set UFA1) enters at Rs 0.30 Cr base price. Verified SMAT 2026-27 standout ({'smat_wickets': 23, 'avg': 12.0, 'econ': 8.28})."
  },
  "Badal Rawat": {
    metadata: {
      sr_no: 64,
      name: "Badal Rawat",
      set: "USP1",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 18,
      batting_style: "RHB",
      bowling_style: "LEFT ARM Unorthodox",
      bowling_subtype: "wrist-spin",
      previous_team: null
    },
    role_slots: [
      "primary_spinner"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 91,
    risk_score: 45,
    scouting_note: "Badal Rawat (India, Uncapped, Set USP1) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 18, and domestic track record."
  },
  "Bailapudi Yeswanth": {
    metadata: {
      sr_no: 65,
      name: "Bailapudi Yeswanth",
      set: "USP1",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 22,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Leg Spin",
      bowling_subtype: "wrist-spin",
      previous_team: null
    },
    role_slots: [
      "primary_spinner"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 91,
    risk_score: 45,
    scouting_note: "Bailapudi Yeswanth (India, Uncapped, Set USP1) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 22, and domestic track record."
  },
  "Gurdeep Singh Sodhi": {
    metadata: {
      sr_no: 66,
      name: "Gurdeep Singh Sodhi",
      set: "USP1",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 26,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Leg Spin",
      bowling_subtype: "wrist-spin",
      previous_team: null
    },
    role_slots: [
      "primary_spinner"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 62,
    risk_score: 35,
    scouting_note: "Gurdeep Singh Sodhi (India, Uncapped, Set USP1) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 26, and domestic track record."
  },
  "Kartik Chadha": {
    metadata: {
      sr_no: 67,
      name: "Kartik Chadha",
      set: "USP1",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 23,
      batting_style: "LHB",
      bowling_style: "RIGHT ARM Leg Spin",
      bowling_subtype: "wrist-spin",
      previous_team: null
    },
    role_slots: [
      "primary_spinner"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 82,
    risk_score: 45,
    scouting_note: "Kartik Chadha (India, Uncapped, Set USP1) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 23, and domestic track record."
  },
  "Kumar Kartikeya": {
    metadata: {
      sr_no: 68,
      name: "Kumar Kartikeya",
      set: "USP1",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 29,
      batting_style: "RHB",
      bowling_style: "LEFT ARM Slow Orthodox",
      bowling_subtype: "left-arm spin",
      previous_team: null
    },
    role_slots: [
      "primary_spinner"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 62,
    risk_score: 35,
    scouting_note: "Kumar Kartikeya (India, Uncapped, Set USP1) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 29, and domestic track record."
  },
  "Mayank Markande": {
    metadata: {
      sr_no: 69,
      name: "Mayank Markande",
      set: "USP1",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 29,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Leg Spin",
      bowling_subtype: "wrist-spin",
      previous_team: "MI"
    },
    role_slots: [
      "primary_spinner"
    ],
    form_score: 58,
    ability_score: 58,
    upside_score: 62,
    risk_score: 35,
    scouting_note: "Mayank Markande (India, Uncapped, Set USP1) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 29, and MI track record."
  },
  "Satvik Deswal": {
    metadata: {
      sr_no: 70,
      name: "Satvik Deswal",
      set: "USP1",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 20,
      batting_style: "RHB",
      bowling_style: "LEFT ARM Unorthodox",
      bowling_subtype: "wrist-spin",
      previous_team: "RCB"
    },
    role_slots: [
      "primary_spinner"
    ],
    form_score: 62,
    ability_score: 58,
    upside_score: 91,
    risk_score: 45,
    scouting_note: "Satvik Deswal (India, Uncapped, Set USP1) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 20, and RCB track record."
  },
  "Shivam Shukla": {
    metadata: {
      sr_no: 71,
      name: "Shivam Shukla",
      set: "USP1",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 31,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Leg Spin",
      bowling_subtype: "wrist-spin",
      previous_team: null
    },
    role_slots: [
      "primary_spinner"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 42,
    risk_score: 45,
    scouting_note: "Shivam Shukla (India, Uncapped, Set USP1) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 31, and domestic track record."
  },
  "Dan Lawrence": {
    metadata: {
      sr_no: 72,
      name: "Dan Lawrence",
      set: "AL2",
      base_price_cr: 2,
      nationality: "England",
      capped: true,
      age: 29,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Off Spin",
      bowling_subtype: "off-spin",
      previous_team: null
    },
    role_slots: [
      "spin_allrounder",
      "no_5",
      "primary_spinner"
    ],
    form_score: 84,
    ability_score: 84,
    upside_score: 62,
    risk_score: 25,
    scouting_note: "Dan Lawrence (England, Capped, Set AL2) enters at Rs 2.00 Cr base price. Rated on ALL-ROUNDER profile, age 29, and domestic track record."
  },
  "James Coles": {
    metadata: {
      sr_no: 73,
      name: "James Coles",
      set: "AL2",
      base_price_cr: 0.75,
      nationality: "England",
      capped: true,
      age: 22,
      batting_style: "RHB",
      bowling_style: "LEFT ARM Slow Orthodox",
      bowling_subtype: "left-arm spin",
      previous_team: null
    },
    role_slots: [
      "spin_allrounder",
      "no_5",
      "primary_spinner"
    ],
    form_score: 77,
    ability_score: 73,
    upside_score: 85,
    risk_score: 35,
    scouting_note: "James Coles (England, Capped, Set AL2) enters at Rs 0.75 Cr base price. Rated on ALL-ROUNDER profile, age 22, and domestic track record."
  },
  "Keemo Paul": {
    metadata: {
      sr_no: 74,
      name: "Keemo Paul",
      set: "AL2",
      base_price_cr: 1.5,
      nationality: "West Indies",
      capped: true,
      age: 29,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast Medium",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "pace_allrounder",
      "finisher",
      "no_5"
    ],
    form_score: 80,
    ability_score: 80,
    upside_score: 62,
    risk_score: 25,
    scouting_note: "Keemo Paul (West Indies, Capped, Set AL2) enters at Rs 1.50 Cr base price. Rated on ALL-ROUNDER profile, age 29, and domestic track record."
  },
  "Michael Bracewell": {
    metadata: {
      sr_no: 75,
      name: "Michael Bracewell",
      set: "AL2",
      base_price_cr: 2,
      nationality: "New Zealand",
      capped: true,
      age: 36,
      batting_style: "LHB",
      bowling_style: "RIGHT ARM Off Spin",
      bowling_subtype: "off-spin",
      previous_team: null
    },
    role_slots: [
      "spin_allrounder",
      "no_5",
      "primary_spinner"
    ],
    form_score: 81,
    ability_score: 84,
    upside_score: 42,
    risk_score: 45,
    scouting_note: "Michael Bracewell (New Zealand, Capped, Set AL2) enters at Rs 2.00 Cr base price. Rated on ALL-ROUNDER profile, age 36, and domestic track record."
  },
  "Nikhil Chaudhary": {
    metadata: {
      sr_no: 76,
      name: "Nikhil Chaudhary",
      set: "AL2",
      base_price_cr: 1,
      nationality: "Australia",
      capped: true,
      age: 30,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Leg Spin",
      bowling_subtype: "wrist-spin",
      previous_team: null
    },
    role_slots: [
      "spin_allrounder",
      "no_5",
      "primary_spinner"
    ],
    form_score: 76,
    ability_score: 76,
    upside_score: 42,
    risk_score: 25,
    scouting_note: "Nikhil Chaudhary (Australia, Capped, Set AL2) enters at Rs 1.00 Cr base price. Rated on ALL-ROUNDER profile, age 30, and domestic track record."
  },
  "Tom Curran": {
    metadata: {
      sr_no: 77,
      name: "Tom Curran",
      set: "AL2",
      base_price_cr: 2,
      nationality: "England",
      capped: true,
      age: 32,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "pace_allrounder",
      "finisher",
      "no_5"
    ],
    form_score: 84,
    ability_score: 84,
    upside_score: 42,
    risk_score: 35,
    scouting_note: "Tom Curran (England, Capped, Set AL2) enters at Rs 2.00 Cr base price. Rated on ALL-ROUNDER profile, age 32, and domestic track record."
  },
  "Wiaan Mulder": {
    metadata: {
      sr_no: 78,
      name: "Wiaan Mulder",
      set: "AL2",
      base_price_cr: 2,
      nationality: "South Africa",
      capped: true,
      age: 29,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Medium Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "pace_allrounder",
      "finisher",
      "no_5"
    ],
    form_score: 84,
    ability_score: 84,
    upside_score: 62,
    risk_score: 25,
    scouting_note: "Wiaan Mulder (South Africa, Capped, Set AL2) enters at Rs 2.00 Cr base price. Rated on ALL-ROUNDER profile, age 29, and domestic track record."
  },
  "Will Sutherland": {
    metadata: {
      sr_no: 79,
      name: "Will Sutherland",
      set: "AL2",
      base_price_cr: 0.75,
      nationality: "Australia",
      capped: true,
      age: 27,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "pace_allrounder",
      "finisher",
      "no_5"
    ],
    form_score: 73,
    ability_score: 73,
    upside_score: 62,
    risk_score: 25,
    scouting_note: "Will Sutherland (Australia, Capped, Set AL2) enters at Rs 0.75 Cr base price. Rated on ALL-ROUNDER profile, age 27, and domestic track record."
  },
  "Kuldeep Sen": {
    metadata: {
      sr_no: 80,
      name: "Kuldeep Sen",
      set: "FA2",
      base_price_cr: 0.75,
      nationality: "India",
      capped: true,
      age: 30,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast",
      bowling_subtype: "pace",
      previous_team: "RR"
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 76,
    ability_score: 76,
    upside_score: 42,
    risk_score: 25,
    scouting_note: "Kuldeep Sen (India, Capped, Set FA2) enters at Rs 0.75 Cr base price. Rated on BOWLER profile, age 30, and RR track record."
  },
  "Mahli Beardman": {
    metadata: {
      sr_no: 81,
      name: "Mahli Beardman",
      set: "FA2",
      base_price_cr: 2,
      nationality: "Australia",
      capped: true,
      age: 21,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 88,
    ability_score: 84,
    upside_score: 85,
    risk_score: 35,
    scouting_note: "Mahli Beardman (Australia, Capped, Set FA2) enters at Rs 2.00 Cr base price. Rated on BOWLER profile, age 21, and domestic track record."
  },
  "Riley Meredith": {
    metadata: {
      sr_no: 82,
      name: "Riley Meredith",
      set: "FA2",
      base_price_cr: 1.5,
      nationality: "Australia",
      capped: true,
      age: 30,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 80,
    ability_score: 80,
    upside_score: 42,
    risk_score: 25,
    scouting_note: "Riley Meredith (Australia, Capped, Set FA2) enters at Rs 1.50 Cr base price. Rated on BOWLER profile, age 30, and domestic track record."
  },
  "Shamar Joseph": {
    metadata: {
      sr_no: 83,
      name: "Shamar Joseph",
      set: "FA2",
      base_price_cr: 0.75,
      nationality: "West Indies",
      capped: true,
      age: 27,
      batting_style: "LHB",
      bowling_style: "RIGHT ARM Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 73,
    ability_score: 73,
    upside_score: 62,
    risk_score: 25,
    scouting_note: "Shamar Joseph (West Indies, Capped, Set FA2) enters at Rs 0.75 Cr base price. Rated on BOWLER profile, age 27, and domestic track record."
  },
  "Shivam Mavi": {
    metadata: {
      sr_no: 84,
      name: "Shivam Mavi",
      set: "FA2",
      base_price_cr: 0.75,
      nationality: "India",
      capped: true,
      age: 28,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast Medium",
      bowling_subtype: "pace",
      previous_team: "SRH"
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 76,
    ability_score: 76,
    upside_score: 62,
    risk_score: 25,
    scouting_note: "Shivam Mavi (India, Capped, Set FA2) enters at Rs 0.75 Cr base price. Rated on BOWLER profile, age 28, and SRH track record."
  },
  "Sonny Baker": {
    metadata: {
      sr_no: 85,
      name: "Sonny Baker",
      set: "FA2",
      base_price_cr: 2,
      nationality: "England",
      capped: true,
      age: 24,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 88,
    ability_score: 84,
    upside_score: 76,
    risk_score: 25,
    scouting_note: "Sonny Baker (England, Capped, Set FA2) enters at Rs 2.00 Cr base price. Rated on BOWLER profile, age 24, and domestic track record."
  },
  "Spencer Johnson": {
    metadata: {
      sr_no: 86,
      name: "Spencer Johnson",
      set: "FA2",
      base_price_cr: 2,
      nationality: "Australia",
      capped: true,
      age: 31,
      batting_style: "LHB",
      bowling_style: "LEFT ARM Fast",
      bowling_subtype: "pace",
      previous_team: "CSK"
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 87,
    ability_score: 87,
    upside_score: 42,
    risk_score: 35,
    scouting_note: "Spencer Johnson (Australia, Capped, Set FA2) enters at Rs 2.00 Cr base price. Rated on BOWLER profile, age 31, and CSK track record."
  },
  "Umran Malik": {
    metadata: {
      sr_no: 87,
      name: "Umran Malik",
      set: "FA2",
      base_price_cr: 0.75,
      nationality: "India",
      capped: true,
      age: 27,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast",
      bowling_subtype: "pace",
      previous_team: "KKR"
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 76,
    ability_score: 76,
    upside_score: 62,
    risk_score: 25,
    scouting_note: "Umran Malik (India, Capped, Set FA2) enters at Rs 0.75 Cr base price. Rated on BOWLER profile, age 27, and KKR track record."
  },
  "Aaryavir Sehwag": {
    metadata: {
      sr_no: 88,
      name: "Aaryavir Sehwag",
      set: "UBA2",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 19,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Leg Spin",
      bowling_subtype: "wrist-spin",
      previous_team: null
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 91,
    risk_score: 45,
    scouting_note: "Aaryavir Sehwag (India, Uncapped, Set UBA2) enters at Rs 0.30 Cr base price. Rated on BATTER profile, age 19, and domestic track record."
  },
  "Abhinav Manohar": {
    metadata: {
      sr_no: 89,
      name: "Abhinav Manohar",
      set: "UBA2",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 32,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Leg Spin",
      bowling_subtype: "wrist-spin",
      previous_team: null
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 42,
    risk_score: 45,
    scouting_note: "Abhinav Manohar (India, Uncapped, Set UBA2) enters at Rs 0.30 Cr base price. Rated on BATTER profile, age 32, and domestic track record."
  },
  "Ashwin Hebbar": {
    metadata: {
      sr_no: 90,
      name: "Ashwin Hebbar",
      set: "UBA2",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 31,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Medium Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 42,
    risk_score: 45,
    scouting_note: "Ashwin Hebbar (India, Uncapped, Set UBA2) enters at Rs 0.30 Cr base price. Rated on BATTER profile, age 31, and domestic track record."
  },
  "Atharva Taide": {
    metadata: {
      sr_no: 91,
      name: "Atharva Taide",
      set: "UBA2",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 26,
      batting_style: "LHB",
      bowling_style: "LEFT ARM Slow Orthodox",
      bowling_subtype: "left-arm spin",
      previous_team: null
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 85,
    ability_score: 55,
    upside_score: 62,
    risk_score: 35,
    scouting_note: "Atharva Taide (India, Uncapped, Set UBA2) enters at Rs 0.30 Cr base price. Verified SMAT 2026-27 standout ({'smat_runs': 537, 'avg': 67.12, 'sr': 151.69})."
  },
  "Balasubramaniam Sachin": {
    metadata: {
      sr_no: 92,
      name: "Balasubramaniam Sachin",
      set: "UBA2",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 23,
      batting_style: "LHB",
      bowling_style: "RIGHT ARM Off Spin",
      bowling_subtype: "off-spin",
      previous_team: null
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 82,
    risk_score: 45,
    scouting_note: "Balasubramaniam Sachin (India, Uncapped, Set UBA2) enters at Rs 0.30 Cr base price. Rated on BATTER profile, age 23, and domestic track record."
  },
  "Kodimela Himateja": {
    metadata: {
      sr_no: 93,
      name: "Kodimela Himateja",
      set: "UBA2",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 25,
      batting_style: "LHB",
      bowling_style: "RIGHT ARM Off Spin",
      bowling_subtype: "off-spin",
      previous_team: null
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 82,
    risk_score: 35,
    scouting_note: "Kodimela Himateja (India, Uncapped, Set UBA2) enters at Rs 0.30 Cr base price. Rated on BATTER profile, age 25, and domestic track record."
  },
  "Shikhar Mohan": {
    metadata: {
      sr_no: 94,
      name: "Shikhar Mohan",
      set: "UBA2",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 21,
      batting_style: "LHB",
      bowling_style: "LEFT ARM Slow Orthodox",
      bowling_subtype: "left-arm spin",
      previous_team: null
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 91,
    risk_score: 45,
    scouting_note: "Shikhar Mohan (India, Uncapped, Set UBA2) enters at Rs 0.30 Cr base price. Rated on BATTER profile, age 21, and domestic track record."
  },
  "Vihaan Malhotra": {
    metadata: {
      sr_no: 95,
      name: "Vihaan Malhotra",
      set: "UBA2",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 20,
      batting_style: "LHB",
      bowling_style: "RIGHT ARM Off Spin",
      bowling_subtype: "off-spin",
      previous_team: "RCB"
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 62,
    ability_score: 58,
    upside_score: 91,
    risk_score: 45,
    scouting_note: "Vihaan Malhotra (India, Uncapped, Set UBA2) enters at Rs 0.30 Cr base price. Rated on BATTER profile, age 20, and RCB track record."
  },
  "Emanjot Singh Chahal": {
    metadata: {
      sr_no: 96,
      name: "Emanjot Singh Chahal",
      set: "UAL2",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 22,
      batting_style: "RHB",
      bowling_style: "LEFT ARM Slow Orthodox",
      bowling_subtype: "left-arm spin",
      previous_team: "RR"
    },
    role_slots: [
      "spin_allrounder",
      "no_5",
      "primary_spinner"
    ],
    form_score: 62,
    ability_score: 58,
    upside_score: 91,
    risk_score: 45,
    scouting_note: "Emanjot Singh Chahal (India, Uncapped, Set UAL2) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 22, and RR track record."
  },
  "Karan Lal": {
    metadata: {
      sr_no: 97,
      name: "Karan Lal",
      set: "UAL2",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 26,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Off Spin",
      bowling_subtype: "off-spin",
      previous_team: null
    },
    role_slots: [
      "spin_allrounder",
      "no_5",
      "primary_spinner"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 62,
    risk_score: 35,
    scouting_note: "Karan Lal (India, Uncapped, Set UAL2) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 26, and domestic track record."
  },
  "Mangesh Yadav": {
    metadata: {
      sr_no: 98,
      name: "Mangesh Yadav",
      set: "UAL2",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 24,
      batting_style: "LHB",
      bowling_style: "LEFT ARM Fast",
      bowling_subtype: "pace",
      previous_team: "RCB"
    },
    role_slots: [
      "pace_allrounder",
      "finisher",
      "no_5"
    ],
    form_score: 62,
    ability_score: 58,
    upside_score: 82,
    risk_score: 35,
    scouting_note: "Mangesh Yadav (India, Uncapped, Set UAL2) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 24, and RCB track record."
  },
  "Md Kounain Quraishi": {
    metadata: {
      sr_no: 99,
      name: "Md Kounain Quraishi",
      set: "UAL2",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 24,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Off Spin",
      bowling_subtype: "off-spin",
      previous_team: null
    },
    role_slots: [
      "spin_allrounder",
      "no_5",
      "primary_spinner"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 82,
    risk_score: 35,
    scouting_note: "Md Kounain Quraishi (India, Uncapped, Set UAL2) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 24, and domestic track record."
  },
  "Nachiket Bhute": {
    metadata: {
      sr_no: 100,
      name: "Nachiket Bhute",
      set: "UAL2",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 27,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Medium Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "pace_allrounder",
      "finisher",
      "no_5"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 62,
    risk_score: 35,
    scouting_note: "Nachiket Bhute (India, Uncapped, Set UAL2) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 27, and domestic track record."
  },
  "Samant Jakhar": {
    metadata: {
      sr_no: 101,
      name: "Samant Jakhar",
      set: "UAL2",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 23,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Medium Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "pace_allrounder",
      "finisher",
      "no_5"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 82,
    risk_score: 45,
    scouting_note: "Samant Jakhar (India, Uncapped, Set UAL2) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 23, and domestic track record."
  },
  "Sanvir Singh": {
    metadata: {
      sr_no: 102,
      name: "Sanvir Singh",
      set: "UAL2",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 30,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "pace_allrounder",
      "finisher",
      "no_5"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 42,
    risk_score: 35,
    scouting_note: "Sanvir Singh (India, Uncapped, Set UAL2) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 30, and domestic track record."
  },
  "Yudhvir Singh": {
    metadata: {
      sr_no: 103,
      name: "Yudhvir Singh",
      set: "UAL2",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 29,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast",
      bowling_subtype: "pace",
      previous_team: "RR"
    },
    role_slots: [
      "pace_allrounder",
      "finisher",
      "no_5"
    ],
    form_score: 58,
    ability_score: 58,
    upside_score: 62,
    risk_score: 35,
    scouting_note: "Yudhvir Singh (India, Uncapped, Set UAL2) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 29, and RR track record."
  },
  "Andries Gous": {
    metadata: {
      sr_no: 104,
      name: "Andries Gous",
      set: "UWK2",
      base_price_cr: 0.5,
      nationality: "USA",
      capped: false,
      age: 33,
      batting_style: null,
      bowling_style: null,
      bowling_subtype: null,
      previous_team: null
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 59,
    ability_score: 62,
    upside_score: 42,
    risk_score: 45,
    scouting_note: "Andries Gous (USA, Associate, Set UWK2) enters at Rs 0.50 Cr base price. Rated on  profile, age 33, and domestic track record."
  },
  "Aryan Juyal": {
    metadata: {
      sr_no: 105,
      name: "Aryan Juyal",
      set: "UWK2",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 25,
      batting_style: null,
      bowling_style: null,
      bowling_subtype: null,
      previous_team: null
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 82,
    risk_score: 35,
    scouting_note: "Aryan Juyal (India, Uncapped, Set UWK2) enters at Rs 0.30 Cr base price. Rated on  profile, age 25, and domestic track record."
  },
  "Harvansh Pangalia": {
    metadata: {
      sr_no: 106,
      name: "Harvansh Pangalia",
      set: "UWK2",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 20,
      batting_style: "LHB",
      bowling_style: null,
      bowling_subtype: null,
      previous_team: null
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 91,
    risk_score: 45,
    scouting_note: "Harvansh Pangalia (India, Uncapped, Set UWK2) enters at Rs 0.30 Cr base price. Rated on  profile, age 20, and domestic track record."
  },
  "Harvik Desai": {
    metadata: {
      sr_no: 107,
      name: "Harvik Desai",
      set: "UWK2",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 27,
      batting_style: null,
      bowling_style: null,
      bowling_subtype: null,
      previous_team: null
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 62,
    risk_score: 35,
    scouting_note: "Harvik Desai (India, Uncapped, Set UWK2) enters at Rs 0.30 Cr base price. Rated on  profile, age 27, and domestic track record."
  },
  "Kunal Chandela": {
    metadata: {
      sr_no: 108,
      name: "Kunal Chandela",
      set: "UWK2",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 32,
      batting_style: null,
      bowling_style: "RIGHT ARM Off Spin",
      bowling_subtype: "off-spin",
      previous_team: null
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 42,
    risk_score: 45,
    scouting_note: "Kunal Chandela (India, Uncapped, Set UWK2) enters at Rs 0.30 Cr base price. Rated on  profile, age 32, and domestic track record."
  },
  "Kunal Singh Rathore": {
    metadata: {
      sr_no: 109,
      name: "Kunal Singh Rathore",
      set: "UWK2",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 24,
      batting_style: "LHB",
      bowling_style: null,
      bowling_subtype: null,
      previous_team: null
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 82,
    risk_score: 35,
    scouting_note: "Kunal Singh Rathore (India, Uncapped, Set UWK2) enters at Rs 0.30 Cr base price. Rated on  profile, age 24, and domestic track record."
  },
  "Robin Minz": {
    metadata: {
      sr_no: 110,
      name: "Robin Minz",
      set: "UWK2",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 24,
      batting_style: "LHB",
      bowling_style: null,
      bowling_subtype: null,
      previous_team: "MI"
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 62,
    ability_score: 58,
    upside_score: 82,
    risk_score: 35,
    scouting_note: "Robin Minz (India, Uncapped, Set UWK2) enters at Rs 0.30 Cr base price. Rated on  profile, age 24, and MI track record."
  },
  "Ruchit Ahir": {
    metadata: {
      sr_no: 111,
      name: "Ruchit Ahir",
      set: "UWK2",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 26,
      batting_style: null,
      bowling_style: null,
      bowling_subtype: null,
      previous_team: "MI"
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 58,
    ability_score: 58,
    upside_score: 62,
    risk_score: 35,
    scouting_note: "Ruchit Ahir (India, Uncapped, Set UWK2) enters at Rs 0.30 Cr base price. Rated on  profile, age 26, and MI track record."
  },
  "Chetan Sakariya": {
    metadata: {
      sr_no: 112,
      name: "Chetan Sakariya",
      set: "UFA2",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 29,
      batting_style: "LHB",
      bowling_style: "LEFT ARM Medium Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 62,
    risk_score: 35,
    scouting_note: "Chetan Sakariya (India, Uncapped, Set UFA2) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 29, and domestic track record."
  },
  "Harsh Raj": {
    metadata: {
      sr_no: 113,
      name: "Harsh Raj",
      set: "UFA2",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 22,
      batting_style: "RHB",
      bowling_style: "LEFT ARM Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 91,
    risk_score: 45,
    scouting_note: "Harsh Raj (India, Uncapped, Set UFA2) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 22, and domestic track record."
  },
  "Ishant Sharma": {
    metadata: {
      sr_no: 114,
      name: "Ishant Sharma",
      set: "UFA2",
      base_price_cr: 0.5,
      nationality: "India",
      capped: false,
      age: 38,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast",
      bowling_subtype: "pace",
      previous_team: "GT"
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 55,
    ability_score: 58,
    upside_score: 42,
    risk_score: 55,
    scouting_note: "Ishant Sharma (India, Uncapped, Set UFA2) enters at Rs 0.50 Cr base price. Rated on BOWLER profile, age 38, and GT track record."
  },
  "M Nidheesh": {
    metadata: {
      sr_no: 115,
      name: "M Nidheesh",
      set: "UFA2",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 35,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 52,
    ability_score: 55,
    upside_score: 42,
    risk_score: 55,
    scouting_note: "M Nidheesh (India, Uncapped, Set UFA2) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 35, and domestic track record."
  },
  "Rishabh Rajput": {
    metadata: {
      sr_no: 116,
      name: "Rishabh Rajput",
      set: "UFA2",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 22,
      batting_style: "LHB",
      bowling_style: "LEFT ARM Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 91,
    risk_score: 45,
    scouting_note: "Rishabh Rajput (India, Uncapped, Set UFA2) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 22, and domestic track record."
  },
  "Safvan Patel": {
    metadata: {
      sr_no: 117,
      name: "Safvan Patel",
      set: "UFA2",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 28,
      batting_style: "RHB",
      bowling_style: "LEFT ARM Medium Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 62,
    risk_score: 35,
    scouting_note: "Safvan Patel (India, Uncapped, Set UFA2) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 28, and domestic track record."
  },
  "Simarjeet Singh": {
    metadata: {
      sr_no: 118,
      name: "Simarjeet Singh",
      set: "UFA2",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 29,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 62,
    risk_score: 35,
    scouting_note: "Simarjeet Singh (India, Uncapped, Set UFA2) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 29, and domestic track record."
  },
  "Vivek Shelar": {
    metadata: {
      sr_no: 119,
      name: "Vivek Shelar",
      set: "UFA2",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 27,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 62,
    risk_score: 35,
    scouting_note: "Vivek Shelar (India, Uncapped, Set UFA2) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 27, and domestic track record."
  },
  "Amit Kumar": {
    metadata: {
      sr_no: 120,
      name: "Amit Kumar",
      set: "USP2",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 24,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Leg Spin",
      bowling_subtype: "wrist-spin",
      previous_team: "SRH"
    },
    role_slots: [
      "primary_spinner"
    ],
    form_score: 62,
    ability_score: 58,
    upside_score: 82,
    risk_score: 35,
    scouting_note: "Amit Kumar (India, Uncapped, Set USP2) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 24, and SRH track record."
  },
  "Jhathavedh Subramanyan": {
    metadata: {
      sr_no: 121,
      name: "Jhathavedh Subramanyan",
      set: "USP2",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 27,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Leg Spin",
      bowling_subtype: "wrist-spin",
      previous_team: null
    },
    role_slots: [
      "primary_spinner"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 62,
    risk_score: 35,
    scouting_note: "Jhathavedh Subramanyan (India, Uncapped, Set USP2) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 27, and domestic track record."
  },
  "Karthik B Nair": {
    metadata: {
      sr_no: 122,
      name: "Karthik B Nair",
      set: "USP2",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 30,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Leg Spin",
      bowling_subtype: "wrist-spin",
      previous_team: null
    },
    role_slots: [
      "primary_spinner"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 42,
    risk_score: 35,
    scouting_note: "Karthik B Nair (India, Uncapped, Set USP2) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 30, and domestic track record."
  },
  "Mohit Rathee": {
    metadata: {
      sr_no: 123,
      name: "Mohit Rathee",
      set: "USP2",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 28,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Leg Spin",
      bowling_subtype: "wrist-spin",
      previous_team: null
    },
    role_slots: [
      "primary_spinner"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 62,
    risk_score: 35,
    scouting_note: "Mohit Rathee (India, Uncapped, Set USP2) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 28, and domestic track record."
  },
  "Rahul Bhutra": {
    metadata: {
      sr_no: 124,
      name: "Rahul Bhutra",
      set: "USP2",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 25,
      batting_style: "LHB",
      bowling_style: "RIGHT ARM Leg Spin",
      bowling_subtype: "wrist-spin",
      previous_team: null
    },
    role_slots: [
      "primary_spinner"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 82,
    risk_score: 35,
    scouting_note: "Rahul Bhutra (India, Uncapped, Set USP2) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 25, and domestic track record."
  },
  "Rohan Bhutra": {
    metadata: {
      sr_no: 125,
      name: "Rohan Bhutra",
      set: "USP2",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 25,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Leg Spin",
      bowling_subtype: "wrist-spin",
      previous_team: null
    },
    role_slots: [
      "primary_spinner"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 82,
    risk_score: 35,
    scouting_note: "Rohan Bhutra (India, Uncapped, Set USP2) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 25, and domestic track record."
  },
  "Vignesh Puthur": {
    metadata: {
      sr_no: 126,
      name: "Vignesh Puthur",
      set: "USP2",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 26,
      batting_style: "RHB",
      bowling_style: "LEFT ARM Unorthodox",
      bowling_subtype: "wrist-spin",
      previous_team: "RR"
    },
    role_slots: [
      "primary_spinner"
    ],
    form_score: 58,
    ability_score: 58,
    upside_score: 62,
    risk_score: 35,
    scouting_note: "Vignesh Puthur (India, Uncapped, Set USP2) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 26, and RR track record."
  },
  "Vishal Nishad": {
    metadata: {
      sr_no: 127,
      name: "Vishal Nishad",
      set: "USP2",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 22,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Leg Spin",
      bowling_subtype: "wrist-spin",
      previous_team: "PBKS"
    },
    role_slots: [
      "primary_spinner"
    ],
    form_score: 62,
    ability_score: 58,
    upside_score: 91,
    risk_score: 45,
    scouting_note: "Vishal Nishad (India, Uncapped, Set USP2) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 22, and PBKS track record."
  },
  "Daniel Sams": {
    metadata: {
      sr_no: 128,
      name: "Daniel Sams",
      set: "AL3",
      base_price_cr: 1.5,
      nationality: "Australia",
      capped: true,
      age: 34,
      batting_style: "RHB",
      bowling_style: "LEFT ARM Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "pace_allrounder",
      "finisher",
      "no_5"
    ],
    form_score: 77,
    ability_score: 80,
    upside_score: 42,
    risk_score: 45,
    scouting_note: "Daniel Sams (Australia, Capped, Set AL3) enters at Rs 1.50 Cr base price. Rated on ALL-ROUNDER profile, age 34, and domestic track record."
  },
  "David Wiese": {
    metadata: {
      sr_no: 129,
      name: "David Wiese",
      set: "AL3",
      base_price_cr: 1.5,
      nationality: "South Africa",
      capped: true,
      age: 41,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Medium Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "pace_allrounder",
      "finisher",
      "no_5"
    ],
    form_score: 77,
    ability_score: 80,
    upside_score: 42,
    risk_score: 45,
    scouting_note: "David Wiese (South Africa, Capped, Set AL3) enters at Rs 1.50 Cr base price. Rated on ALL-ROUNDER profile, age 41, and domestic track record."
  },
  "Matthew Forde": {
    metadata: {
      sr_no: 130,
      name: "Matthew Forde",
      set: "AL3",
      base_price_cr: 1.25,
      nationality: "West Indies",
      capped: true,
      age: 24,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "pace_allrounder",
      "finisher",
      "no_5"
    ],
    form_score: 80,
    ability_score: 76,
    upside_score: 76,
    risk_score: 25,
    scouting_note: "Matthew Forde (West Indies, Capped, Set AL3) enters at Rs 1.25 Cr base price. Rated on ALL-ROUNDER profile, age 24, and domestic track record."
  },
  "Mohammad Nabi": {
    metadata: {
      sr_no: 131,
      name: "Mohammad Nabi",
      set: "AL3",
      base_price_cr: 1,
      nationality: "Afghanistan",
      capped: true,
      age: 42,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Off Spin",
      bowling_subtype: "off-spin",
      previous_team: null
    },
    role_slots: [
      "spin_allrounder",
      "no_5",
      "primary_spinner"
    ],
    form_score: 73,
    ability_score: 76,
    upside_score: 42,
    risk_score: 45,
    scouting_note: "Mohammad Nabi (Afghanistan, Capped, Set AL3) enters at Rs 1.00 Cr base price. Rated on ALL-ROUNDER profile, age 42, and domestic track record."
  },
  "Nqobani Mokoena": {
    metadata: {
      sr_no: 132,
      name: "Nqobani Mokoena",
      set: "AL3",
      base_price_cr: 0.75,
      nationality: "South Africa",
      capped: true,
      age: 20,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "pace_allrounder",
      "finisher",
      "no_5"
    ],
    form_score: 77,
    ability_score: 73,
    upside_score: 85,
    risk_score: 35,
    scouting_note: "Nqobani Mokoena (South Africa, Capped, Set AL3) enters at Rs 0.75 Cr base price. Rated on ALL-ROUNDER profile, age 20, and domestic track record."
  },
  "Roston Chase": {
    metadata: {
      sr_no: 133,
      name: "Roston Chase",
      set: "AL3",
      base_price_cr: 0.75,
      nationality: "West Indies",
      capped: true,
      age: 35,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Off Spin",
      bowling_subtype: "off-spin",
      previous_team: null
    },
    role_slots: [
      "spin_allrounder",
      "no_5",
      "primary_spinner"
    ],
    form_score: 70,
    ability_score: 73,
    upside_score: 42,
    risk_score: 45,
    scouting_note: "Roston Chase (West Indies, Capped, Set AL3) enters at Rs 0.75 Cr base price. Rated on ALL-ROUNDER profile, age 35, and domestic track record."
  },
  "Adam Milne": {
    metadata: {
      sr_no: 134,
      name: "Adam Milne",
      set: "FA3",
      base_price_cr: 2,
      nationality: "New Zealand",
      capped: true,
      age: 34,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast",
      bowling_subtype: "pace",
      previous_team: "RR"
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 84,
    ability_score: 87,
    upside_score: 42,
    risk_score: 45,
    scouting_note: "Adam Milne (New Zealand, Capped, Set FA3) enters at Rs 2.00 Cr base price. Rated on BOWLER profile, age 34, and RR track record."
  },
  "Blessing Muzarabani": {
    metadata: {
      sr_no: 135,
      name: "Blessing Muzarabani",
      set: "FA3",
      base_price_cr: 0.75,
      nationality: "Zimbabwe",
      capped: true,
      age: 30,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast",
      bowling_subtype: "pace",
      previous_team: "KKR"
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 76,
    ability_score: 76,
    upside_score: 42,
    risk_score: 25,
    scouting_note: "Blessing Muzarabani (Zimbabwe, Capped, Set FA3) enters at Rs 0.75 Cr base price. Rated on BOWLER profile, age 30, and KKR track record."
  },
  "Dilshan Madushanka": {
    metadata: {
      sr_no: 136,
      name: "Dilshan Madushanka",
      set: "FA3",
      base_price_cr: 0.75,
      nationality: "Sri Lanka",
      capped: true,
      age: 26,
      batting_style: "RHB",
      bowling_style: "LEFT ARM Fast",
      bowling_subtype: "pace",
      previous_team: "SRH"
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 76,
    ability_score: 76,
    upside_score: 62,
    risk_score: 25,
    scouting_note: "Dilshan Madushanka (Sri Lanka, Capped, Set FA3) enters at Rs 0.75 Cr base price. Rated on BOWLER profile, age 26, and SRH track record."
  },
  "Fazalhaq Farooqi": {
    metadata: {
      sr_no: 137,
      name: "Fazalhaq Farooqi",
      set: "FA3",
      base_price_cr: 2,
      nationality: "Afghanistan",
      capped: true,
      age: 26,
      batting_style: "RHB",
      bowling_style: "LEFT ARM Fast Medium",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 84,
    ability_score: 84,
    upside_score: 62,
    risk_score: 25,
    scouting_note: "Fazalhaq Farooqi (Afghanistan, Capped, Set FA3) enters at Rs 2.00 Cr base price. Rated on BOWLER profile, age 26, and domestic track record."
  },
  "Gerald Coetzee": {
    metadata: {
      sr_no: 138,
      name: "Gerald Coetzee",
      set: "FA3",
      base_price_cr: 2,
      nationality: "South Africa",
      capped: true,
      age: 26,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast",
      bowling_subtype: "pace",
      previous_team: "SRH"
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 87,
    ability_score: 87,
    upside_score: 62,
    risk_score: 25,
    scouting_note: "Gerald Coetzee (South Africa, Capped, Set FA3) enters at Rs 2.00 Cr base price. Rated on BOWLER profile, age 26, and SRH track record."
  },
  "Ottneil Baartman": {
    metadata: {
      sr_no: 139,
      name: "Ottneil Baartman",
      set: "FA3",
      base_price_cr: 1,
      nationality: "South Africa",
      capped: true,
      age: 34,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast Medium",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 73,
    ability_score: 76,
    upside_score: 42,
    risk_score: 45,
    scouting_note: "Ottneil Baartman (South Africa, Capped, Set FA3) enters at Rs 1.00 Cr base price. Rated on BOWLER profile, age 34, and domestic track record."
  },
  "Umesh Yadav": {
    metadata: {
      sr_no: 140,
      name: "Umesh Yadav",
      set: "FA3",
      base_price_cr: 1,
      nationality: "India",
      capped: true,
      age: 39,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast Medium",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 73,
    ability_score: 76,
    upside_score: 42,
    risk_score: 45,
    scouting_note: "Umesh Yadav (India, Capped, Set FA3) enters at Rs 1.00 Cr base price. Rated on BOWLER profile, age 39, and domestic track record."
  },
  "Will O'Rourke": {
    metadata: {
      sr_no: 141,
      name: "Will O'Rourke",
      set: "FA3",
      base_price_cr: 2,
      nationality: "New Zealand",
      capped: true,
      age: 25,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 84,
    ability_score: 84,
    upside_score: 76,
    risk_score: 25,
    scouting_note: "Will O'Rourke (New Zealand, Capped, Set FA3) enters at Rs 2.00 Cr base price. Rated on BOWLER profile, age 25, and domestic track record."
  },
  "Ajay Mandal": {
    metadata: {
      sr_no: 142,
      name: "Ajay Mandal",
      set: "UBA3",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 31,
      batting_style: "LHB",
      bowling_style: "LEFT ARM Unorthodox",
      bowling_subtype: "wrist-spin",
      previous_team: "DC"
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 58,
    ability_score: 58,
    upside_score: 42,
    risk_score: 45,
    scouting_note: "Ajay Mandal (India, Uncapped, Set UBA3) enters at Rs 0.30 Cr base price. Rated on BATTER profile, age 31, and DC track record."
  },
  "Aman Mokhade": {
    metadata: {
      sr_no: 143,
      name: "Aman Mokhade",
      set: "UBA3",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 26,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Off Spin",
      bowling_subtype: "off-spin",
      previous_team: null
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 62,
    risk_score: 35,
    scouting_note: "Aman Mokhade (India, Uncapped, Set UBA3) enters at Rs 0.30 Cr base price. Rated on BATTER profile, age 26, and domestic track record."
  },
  "Ankit Kumar": {
    metadata: {
      sr_no: 144,
      name: "Ankit Kumar",
      set: "UBA3",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 29,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Medium Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 62,
    risk_score: 35,
    scouting_note: "Ankit Kumar (India, Uncapped, Set UBA3) enters at Rs 0.30 Cr base price. Rated on BATTER profile, age 29, and domestic track record."
  },
  "Anmolpreet Singh": {
    metadata: {
      sr_no: 145,
      name: "Anmolpreet Singh",
      set: "UBA3",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 29,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Off Spin",
      bowling_subtype: "off-spin",
      previous_team: null
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 62,
    risk_score: 35,
    scouting_note: "Anmolpreet Singh (India, Uncapped, Set UBA3) enters at Rs 0.30 Cr base price. Rated on BATTER profile, age 29, and domestic track record."
  },
  "Jay Jain": {
    metadata: {
      sr_no: 146,
      name: "Jay Jain",
      set: "UBA3",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 24,
      batting_style: "LHB",
      bowling_style: "RIGHT ARM Leg Spin",
      bowling_subtype: "wrist-spin",
      previous_team: null
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 82,
    risk_score: 35,
    scouting_note: "Jay Jain (India, Uncapped, Set UBA3) enters at Rs 0.30 Cr base price. Rated on BATTER profile, age 24, and domestic track record."
  },
  "Manan Vohra": {
    metadata: {
      sr_no: 147,
      name: "Manan Vohra",
      set: "UBA3",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 33,
      batting_style: "RHB",
      bowling_style: null,
      bowling_subtype: null,
      previous_team: null
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 52,
    ability_score: 55,
    upside_score: 42,
    risk_score: 55,
    scouting_note: "Manan Vohra (India, Uncapped, Set UBA3) enters at Rs 0.30 Cr base price. Rated on BATTER profile, age 33, and domestic track record."
  },
  "Paul Walter": {
    metadata: {
      sr_no: 148,
      name: "Paul Walter",
      set: "UBA3",
      base_price_cr: 0.5,
      nationality: "England",
      capped: false,
      age: 32,
      batting_style: "LHB",
      bowling_style: "LEFT ARM Medium Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 42,
    risk_score: 45,
    scouting_note: "Paul Walter (England, Uncapped, Set UBA3) enters at Rs 0.50 Cr base price. Rated on BATTER profile, age 32, and domestic track record."
  },
  "Rahul Kumar": {
    metadata: {
      sr_no: 149,
      name: "Rahul Kumar",
      set: "UBA3",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 19,
      batting_style: "LHB",
      bowling_style: "RIGHT ARM Off Spin",
      bowling_subtype: "off-spin",
      previous_team: null
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 91,
    risk_score: 45,
    scouting_note: "Rahul Kumar (India, Uncapped, Set UBA3) enters at Rs 0.30 Cr base price. Rated on BATTER profile, age 19, and domestic track record."
  },
  "Arjun Rajput": {
    metadata: {
      sr_no: 150,
      name: "Arjun Rajput",
      set: "UAL3",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 19,
      batting_style: "LHB",
      bowling_style: "RIGHT ARM Off Spin",
      bowling_subtype: "off-spin",
      previous_team: null
    },
    role_slots: [
      "spin_allrounder",
      "no_5",
      "primary_spinner"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 91,
    risk_score: 45,
    scouting_note: "Arjun Rajput (India, Uncapped, Set UAL3) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 19, and domestic track record."
  },
  "Ayush Vartak": {
    metadata: {
      sr_no: 151,
      name: "Ayush Vartak",
      set: "UAL3",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 22,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Medium Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "pace_allrounder",
      "finisher",
      "no_5"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 91,
    risk_score: 45,
    scouting_note: "Ayush Vartak (India, Uncapped, Set UAL3) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 22, and domestic track record."
  },
  "Deepesh Devendran": {
    metadata: {
      sr_no: 152,
      name: "Deepesh Devendran",
      set: "UAL3",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 19,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "pace_allrounder",
      "finisher",
      "no_5"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 91,
    risk_score: 45,
    scouting_note: "Deepesh Devendran (India, Uncapped, Set UAL3) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 19, and domestic track record."
  },
  "Kartik Yadav": {
    metadata: {
      sr_no: 153,
      name: "Kartik Yadav",
      set: "UAL3",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 20,
      batting_style: "LHB",
      bowling_style: "LEFT ARM Slow Orthodox",
      bowling_subtype: "left-arm spin",
      previous_team: null
    },
    role_slots: [
      "spin_allrounder",
      "no_5",
      "primary_spinner"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 91,
    risk_score: 45,
    scouting_note: "Kartik Yadav (India, Uncapped, Set UAL3) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 20, and domestic track record."
  },
  "Mohit Ulva": {
    metadata: {
      sr_no: 154,
      name: "Mohit Ulva",
      set: "UAL3",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 19,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Medium Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "pace_allrounder",
      "finisher",
      "no_5"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 91,
    risk_score: 45,
    scouting_note: "Mohit Ulva (India, Uncapped, Set UAL3) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 19, and domestic track record."
  },
  "R S Ambrish": {
    metadata: {
      sr_no: 155,
      name: "R S Ambrish",
      set: "UAL3",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 19,
      batting_style: "LHB",
      bowling_style: "RIGHT ARM Medium Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "pace_allrounder",
      "finisher",
      "no_5"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 91,
    risk_score: 45,
    scouting_note: "R S Ambrish (India, Uncapped, Set UAL3) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 19, and domestic track record."
  },
  "Tripuresh Singh": {
    metadata: {
      sr_no: 156,
      name: "Tripuresh Singh",
      set: "UAL3",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 24,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Medium Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "pace_allrounder",
      "finisher",
      "no_5"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 82,
    risk_score: 35,
    scouting_note: "Tripuresh Singh (India, Uncapped, Set UAL3) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 24, and domestic track record."
  },
  "Varun Bisht": {
    metadata: {
      sr_no: 157,
      name: "Varun Bisht",
      set: "UAL3",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 23,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Off Spin",
      bowling_subtype: "off-spin",
      previous_team: null
    },
    role_slots: [
      "spin_allrounder",
      "no_5",
      "primary_spinner"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 82,
    risk_score: 45,
    scouting_note: "Varun Bisht (India, Uncapped, Set UAL3) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 23, and domestic track record."
  },
  "Abhishek Pathak": {
    metadata: {
      sr_no: 158,
      name: "Abhishek Pathak",
      set: "UWK3",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 30,
      batting_style: null,
      bowling_style: "RIGHT ARM Off Spin",
      bowling_subtype: "off-spin",
      previous_team: null
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 42,
    risk_score: 35,
    scouting_note: "Abhishek Pathak (India, Uncapped, Set UWK3) enters at Rs 0.30 Cr base price. Rated on  profile, age 30, and domestic track record."
  },
  "Aditya Raval": {
    metadata: {
      sr_no: 159,
      name: "Aditya Raval",
      set: "UWK3",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 22,
      batting_style: null,
      bowling_style: null,
      bowling_subtype: null,
      previous_team: null
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 91,
    risk_score: 45,
    scouting_note: "Aditya Raval (India, Uncapped, Set UWK3) enters at Rs 0.30 Cr base price. Rated on  profile, age 22, and domestic track record."
  },
  "Ashish Siwach": {
    metadata: {
      sr_no: 160,
      name: "Ashish Siwach",
      set: "UWK3",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 20,
      batting_style: null,
      bowling_style: null,
      bowling_subtype: null,
      previous_team: null
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 91,
    risk_score: 45,
    scouting_note: "Ashish Siwach (India, Uncapped, Set UWK3) enters at Rs 0.30 Cr base price. Rated on  profile, age 20, and domestic track record."
  },
  "Athish SR": {
    metadata: {
      sr_no: 161,
      name: "Athish SR",
      set: "UWK3",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 22,
      batting_style: "LHB",
      bowling_style: null,
      bowling_subtype: null,
      previous_team: null
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 91,
    risk_score: 45,
    scouting_note: "Athish SR (India, Uncapped, Set UWK3) enters at Rs 0.30 Cr base price. Rated on  profile, age 22, and domestic track record."
  },
  "Dinesh Bana": {
    metadata: {
      sr_no: 162,
      name: "Dinesh Bana",
      set: "UWK3",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 22,
      batting_style: null,
      bowling_style: null,
      bowling_subtype: null,
      previous_team: null
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 91,
    risk_score: 45,
    scouting_note: "Dinesh Bana (India, Uncapped, Set UWK3) enters at Rs 0.30 Cr base price. Rated on  profile, age 22, and domestic track record."
  },
  "Hardik Tamore": {
    metadata: {
      sr_no: 163,
      name: "Hardik Tamore",
      set: "UWK3",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 29,
      batting_style: null,
      bowling_style: null,
      bowling_subtype: null,
      previous_team: null
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 62,
    risk_score: 35,
    scouting_note: "Hardik Tamore (India, Uncapped, Set UWK3) enters at Rs 0.30 Cr base price. Rated on  profile, age 29, and domestic track record."
  },
  "Rituraj Sharma": {
    metadata: {
      sr_no: 164,
      name: "Rituraj Sharma",
      set: "UWK3",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 24,
      batting_style: "LHB",
      bowling_style: null,
      bowling_subtype: null,
      previous_team: null
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 82,
    risk_score: 35,
    scouting_note: "Rituraj Sharma (India, Uncapped, Set UWK3) enters at Rs 0.30 Cr base price. Rated on  profile, age 24, and domestic track record."
  },
  "Tushar Raheja": {
    metadata: {
      sr_no: 165,
      name: "Tushar Raheja",
      set: "UWK3",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 26,
      batting_style: "LHB",
      bowling_style: null,
      bowling_subtype: null,
      previous_team: null
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 62,
    risk_score: 35,
    scouting_note: "Tushar Raheja (India, Uncapped, Set UWK3) enters at Rs 0.30 Cr base price. Rated on  profile, age 26, and domestic track record."
  },
  "Jakeem Pollard": {
    metadata: {
      sr_no: 166,
      name: "Jakeem Pollard",
      set: "UFA3",
      base_price_cr: 0.4,
      nationality: "West Indies",
      capped: false,
      age: 19,
      batting_style: "LHB",
      bowling_style: "LEFT ARM Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 91,
    risk_score: 45,
    scouting_note: "Jakeem Pollard (West Indies, Uncapped, Set UFA3) enters at Rs 0.40 Cr base price. Rated on BOWLER profile, age 19, and domestic track record."
  },
  "KM Asif": {
    metadata: {
      sr_no: 167,
      name: "KM Asif",
      set: "UFA3",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 33,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast Medium",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 52,
    ability_score: 55,
    upside_score: 42,
    risk_score: 55,
    scouting_note: "KM Asif (India, Uncapped, Set UFA3) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 33, and domestic track record."
  },
  "Kuldip Yadav": {
    metadata: {
      sr_no: 168,
      name: "Kuldip Yadav",
      set: "UFA3",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 30,
      batting_style: "LHB",
      bowling_style: "LEFT ARM Medium Fast",
      bowling_subtype: "pace",
      previous_team: "CSK"
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 58,
    ability_score: 58,
    upside_score: 42,
    risk_score: 35,
    scouting_note: "Kuldip Yadav (India, Uncapped, Set UFA3) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 30, and CSK track record."
  },
  "Navpreet Singh": {
    metadata: {
      sr_no: 169,
      name: "Navpreet Singh",
      set: "UFA3",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 25,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 82,
    risk_score: 35,
    scouting_note: "Navpreet Singh (India, Uncapped, Set UFA3) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 25, and domestic track record."
  },
  "Pranav Ragavendra": {
    metadata: {
      sr_no: 170,
      name: "Pranav Ragavendra",
      set: "UFA3",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 19,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 91,
    risk_score: 45,
    scouting_note: "Pranav Ragavendra (India, Uncapped, Set UFA3) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 19, and domestic track record."
  },
  "Sahil Bhaskar": {
    metadata: {
      sr_no: 171,
      name: "Sahil Bhaskar",
      set: "UFA3",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 22,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 91,
    risk_score: 45,
    scouting_note: "Sahil Bhaskar (India, Uncapped, Set UFA3) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 22, and domestic track record."
  },
  "Sayan Ghosh": {
    metadata: {
      sr_no: 172,
      name: "Sayan Ghosh",
      set: "UFA3",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 34,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast Medium",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 52,
    ability_score: 55,
    upside_score: 42,
    risk_score: 55,
    scouting_note: "Sayan Ghosh (India, Uncapped, Set UFA3) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 34, and domestic track record."
  },
  "Tom Balkin": {
    metadata: {
      sr_no: 173,
      name: "Tom Balkin",
      set: "UFA3",
      base_price_cr: 0.3,
      nationality: "Australia",
      capped: false,
      age: 23,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 82,
    risk_score: 45,
    scouting_note: "Tom Balkin (Australia, Uncapped, Set UFA3) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 23, and domestic track record."
  },
  "Aniket Rahal": {
    metadata: {
      sr_no: 174,
      name: "Aniket Rahal",
      set: "USP3",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 23,
      batting_style: "RHB",
      bowling_style: "LEFT ARM Unorthodox",
      bowling_subtype: "wrist-spin",
      previous_team: null
    },
    role_slots: [
      "primary_spinner"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 82,
    risk_score: 45,
    scouting_note: "Aniket Rahal (India, Uncapped, Set USP3) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 23, and domestic track record."
  },
  "Jassinder Singh": {
    metadata: {
      sr_no: 175,
      name: "Jassinder Singh",
      set: "USP3",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 30,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Off Spin",
      bowling_subtype: "off-spin",
      previous_team: null
    },
    role_slots: [
      "primary_spinner"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 42,
    risk_score: 35,
    scouting_note: "Jassinder Singh (India, Uncapped, Set USP3) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 30, and domestic track record."
  },
  "Jikku Bright": {
    metadata: {
      sr_no: 176,
      name: "Jikku Bright",
      set: "USP3",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 30,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Off Spin",
      bowling_subtype: "off-spin",
      previous_team: null
    },
    role_slots: [
      "primary_spinner"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 42,
    risk_score: 35,
    scouting_note: "Jikku Bright (India, Uncapped, Set USP3) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 30, and domestic track record."
  },
  "Jishan Adil": {
    metadata: {
      sr_no: 177,
      name: "Jishan Adil",
      set: "USP3",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 26,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Leg Spin",
      bowling_subtype: "wrist-spin",
      previous_team: null
    },
    role_slots: [
      "primary_spinner"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 62,
    risk_score: 35,
    scouting_note: "Jishan Adil (India, Uncapped, Set USP3) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 26, and domestic track record."
  },
  "Khairullah Nikmal": {
    metadata: {
      sr_no: 178,
      name: "Khairullah Nikmal",
      set: "USP3",
      base_price_cr: 0.3,
      nationality: "Afghanistan",
      capped: false,
      age: 19,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Leg Spin",
      bowling_subtype: "wrist-spin",
      previous_team: null
    },
    role_slots: [
      "primary_spinner"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 91,
    risk_score: 45,
    scouting_note: "Khairullah Nikmal (Afghanistan, Uncapped, Set USP3) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 19, and domestic track record."
  },
  "Mayur Patel": {
    metadata: {
      sr_no: 179,
      name: "Mayur Patel",
      set: "USP3",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 25,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Leg Spin",
      bowling_subtype: "wrist-spin",
      previous_team: null
    },
    role_slots: [
      "primary_spinner"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 82,
    risk_score: 35,
    scouting_note: "Mayur Patel (India, Uncapped, Set USP3) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 25, and domestic track record."
  },
  "Ramesh Kumar": {
    metadata: {
      sr_no: 180,
      name: "Ramesh Kumar",
      set: "USP3",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 28,
      batting_style: "LHB",
      bowling_style: "LEFT ARM Slow Orthodox",
      bowling_subtype: "left-arm spin",
      previous_team: null
    },
    role_slots: [
      "primary_spinner"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 62,
    risk_score: 35,
    scouting_note: "Ramesh Kumar (India, Uncapped, Set USP3) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 28, and domestic track record."
  },
  "Tejpreet Singh": {
    metadata: {
      sr_no: 181,
      name: "Tejpreet Singh",
      set: "USP3",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 26,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Leg Spin",
      bowling_subtype: "wrist-spin",
      previous_team: null
    },
    role_slots: [
      "primary_spinner"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 62,
    risk_score: 35,
    scouting_note: "Tejpreet Singh (India, Uncapped, Set USP3) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 26, and domestic track record."
  },
  "Chris Green": {
    metadata: {
      sr_no: 182,
      name: "Chris Green",
      set: "AL4",
      base_price_cr: 0.75,
      nationality: "Australia",
      capped: true,
      age: 33,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Off Spin",
      bowling_subtype: "off-spin",
      previous_team: null
    },
    role_slots: [
      "spin_allrounder",
      "no_5",
      "primary_spinner"
    ],
    form_score: 70,
    ability_score: 73,
    upside_score: 42,
    risk_score: 45,
    scouting_note: "Chris Green (Australia, Capped, Set AL4) enters at Rs 0.75 Cr base price. Rated on ALL-ROUNDER profile, age 33, and domestic track record."
  },
  "Dunith Wellalage": {
    metadata: {
      sr_no: 183,
      name: "Dunith Wellalage",
      set: "AL4",
      base_price_cr: 1,
      nationality: "Sri Lanka",
      capped: true,
      age: 24,
      batting_style: "LHB",
      bowling_style: "LEFT ARM Slow Orthodox",
      bowling_subtype: "left-arm spin",
      previous_team: null
    },
    role_slots: [
      "spin_allrounder",
      "no_5",
      "primary_spinner"
    ],
    form_score: 80,
    ability_score: 76,
    upside_score: 76,
    risk_score: 25,
    scouting_note: "Dunith Wellalage (Sri Lanka, Capped, Set AL4) enters at Rs 1.00 Cr base price. Rated on ALL-ROUNDER profile, age 24, and domestic track record."
  },
  "Eathan Bosch": {
    metadata: {
      sr_no: 184,
      name: "Eathan Bosch",
      set: "AL4",
      base_price_cr: 0.75,
      nationality: "South Africa",
      capped: true,
      age: 28,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast Medium",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "pace_allrounder",
      "finisher",
      "no_5"
    ],
    form_score: 73,
    ability_score: 73,
    upside_score: 62,
    risk_score: 25,
    scouting_note: "Eathan Bosch (South Africa, Capped, Set AL4) enters at Rs 0.75 Cr base price. Rated on ALL-ROUNDER profile, age 28, and domestic track record."
  },
  "Jason Smith": {
    metadata: {
      sr_no: 185,
      name: "Jason Smith",
      set: "AL4",
      base_price_cr: 0.75,
      nationality: "South Africa",
      capped: true,
      age: 32,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Medium Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "pace_allrounder",
      "finisher",
      "no_5"
    ],
    form_score: 73,
    ability_score: 73,
    upside_score: 42,
    risk_score: 35,
    scouting_note: "Jason Smith (South Africa, Capped, Set AL4) enters at Rs 0.75 Cr base price. Rated on ALL-ROUNDER profile, age 32, and domestic track record."
  },
  "Zak Foulkes": {
    metadata: {
      sr_no: 186,
      name: "Zak Foulkes",
      set: "AL4",
      base_price_cr: 1,
      nationality: "New Zealand",
      capped: true,
      age: 24,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast Medium",
      bowling_subtype: "pace",
      previous_team: "CSK"
    },
    role_slots: [
      "pace_allrounder",
      "finisher",
      "no_5"
    ],
    form_score: 83,
    ability_score: 79,
    upside_score: 76,
    risk_score: 25,
    scouting_note: "Zak Foulkes (New Zealand, Capped, Set AL4) enters at Rs 1.00 Cr base price. Rated on ALL-ROUNDER profile, age 24, and CSK track record."
  },
  "Billy Stanlake": {
    metadata: {
      sr_no: 187,
      name: "Billy Stanlake",
      set: "FA4",
      base_price_cr: 1.25,
      nationality: "Australia",
      capped: true,
      age: 32,
      batting_style: "LHB",
      bowling_style: "RIGHT ARM Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 76,
    ability_score: 76,
    upside_score: 42,
    risk_score: 35,
    scouting_note: "Billy Stanlake (Australia, Capped, Set FA4) enters at Rs 1.25 Cr base price. Rated on BOWLER profile, age 32, and domestic track record."
  },
  "Dushmantha Chameera": {
    metadata: {
      sr_no: 188,
      name: "Dushmantha Chameera",
      set: "FA4",
      base_price_cr: 1,
      nationality: "Sri Lanka",
      capped: true,
      age: 35,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast",
      bowling_subtype: "pace",
      previous_team: "DC"
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 76,
    ability_score: 79,
    upside_score: 42,
    risk_score: 45,
    scouting_note: "Dushmantha Chameera (Sri Lanka, Capped, Set FA4) enters at Rs 1.00 Cr base price. Rated on BOWLER profile, age 35, and DC track record."
  },
  "Kwena Maphaka": {
    metadata: {
      sr_no: 189,
      name: "Kwena Maphaka",
      set: "FA4",
      base_price_cr: 0.75,
      nationality: "South Africa",
      capped: true,
      age: 20,
      batting_style: "LHB",
      bowling_style: "LEFT ARM Fast",
      bowling_subtype: "pace",
      previous_team: "RR"
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 80,
    ability_score: 76,
    upside_score: 85,
    risk_score: 35,
    scouting_note: "Kwena Maphaka (South Africa, Capped, Set FA4) enters at Rs 0.75 Cr base price. Rated on BOWLER profile, age 20, and RR track record."
  },
  "Lizaad Williams": {
    metadata: {
      sr_no: 190,
      name: "Lizaad Williams",
      set: "FA4",
      base_price_cr: 0.75,
      nationality: "South Africa",
      capped: true,
      age: 33,
      batting_style: "LHB",
      bowling_style: "RIGHT ARM Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 70,
    ability_score: 73,
    upside_score: 42,
    risk_score: 45,
    scouting_note: "Lizaad Williams (South Africa, Capped, Set FA4) enters at Rs 0.75 Cr base price. Rated on BOWLER profile, age 33, and domestic track record."
  },
  "Matthew Fisher": {
    metadata: {
      sr_no: 191,
      name: "Matthew Fisher",
      set: "FA4",
      base_price_cr: 1,
      nationality: "New Zealand",
      capped: true,
      age: 27,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast Medium",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 76,
    ability_score: 76,
    upside_score: 62,
    risk_score: 25,
    scouting_note: "Matthew Fisher (New Zealand, Capped, Set FA4) enters at Rs 1.00 Cr base price. Rated on BOWLER profile, age 27, and domestic track record."
  },
  "Aarya Desai": {
    metadata: {
      sr_no: 192,
      name: "Aarya Desai",
      set: "UBA4",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 23,
      batting_style: "LHB",
      bowling_style: "RIGHT ARM Off Spin",
      bowling_subtype: "off-spin",
      previous_team: null
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 82,
    risk_score: 45,
    scouting_note: "Aarya Desai (India, Uncapped, Set UBA4) enters at Rs 0.30 Cr base price. Rated on BATTER profile, age 23, and domestic track record."
  },
  "Adarsh Singh": {
    metadata: {
      sr_no: 193,
      name: "Adarsh Singh",
      set: "UBA4",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 21,
      batting_style: "RHB",
      bowling_style: null,
      bowling_subtype: null,
      previous_team: null
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 91,
    risk_score: 45,
    scouting_note: "Adarsh Singh (India, Uncapped, Set UBA4) enters at Rs 0.30 Cr base price. Rated on BATTER profile, age 21, and domestic track record."
  },
  "Danish Malewar": {
    metadata: {
      sr_no: 194,
      name: "Danish Malewar",
      set: "UBA4",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 23,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Leg Spin",
      bowling_subtype: "wrist-spin",
      previous_team: "MI"
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 62,
    ability_score: 58,
    upside_score: 82,
    risk_score: 45,
    scouting_note: "Danish Malewar (India, Uncapped, Set UBA4) enters at Rs 0.30 Cr base price. Rated on BATTER profile, age 23, and MI track record."
  },
  "Parth Choudhary": {
    metadata: {
      sr_no: 195,
      name: "Parth Choudhary",
      set: "UBA4",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 22,
      batting_style: "RHB",
      bowling_style: null,
      bowling_subtype: null,
      previous_team: null
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 91,
    risk_score: 45,
    scouting_note: "Parth Choudhary (India, Uncapped, Set UBA4) enters at Rs 0.30 Cr base price. Rated on BATTER profile, age 22, and domestic track record."
  },
  "Rohan Kunnummal": {
    metadata: {
      sr_no: 196,
      name: "Rohan Kunnummal",
      set: "UBA4",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 28,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Leg Spin",
      bowling_subtype: "wrist-spin",
      previous_team: null
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 62,
    risk_score: 35,
    scouting_note: "Rohan Kunnummal (India, Uncapped, Set UBA4) enters at Rs 0.30 Cr base price. Rated on BATTER profile, age 28, and domestic track record."
  },
  "Sachin Yadav": {
    metadata: {
      sr_no: 197,
      name: "Sachin Yadav",
      set: "UBA4",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 22,
      batting_style: "LHB",
      bowling_style: "RIGHT ARM Off Spin",
      bowling_subtype: "off-spin",
      previous_team: null
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 91,
    risk_score: 45,
    scouting_note: "Sachin Yadav (India, Uncapped, Set UBA4) enters at Rs 0.30 Cr base price. Rated on BATTER profile, age 22, and domestic track record."
  },
  "Salman Nizar": {
    metadata: {
      sr_no: 198,
      name: "Salman Nizar",
      set: "UBA4",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 29,
      batting_style: "LHB",
      bowling_style: null,
      bowling_subtype: null,
      previous_team: null
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 62,
    risk_score: 35,
    scouting_note: "Salman Nizar (India, Uncapped, Set UBA4) enters at Rs 0.30 Cr base price. Rated on BATTER profile, age 29, and domestic track record."
  },
  "Yajas Sharma": {
    metadata: {
      sr_no: 199,
      name: "Yajas Sharma",
      set: "UBA4",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 21,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Off Spin",
      bowling_subtype: "off-spin",
      previous_team: null
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 91,
    risk_score: 45,
    scouting_note: "Yajas Sharma (India, Uncapped, Set UBA4) enters at Rs 0.30 Cr base price. Rated on BATTER profile, age 21, and domestic track record."
  },
  "Aman Bhadoriya": {
    metadata: {
      sr_no: 200,
      name: "Aman Bhadoriya",
      set: "UAL4",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 25,
      batting_style: "RHB",
      bowling_style: "LEFT ARM Slow Orthodox",
      bowling_subtype: "left-arm spin",
      previous_team: null
    },
    role_slots: [
      "spin_allrounder",
      "no_5",
      "primary_spinner"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 82,
    risk_score: 35,
    scouting_note: "Aman Bhadoriya (India, Uncapped, Set UAL4) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 25, and domestic track record."
  },
  "Arjun Azad": {
    metadata: {
      sr_no: 201,
      name: "Arjun Azad",
      set: "UAL4",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 25,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Leg Spin",
      bowling_subtype: "wrist-spin",
      previous_team: null
    },
    role_slots: [
      "spin_allrounder",
      "no_5",
      "primary_spinner"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 82,
    risk_score: 35,
    scouting_note: "Arjun Azad (India, Uncapped, Set UAL4) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 25, and domestic track record."
  },
  "Aryaman Singh": {
    metadata: {
      sr_no: 202,
      name: "Aryaman Singh",
      set: "UAL4",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 24,
      batting_style: "RHB",
      bowling_style: "LEFT ARM Slow Orthodox",
      bowling_subtype: "left-arm spin",
      previous_team: null
    },
    role_slots: [
      "spin_allrounder",
      "no_5",
      "primary_spinner"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 82,
    risk_score: 35,
    scouting_note: "Aryaman Singh (India, Uncapped, Set UAL4) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 24, and domestic track record."
  },
  "Maxwell Swaminathan": {
    metadata: {
      sr_no: 203,
      name: "Maxwell Swaminathan",
      set: "UAL4",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 28,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Off Spin",
      bowling_subtype: "off-spin",
      previous_team: null
    },
    role_slots: [
      "spin_allrounder",
      "no_5",
      "primary_spinner"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 62,
    risk_score: 35,
    scouting_note: "Maxwell Swaminathan (India, Uncapped, Set UAL4) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 28, and domestic track record."
  },
  "Pugazhendi Akash": {
    metadata: {
      sr_no: 204,
      name: "Pugazhendi Akash",
      set: "UAL4",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 23,
      batting_style: "LHB",
      bowling_style: "RIGHT ARM Off Spin",
      bowling_subtype: "off-spin",
      previous_team: null
    },
    role_slots: [
      "spin_allrounder",
      "no_5",
      "primary_spinner"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 82,
    risk_score: 45,
    scouting_note: "Pugazhendi Akash (India, Uncapped, Set UAL4) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 23, and domestic track record."
  },
  "Ritik Tada": {
    metadata: {
      sr_no: 205,
      name: "Ritik Tada",
      set: "UAL4",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 24,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Medium Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "pace_allrounder",
      "finisher",
      "no_5"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 82,
    risk_score: 35,
    scouting_note: "Ritik Tada (India, Uncapped, Set UAL4) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 24, and domestic track record."
  },
  "Sunny Sandhu": {
    metadata: {
      sr_no: 206,
      name: "Sunny Sandhu",
      set: "UAL4",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 23,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Medium Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "pace_allrounder",
      "finisher",
      "no_5"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 82,
    risk_score: 45,
    scouting_note: "Sunny Sandhu (India, Uncapped, Set UAL4) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 23, and domestic track record."
  },
  "Yash Kadam": {
    metadata: {
      sr_no: 207,
      name: "Yash Kadam",
      set: "UAL4",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 27,
      batting_style: "LHB",
      bowling_style: "RIGHT ARM Off Spin",
      bowling_subtype: "off-spin",
      previous_team: null
    },
    role_slots: [
      "spin_allrounder",
      "no_5",
      "primary_spinner"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 62,
    risk_score: 35,
    scouting_note: "Yash Kadam (India, Uncapped, Set UAL4) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 27, and domestic track record."
  },
  "Anshuman Hooda": {
    metadata: {
      sr_no: 208,
      name: "Anshuman Hooda",
      set: "UFA4",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 26,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 62,
    risk_score: 35,
    scouting_note: "Anshuman Hooda (India, Uncapped, Set UFA4) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 26, and domestic track record."
  },
  "Arbind Rai": {
    metadata: {
      sr_no: 209,
      name: "Arbind Rai",
      set: "UFA4",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 25,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Medium Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 82,
    risk_score: 35,
    scouting_note: "Arbind Rai (India, Uncapped, Set UFA4) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 25, and domestic track record."
  },
  "Atif Mushtaq": {
    metadata: {
      sr_no: 210,
      name: "Atif Mushtaq",
      set: "UFA4",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 24,
      batting_style: "LHB",
      bowling_style: "RIGHT ARM Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 82,
    risk_score: 35,
    scouting_note: "Atif Mushtaq (India, Uncapped, Set UFA4) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 24, and domestic track record."
  },
  "Ishant Bhardwaj": {
    metadata: {
      sr_no: 211,
      name: "Ishant Bhardwaj",
      set: "UFA4",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 23,
      batting_style: "RHB",
      bowling_style: "LEFT ARM Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 82,
    risk_score: 45,
    scouting_note: "Ishant Bhardwaj (India, Uncapped, Set UFA4) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 23, and domestic track record."
  },
  "JJ Basson": {
    metadata: {
      sr_no: 212,
      name: "JJ Basson",
      set: "UFA4",
      base_price_cr: 0.3,
      nationality: "South Africa",
      capped: false,
      age: 18,
      batting_style: "LHB",
      bowling_style: "LEFT ARM Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 91,
    risk_score: 45,
    scouting_note: "JJ Basson (South Africa, Uncapped, Set UFA4) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 18, and domestic track record."
  },
  "Rakshan Readdi": {
    metadata: {
      sr_no: 213,
      name: "Rakshan Readdi",
      set: "UFA4",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 26,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 62,
    risk_score: 35,
    scouting_note: "Rakshan Readdi (India, Uncapped, Set UFA4) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 26, and domestic track record."
  },
  "Vidwath Kaverappa": {
    metadata: {
      sr_no: 214,
      name: "Vidwath Kaverappa",
      set: "UFA4",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 28,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast Medium",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 62,
    risk_score: 35,
    scouting_note: "Vidwath Kaverappa (India, Uncapped, Set UFA4) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 28, and domestic track record."
  },
  "Vijay Kumar": {
    metadata: {
      sr_no: 215,
      name: "Vijay Kumar",
      set: "UFA4",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 21,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 91,
    risk_score: 45,
    scouting_note: "Vijay Kumar (India, Uncapped, Set UFA4) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 21, and domestic track record."
  },
  "Blair Tickner": {
    metadata: {
      sr_no: 216,
      name: "Blair Tickner",
      set: "FA5",
      base_price_cr: 1,
      nationality: "New Zealand",
      capped: true,
      age: 33,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast Medium",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 73,
    ability_score: 76,
    upside_score: 42,
    risk_score: 45,
    scouting_note: "Blair Tickner (New Zealand, Capped, Set FA5) enters at Rs 1.00 Cr base price. Rated on BOWLER profile, age 33, and domestic track record."
  },
  "Jayden Seales": {
    metadata: {
      sr_no: 217,
      name: "Jayden Seales",
      set: "FA5",
      base_price_cr: 1.5,
      nationality: "West Indies",
      capped: true,
      age: 25,
      batting_style: "LHB",
      bowling_style: "RIGHT ARM Fast Medium",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 80,
    ability_score: 80,
    upside_score: 76,
    risk_score: 25,
    scouting_note: "Jayden Seales (West Indies, Capped, Set FA5) enters at Rs 1.50 Cr base price. Rated on BOWLER profile, age 25, and domestic track record."
  },
  "Matthew Potts": {
    metadata: {
      sr_no: 218,
      name: "Matthew Potts",
      set: "FA5",
      base_price_cr: 0.75,
      nationality: "England",
      capped: true,
      age: 28,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast Medium",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 73,
    ability_score: 73,
    upside_score: 62,
    risk_score: 25,
    scouting_note: "Matthew Potts (England, Capped, Set FA5) enters at Rs 0.75 Cr base price. Rated on BOWLER profile, age 28, and domestic track record."
  },
  "Reece Topley": {
    metadata: {
      sr_no: 219,
      name: "Reece Topley",
      set: "FA5",
      base_price_cr: 0.75,
      nationality: "England",
      capped: true,
      age: 33,
      batting_style: "RHB",
      bowling_style: "LEFT ARM Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 70,
    ability_score: 73,
    upside_score: 42,
    risk_score: 45,
    scouting_note: "Reece Topley (England, Capped, Set FA5) enters at Rs 0.75 Cr base price. Rated on BOWLER profile, age 33, and domestic track record."
  },
  "Richard Gleeson": {
    metadata: {
      sr_no: 220,
      name: "Richard Gleeson",
      set: "FA5",
      base_price_cr: 1.5,
      nationality: "England",
      capped: true,
      age: 39,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast",
      bowling_subtype: "pace",
      previous_team: "RCB"
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 80,
    ability_score: 83,
    upside_score: 42,
    risk_score: 45,
    scouting_note: "Richard Gleeson (England, Capped, Set FA5) enters at Rs 1.50 Cr base price. Rated on BOWLER profile, age 39, and RCB track record."
  },
  "Anirudh Singh": {
    metadata: {
      sr_no: 221,
      name: "Anirudh Singh",
      set: "UBA5",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 24,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Off Spin",
      bowling_subtype: "off-spin",
      previous_team: null
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 82,
    risk_score: 35,
    scouting_note: "Anirudh Singh (India, Uncapped, Set UBA5) enters at Rs 0.30 Cr base price. Rated on BATTER profile, age 24, and domestic track record."
  },
  "Anmol Sharma": {
    metadata: {
      sr_no: 222,
      name: "Anmol Sharma",
      set: "UBA5",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 26,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Off Spin",
      bowling_subtype: "off-spin",
      previous_team: null
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 62,
    risk_score: 35,
    scouting_note: "Anmol Sharma (India, Uncapped, Set UBA5) enters at Rs 0.30 Cr base price. Rated on BATTER profile, age 26, and domestic track record."
  },
  "Matthew de Villiers": {
    metadata: {
      sr_no: 223,
      name: "Matthew de Villiers",
      set: "UBA5",
      base_price_cr: 0.3,
      nationality: "South Africa",
      capped: false,
      age: 26,
      batting_style: "RHB",
      bowling_style: null,
      bowling_subtype: null,
      previous_team: null
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 62,
    risk_score: 35,
    scouting_note: "Matthew de Villiers (South Africa, Uncapped, Set UBA5) enters at Rs 0.30 Cr base price. Rated on BATTER profile, age 26, and domestic track record."
  },
  "Musaif Ajaz": {
    metadata: {
      sr_no: 224,
      name: "Musaif Ajaz",
      set: "UBA5",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 24,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Off Spin",
      bowling_subtype: "off-spin",
      previous_team: null
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 82,
    risk_score: 35,
    scouting_note: "Musaif Ajaz (India, Uncapped, Set UBA5) enters at Rs 0.30 Cr base price. Rated on BATTER profile, age 24, and domestic track record."
  },
  "Rahul Raj Namala": {
    metadata: {
      sr_no: 225,
      name: "Rahul Raj Namala",
      set: "UBA5",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 26,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Off Spin",
      bowling_subtype: "off-spin",
      previous_team: null
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 62,
    risk_score: 35,
    scouting_note: "Rahul Raj Namala (India, Uncapped, Set UBA5) enters at Rs 0.30 Cr base price. Rated on BATTER profile, age 26, and domestic track record."
  },
  "Atharva Ankolekar": {
    metadata: {
      sr_no: 226,
      name: "Atharva Ankolekar",
      set: "UAL5",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 26,
      batting_style: "LHB",
      bowling_style: "LEFT ARM Slow Orthodox",
      bowling_subtype: "left-arm spin",
      previous_team: "MI"
    },
    role_slots: [
      "spin_allrounder",
      "no_5",
      "primary_spinner"
    ],
    form_score: 58,
    ability_score: 58,
    upside_score: 62,
    risk_score: 35,
    scouting_note: "Atharva Ankolekar (India, Uncapped, Set UAL5) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 26, and MI track record."
  },
  "Daksh Kamra": {
    metadata: {
      sr_no: 227,
      name: "Daksh Kamra",
      set: "UAL5",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 24,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Leg Spin",
      bowling_subtype: "wrist-spin",
      previous_team: "KKR"
    },
    role_slots: [
      "spin_allrounder",
      "no_5",
      "primary_spinner"
    ],
    form_score: 62,
    ability_score: 58,
    upside_score: 82,
    risk_score: 35,
    scouting_note: "Daksh Kamra (India, Uncapped, Set UAL5) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 24, and KKR track record."
  },
  "Dev Lakra": {
    metadata: {
      sr_no: 228,
      name: "Dev Lakra",
      set: "UAL5",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 24,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Medium Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "pace_allrounder",
      "finisher",
      "no_5"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 82,
    risk_score: 35,
    scouting_note: "Dev Lakra (India, Uncapped, Set UAL5) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 24, and domestic track record."
  },
  "Eden Apple Tom": {
    metadata: {
      sr_no: 229,
      name: "Eden Apple Tom",
      set: "UAL5",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 21,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "pace_allrounder",
      "finisher",
      "no_5"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 91,
    risk_score: 45,
    scouting_note: "Eden Apple Tom (India, Uncapped, Set UAL5) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 21, and domestic track record."
  },
  "Jordan Thompson": {
    metadata: {
      sr_no: 230,
      name: "Jordan Thompson",
      set: "UAL5",
      base_price_cr: 0.5,
      nationality: "England",
      capped: false,
      age: 30,
      batting_style: "LHB",
      bowling_style: "RIGHT ARM Fast Medium",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "pace_allrounder",
      "finisher",
      "no_5"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 42,
    risk_score: 35,
    scouting_note: "Jordan Thompson (England, Uncapped, Set UAL5) enters at Rs 0.50 Cr base price. Rated on ALL-ROUNDER profile, age 30, and domestic track record."
  },
  "Madhav Singh Pathania": {
    metadata: {
      sr_no: 231,
      name: "Madhav Singh Pathania",
      set: "UAL5",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 26,
      batting_style: "LHB",
      bowling_style: "LEFT ARM Slow Orthodox",
      bowling_subtype: "left-arm spin",
      previous_team: null
    },
    role_slots: [
      "spin_allrounder",
      "no_5",
      "primary_spinner"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 62,
    risk_score: 35,
    scouting_note: "Madhav Singh Pathania (India, Uncapped, Set UAL5) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 26, and domestic track record."
  },
  "Sairaj Patil": {
    metadata: {
      sr_no: 232,
      name: "Sairaj Patil",
      set: "UAL5",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 30,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Medium Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "pace_allrounder",
      "finisher",
      "no_5"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 42,
    risk_score: 35,
    scouting_note: "Sairaj Patil (India, Uncapped, Set UAL5) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 30, and domestic track record."
  },
  "Swapnil Singh": {
    metadata: {
      sr_no: 233,
      name: "Swapnil Singh",
      set: "UAL5",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 36,
      batting_style: "RHB",
      bowling_style: "LEFT ARM Slow Orthodox",
      bowling_subtype: "left-arm spin",
      previous_team: "RCB"
    },
    role_slots: [
      "spin_allrounder",
      "no_5",
      "primary_spinner"
    ],
    form_score: 55,
    ability_score: 58,
    upside_score: 42,
    risk_score: 55,
    scouting_note: "Swapnil Singh (India, Uncapped, Set UAL5) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 36, and RCB track record."
  },
  "Divansh Rawat": {
    metadata: {
      sr_no: 234,
      name: "Divansh Rawat",
      set: "UFA5",
      base_price_cr: 0.5,
      nationality: "India",
      capped: false,
      age: 21,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 91,
    risk_score: 45,
    scouting_note: "Divansh Rawat (India, Uncapped, Set UFA5) enters at Rs 0.50 Cr base price. Rated on BOWLER profile, age 21, and domestic track record."
  },
  "Ganesh Suthar": {
    metadata: {
      sr_no: 235,
      name: "Ganesh Suthar",
      set: "UFA5",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 23,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast Medium",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 82,
    risk_score: 45,
    scouting_note: "Ganesh Suthar (India, Uncapped, Set UFA5) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 23, and domestic track record."
  },
  "Jitender Rana": {
    metadata: {
      sr_no: 236,
      name: "Jitender Rana",
      set: "UFA5",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 28,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 62,
    risk_score: 35,
    scouting_note: "Jitender Rana (India, Uncapped, Set UFA5) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 28, and domestic track record."
  },
  "Lalit Yadav": {
    metadata: {
      sr_no: 237,
      name: "Lalit Yadav",
      set: "UFA5",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 31,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 42,
    risk_score: 45,
    scouting_note: "Lalit Yadav (India, Uncapped, Set UFA5) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 31, and domestic track record."
  },
  "Manit Jasrotia": {
    metadata: {
      sr_no: 238,
      name: "Manit Jasrotia",
      set: "UFA5",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 23,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast Medium",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 82,
    risk_score: 45,
    scouting_note: "Manit Jasrotia (India, Uncapped, Set UFA5) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 23, and domestic track record."
  },
  "Parush Mandal": {
    metadata: {
      sr_no: 239,
      name: "Parush Mandal",
      set: "UFA5",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 23,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 82,
    risk_score: 45,
    scouting_note: "Parush Mandal (India, Uncapped, Set UFA5) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 23, and domestic track record."
  },
  "Dheeraj Kumar": {
    metadata: {
      sr_no: 240,
      name: "Dheeraj Kumar",
      set: "UBA6",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 27,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Off Spin",
      bowling_subtype: "off-spin",
      previous_team: null
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 62,
    risk_score: 35,
    scouting_note: "Dheeraj Kumar (India, Uncapped, Set UBA6) enters at Rs 0.30 Cr base price. Rated on BATTER profile, age 27, and domestic track record."
  },
  "S Sooraj Varma": {
    metadata: {
      sr_no: 241,
      name: "S Sooraj Varma",
      set: "UBA6",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 24,
      batting_style: "RHB",
      bowling_style: null,
      bowling_subtype: null,
      previous_team: null
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 82,
    risk_score: 35,
    scouting_note: "S Sooraj Varma (India, Uncapped, Set UBA6) enters at Rs 0.30 Cr base price. Rated on BATTER profile, age 24, and domestic track record."
  },
  "Shubham Khajuria": {
    metadata: {
      sr_no: 242,
      name: "Shubham Khajuria",
      set: "UBA6",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 31,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Off Spin",
      bowling_subtype: "off-spin",
      previous_team: null
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 42,
    risk_score: 45,
    scouting_note: "Shubham Khajuria (India, Uncapped, Set UBA6) enters at Rs 0.30 Cr base price. Rated on BATTER profile, age 31, and domestic track record."
  },
  "Sumeir Zaveri": {
    metadata: {
      sr_no: 243,
      name: "Sumeir Zaveri",
      set: "UBA6",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 24,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Medium Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 82,
    risk_score: 35,
    scouting_note: "Sumeir Zaveri (India, Uncapped, Set UBA6) enters at Rs 0.30 Cr base price. Rated on BATTER profile, age 24, and domestic track record."
  },
  "Yash Bhatia": {
    metadata: {
      sr_no: 244,
      name: "Yash Bhatia",
      set: "UBA6",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 22,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Off Spin",
      bowling_subtype: "off-spin",
      previous_team: null
    },
    role_slots: [
      "opener_1",
      "opener_2",
      "no_3"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 91,
    risk_score: 45,
    scouting_note: "Yash Bhatia (India, Uncapped, Set UBA6) enters at Rs 0.30 Cr base price. Rated on BATTER profile, age 22, and domestic track record."
  },
  "Aman Khan": {
    metadata: {
      sr_no: 245,
      name: "Aman Khan",
      set: "UAL6",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 30,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Medium Fast",
      bowling_subtype: "pace",
      previous_team: "CSK"
    },
    role_slots: [
      "pace_allrounder",
      "finisher",
      "no_5"
    ],
    form_score: 58,
    ability_score: 58,
    upside_score: 42,
    risk_score: 35,
    scouting_note: "Aman Khan (India, Uncapped, Set UAL6) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 30, and CSK track record."
  },
  "Atit Sheth": {
    metadata: {
      sr_no: 246,
      name: "Atit Sheth",
      set: "UAL6",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 31,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Medium Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "pace_allrounder",
      "finisher",
      "no_5"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 42,
    risk_score: 45,
    scouting_note: "Atit Sheth (India, Uncapped, Set UAL6) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 31, and domestic track record."
  },
  "Chiragvir Dhindsa": {
    metadata: {
      sr_no: 247,
      name: "Chiragvir Dhindsa",
      set: "UAL6",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 26,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Off Spin",
      bowling_subtype: "off-spin",
      previous_team: null
    },
    role_slots: [
      "spin_allrounder",
      "no_5",
      "primary_spinner"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 62,
    risk_score: 35,
    scouting_note: "Chiragvir Dhindsa (India, Uncapped, Set UAL6) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 26, and domestic track record."
  },
  "Hrithik Shokeen": {
    metadata: {
      sr_no: 248,
      name: "Hrithik Shokeen",
      set: "UAL6",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 26,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Off Spin",
      bowling_subtype: "off-spin",
      previous_team: null
    },
    role_slots: [
      "spin_allrounder",
      "no_5",
      "primary_spinner"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 62,
    risk_score: 35,
    scouting_note: "Hrithik Shokeen (India, Uncapped, Set UAL6) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 26, and domestic track record."
  },
  "Mayank Rawat": {
    metadata: {
      sr_no: 249,
      name: "Mayank Rawat",
      set: "UAL6",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 27,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Off Spin",
      bowling_subtype: "off-spin",
      previous_team: "MI"
    },
    role_slots: [
      "spin_allrounder",
      "no_5",
      "primary_spinner"
    ],
    form_score: 58,
    ability_score: 58,
    upside_score: 62,
    risk_score: 35,
    scouting_note: "Mayank Rawat (India, Uncapped, Set UAL6) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 27, and MI track record."
  },
  "Praveen Dubey": {
    metadata: {
      sr_no: 250,
      name: "Praveen Dubey",
      set: "UAL6",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 33,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Leg Spin",
      bowling_subtype: "wrist-spin",
      previous_team: "PBKS"
    },
    role_slots: [
      "spin_allrounder",
      "no_5",
      "primary_spinner"
    ],
    form_score: 55,
    ability_score: 58,
    upside_score: 42,
    risk_score: 55,
    scouting_note: "Praveen Dubey (India, Uncapped, Set UAL6) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 33, and PBKS track record."
  },
  "Tanush Kotian": {
    metadata: {
      sr_no: 251,
      name: "Tanush Kotian",
      set: "UAL6",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 28,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Off Spin",
      bowling_subtype: "off-spin",
      previous_team: null
    },
    role_slots: [
      "spin_allrounder",
      "no_5",
      "primary_spinner"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 62,
    risk_score: 35,
    scouting_note: "Tanush Kotian (India, Uncapped, Set UAL6) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 28, and domestic track record."
  },
  "Yuvraj Chaudhary": {
    metadata: {
      sr_no: 252,
      name: "Yuvraj Chaudhary",
      set: "UAL6",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 25,
      batting_style: "LHB",
      bowling_style: "LEFT ARM Slow Orthodox",
      bowling_subtype: "left-arm spin",
      previous_team: null
    },
    role_slots: [
      "spin_allrounder",
      "no_5",
      "primary_spinner"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 82,
    risk_score: 35,
    scouting_note: "Yuvraj Chaudhary (India, Uncapped, Set UAL6) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 25, and domestic track record."
  },
  "Ajay Yadav": {
    metadata: {
      sr_no: 253,
      name: "Ajay Yadav",
      set: "UFA6",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 26,
      batting_style: "LHB",
      bowling_style: "RIGHT ARM Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 62,
    risk_score: 35,
    scouting_note: "Ajay Yadav (India, Uncapped, Set UFA6) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 26, and domestic track record."
  },
  "Gideon Peters": {
    metadata: {
      sr_no: 254,
      name: "Gideon Peters",
      set: "UFA6",
      base_price_cr: 0.3,
      nationality: "South Africa",
      capped: false,
      age: 27,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 62,
    risk_score: 35,
    scouting_note: "Gideon Peters (South Africa, Uncapped, Set UFA6) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 27, and domestic track record."
  },
  "Harsh Tanna": {
    metadata: {
      sr_no: 255,
      name: "Harsh Tanna",
      set: "UFA6",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 28,
      batting_style: "LHB",
      bowling_style: "LEFT ARM Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 62,
    risk_score: 35,
    scouting_note: "Harsh Tanna (India, Uncapped, Set UFA6) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 28, and domestic track record."
  },
  "Irfan Umair": {
    metadata: {
      sr_no: 256,
      name: "Irfan Umair",
      set: "UFA6",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 30,
      batting_style: "LHB",
      bowling_style: "LEFT ARM Medium Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 42,
    risk_score: 35,
    scouting_note: "Irfan Umair (India, Uncapped, Set UFA6) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 30, and domestic track record."
  },
  "Sayed Irfan Aftab": {
    metadata: {
      sr_no: 257,
      name: "Sayed Irfan Aftab",
      set: "UFA6",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 23,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 82,
    risk_score: 45,
    scouting_note: "Sayed Irfan Aftab (India, Uncapped, Set UFA6) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 23, and domestic track record."
  },
  "Sunil Kumar": {
    metadata: {
      sr_no: 258,
      name: "Sunil Kumar",
      set: "UFA6",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 30,
      batting_style: "RHB",
      bowling_style: "LEFT ARM Medium Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "lead_pace",
      "death_bowler"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 42,
    risk_score: 35,
    scouting_note: "Sunil Kumar (India, Uncapped, Set UFA6) enters at Rs 0.30 Cr base price. Rated on BOWLER profile, age 30, and domestic track record."
  },
  "Divyansh Joshi": {
    metadata: {
      sr_no: 259,
      name: "Divyansh Joshi",
      set: "UAL7",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 25,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast Medium",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "pace_allrounder",
      "finisher",
      "no_5"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 82,
    risk_score: 35,
    scouting_note: "Divyansh Joshi (India, Uncapped, Set UAL7) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 25, and domestic track record."
  },
  "Kartik Siddhu": {
    metadata: {
      sr_no: 260,
      name: "Kartik Siddhu",
      set: "UAL7",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 21,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Leg Spin",
      bowling_subtype: "wrist-spin",
      previous_team: null
    },
    role_slots: [
      "spin_allrounder",
      "no_5",
      "primary_spinner"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 91,
    risk_score: 45,
    scouting_note: "Kartik Siddhu (India, Uncapped, Set UAL7) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 21, and domestic track record."
  },
  "R Rajkumar": {
    metadata: {
      sr_no: 261,
      name: "R Rajkumar",
      set: "UAL7",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 33,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Medium Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "pace_allrounder",
      "finisher",
      "no_5"
    ],
    form_score: 52,
    ability_score: 55,
    upside_score: 42,
    risk_score: 55,
    scouting_note: "R Rajkumar (India, Uncapped, Set UAL7) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 33, and domestic track record."
  },
  "Rajandeep Singh": {
    metadata: {
      sr_no: 262,
      name: "Rajandeep Singh",
      set: "UAL7",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 24,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Medium Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "pace_allrounder",
      "finisher",
      "no_5"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 82,
    risk_score: 35,
    scouting_note: "Rajandeep Singh (India, Uncapped, Set UAL7) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 24, and domestic track record."
  },
  "Sammar Gajjar": {
    metadata: {
      sr_no: 263,
      name: "Sammar Gajjar",
      set: "UAL7",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 23,
      batting_style: "LHB",
      bowling_style: "LEFT ARM Slow Orthodox",
      bowling_subtype: "left-arm spin",
      previous_team: null
    },
    role_slots: [
      "spin_allrounder",
      "no_5",
      "primary_spinner"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 82,
    risk_score: 45,
    scouting_note: "Sammar Gajjar (India, Uncapped, Set UAL7) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 23, and domestic track record."
  },
  "Shubhang Hegde": {
    metadata: {
      sr_no: 264,
      name: "Shubhang Hegde",
      set: "UAL7",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 26,
      batting_style: "LHB",
      bowling_style: "LEFT ARM Slow Orthodox",
      bowling_subtype: "left-arm spin",
      previous_team: null
    },
    role_slots: [
      "spin_allrounder",
      "no_5",
      "primary_spinner"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 62,
    risk_score: 35,
    scouting_note: "Shubhang Hegde (India, Uncapped, Set UAL7) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 26, and domestic track record."
  },
  "Vanshaj Sharma": {
    metadata: {
      sr_no: 265,
      name: "Vanshaj Sharma",
      set: "UAL7",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 23,
      batting_style: "LHB",
      bowling_style: "LEFT ARM Slow Orthodox",
      bowling_subtype: "left-arm spin",
      previous_team: null
    },
    role_slots: [
      "spin_allrounder",
      "no_5",
      "primary_spinner"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 82,
    risk_score: 45,
    scouting_note: "Vanshaj Sharma (India, Uncapped, Set UAL7) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 23, and domestic track record."
  },
  "Yash Dabas": {
    metadata: {
      sr_no: 266,
      name: "Yash Dabas",
      set: "UAL7",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 22,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Medium Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "pace_allrounder",
      "finisher",
      "no_5"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 91,
    risk_score: 45,
    scouting_note: "Yash Dabas (India, Uncapped, Set UAL7) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 22, and domestic track record."
  },
  "Amshi de Silva": {
    metadata: {
      sr_no: 267,
      name: "Amshi de Silva",
      set: "UAL8",
      base_price_cr: 0.4,
      nationality: "USA",
      capped: false,
      age: 25,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "pace_allrounder",
      "finisher",
      "no_5"
    ],
    form_score: 62,
    ability_score: 62,
    upside_score: 76,
    risk_score: 25,
    scouting_note: "Amshi de Silva (USA, Associate, Set UAL8) enters at Rs 0.40 Cr base price. Rated on ALL-ROUNDER profile, age 25, and domestic track record."
  },
  "Aryan Pandey": {
    metadata: {
      sr_no: 268,
      name: "Aryan Pandey",
      set: "UAL8",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 23,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Medium Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "pace_allrounder",
      "finisher",
      "no_5"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 82,
    risk_score: 45,
    scouting_note: "Aryan Pandey (India, Uncapped, Set UAL8) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 23, and domestic track record."
  },
  "Ashwanth Valthapa": {
    metadata: {
      sr_no: 269,
      name: "Ashwanth Valthapa",
      set: "UAL8",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 25,
      batting_style: "LHB",
      bowling_style: "RIGHT ARM Off Spin",
      bowling_subtype: "off-spin",
      previous_team: null
    },
    role_slots: [
      "spin_allrounder",
      "no_5",
      "primary_spinner"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 82,
    risk_score: 35,
    scouting_note: "Ashwanth Valthapa (India, Uncapped, Set UAL8) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 25, and domestic track record."
  },
  "Harsh Tyagi": {
    metadata: {
      sr_no: 270,
      name: "Harsh Tyagi",
      set: "UAL8",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 27,
      batting_style: "LHB",
      bowling_style: "LEFT ARM Slow Orthodox",
      bowling_subtype: "left-arm spin",
      previous_team: null
    },
    role_slots: [
      "spin_allrounder",
      "no_5",
      "primary_spinner"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 62,
    risk_score: 35,
    scouting_note: "Harsh Tyagi (India, Uncapped, Set UAL8) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 27, and domestic track record."
  },
  "Luckyraj Vaghela": {
    metadata: {
      sr_no: 271,
      name: "Luckyraj Vaghela",
      set: "UAL8",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 24,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Medium Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "pace_allrounder",
      "finisher",
      "no_5"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 82,
    risk_score: 35,
    scouting_note: "Luckyraj Vaghela (India, Uncapped, Set UAL8) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 24, and domestic track record."
  },
  "Mopada Ravikiran": {
    metadata: {
      sr_no: 272,
      name: "Mopada Ravikiran",
      set: "UAL8",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 24,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Leg Spin",
      bowling_subtype: "wrist-spin",
      previous_team: null
    },
    role_slots: [
      "spin_allrounder",
      "no_5",
      "primary_spinner"
    ],
    form_score: 59,
    ability_score: 55,
    upside_score: 82,
    risk_score: 35,
    scouting_note: "Mopada Ravikiran (India, Uncapped, Set UAL8) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 24, and domestic track record."
  },
  "Rohit Kumar": {
    metadata: {
      sr_no: 273,
      name: "Rohit Kumar",
      set: "UAL8",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 25,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "pace_allrounder",
      "finisher",
      "no_5"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 82,
    risk_score: 35,
    scouting_note: "Rohit Kumar (India, Uncapped, Set UAL8) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 25, and domestic track record."
  },
  "Yash Rathod": {
    metadata: {
      sr_no: 274,
      name: "Yash Rathod",
      set: "UAL8",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 26,
      batting_style: "LHB",
      bowling_style: "RIGHT ARM Leg Spin",
      bowling_subtype: "wrist-spin",
      previous_team: null
    },
    role_slots: [
      "spin_allrounder",
      "no_5",
      "primary_spinner"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 62,
    risk_score: 35,
    scouting_note: "Yash Rathod (India, Uncapped, Set UAL8) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 26, and domestic track record."
  },
  "Ankit Dabas": {
    metadata: {
      sr_no: 275,
      name: "Ankit Dabas",
      set: "UAL9",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 34,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Off Spin",
      bowling_subtype: "off-spin",
      previous_team: null
    },
    role_slots: [
      "spin_allrounder",
      "no_5",
      "primary_spinner"
    ],
    form_score: 52,
    ability_score: 55,
    upside_score: 42,
    risk_score: 55,
    scouting_note: "Ankit Dabas (India, Uncapped, Set UAL9) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 34, and domestic track record."
  },
  "Irfan ul-Haq": {
    metadata: {
      sr_no: 276,
      name: "Irfan ul-Haq",
      set: "UAL9",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 30,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Medium Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "pace_allrounder",
      "finisher",
      "no_5"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 42,
    risk_score: 35,
    scouting_note: "Irfan ul-Haq (India, Uncapped, Set UAL9) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 30, and domestic track record."
  },
  "Jitender Pal": {
    metadata: {
      sr_no: 277,
      name: "Jitender Pal",
      set: "UAL9",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 27,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Off Spin",
      bowling_subtype: "off-spin",
      previous_team: null
    },
    role_slots: [
      "spin_allrounder",
      "no_5",
      "primary_spinner"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 62,
    risk_score: 35,
    scouting_note: "Jitender Pal (India, Uncapped, Set UAL9) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 27, and domestic track record."
  },
  "Jonty Sidhu": {
    metadata: {
      sr_no: 278,
      name: "Jonty Sidhu",
      set: "UAL9",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 29,
      batting_style: "LHB",
      bowling_style: "RIGHT ARM Off Spin",
      bowling_subtype: "off-spin",
      previous_team: null
    },
    role_slots: [
      "spin_allrounder",
      "no_5",
      "primary_spinner"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 62,
    risk_score: 35,
    scouting_note: "Jonty Sidhu (India, Uncapped, Set UAL9) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 29, and domestic track record."
  },
  "Pavan Shankar": {
    metadata: {
      sr_no: 279,
      name: "Pavan Shankar",
      set: "UAL9",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 28,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Leg Spin",
      bowling_subtype: "wrist-spin",
      previous_team: null
    },
    role_slots: [
      "spin_allrounder",
      "no_5",
      "primary_spinner"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 62,
    risk_score: 35,
    scouting_note: "Pavan Shankar (India, Uncapped, Set UAL9) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 28, and domestic track record."
  },
  "Rohan Rana": {
    metadata: {
      sr_no: 280,
      name: "Rohan Rana",
      set: "UAL9",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 25,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Medium Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "pace_allrounder",
      "finisher",
      "no_5"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 82,
    risk_score: 35,
    scouting_note: "Rohan Rana (India, Uncapped, Set UAL9) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 25, and domestic track record."
  },
  "Siddhant Bansal": {
    metadata: {
      sr_no: 281,
      name: "Siddhant Bansal",
      set: "UAL9",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 28,
      batting_style: "RHB",
      bowling_style: "LEFT ARM Unorthodox",
      bowling_subtype: "wrist-spin",
      previous_team: null
    },
    role_slots: [
      "spin_allrounder",
      "no_5",
      "primary_spinner"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 62,
    risk_score: 35,
    scouting_note: "Siddhant Bansal (India, Uncapped, Set UAL9) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 28, and domestic track record."
  },
  "Sumit Sharma": {
    metadata: {
      sr_no: 282,
      name: "Sumit Sharma",
      set: "UAL9",
      base_price_cr: 0.3,
      nationality: "India",
      capped: false,
      age: 26,
      batting_style: "RHB",
      bowling_style: "RIGHT ARM Fast",
      bowling_subtype: "pace",
      previous_team: null
    },
    role_slots: [
      "pace_allrounder",
      "finisher",
      "no_5"
    ],
    form_score: 55,
    ability_score: 55,
    upside_score: 62,
    risk_score: 35,
    scouting_note: "Sumit Sharma (India, Uncapped, Set UAL9) enters at Rs 0.30 Cr base price. Rated on ALL-ROUNDER profile, age 26, and domestic track record."
  }
};

// data/price_anchors.json
var price_anchors_default = {
  "Bevon Jacobs": {
    fair_price_cr: 18.78,
    price_range_low: 13.15,
    price_range_high: 26.29,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS",
      "RCB",
      "GT"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 10 high-need franchises (composite 84.4/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Daryl Mitchell": {
    fair_price_cr: 13.43,
    price_range_low: 9.4,
    price_range_high: 18.8,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: -0.15,
    rationale: "Calibrated against 8 high-need franchises (composite 74.1/100). Form adjustment -0.15 Cr; capped by richest interested team's usable purse."
  },
  "Jake Fraser-McGurk": {
    fair_price_cr: 18.78,
    price_range_low: 13.15,
    price_range_high: 26.29,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS",
      "RCB",
      "GT"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 10 high-need franchises (composite 84.4/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Karun Nair": {
    fair_price_cr: 4.23,
    price_range_low: 2.96,
    price_range_high: 5.92,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: -0.15,
    rationale: "Calibrated against 8 high-need franchises (composite 67.7/100). Form adjustment -0.15 Cr; capped by richest interested team's usable purse."
  },
  "Pathum Nissanka": {
    fair_price_cr: 4.92,
    price_range_low: 3.44,
    price_range_high: 6.89,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 73.2/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Shimron Hetmyer": {
    fair_price_cr: 16.27,
    price_range_low: 11.39,
    price_range_high: 22.78,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS",
      "RCB",
      "GT"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 10 high-need franchises (composite 78.0/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Sineth Jayawardena": {
    fair_price_cr: 5.49,
    price_range_low: 3.84,
    price_range_high: 7.69,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 77.4/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Ben Stokes": {
    fair_price_cr: 13.43,
    price_range_low: 9.4,
    price_range_high: 18.8,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: -0.15,
    rationale: "Calibrated against 8 high-need franchises (composite 74.1/100). Form adjustment -0.15 Cr; capped by richest interested team's usable purse."
  },
  "Deepak Hooda": {
    fair_price_cr: 4.12,
    price_range_low: 2.88,
    price_range_high: 5.77,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 66.8/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Dian Forrester": {
    fair_price_cr: 4.92,
    price_range_low: 3.44,
    price_range_high: 6.89,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 73.2/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Duan Jansen": {
    fair_price_cr: 6.56,
    price_range_low: 4.59,
    price_range_high: 9.18,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 73.2/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Nathan Smith": {
    fair_price_cr: 6.56,
    price_range_low: 4.59,
    price_range_high: 9.18,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 73.2/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Rachin Ravindra": {
    fair_price_cr: 17.81,
    price_range_low: 12.47,
    price_range_high: 24.93,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS",
      "RCB",
      "GT"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 10 high-need franchises (composite 82.0/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Shamar Springer": {
    fair_price_cr: 4.61,
    price_range_low: 3.23,
    price_range_high: 6.45,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 70.8/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Wanindu Hasaranga": {
    fair_price_cr: 17.81,
    price_range_low: 12.47,
    price_range_high: 24.93,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS",
      "RCB",
      "GT"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 10 high-need franchises (composite 82.0/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Connor Esterhuizen": {
    fair_price_cr: 5.3,
    price_range_low: 3.71,
    price_range_high: 7.42,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 76.0/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Kusal Mendis": {
    fair_price_cr: 5.88,
    price_range_low: 4.12,
    price_range_high: 8.23,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 69.2/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Rahul Tripathi": {
    fair_price_cr: 4.23,
    price_range_low: 2.96,
    price_range_high: 5.92,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: -0.15,
    rationale: "Calibrated against 8 high-need franchises (composite 67.7/100). Form adjustment -0.15 Cr; capped by richest interested team's usable purse."
  },
  "Shai Hope": {
    fair_price_cr: 13.43,
    price_range_low: 9.4,
    price_range_high: 18.8,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: -0.15,
    rationale: "Calibrated against 8 high-need franchises (composite 74.1/100). Form adjustment -0.15 Cr; capped by richest interested team's usable purse."
  },
  "Akash Deep": {
    fair_price_cr: 6.28,
    price_range_low: 4.4,
    price_range_high: 8.79,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 71.6/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Anrich Nortje": {
    fair_price_cr: 15.71,
    price_range_low: 11,
    price_range_high: 21.99,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS",
      "RCB",
      "GT"
    ],
    form_adjustment: -0.15,
    rationale: "Calibrated against 10 high-need franchises (composite 76.5/100). Form adjustment -0.15 Cr; capped by richest interested team's usable purse."
  },
  "Avesh Khan": {
    fair_price_cr: 16.27,
    price_range_low: 11.39,
    price_range_high: 22.78,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS",
      "RCB",
      "GT"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 10 high-need franchises (composite 78.0/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Deepak Chahar": {
    fair_price_cr: 15.71,
    price_range_low: 11,
    price_range_high: 21.99,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS",
      "RCB",
      "GT"
    ],
    form_adjustment: -0.15,
    rationale: "Calibrated against 10 high-need franchises (composite 76.5/100). Form adjustment -0.15 Cr; capped by richest interested team's usable purse."
  },
  "Jaydev Unadkat": {
    fair_price_cr: 6.03,
    price_range_low: 4.22,
    price_range_high: 8.44,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: -0.15,
    rationale: "Calibrated against 8 high-need franchises (composite 70.1/100). Form adjustment -0.15 Cr; capped by richest interested team's usable purse."
  },
  "Matheesha Pathirana": {
    fair_price_cr: 19.77,
    price_range_low: 13.84,
    price_range_high: 27.68,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS",
      "RCB",
      "GT"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 10 high-need franchises (composite 86.8/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Trent Boult": {
    fair_price_cr: 15.71,
    price_range_low: 11,
    price_range_high: 21.99,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS",
      "RCB",
      "GT"
    ],
    form_adjustment: -0.15,
    rationale: "Calibrated against 10 high-need franchises (composite 76.5/100). Form adjustment -0.15 Cr; capped by richest interested team's usable purse."
  },
  "Tushar Deshpande": {
    fair_price_cr: 6.28,
    price_range_low: 4.4,
    price_range_high: 8.79,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 71.6/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Allah Mohammad Ghazanfar": {
    fair_price_cr: 14.39,
    price_range_low: 10.07,
    price_range_high: 20.15,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS",
      "RCB",
      "GT"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 10 high-need franchises (composite 85.4/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Arab Gul": {
    fair_price_cr: 5.49,
    price_range_low: 3.84,
    price_range_high: 7.69,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 77.4/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Maheesh Theekshana": {
    fair_price_cr: 6.56,
    price_range_low: 4.59,
    price_range_high: 9.18,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 73.2/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Mujeeb Ur Rahman": {
    fair_price_cr: 16.88,
    price_range_low: 11.82,
    price_range_high: 23.63,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS",
      "RCB",
      "GT"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 10 high-need franchises (composite 79.6/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Himmat Singh": {
    fair_price_cr: 1.19,
    price_range_low: 0.83,
    price_range_high: 1.67,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 54.8/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Mahipal Lomror": {
    fair_price_cr: 1.76,
    price_range_low: 1.23,
    price_range_high: 2.46,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 58.8/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Nitish Rana": {
    fair_price_cr: 1.93,
    price_range_low: 1.35,
    price_range_high: 2.7,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: -0.15,
    rationale: "Calibrated against 8 high-need franchises (composite 53.3/100). Form adjustment -0.15 Cr; capped by richest interested team's usable purse."
  },
  "Pukhraj Mann": {
    fair_price_cr: 1.38,
    price_range_low: 0.97,
    price_range_high: 1.93,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 60.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Sahil Parakh": {
    fair_price_cr: 1.64,
    price_range_low: 1.15,
    price_range_high: 2.3,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 66.6/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Shahrukh Khan": {
    fair_price_cr: 1.19,
    price_range_low: 0.83,
    price_range_high: 1.67,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 54.8/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Uday Saharan": {
    fair_price_cr: 1.53,
    price_range_low: 1.07,
    price_range_high: 2.14,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 64.2/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Yash Dhull": {
    fair_price_cr: 3.5,
    price_range_low: 2.45,
    price_range_high: 4.9,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS",
      "RCB",
      "GT"
    ],
    form_adjustment: 1.4,
    rationale: "Calibrated against 10 high-need franchises (composite 74.4/100). Form adjustment +1.40 Cr; capped by richest interested team's usable purse."
  },
  "Khilan Patel": {
    fair_price_cr: 1.53,
    price_range_low: 1.07,
    price_range_high: 2.14,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 64.2/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Krish Bhagat": {
    fair_price_cr: 1.64,
    price_range_low: 1.15,
    price_range_high: 2.3,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 66.6/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "M Hemanth Reddy": {
    fair_price_cr: 1.46,
    price_range_low: 1.02,
    price_range_high: 2.04,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 62.4/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Manvanth Kumar": {
    fair_price_cr: 1.46,
    price_range_low: 1.02,
    price_range_high: 2.04,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 62.4/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Nehal Wadhera": {
    fair_price_cr: 1.32,
    price_range_low: 0.92,
    price_range_high: 1.85,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 58.8/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Prashant Veer": {
    fair_price_cr: 1.64,
    price_range_low: 1.15,
    price_range_high: 2.3,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 66.6/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Sukhdeep Singh Bajwa": {
    fair_price_cr: 1.24,
    price_range_low: 0.87,
    price_range_high: 1.74,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 56.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Vikalp Tiwari": {
    fair_price_cr: 1.53,
    price_range_low: 1.07,
    price_range_high: 2.14,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 64.2/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Abishek Porel": {
    fair_price_cr: 2.08,
    price_range_low: 1.46,
    price_range_high: 2.91,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 64.8/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Bipin Saurabh": {
    fair_price_cr: 1.24,
    price_range_low: 0.87,
    price_range_high: 1.74,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 56.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Mohammed Azharuddeen": {
    fair_price_cr: 3.5,
    price_range_low: 2.45,
    price_range_high: 4.9,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS",
      "RCB",
      "GT"
    ],
    form_adjustment: 1.45,
    rationale: "Calibrated against 10 high-need franchises (composite 66.9/100). Form adjustment +1.45 Cr; capped by richest interested team's usable purse."
  },
  "Ravi Singh": {
    fair_price_cr: 1.47,
    price_range_low: 1.03,
    price_range_high: 2.06,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 62.8/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "SDNV Prasad": {
    fair_price_cr: 1.46,
    price_range_low: 1.02,
    price_range_high: 2.04,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 62.4/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Siddharth Joon": {
    fair_price_cr: 1.53,
    price_range_low: 1.07,
    price_range_high: 2.14,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 64.2/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Tejasvi Dahiya": {
    fair_price_cr: 1.56,
    price_range_low: 1.09,
    price_range_high: 2.18,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 64.8/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Yash Dalal": {
    fair_price_cr: 1.53,
    price_range_low: 1.07,
    price_range_high: 2.14,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 64.2/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Abhilash Shetty": {
    fair_price_cr: 1.24,
    price_range_low: 0.87,
    price_range_high: 1.74,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 56.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Mohammed Izhar": {
    fair_price_cr: 1.46,
    price_range_low: 1.02,
    price_range_high: 2.04,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 62.4/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Money Grewal": {
    fair_price_cr: 1.24,
    price_range_low: 0.87,
    price_range_high: 1.74,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 56.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Naman Tiwari": {
    fair_price_cr: 1.64,
    price_range_low: 1.15,
    price_range_high: 2.3,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 66.6/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Onkar Tarmale": {
    fair_price_cr: 1.56,
    price_range_low: 1.09,
    price_range_high: 2.18,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 64.8/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Pratyush Kumar": {
    fair_price_cr: 1.53,
    price_range_low: 1.07,
    price_range_high: 2.14,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 64.2/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Raj Limbani": {
    fair_price_cr: 3.5,
    price_range_low: 2.45,
    price_range_high: 4.9,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 1.3,
    rationale: "Calibrated against 8 high-need franchises (composite 75.2/100). Form adjustment +1.30 Cr; capped by richest interested team's usable purse."
  },
  "Satyanarayana Raju": {
    fair_price_cr: 3.5,
    price_range_low: 2.45,
    price_range_high: 4.9,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS",
      "RCB",
      "GT"
    ],
    form_adjustment: 1.55,
    rationale: "Calibrated against 10 high-need franchises (composite 71.9/100). Form adjustment +1.55 Cr; capped by richest interested team's usable purse."
  },
  "Badal Rawat": {
    fair_price_cr: 1.53,
    price_range_low: 1.07,
    price_range_high: 2.14,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 64.2/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Bailapudi Yeswanth": {
    fair_price_cr: 1.53,
    price_range_low: 1.07,
    price_range_high: 2.14,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 64.2/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Gurdeep Singh Sodhi": {
    fair_price_cr: 1.24,
    price_range_low: 0.87,
    price_range_high: 1.74,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 56.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Kartik Chadha": {
    fair_price_cr: 1.46,
    price_range_low: 1.02,
    price_range_high: 2.04,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 62.4/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Kumar Kartikeya": {
    fair_price_cr: 1.24,
    price_range_low: 0.87,
    price_range_high: 1.74,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 56.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Mayank Markande": {
    fair_price_cr: 1.32,
    price_range_low: 0.92,
    price_range_high: 1.85,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 58.8/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Satvik Deswal": {
    fair_price_cr: 1.64,
    price_range_low: 1.15,
    price_range_high: 2.3,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 66.6/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Shivam Shukla": {
    fair_price_cr: 1.14,
    price_range_low: 0.8,
    price_range_high: 1.6,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 52.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Dan Lawrence": {
    fair_price_cr: 16.88,
    price_range_low: 11.82,
    price_range_high: 23.63,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS",
      "RCB",
      "GT"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 10 high-need franchises (composite 79.6/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "James Coles": {
    fair_price_cr: 5.49,
    price_range_low: 3.84,
    price_range_high: 7.69,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 77.4/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Keemo Paul": {
    fair_price_cr: 10.7,
    price_range_low: 7.49,
    price_range_high: 14.98,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 76.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Michael Bracewell": {
    fair_price_cr: 13.43,
    price_range_low: 9.4,
    price_range_high: 18.8,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: -0.15,
    rationale: "Calibrated against 8 high-need franchises (composite 74.1/100). Form adjustment -0.15 Cr; capped by richest interested team's usable purse."
  },
  "Nikhil Chaudhary": {
    fair_price_cr: 5.88,
    price_range_low: 4.12,
    price_range_high: 8.23,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 69.2/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Tom Curran": {
    fair_price_cr: 15.37,
    price_range_low: 10.76,
    price_range_high: 21.52,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS",
      "RCB",
      "GT"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 10 high-need franchises (composite 75.6/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Wiaan Mulder": {
    fair_price_cr: 16.88,
    price_range_low: 11.82,
    price_range_high: 23.63,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS",
      "RCB",
      "GT"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 10 high-need franchises (composite 79.6/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Will Sutherland": {
    fair_price_cr: 4.61,
    price_range_low: 3.23,
    price_range_high: 6.45,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 70.8/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Kuldeep Sen": {
    fair_price_cr: 4.41,
    price_range_low: 3.09,
    price_range_high: 6.17,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 69.2/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Mahli Beardman": {
    fair_price_cr: 19.52,
    price_range_low: 13.66,
    price_range_high: 27.33,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS",
      "RCB",
      "GT"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 10 high-need franchises (composite 86.2/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Riley Meredith": {
    fair_price_cr: 9.63,
    price_range_low: 6.74,
    price_range_high: 13.48,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 72.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Shamar Joseph": {
    fair_price_cr: 4.61,
    price_range_low: 3.23,
    price_range_high: 6.45,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 70.8/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Shivam Mavi": {
    fair_price_cr: 4.92,
    price_range_low: 3.44,
    price_range_high: 6.89,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 73.2/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Sonny Baker": {
    fair_price_cr: 18.78,
    price_range_low: 13.15,
    price_range_high: 26.29,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS",
      "RCB",
      "GT"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 10 high-need franchises (composite 84.4/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Spencer Johnson": {
    fair_price_cr: 16.27,
    price_range_low: 11.39,
    price_range_high: 22.78,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS",
      "RCB",
      "GT"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 10 high-need franchises (composite 78.0/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Umran Malik": {
    fair_price_cr: 4.92,
    price_range_low: 3.44,
    price_range_high: 6.89,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 73.2/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Aaryavir Sehwag": {
    fair_price_cr: 1.53,
    price_range_low: 1.07,
    price_range_high: 2.14,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 64.2/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Abhinav Manohar": {
    fair_price_cr: 1.14,
    price_range_low: 0.8,
    price_range_high: 1.6,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 52.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Ashwin Hebbar": {
    fair_price_cr: 1.14,
    price_range_low: 0.8,
    price_range_high: 1.6,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 52.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Atharva Taide": {
    fair_price_cr: 3.5,
    price_range_low: 2.45,
    price_range_high: 4.9,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS",
      "RCB",
      "GT"
    ],
    form_adjustment: 1.5,
    rationale: "Calibrated against 10 high-need franchises (composite 71.4/100). Form adjustment +1.50 Cr; capped by richest interested team's usable purse."
  },
  "Balasubramaniam Sachin": {
    fair_price_cr: 1.46,
    price_range_low: 1.02,
    price_range_high: 2.04,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 62.4/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Kodimela Himateja": {
    fair_price_cr: 1.38,
    price_range_low: 0.97,
    price_range_high: 1.93,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 60.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Shikhar Mohan": {
    fair_price_cr: 1.53,
    price_range_low: 1.07,
    price_range_high: 2.14,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 64.2/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Vihaan Malhotra": {
    fair_price_cr: 1.64,
    price_range_low: 1.15,
    price_range_high: 2.3,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 66.6/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Emanjot Singh Chahal": {
    fair_price_cr: 1.64,
    price_range_low: 1.15,
    price_range_high: 2.3,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 66.6/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Karan Lal": {
    fair_price_cr: 1.24,
    price_range_low: 0.87,
    price_range_high: 1.74,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 56.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Mangesh Yadav": {
    fair_price_cr: 1.56,
    price_range_low: 1.09,
    price_range_high: 2.18,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 64.8/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Md Kounain Quraishi": {
    fair_price_cr: 1.46,
    price_range_low: 1.02,
    price_range_high: 2.04,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 62.4/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Nachiket Bhute": {
    fair_price_cr: 1.24,
    price_range_low: 0.87,
    price_range_high: 1.74,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 56.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Samant Jakhar": {
    fair_price_cr: 1.46,
    price_range_low: 1.02,
    price_range_high: 2.04,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 62.4/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Sanvir Singh": {
    fair_price_cr: 1.14,
    price_range_low: 0.8,
    price_range_high: 1.6,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 52.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Yudhvir Singh": {
    fair_price_cr: 1.32,
    price_range_low: 0.92,
    price_range_high: 1.85,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 58.8/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Andries Gous": {
    fair_price_cr: 2.07,
    price_range_low: 1.45,
    price_range_high: 2.9,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: -0.15,
    rationale: "Calibrated against 8 high-need franchises (composite 56.5/100). Form adjustment -0.15 Cr; capped by richest interested team's usable purse."
  },
  "Aryan Juyal": {
    fair_price_cr: 1.38,
    price_range_low: 0.97,
    price_range_high: 1.93,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 60.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Harvansh Pangalia": {
    fair_price_cr: 1.53,
    price_range_low: 1.07,
    price_range_high: 2.14,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 64.2/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Harvik Desai": {
    fair_price_cr: 1.24,
    price_range_low: 0.87,
    price_range_high: 1.74,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 56.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Kunal Chandela": {
    fair_price_cr: 1.14,
    price_range_low: 0.8,
    price_range_high: 1.6,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 52.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Kunal Singh Rathore": {
    fair_price_cr: 1.46,
    price_range_low: 1.02,
    price_range_high: 2.04,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 62.4/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Robin Minz": {
    fair_price_cr: 1.56,
    price_range_low: 1.09,
    price_range_high: 2.18,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 64.8/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Ruchit Ahir": {
    fair_price_cr: 1.32,
    price_range_low: 0.92,
    price_range_high: 1.85,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 58.8/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Chetan Sakariya": {
    fair_price_cr: 1.24,
    price_range_low: 0.87,
    price_range_high: 1.74,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 56.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Harsh Raj": {
    fair_price_cr: 1.53,
    price_range_low: 1.07,
    price_range_high: 2.14,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 64.2/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Ishant Sharma": {
    fair_price_cr: 1.93,
    price_range_low: 1.35,
    price_range_high: 2.7,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: -0.15,
    rationale: "Calibrated against 8 high-need franchises (composite 53.3/100). Form adjustment -0.15 Cr; capped by richest interested team's usable purse."
  },
  "M Nidheesh": {
    fair_price_cr: 1.14,
    price_range_low: 0.8,
    price_range_high: 1.6,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: -0.15,
    rationale: "Calibrated against 8 high-need franchises (composite 50.9/100). Form adjustment -0.15 Cr; capped by richest interested team's usable purse."
  },
  "Rishabh Rajput": {
    fair_price_cr: 1.53,
    price_range_low: 1.07,
    price_range_high: 2.14,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 64.2/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Safvan Patel": {
    fair_price_cr: 1.24,
    price_range_low: 0.87,
    price_range_high: 1.74,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 56.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Simarjeet Singh": {
    fair_price_cr: 1.24,
    price_range_low: 0.87,
    price_range_high: 1.74,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 56.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Vivek Shelar": {
    fair_price_cr: 1.24,
    price_range_low: 0.87,
    price_range_high: 1.74,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 56.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Amit Kumar": {
    fair_price_cr: 1.56,
    price_range_low: 1.09,
    price_range_high: 2.18,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 64.8/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Jhathavedh Subramanyan": {
    fair_price_cr: 1.24,
    price_range_low: 0.87,
    price_range_high: 1.74,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 56.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Karthik B Nair": {
    fair_price_cr: 1.14,
    price_range_low: 0.8,
    price_range_high: 1.6,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 52.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Mohit Rathee": {
    fair_price_cr: 1.24,
    price_range_low: 0.87,
    price_range_high: 1.74,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 56.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Rahul Bhutra": {
    fair_price_cr: 1.38,
    price_range_low: 0.97,
    price_range_high: 1.93,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 60.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Rohan Bhutra": {
    fair_price_cr: 1.38,
    price_range_low: 0.97,
    price_range_high: 1.93,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 60.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Vignesh Puthur": {
    fair_price_cr: 1.32,
    price_range_low: 0.92,
    price_range_high: 1.85,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 58.8/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Vishal Nishad": {
    fair_price_cr: 1.64,
    price_range_low: 1.15,
    price_range_high: 2.3,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 66.6/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Daniel Sams": {
    fair_price_cr: 9.24,
    price_range_low: 6.47,
    price_range_high: 12.94,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: -0.15,
    rationale: "Calibrated against 8 high-need franchises (composite 70.9/100). Form adjustment -0.15 Cr; capped by richest interested team's usable purse."
  },
  "David Wiese": {
    fair_price_cr: 9.24,
    price_range_low: 6.47,
    price_range_high: 12.94,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: -0.15,
    rationale: "Calibrated against 8 high-need franchises (composite 70.9/100). Form adjustment -0.15 Cr; capped by richest interested team's usable purse."
  },
  "Matthew Forde": {
    fair_price_cr: 9.29,
    price_range_low: 6.5,
    price_range_high: 13.01,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 78.0/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Mohammad Nabi": {
    fair_price_cr: 5.64,
    price_range_low: 3.95,
    price_range_high: 7.9,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: -0.15,
    rationale: "Calibrated against 8 high-need franchises (composite 67.7/100). Form adjustment -0.15 Cr; capped by richest interested team's usable purse."
  },
  "Nqobani Mokoena": {
    fair_price_cr: 5.49,
    price_range_low: 3.84,
    price_range_high: 7.69,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 77.4/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Roston Chase": {
    fair_price_cr: 3.95,
    price_range_low: 2.77,
    price_range_high: 5.53,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: -0.15,
    rationale: "Calibrated against 8 high-need franchises (composite 65.3/100). Form adjustment -0.15 Cr; capped by richest interested team's usable purse."
  },
  "Adam Milne": {
    fair_price_cr: 15.71,
    price_range_low: 11,
    price_range_high: 21.99,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS",
      "RCB",
      "GT"
    ],
    form_adjustment: -0.15,
    rationale: "Calibrated against 10 high-need franchises (composite 76.5/100). Form adjustment -0.15 Cr; capped by richest interested team's usable purse."
  },
  "Blessing Muzarabani": {
    fair_price_cr: 4.41,
    price_range_low: 3.09,
    price_range_high: 6.17,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 69.2/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Dilshan Madushanka": {
    fair_price_cr: 4.92,
    price_range_low: 3.44,
    price_range_high: 6.89,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 73.2/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Fazalhaq Farooqi": {
    fair_price_cr: 16.88,
    price_range_low: 11.82,
    price_range_high: 23.63,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS",
      "RCB",
      "GT"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 10 high-need franchises (composite 79.6/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Gerald Coetzee": {
    fair_price_cr: 17.81,
    price_range_low: 12.47,
    price_range_high: 24.93,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS",
      "RCB",
      "GT"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 10 high-need franchises (composite 82.0/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Ottneil Baartman": {
    fair_price_cr: 5.64,
    price_range_low: 3.95,
    price_range_high: 7.9,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: -0.15,
    rationale: "Calibrated against 8 high-need franchises (composite 67.7/100). Form adjustment -0.15 Cr; capped by richest interested team's usable purse."
  },
  "Umesh Yadav": {
    fair_price_cr: 5.64,
    price_range_low: 3.95,
    price_range_high: 7.9,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: -0.15,
    rationale: "Calibrated against 8 high-need franchises (composite 67.7/100). Form adjustment -0.15 Cr; capped by richest interested team's usable purse."
  },
  "Will O'Rourke": {
    fair_price_cr: 17.97,
    price_range_low: 12.58,
    price_range_high: 25.16,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS",
      "RCB",
      "GT"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 10 high-need franchises (composite 82.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Ajay Mandal": {
    fair_price_cr: 1.19,
    price_range_low: 0.83,
    price_range_high: 1.67,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 54.8/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Aman Mokhade": {
    fair_price_cr: 1.24,
    price_range_low: 0.87,
    price_range_high: 1.74,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 56.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Ankit Kumar": {
    fair_price_cr: 1.24,
    price_range_low: 0.87,
    price_range_high: 1.74,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 56.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Anmolpreet Singh": {
    fair_price_cr: 1.24,
    price_range_low: 0.87,
    price_range_high: 1.74,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 56.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Jay Jain": {
    fair_price_cr: 1.46,
    price_range_low: 1.02,
    price_range_high: 2.04,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 62.4/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Manan Vohra": {
    fair_price_cr: 1.14,
    price_range_low: 0.8,
    price_range_high: 1.6,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: -0.15,
    rationale: "Calibrated against 8 high-need franchises (composite 50.9/100). Form adjustment -0.15 Cr; capped by richest interested team's usable purse."
  },
  "Paul Walter": {
    fair_price_cr: 1.91,
    price_range_low: 1.34,
    price_range_high: 2.67,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 52.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Rahul Kumar": {
    fair_price_cr: 1.53,
    price_range_low: 1.07,
    price_range_high: 2.14,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 64.2/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Arjun Rajput": {
    fair_price_cr: 1.53,
    price_range_low: 1.07,
    price_range_high: 2.14,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 64.2/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Ayush Vartak": {
    fair_price_cr: 1.53,
    price_range_low: 1.07,
    price_range_high: 2.14,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 64.2/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Deepesh Devendran": {
    fair_price_cr: 1.53,
    price_range_low: 1.07,
    price_range_high: 2.14,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 64.2/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Kartik Yadav": {
    fair_price_cr: 1.53,
    price_range_low: 1.07,
    price_range_high: 2.14,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 64.2/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Mohit Ulva": {
    fair_price_cr: 1.53,
    price_range_low: 1.07,
    price_range_high: 2.14,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 64.2/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "R S Ambrish": {
    fair_price_cr: 1.53,
    price_range_low: 1.07,
    price_range_high: 2.14,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 64.2/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Tripuresh Singh": {
    fair_price_cr: 1.46,
    price_range_low: 1.02,
    price_range_high: 2.04,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 62.4/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Varun Bisht": {
    fair_price_cr: 1.46,
    price_range_low: 1.02,
    price_range_high: 2.04,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 62.4/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Abhishek Pathak": {
    fair_price_cr: 1.14,
    price_range_low: 0.8,
    price_range_high: 1.6,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 52.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Aditya Raval": {
    fair_price_cr: 1.53,
    price_range_low: 1.07,
    price_range_high: 2.14,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 64.2/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Ashish Siwach": {
    fair_price_cr: 1.53,
    price_range_low: 1.07,
    price_range_high: 2.14,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 64.2/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Athish SR": {
    fair_price_cr: 1.53,
    price_range_low: 1.07,
    price_range_high: 2.14,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 64.2/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Dinesh Bana": {
    fair_price_cr: 1.53,
    price_range_low: 1.07,
    price_range_high: 2.14,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 64.2/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Hardik Tamore": {
    fair_price_cr: 1.24,
    price_range_low: 0.87,
    price_range_high: 1.74,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 56.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Rituraj Sharma": {
    fair_price_cr: 1.46,
    price_range_low: 1.02,
    price_range_high: 2.04,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 62.4/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Tushar Raheja": {
    fair_price_cr: 1.24,
    price_range_low: 0.87,
    price_range_high: 1.74,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 56.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Jakeem Pollard": {
    fair_price_cr: 2.04,
    price_range_low: 1.43,
    price_range_high: 2.86,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 64.2/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "KM Asif": {
    fair_price_cr: 1.14,
    price_range_low: 0.8,
    price_range_high: 1.6,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: -0.15,
    rationale: "Calibrated against 8 high-need franchises (composite 50.9/100). Form adjustment -0.15 Cr; capped by richest interested team's usable purse."
  },
  "Kuldip Yadav": {
    fair_price_cr: 1.19,
    price_range_low: 0.83,
    price_range_high: 1.67,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 54.8/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Navpreet Singh": {
    fair_price_cr: 1.38,
    price_range_low: 0.97,
    price_range_high: 1.93,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 60.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Pranav Ragavendra": {
    fair_price_cr: 1.53,
    price_range_low: 1.07,
    price_range_high: 2.14,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 64.2/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Sahil Bhaskar": {
    fair_price_cr: 1.53,
    price_range_low: 1.07,
    price_range_high: 2.14,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 64.2/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Sayan Ghosh": {
    fair_price_cr: 1.14,
    price_range_low: 0.8,
    price_range_high: 1.6,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: -0.15,
    rationale: "Calibrated against 8 high-need franchises (composite 50.9/100). Form adjustment -0.15 Cr; capped by richest interested team's usable purse."
  },
  "Tom Balkin": {
    fair_price_cr: 1.46,
    price_range_low: 1.02,
    price_range_high: 2.04,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 62.4/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Aniket Rahal": {
    fair_price_cr: 1.46,
    price_range_low: 1.02,
    price_range_high: 2.04,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 62.4/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Jassinder Singh": {
    fair_price_cr: 1.14,
    price_range_low: 0.8,
    price_range_high: 1.6,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 52.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Jikku Bright": {
    fair_price_cr: 1.14,
    price_range_low: 0.8,
    price_range_high: 1.6,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 52.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Jishan Adil": {
    fair_price_cr: 1.24,
    price_range_low: 0.87,
    price_range_high: 1.74,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 56.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Khairullah Nikmal": {
    fair_price_cr: 1.53,
    price_range_low: 1.07,
    price_range_high: 2.14,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 64.2/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Mayur Patel": {
    fair_price_cr: 1.38,
    price_range_low: 0.97,
    price_range_high: 1.93,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 60.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Ramesh Kumar": {
    fair_price_cr: 1.24,
    price_range_low: 0.87,
    price_range_high: 1.74,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 56.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Tejpreet Singh": {
    fair_price_cr: 1.24,
    price_range_low: 0.87,
    price_range_high: 1.74,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 56.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Chris Green": {
    fair_price_cr: 3.95,
    price_range_low: 2.77,
    price_range_high: 5.53,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: -0.15,
    rationale: "Calibrated against 8 high-need franchises (composite 65.3/100). Form adjustment -0.15 Cr; capped by richest interested team's usable purse."
  },
  "Dunith Wellalage": {
    fair_price_cr: 7.43,
    price_range_low: 5.2,
    price_range_high: 10.4,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 78.0/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Eathan Bosch": {
    fair_price_cr: 4.61,
    price_range_low: 3.23,
    price_range_high: 6.45,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 70.8/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Jason Smith": {
    fair_price_cr: 4.12,
    price_range_low: 2.88,
    price_range_high: 5.77,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 66.8/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Zak Foulkes": {
    fair_price_cr: 8.59,
    price_range_low: 6.01,
    price_range_high: 12.03,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS",
      "RCB",
      "GT"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 10 high-need franchises (composite 80.4/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Billy Stanlake": {
    fair_price_cr: 7.35,
    price_range_low: 5.14,
    price_range_high: 10.29,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 69.2/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Dushmantha Chameera": {
    fair_price_cr: 6.03,
    price_range_low: 4.22,
    price_range_high: 8.44,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: -0.15,
    rationale: "Calibrated against 8 high-need franchises (composite 70.1/100). Form adjustment -0.15 Cr; capped by richest interested team's usable purse."
  },
  "Kwena Maphaka": {
    fair_price_cr: 5.83,
    price_range_low: 4.08,
    price_range_high: 8.16,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 79.8/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Lizaad Williams": {
    fair_price_cr: 3.95,
    price_range_low: 2.77,
    price_range_high: 5.53,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: -0.15,
    rationale: "Calibrated against 8 high-need franchises (composite 65.3/100). Form adjustment -0.15 Cr; capped by richest interested team's usable purse."
  },
  "Matthew Fisher": {
    fair_price_cr: 6.56,
    price_range_low: 4.59,
    price_range_high: 9.18,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 73.2/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Aarya Desai": {
    fair_price_cr: 1.46,
    price_range_low: 1.02,
    price_range_high: 2.04,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 62.4/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Adarsh Singh": {
    fair_price_cr: 1.53,
    price_range_low: 1.07,
    price_range_high: 2.14,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 64.2/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Danish Malewar": {
    fair_price_cr: 1.56,
    price_range_low: 1.09,
    price_range_high: 2.18,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 64.8/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Parth Choudhary": {
    fair_price_cr: 1.53,
    price_range_low: 1.07,
    price_range_high: 2.14,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 64.2/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Rohan Kunnummal": {
    fair_price_cr: 1.24,
    price_range_low: 0.87,
    price_range_high: 1.74,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 56.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Sachin Yadav": {
    fair_price_cr: 1.53,
    price_range_low: 1.07,
    price_range_high: 2.14,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 64.2/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Salman Nizar": {
    fair_price_cr: 1.24,
    price_range_low: 0.87,
    price_range_high: 1.74,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 56.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Yajas Sharma": {
    fair_price_cr: 1.53,
    price_range_low: 1.07,
    price_range_high: 2.14,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 64.2/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Aman Bhadoriya": {
    fair_price_cr: 1.38,
    price_range_low: 0.97,
    price_range_high: 1.93,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 60.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Arjun Azad": {
    fair_price_cr: 1.38,
    price_range_low: 0.97,
    price_range_high: 1.93,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 60.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Aryaman Singh": {
    fair_price_cr: 1.46,
    price_range_low: 1.02,
    price_range_high: 2.04,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 62.4/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Maxwell Swaminathan": {
    fair_price_cr: 1.24,
    price_range_low: 0.87,
    price_range_high: 1.74,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 56.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Pugazhendi Akash": {
    fair_price_cr: 1.46,
    price_range_low: 1.02,
    price_range_high: 2.04,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 62.4/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Ritik Tada": {
    fair_price_cr: 1.46,
    price_range_low: 1.02,
    price_range_high: 2.04,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 62.4/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Sunny Sandhu": {
    fair_price_cr: 1.46,
    price_range_low: 1.02,
    price_range_high: 2.04,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 62.4/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Yash Kadam": {
    fair_price_cr: 1.24,
    price_range_low: 0.87,
    price_range_high: 1.74,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 56.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Anshuman Hooda": {
    fair_price_cr: 1.24,
    price_range_low: 0.87,
    price_range_high: 1.74,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 56.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Arbind Rai": {
    fair_price_cr: 1.38,
    price_range_low: 0.97,
    price_range_high: 1.93,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 60.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Atif Mushtaq": {
    fair_price_cr: 1.46,
    price_range_low: 1.02,
    price_range_high: 2.04,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 62.4/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Ishant Bhardwaj": {
    fair_price_cr: 1.46,
    price_range_low: 1.02,
    price_range_high: 2.04,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 62.4/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "JJ Basson": {
    fair_price_cr: 1.53,
    price_range_low: 1.07,
    price_range_high: 2.14,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 64.2/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Rakshan Readdi": {
    fair_price_cr: 1.24,
    price_range_low: 0.87,
    price_range_high: 1.74,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 56.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Vidwath Kaverappa": {
    fair_price_cr: 1.24,
    price_range_low: 0.87,
    price_range_high: 1.74,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 56.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Vijay Kumar": {
    fair_price_cr: 1.53,
    price_range_low: 1.07,
    price_range_high: 2.14,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 64.2/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Blair Tickner": {
    fair_price_cr: 5.64,
    price_range_low: 3.95,
    price_range_high: 7.9,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: -0.15,
    rationale: "Calibrated against 8 high-need franchises (composite 67.7/100). Form adjustment -0.15 Cr; capped by richest interested team's usable purse."
  },
  "Jayden Seales": {
    fair_price_cr: 11.49,
    price_range_low: 8.04,
    price_range_high: 16.09,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 79.2/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Matthew Potts": {
    fair_price_cr: 4.61,
    price_range_low: 3.23,
    price_range_high: 6.45,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 70.8/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Reece Topley": {
    fair_price_cr: 3.95,
    price_range_low: 2.77,
    price_range_high: 5.53,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: -0.15,
    rationale: "Calibrated against 8 high-need franchises (composite 65.3/100). Form adjustment -0.15 Cr; capped by richest interested team's usable purse."
  },
  "Richard Gleeson": {
    fair_price_cr: 9.86,
    price_range_low: 6.9,
    price_range_high: 13.8,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: -0.15,
    rationale: "Calibrated against 8 high-need franchises (composite 73.3/100). Form adjustment -0.15 Cr; capped by richest interested team's usable purse."
  },
  "Anirudh Singh": {
    fair_price_cr: 1.46,
    price_range_low: 1.02,
    price_range_high: 2.04,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 62.4/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Anmol Sharma": {
    fair_price_cr: 1.24,
    price_range_low: 0.87,
    price_range_high: 1.74,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 56.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Matthew de Villiers": {
    fair_price_cr: 1.24,
    price_range_low: 0.87,
    price_range_high: 1.74,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 56.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Musaif Ajaz": {
    fair_price_cr: 1.46,
    price_range_low: 1.02,
    price_range_high: 2.04,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 62.4/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Rahul Raj Namala": {
    fair_price_cr: 1.24,
    price_range_low: 0.87,
    price_range_high: 1.74,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 56.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Atharva Ankolekar": {
    fair_price_cr: 1.32,
    price_range_low: 0.92,
    price_range_high: 1.85,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 58.8/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Daksh Kamra": {
    fair_price_cr: 1.56,
    price_range_low: 1.09,
    price_range_high: 2.18,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 64.8/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Dev Lakra": {
    fair_price_cr: 1.46,
    price_range_low: 1.02,
    price_range_high: 2.04,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 62.4/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Eden Apple Tom": {
    fair_price_cr: 1.53,
    price_range_low: 1.07,
    price_range_high: 2.14,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 64.2/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Jordan Thompson": {
    fair_price_cr: 1.91,
    price_range_low: 1.34,
    price_range_high: 2.67,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 52.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Madhav Singh Pathania": {
    fair_price_cr: 1.24,
    price_range_low: 0.87,
    price_range_high: 1.74,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 56.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Sairaj Patil": {
    fair_price_cr: 1.14,
    price_range_low: 0.8,
    price_range_high: 1.6,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 52.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Swapnil Singh": {
    fair_price_cr: 1.16,
    price_range_low: 0.81,
    price_range_high: 1.62,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: -0.15,
    rationale: "Calibrated against 8 high-need franchises (composite 53.3/100). Form adjustment -0.15 Cr; capped by richest interested team's usable purse."
  },
  "Divansh Rawat": {
    fair_price_cr: 2.55,
    price_range_low: 1.78,
    price_range_high: 3.57,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 64.2/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Ganesh Suthar": {
    fair_price_cr: 1.46,
    price_range_low: 1.02,
    price_range_high: 2.04,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 62.4/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Jitender Rana": {
    fair_price_cr: 1.24,
    price_range_low: 0.87,
    price_range_high: 1.74,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 56.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Lalit Yadav": {
    fair_price_cr: 1.14,
    price_range_low: 0.8,
    price_range_high: 1.6,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 52.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Manit Jasrotia": {
    fair_price_cr: 1.46,
    price_range_low: 1.02,
    price_range_high: 2.04,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 62.4/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Parush Mandal": {
    fair_price_cr: 1.46,
    price_range_low: 1.02,
    price_range_high: 2.04,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 62.4/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Dheeraj Kumar": {
    fair_price_cr: 1.24,
    price_range_low: 0.87,
    price_range_high: 1.74,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 56.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "S Sooraj Varma": {
    fair_price_cr: 1.46,
    price_range_low: 1.02,
    price_range_high: 2.04,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 62.4/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Shubham Khajuria": {
    fair_price_cr: 1.14,
    price_range_low: 0.8,
    price_range_high: 1.6,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 52.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Sumeir Zaveri": {
    fair_price_cr: 1.46,
    price_range_low: 1.02,
    price_range_high: 2.04,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 62.4/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Yash Bhatia": {
    fair_price_cr: 1.53,
    price_range_low: 1.07,
    price_range_high: 2.14,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 64.2/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Aman Khan": {
    fair_price_cr: 1.19,
    price_range_low: 0.83,
    price_range_high: 1.67,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 54.8/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Atit Sheth": {
    fair_price_cr: 1.14,
    price_range_low: 0.8,
    price_range_high: 1.6,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 52.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Chiragvir Dhindsa": {
    fair_price_cr: 1.24,
    price_range_low: 0.87,
    price_range_high: 1.74,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 56.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Hrithik Shokeen": {
    fair_price_cr: 1.24,
    price_range_low: 0.87,
    price_range_high: 1.74,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 56.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Mayank Rawat": {
    fair_price_cr: 1.32,
    price_range_low: 0.92,
    price_range_high: 1.85,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 58.8/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Praveen Dubey": {
    fair_price_cr: 1.16,
    price_range_low: 0.81,
    price_range_high: 1.62,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: -0.15,
    rationale: "Calibrated against 8 high-need franchises (composite 53.3/100). Form adjustment -0.15 Cr; capped by richest interested team's usable purse."
  },
  "Tanush Kotian": {
    fair_price_cr: 1.24,
    price_range_low: 0.87,
    price_range_high: 1.74,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 56.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Yuvraj Chaudhary": {
    fair_price_cr: 1.38,
    price_range_low: 0.97,
    price_range_high: 1.93,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 60.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Ajay Yadav": {
    fair_price_cr: 1.24,
    price_range_low: 0.87,
    price_range_high: 1.74,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 56.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Gideon Peters": {
    fair_price_cr: 1.24,
    price_range_low: 0.87,
    price_range_high: 1.74,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 56.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Harsh Tanna": {
    fair_price_cr: 1.24,
    price_range_low: 0.87,
    price_range_high: 1.74,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 56.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Irfan Umair": {
    fair_price_cr: 1.14,
    price_range_low: 0.8,
    price_range_high: 1.6,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 52.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Sayed Irfan Aftab": {
    fair_price_cr: 1.46,
    price_range_low: 1.02,
    price_range_high: 2.04,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 62.4/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Sunil Kumar": {
    fair_price_cr: 1.14,
    price_range_low: 0.8,
    price_range_high: 1.6,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 52.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Divyansh Joshi": {
    fair_price_cr: 1.38,
    price_range_low: 0.97,
    price_range_high: 1.93,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 60.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Kartik Siddhu": {
    fair_price_cr: 1.53,
    price_range_low: 1.07,
    price_range_high: 2.14,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 64.2/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "R Rajkumar": {
    fair_price_cr: 1.14,
    price_range_low: 0.8,
    price_range_high: 1.6,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: -0.15,
    rationale: "Calibrated against 8 high-need franchises (composite 50.9/100). Form adjustment -0.15 Cr; capped by richest interested team's usable purse."
  },
  "Rajandeep Singh": {
    fair_price_cr: 1.46,
    price_range_low: 1.02,
    price_range_high: 2.04,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 62.4/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Sammar Gajjar": {
    fair_price_cr: 1.46,
    price_range_low: 1.02,
    price_range_high: 2.04,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 62.4/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Shubhang Hegde": {
    fair_price_cr: 1.24,
    price_range_low: 0.87,
    price_range_high: 1.74,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 56.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Vanshaj Sharma": {
    fair_price_cr: 1.46,
    price_range_low: 1.02,
    price_range_high: 2.04,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 62.4/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Yash Dabas": {
    fair_price_cr: 1.53,
    price_range_low: 1.07,
    price_range_high: 2.14,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 64.2/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Amshi de Silva": {
    fair_price_cr: 2.08,
    price_range_low: 1.46,
    price_range_high: 2.91,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 64.8/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Aryan Pandey": {
    fair_price_cr: 1.46,
    price_range_low: 1.02,
    price_range_high: 2.04,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 62.4/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Ashwanth Valthapa": {
    fair_price_cr: 1.38,
    price_range_low: 0.97,
    price_range_high: 1.93,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 60.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Harsh Tyagi": {
    fair_price_cr: 1.24,
    price_range_low: 0.87,
    price_range_high: 1.74,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 56.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Luckyraj Vaghela": {
    fair_price_cr: 1.46,
    price_range_low: 1.02,
    price_range_high: 2.04,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 62.4/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Mopada Ravikiran": {
    fair_price_cr: 1.46,
    price_range_low: 1.02,
    price_range_high: 2.04,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0.2,
    rationale: "Calibrated against 8 high-need franchises (composite 62.4/100). Form adjustment +0.20 Cr; capped by richest interested team's usable purse."
  },
  "Rohit Kumar": {
    fair_price_cr: 1.38,
    price_range_low: 0.97,
    price_range_high: 1.93,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 60.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Yash Rathod": {
    fair_price_cr: 1.24,
    price_range_low: 0.87,
    price_range_high: 1.74,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 56.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Ankit Dabas": {
    fair_price_cr: 1.14,
    price_range_low: 0.8,
    price_range_high: 1.6,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: -0.15,
    rationale: "Calibrated against 8 high-need franchises (composite 50.9/100). Form adjustment -0.15 Cr; capped by richest interested team's usable purse."
  },
  "Irfan ul-Haq": {
    fair_price_cr: 1.14,
    price_range_low: 0.8,
    price_range_high: 1.6,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 52.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Jitender Pal": {
    fair_price_cr: 1.24,
    price_range_low: 0.87,
    price_range_high: 1.74,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 56.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Jonty Sidhu": {
    fair_price_cr: 1.24,
    price_range_low: 0.87,
    price_range_high: 1.74,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 56.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Pavan Shankar": {
    fair_price_cr: 1.24,
    price_range_low: 0.87,
    price_range_high: 1.74,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 56.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Rohan Rana": {
    fair_price_cr: 1.38,
    price_range_low: 0.97,
    price_range_high: 1.93,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 60.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Siddhant Bansal": {
    fair_price_cr: 1.24,
    price_range_low: 0.87,
    price_range_high: 1.74,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 56.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  },
  "Sumit Sharma": {
    fair_price_cr: 1.24,
    price_range_low: 0.87,
    price_range_high: 1.74,
    demand_teams: [
      "LSG",
      "KKR",
      "SRH",
      "DC",
      "MI",
      "CSK",
      "RR",
      "PBKS"
    ],
    form_adjustment: 0,
    rationale: "Calibrated against 8 high-need franchises (composite 56.4/100). Form adjustment +0.00 Cr; capped by richest interested team's usable purse."
  }
};

// src/engine/aiEngine.ts
var AI_CONFIG = {
  aggressionWeight: 1,
  scarcityWeight: 0.45,
  needThreshold: 0.18,
  eliteValueThreshold: 78,
  jumpBidChance: 0.08,
  dropOutNoiseRange: 0.08,
  // +/- 8%
  acceleratedDiscount: 0.65
};
function seededHash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % 1e3 / 1e3;
}
function deriveTeamPersonality(team, audit, leagueAvgPursePerSlot) {
  const slots = Math.max(1, audit.slotsLeft);
  const pursePerSlot = audit.usablePurseCr / slots;
  const purseRatio = Math.min(2, pursePerSlot / Math.max(1, leagueAvgPursePerSlot));
  const variance = (seededHash(team.code) - 0.5) * 0.16;
  const aggression = Math.min(1, Math.max(0.15, 0.35 + (purseRatio - 1) * 0.35 + variance));
  const patience = Math.min(1, Math.max(0.15, 1 - aggression * 0.6 + (audit.minSlotsNeeded > 3 ? 0.15 : 0)));
  const starBias = Math.min(1, Math.max(0.2, 0.3 + (pursePerSlot > 5 ? 0.35 : 0.1) + variance));
  const youthBias = Math.min(1, Math.max(0.2, 0.45 + (pursePerSlot < 3 ? 0.25 : 0) - variance));
  const risk = Math.min(1, Math.max(0.15, 0.3 + audit.xiHoles / 13 * 0.4 + variance));
  return {
    aggression: Number(aggression.toFixed(2)),
    patience: Number(patience.toFixed(2)),
    starBias: Number(starBias.toFixed(2)),
    youthBias: Number(youthBias.toFixed(2)),
    risk: Number(risk.toFixed(2))
  };
}
function estimatePlayerQuality(player) {
  if (player.t20_rating !== null) return player.t20_rating;
  let base = 54;
  if (player.status === "Capped") base = 66;
  else if (player.status === "Associate") base = 58;
  else if (!player.overseas && player.status === "Uncapped") base = 58;
  if (player.base_price_cr >= 2) base += 12;
  else if (player.base_price_cr >= 1.5) base += 9;
  else if (player.base_price_cr >= 1) base += 6;
  else if (player.base_price_cr >= 0.75) base += 4;
  else if (!player.overseas && player.base_price_cr <= 0.5) base += 4;
  if (player.age !== null) {
    if (player.age <= 24) base += 6;
    else if (player.age >= 33) base -= (player.age - 32) * 3;
  }
  if (player.previous_team) base += 3;
  return Math.min(95, Math.max(40, base));
}
function computeMaxWillingPrice(player, _team, audit, personality, scarcity, rules2, isAccelerated) {
  const quality = estimatePlayerQuality(player);
  const needScore = getPlayerNeedScore(player, audit);
  const scarcityScore = getPlayerScarcity(player, scarcity);
  const dossier = player_dossiers_default[player.name];
  const anchor = price_anchors_default[player.name];
  const fairPrice = anchor?.fair_price_cr ?? player.base_price_cr;
  const formScore = dossier?.form_score ?? quality;
  const riskScore = dossier?.risk_score ?? 30;
  let rawValue = fairPrice * (0.6 + needScore * 0.85);
  rawValue *= 1 + scarcityScore * AI_CONFIG.scarcityWeight * 0.5;
  rawValue *= 1 + (formScore - 65) * 6e-3 - (riskScore - 30) * 3e-3;
  if (!player.overseas && player.status === "Uncapped" && player.base_price_cr <= 0.5 && audit.slotsLeft > 0) {
    rawValue = Math.max(rawValue, player.base_price_cr * (1.4 + audit.slotsLeft * 0.15));
  }
  if (quality >= 78) rawValue *= 0.9 + personality.starBias * 0.35;
  if (player.age !== null && player.age <= 24) rawValue *= 0.95 + personality.youthBias * 0.2;
  rawValue *= 0.85 + personality.aggression * 0.3 * AI_CONFIG.aggressionWeight;
  const slots = Math.max(1, audit.slotsLeft);
  const maxShare = slots <= 2 ? 0.92 : slots <= 4 ? 0.65 : 0.48;
  const budgetCap = Math.min(audit.usablePurseCr * maxShare, rules2.purse_cap_cr);
  if (isAccelerated) {
    rawValue *= AI_CONFIG.acceleratedDiscount;
  }
  const maxPriceCr = Number(Math.min(budgetCap, Math.max(0, rawValue)).toFixed(2));
  return { maxPriceCr, needScore, scarcityScore, quality };
}
function evaluateAIBid(player, nextBidCr, currentBidderCode, teams, humanTeamCodes, scarcity, rules2, isAccelerated) {
  const audits = /* @__PURE__ */ new Map();
  let totalUsable = 0;
  let totalSlots = 0;
  for (const t of teams) {
    const a = auditTeamSquad(t, rules2);
    audits.set(t.code, a);
    totalUsable += a.usablePurseCr;
    totalSlots += a.slotsLeft;
  }
  const leagueAvgPursePerSlot = totalUsable / Math.max(1, totalSlots);
  const decisions = [];
  for (const team of teams) {
    if (humanTeamCodes.has(team.code)) continue;
    if (team.code === currentBidderCode) {
      decisions.push({
        teamCode: team.code,
        shouldBid: false,
        maxWillingPriceCr: 0,
        reason: "Already leading bid"
      });
      continue;
    }
    const afford = canTeamAffordBid(team, player, nextBidCr, rules2);
    if (!afford.ok) {
      decisions.push({
        teamCode: team.code,
        shouldBid: false,
        maxWillingPriceCr: 0,
        reason: afford.reason || "Cannot afford"
      });
      continue;
    }
    const audit = audits.get(team.code);
    const personality = deriveTeamPersonality(team, audit, leagueAvgPursePerSlot);
    const { maxPriceCr, needScore, scarcityScore, quality } = computeMaxWillingPrice(
      player,
      team,
      audit,
      personality,
      scarcity,
      rules2,
      isAccelerated
    );
    const isElite = quality >= AI_CONFIG.eliteValueThreshold;
    const isAffordableIndianFill = !player.overseas && player.status === "Uncapped" && player.base_price_cr <= 0.5 && audit.slotsLeft > 0;
    if (needScore < AI_CONFIG.needThreshold && !isElite && !isAffordableIndianFill && audit.minSlotsNeeded === 0) {
      decisions.push({
        teamCode: team.code,
        shouldBid: false,
        maxWillingPriceCr: maxPriceCr,
        reason: `Low need (${(needScore * 100).toFixed(0)}%) & min squad met`
      });
      continue;
    }
    const noise = 1 + (Math.random() * 2 - 1) * AI_CONFIG.dropOutNoiseRange;
    const effectiveMax = maxPriceCr * noise;
    if (nextBidCr <= effectiveMax) {
      const isJump = currentBidderCode !== null && effectiveMax - nextBidCr > 1.5 && Math.random() < AI_CONFIG.jumpBidChance * personality.aggression;
      decisions.push({
        teamCode: team.code,
        shouldBid: true,
        maxWillingPriceCr: maxPriceCr,
        reason: `Need ${(needScore * 100).toFixed(0)}% | Scarcity ${(scarcityScore * 100).toFixed(0)}% | Max \u20B9${maxPriceCr.toFixed(2)}Cr`,
        isJumpBid: isJump
      });
    } else {
      decisions.push({
        teamCode: team.code,
        shouldBid: false,
        maxWillingPriceCr: maxPriceCr,
        reason: `Price \u20B9${nextBidCr.toFixed(2)}Cr > Max \u20B9${maxPriceCr.toFixed(2)}Cr`
      });
    }
  }
  return decisions;
}

// src/engine/headlessSim.ts
function resolvePlayerHeadless(player, teams, scarcity, rules2, humanTeamCodes = /* @__PURE__ */ new Set(), isAccelerated = false) {
  let currentBidCr = player.base_price_cr;
  let currentBidder = null;
  let guard = 0;
  while (guard < 120) {
    guard++;
    const nextBidCr = currentBidder === null ? player.base_price_cr : getNextBidCr(currentBidCr, rules2);
    const decisions = evaluateAIBid(
      player,
      nextBidCr,
      currentBidder,
      teams,
      humanTeamCodes,
      scarcity,
      rules2,
      isAccelerated
    );
    const willing = decisions.filter((d) => d.shouldBid);
    if (willing.length === 0) break;
    const chosen = willing[Math.floor(Math.random() * willing.length)];
    currentBidder = chosen.teamCode;
    currentBidCr = chosen.isJumpBid ? getNextBidCr(nextBidCr, rules2) : nextBidCr;
  }
  return { soldTo: currentBidder, priceCr: currentBidder ? currentBidCr : 0 };
}

// scripts/calibrate.ts
var N = Number(process.argv[2] || 1e3);
var rules = JSON.parse(fs.readFileSync("data/rules.json", "utf8"));
var teamsRaw = JSON.parse(fs.readFileSync("data/teams.json", "utf8"));
var poolRaw = JSON.parse(fs.readFileSync("data/auction_pool.json", "utf8"));
var anchors = JSON.parse(fs.readFileSync("data/price_anchors.json", "utf8"));
var playerPrices = {};
var teamSpends = {};
var brokenSquads = 0;
for (let run = 0; run < N; run++) {
  const simTeams = Object.values(teamsRaw).map((t) => ({
    ...t,
    color: "#000",
    secondaryColor: "#fff",
    initial_purse_cr: t.remaining_purse_cr,
    squad: t.squad.map((p) => ({ ...p }))
  }));
  const simPool = poolRaw.map((p) => ({ ...p, isSold: false, isUnsold: false }));
  const scarcity = analyzeRemainingPool(simPool);
  for (const player of simPool) {
    const { soldTo, priceCr } = resolvePlayerHeadless(player, simTeams, scarcity, rules);
    if (soldTo) {
      const t = simTeams.find((x) => x.code === soldTo);
      t.remaining_purse_cr = Number((t.remaining_purse_cr - priceCr).toFixed(2));
      if (player.overseas) t.overseas_count++;
      t.squad.push({
        name: player.name,
        price_cr: priceCr,
        price_lakhs: Math.round(priceCr * 100),
        overseas: player.overseas,
        traded: false,
        role: player.role,
        batting_style: player.batting_style,
        bowling_style: player.bowling_style,
        verified: true
      });
      playerPrices[player.name] = playerPrices[player.name] || [];
      playerPrices[player.name].push(priceCr);
    }
  }
  for (const t of simTeams) {
    if (t.remaining_purse_cr < 0 || t.squad.length > rules.squad_max || t.overseas_count > rules.overseas_max) {
      brokenSquads++;
    }
    teamSpends[t.code] = teamSpends[t.code] || [];
    teamSpends[t.code].push(Number((t.initial_purse_cr - t.remaining_purse_cr).toFixed(2)));
  }
}
var flagged = [];
for (const [name, prices] of Object.entries(playerPrices)) {
  if (prices.length < 5) continue;
  const mean = prices.reduce((a, b) => a + b, 0) / prices.length;
  const anchor = anchors[name]?.fair_price_cr || 0.3;
  const dev = Math.abs(mean - anchor) / Math.max(0.3, anchor);
  if (dev > 0.25) {
    flagged.push(`- **${name}**: mean \u20B9${mean.toFixed(2)}Cr vs anchor \u20B9${anchor.toFixed(2)}Cr (${(dev * 100).toFixed(0)}% dev)`);
  }
}
var lines = [
  `# IPL 2027 Auction Calibration Report (${N} Simulations)`,
  ``,
  `- **Simulations Run**: ${N}`,
  `- **Broken Squads / Overspends**: ${brokenSquads}`,
  `- **Players Deviating >25% from Anchor**: ${flagged.length}`,
  ``,
  `## Team Average Spend`,
  ...Object.entries(teamSpends).map(([code, sp]) => {
    const avg = sp.reduce((a, b) => a + b, 0) / sp.length;
    return `- **${code}**: avg \u20B9${avg.toFixed(2)} Cr`;
  }),
  ``,
  `## Flagged Deviations (>25% from Anchor, min 5 sales)`,
  ...flagged.length ? flagged.slice(0, 30) : ["- None"]
];
fs.writeFileSync("calibration_report.md", lines.join("\n"), "utf8");
console.log(`Wrote calibration_report.md (${N} runs, ${brokenSquads} broken squads, ${flagged.length} flagged).`);
