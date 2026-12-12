// scripts/run_tests.ts
import assert from "node:assert/strict";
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
function getEffectivePlayerPayoutCr(bidCr, isOverseas, rules2) {
  if (isOverseas && rules2.overseas_salary_cap.enabled) {
    return Math.min(bidCr, rules2.overseas_salary_cap.max_player_payout_cr);
  }
  return bidCr;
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
  const roles2 = [];
  if (role.includes("WICKETKEEPER") || set.includes("WK")) {
    roles2.push("wicketkeeper");
    roles2.push("middle_order");
  } else if (role.includes("ALL-ROUNDER") || role.includes("ALLROUNDER") || set.includes("AL")) {
    if (subtype === "pace" || bowl.includes("FAST") || bowl.includes("MEDIUM")) {
      roles2.push("pace_allrounder");
      roles2.push("finisher");
    } else {
      roles2.push("spin_allrounder");
      roles2.push("middle_order");
    }
  } else if (role.includes("BOWLER") || set.includes("FA") || set.includes("SP")) {
    if (subtype === "pace" || bowl.includes("FAST") || bowl.includes("MEDIUM") || set.includes("FA")) {
      roles2.push("pace_bowler");
      if (bowl.includes("FAST")) roles2.push("death_bowler");
      else roles2.push("powerplay_bowler");
    } else if (subtype === "off-spin" || bowl.includes("OFF SPIN")) {
      roles2.push("off_spin");
    } else if (subtype === "wrist-spin" || bowl.includes("LEG SPIN") || bowl.includes("WRIST")) {
      roles2.push("wrist_spin");
    } else if (subtype === "left-arm spin" || bowl.includes("SLOW ORTHODOX")) {
      roles2.push("left_arm_spin");
    } else {
      roles2.push("pace_bowler");
    }
  } else if (role.includes("BATTER") || set.includes("BA")) {
    roles2.push("opener");
    roles2.push("top_order");
  }
  return roles2;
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
function classifySubRole(player) {
  const role = (player.role || "").toUpperCase();
  const bowl = (player.bowling_style || "").toUpperCase();
  const sub = (player.bowling_subtype || "").toLowerCase();
  const set = (player.set || "").toUpperCase();
  if (role.includes("WICKETKEEPER") || set.includes("WK")) return "WK_BATTER";
  if (role.includes("ALL-ROUNDER") || set.includes("AL")) {
    return sub === "pace" || bowl.includes("FAST") || bowl.includes("MEDIUM") ? "PACE_ALLROUNDER" : "SPIN_ALLROUNDER";
  }
  if (role.includes("BOWLER") || set.includes("FA") || set.includes("SP")) {
    if (sub === "pace" || bowl.includes("FAST") || bowl.includes("MEDIUM") || set.includes("FA")) {
      return bowl.includes("FAST") ? "DEATH_PACER" : "NEW_BALL_PACER";
    }
    return sub === "wrist-spin" || bowl.includes("LEG SPIN") ? "WRIST_SPIN" : "FINGER_SPIN";
  }
  return set.includes("BA1") || set.includes("UBA1") ? "TOP_ORDER_BAT" : "MIDDLE_FINISHER";
}
var SUB_ROLES = [
  "TOP_ORDER_BAT",
  "MIDDLE_FINISHER",
  "WK_BATTER",
  "PACE_ALLROUNDER",
  "SPIN_ALLROUNDER",
  "NEW_BALL_PACER",
  "DEATH_PACER",
  "WRIST_SPIN",
  "FINGER_SPIN"
];
function estimateRetainedQuality(priceCr) {
  if (priceCr >= 12) return 88;
  if (priceCr >= 6) return 82;
  if (priceCr >= 2) return 76;
  return 68;
}
function getSubRoleNeed(team, player) {
  const subRole = classifySubRole(player);
  let count = 0;
  let maxQuality = 0;
  team.squad.forEach((p, idx) => {
    const pSub = p.role ? classifySubRole(p) : SUB_ROLES[idx % SUB_ROLES.length];
    if (pSub === subRole) {
      count++;
      const q = estimateRetainedQuality(p.price_cr);
      if (q > maxQuality) maxQuality = q;
    }
  });
  const surplusCap = subRole === "WK_BATTER" ? 2 : 3;
  if (count >= surplusCap) return { need: 0, tier: "SURPLUS", count };
  if (count === 0) return { need: 1, tier: "STARTER_GAP", count };
  if (maxQuality < 82) return { need: 0.8, tier: "XI_UPGRADE", count };
  return { need: 0.58, tier: "ROTATION_COVER", count };
}

// src/engine/poolAnalysis.ts
function analyzeRemainingPool(remainingPool) {
  const roleCounts = Object.fromEntries(ALL_GRANULAR_ROLES.map((r) => [r, 0]));
  for (const p of remainingPool) {
    if (p.isSold || p.isUnsold) continue;
    const roles2 = classifyPlayerRoles(p);
    for (const r of roles2) {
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

// data/player_form.json
var player_form_default = {
  "Atharva Taide": {
    form_score: 0.664,
    form_trend: 1.03,
    confidence: 1,
    sample_innings: 9,
    flags: {
      breakout: false,
      emerging: true,
      slump: false
    },
    recent_summary: "SMAT 537r @ SR 157 vs par 138"
  },
  "Mohammed Azharuddeen": {
    form_score: 0.73,
    form_trend: 1.5,
    confidence: 1,
    sample_innings: 8,
    flags: {
      breakout: false,
      emerging: true,
      slump: false
    },
    recent_summary: "SMAT 448r @ SR 177 vs par 138"
  },
  "Yash Dhull": {
    form_score: 0.77,
    form_trend: 1.79,
    confidence: 1,
    sample_innings: 8,
    flags: {
      breakout: true,
      emerging: false,
      slump: false
    },
    recent_summary: "SMAT 447r @ SR 184 vs par 138"
  },
  "Satyanarayana Raju": {
    form_score: 0.922,
    form_trend: 2.87,
    confidence: 1,
    sample_innings: 8,
    flags: {
      breakout: true,
      emerging: false,
      slump: false
    },
    recent_summary: "SMAT 23w @ Econ 7.13"
  },
  "Raj Limbani": {
    form_score: 0.896,
    form_trend: 2.69,
    confidence: 1,
    sample_innings: 8,
    flags: {
      breakout: true,
      emerging: false,
      slump: false
    },
    recent_summary: "SMAT 15w @ Econ 7.38"
  }
};

// data/player_hype.json
var player_hype_default = {
  "Bevon Jacobs": {
    hype: 0.846,
    fair_price_cr: 18.78,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Daryl Mitchell": {
    hype: 0.74,
    fair_price_cr: 13.43,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Jake Fraser-McGurk": {
    hype: 0.846,
    fair_price_cr: 18.78,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Karun Nair": {
    hype: 0.676,
    fair_price_cr: 4.23,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Pathum Nissanka": {
    hype: 0.732,
    fair_price_cr: 4.92,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Shimron Hetmyer": {
    hype: 0.78,
    fair_price_cr: 16.27,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Sineth Jayawardena": {
    hype: 0.776,
    fair_price_cr: 5.49,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Ben Stokes": {
    hype: 0.74,
    fair_price_cr: 13.43,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Deepak Hooda": {
    hype: 0.668,
    fair_price_cr: 4.12,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Dian Forrester": {
    hype: 0.732,
    fair_price_cr: 4.92,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Duan Jansen": {
    hype: 0.732,
    fair_price_cr: 6.56,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Nathan Smith": {
    hype: 0.732,
    fair_price_cr: 6.56,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Rachin Ravindra": {
    hype: 0.82,
    fair_price_cr: 17.81,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Shamar Springer": {
    hype: 0.708,
    fair_price_cr: 4.61,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Wanindu Hasaranga": {
    hype: 0.82,
    fair_price_cr: 17.81,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Connor Esterhuizen": {
    hype: 0.76,
    fair_price_cr: 5.3,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Kusal Mendis": {
    hype: 0.692,
    fair_price_cr: 5.88,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Rahul Tripathi": {
    hype: 0.676,
    fair_price_cr: 4.23,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Shai Hope": {
    hype: 0.74,
    fair_price_cr: 13.43,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Akash Deep": {
    hype: 0.716,
    fair_price_cr: 6.28,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Anrich Nortje": {
    hype: 0.764,
    fair_price_cr: 15.71,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Avesh Khan": {
    hype: 0.78,
    fair_price_cr: 16.27,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Deepak Chahar": {
    hype: 0.764,
    fair_price_cr: 15.71,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Jaydev Unadkat": {
    hype: 0.7,
    fair_price_cr: 6.03,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Matheesha Pathirana": {
    hype: 0.87,
    fair_price_cr: 19.77,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Trent Boult": {
    hype: 0.764,
    fair_price_cr: 15.71,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Tushar Deshpande": {
    hype: 0.716,
    fair_price_cr: 6.28,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Allah Mohammad Ghazanfar": {
    hype: 0.856,
    fair_price_cr: 14.39,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Arab Gul": {
    hype: 0.776,
    fair_price_cr: 5.49,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Maheesh Theekshana": {
    hype: 0.732,
    fair_price_cr: 6.56,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Mujeeb Ur Rahman": {
    hype: 0.796,
    fair_price_cr: 16.88,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Himmat Singh": {
    hype: 0.548,
    fair_price_cr: 1.19,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Mahipal Lomror": {
    hype: 0.588,
    fair_price_cr: 1.76,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Nitish Rana": {
    hype: 0.531,
    fair_price_cr: 1.93,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Pukhraj Mann": {
    hype: 0.604,
    fair_price_cr: 1.38,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Sahil Parakh": {
    hype: 0.668,
    fair_price_cr: 1.64,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Shahrukh Khan": {
    hype: 0.548,
    fair_price_cr: 1.19,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Uday Saharan": {
    hype: 0.644,
    fair_price_cr: 1.53,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Yash Dhull": {
    hype: 0.758,
    fair_price_cr: 3.5,
    buzz_modifier: 0.08,
    availability: 1,
    variance_sigma: 0.28
  },
  "Khilan Patel": {
    hype: 0.644,
    fair_price_cr: 1.53,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Krish Bhagat": {
    hype: 0.668,
    fair_price_cr: 1.64,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "M Hemanth Reddy": {
    hype: 0.626,
    fair_price_cr: 1.46,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Manvanth Kumar": {
    hype: 0.626,
    fair_price_cr: 1.46,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Nehal Wadhera": {
    hype: 0.588,
    fair_price_cr: 1.32,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Prashant Veer": {
    hype: 0.668,
    fair_price_cr: 1.64,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Sukhdeep Singh Bajwa": {
    hype: 0.564,
    fair_price_cr: 1.24,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Vikalp Tiwari": {
    hype: 0.644,
    fair_price_cr: 1.53,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Abishek Porel": {
    hype: 0.65,
    fair_price_cr: 2.08,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Bipin Saurabh": {
    hype: 0.564,
    fair_price_cr: 1.24,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Mohammed Azharuddeen": {
    hype: 0.684,
    fair_price_cr: 3.5,
    buzz_modifier: 0.08,
    availability: 1,
    variance_sigma: 0.28
  },
  "Ravi Singh": {
    hype: 0.628,
    fair_price_cr: 1.47,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "SDNV Prasad": {
    hype: 0.626,
    fair_price_cr: 1.46,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Siddharth Joon": {
    hype: 0.644,
    fair_price_cr: 1.53,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Tejasvi Dahiya": {
    hype: 0.65,
    fair_price_cr: 1.56,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Yash Dalal": {
    hype: 0.644,
    fair_price_cr: 1.53,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Abhilash Shetty": {
    hype: 0.564,
    fair_price_cr: 1.24,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Mohammed Izhar": {
    hype: 0.626,
    fair_price_cr: 1.46,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Money Grewal": {
    hype: 0.564,
    fair_price_cr: 1.24,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Naman Tiwari": {
    hype: 0.668,
    fair_price_cr: 1.64,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Onkar Tarmale": {
    hype: 0.65,
    fair_price_cr: 1.56,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Pratyush Kumar": {
    hype: 0.644,
    fair_price_cr: 1.53,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Raj Limbani": {
    hype: 0.765,
    fair_price_cr: 3.5,
    buzz_modifier: 0.08,
    availability: 1,
    variance_sigma: 0.28
  },
  "Satyanarayana Raju": {
    hype: 0.735,
    fair_price_cr: 3.5,
    buzz_modifier: 0.08,
    availability: 1,
    variance_sigma: 0.28
  },
  "Badal Rawat": {
    hype: 0.644,
    fair_price_cr: 1.53,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Bailapudi Yeswanth": {
    hype: 0.644,
    fair_price_cr: 1.53,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Gurdeep Singh Sodhi": {
    hype: 0.564,
    fair_price_cr: 1.24,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Kartik Chadha": {
    hype: 0.626,
    fair_price_cr: 1.46,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Kumar Kartikeya": {
    hype: 0.564,
    fair_price_cr: 1.24,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Mayank Markande": {
    hype: 0.588,
    fair_price_cr: 1.32,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Satvik Deswal": {
    hype: 0.668,
    fair_price_cr: 1.64,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Shivam Shukla": {
    hype: 0.524,
    fair_price_cr: 1.14,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Dan Lawrence": {
    hype: 0.796,
    fair_price_cr: 16.88,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "James Coles": {
    hype: 0.776,
    fair_price_cr: 5.49,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Keemo Paul": {
    hype: 0.764,
    fair_price_cr: 10.7,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Michael Bracewell": {
    hype: 0.74,
    fair_price_cr: 13.43,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Nikhil Chaudhary": {
    hype: 0.692,
    fair_price_cr: 5.88,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Tom Curran": {
    hype: 0.756,
    fair_price_cr: 15.37,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Wiaan Mulder": {
    hype: 0.796,
    fair_price_cr: 16.88,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Will Sutherland": {
    hype: 0.708,
    fair_price_cr: 4.61,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Kuldeep Sen": {
    hype: 0.692,
    fair_price_cr: 4.41,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Mahli Beardman": {
    hype: 0.864,
    fair_price_cr: 19.52,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Riley Meredith": {
    hype: 0.724,
    fair_price_cr: 9.63,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Shamar Joseph": {
    hype: 0.708,
    fair_price_cr: 4.61,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Shivam Mavi": {
    hype: 0.732,
    fair_price_cr: 4.92,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Sonny Baker": {
    hype: 0.846,
    fair_price_cr: 18.78,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Spencer Johnson": {
    hype: 0.78,
    fair_price_cr: 16.27,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Umran Malik": {
    hype: 0.732,
    fair_price_cr: 4.92,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Aaryavir Sehwag": {
    hype: 0.644,
    fair_price_cr: 1.53,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Abhinav Manohar": {
    hype: 0.524,
    fair_price_cr: 1.14,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Ashwin Hebbar": {
    hype: 0.524,
    fair_price_cr: 1.14,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Atharva Taide": {
    hype: 0.729,
    fair_price_cr: 3.5,
    buzz_modifier: 0.08,
    availability: 1,
    variance_sigma: 0.28
  },
  "Balasubramaniam Sachin": {
    hype: 0.626,
    fair_price_cr: 1.46,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Kodimela Himateja": {
    hype: 0.604,
    fair_price_cr: 1.38,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Shikhar Mohan": {
    hype: 0.644,
    fair_price_cr: 1.53,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Vihaan Malhotra": {
    hype: 0.668,
    fair_price_cr: 1.64,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Emanjot Singh Chahal": {
    hype: 0.668,
    fair_price_cr: 1.64,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Karan Lal": {
    hype: 0.564,
    fair_price_cr: 1.24,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Mangesh Yadav": {
    hype: 0.65,
    fair_price_cr: 1.56,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Md Kounain Quraishi": {
    hype: 0.626,
    fair_price_cr: 1.46,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Nachiket Bhute": {
    hype: 0.564,
    fair_price_cr: 1.24,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Samant Jakhar": {
    hype: 0.626,
    fair_price_cr: 1.46,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Sanvir Singh": {
    hype: 0.524,
    fair_price_cr: 1.14,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Yudhvir Singh": {
    hype: 0.588,
    fair_price_cr: 1.32,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Andries Gous": {
    hype: 0.564,
    fair_price_cr: 2.07,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Aryan Juyal": {
    hype: 0.604,
    fair_price_cr: 1.38,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Harvansh Pangalia": {
    hype: 0.644,
    fair_price_cr: 1.53,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Harvik Desai": {
    hype: 0.564,
    fair_price_cr: 1.24,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Kunal Chandela": {
    hype: 0.524,
    fair_price_cr: 1.14,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Kunal Singh Rathore": {
    hype: 0.626,
    fair_price_cr: 1.46,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Robin Minz": {
    hype: 0.65,
    fair_price_cr: 1.56,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Ruchit Ahir": {
    hype: 0.588,
    fair_price_cr: 1.32,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Chetan Sakariya": {
    hype: 0.564,
    fair_price_cr: 1.24,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Harsh Raj": {
    hype: 0.644,
    fair_price_cr: 1.53,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Ishant Sharma": {
    hype: 0.531,
    fair_price_cr: 1.93,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "M Nidheesh": {
    hype: 0.507,
    fair_price_cr: 1.14,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Rishabh Rajput": {
    hype: 0.644,
    fair_price_cr: 1.53,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Safvan Patel": {
    hype: 0.564,
    fair_price_cr: 1.24,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Simarjeet Singh": {
    hype: 0.564,
    fair_price_cr: 1.24,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Vivek Shelar": {
    hype: 0.564,
    fair_price_cr: 1.24,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Amit Kumar": {
    hype: 0.65,
    fair_price_cr: 1.56,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Jhathavedh Subramanyan": {
    hype: 0.564,
    fair_price_cr: 1.24,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Karthik B Nair": {
    hype: 0.524,
    fair_price_cr: 1.14,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Mohit Rathee": {
    hype: 0.564,
    fair_price_cr: 1.24,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Rahul Bhutra": {
    hype: 0.604,
    fair_price_cr: 1.38,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Rohan Bhutra": {
    hype: 0.604,
    fair_price_cr: 1.38,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Vignesh Puthur": {
    hype: 0.588,
    fair_price_cr: 1.32,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Vishal Nishad": {
    hype: 0.668,
    fair_price_cr: 1.64,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Daniel Sams": {
    hype: 0.708,
    fair_price_cr: 9.24,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "David Wiese": {
    hype: 0.708,
    fair_price_cr: 9.24,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Matthew Forde": {
    hype: 0.782,
    fair_price_cr: 9.29,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Mohammad Nabi": {
    hype: 0.676,
    fair_price_cr: 5.64,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Nqobani Mokoena": {
    hype: 0.776,
    fair_price_cr: 5.49,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Roston Chase": {
    hype: 0.652,
    fair_price_cr: 3.95,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Adam Milne": {
    hype: 0.764,
    fair_price_cr: 15.71,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Blessing Muzarabani": {
    hype: 0.692,
    fair_price_cr: 4.41,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Dilshan Madushanka": {
    hype: 0.732,
    fair_price_cr: 4.92,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Fazalhaq Farooqi": {
    hype: 0.796,
    fair_price_cr: 16.88,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Gerald Coetzee": {
    hype: 0.82,
    fair_price_cr: 17.81,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Ottneil Baartman": {
    hype: 0.676,
    fair_price_cr: 5.64,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Umesh Yadav": {
    hype: 0.676,
    fair_price_cr: 5.64,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Will O'Rourke": {
    hype: 0.824,
    fair_price_cr: 17.97,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Ajay Mandal": {
    hype: 0.548,
    fair_price_cr: 1.19,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Aman Mokhade": {
    hype: 0.564,
    fair_price_cr: 1.24,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Ankit Kumar": {
    hype: 0.564,
    fair_price_cr: 1.24,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Anmolpreet Singh": {
    hype: 0.564,
    fair_price_cr: 1.24,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Jay Jain": {
    hype: 0.626,
    fair_price_cr: 1.46,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Manan Vohra": {
    hype: 0.507,
    fair_price_cr: 1.14,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Paul Walter": {
    hype: 0.524,
    fair_price_cr: 1.91,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Rahul Kumar": {
    hype: 0.644,
    fair_price_cr: 1.53,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Arjun Rajput": {
    hype: 0.644,
    fair_price_cr: 1.53,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Ayush Vartak": {
    hype: 0.644,
    fair_price_cr: 1.53,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Deepesh Devendran": {
    hype: 0.644,
    fair_price_cr: 1.53,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Kartik Yadav": {
    hype: 0.644,
    fair_price_cr: 1.53,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Mohit Ulva": {
    hype: 0.644,
    fair_price_cr: 1.53,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "R S Ambrish": {
    hype: 0.644,
    fair_price_cr: 1.53,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Tripuresh Singh": {
    hype: 0.626,
    fair_price_cr: 1.46,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Varun Bisht": {
    hype: 0.626,
    fair_price_cr: 1.46,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Abhishek Pathak": {
    hype: 0.524,
    fair_price_cr: 1.14,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Aditya Raval": {
    hype: 0.644,
    fair_price_cr: 1.53,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Ashish Siwach": {
    hype: 0.644,
    fair_price_cr: 1.53,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Athish SR": {
    hype: 0.644,
    fair_price_cr: 1.53,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Dinesh Bana": {
    hype: 0.644,
    fair_price_cr: 1.53,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Hardik Tamore": {
    hype: 0.564,
    fair_price_cr: 1.24,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Rituraj Sharma": {
    hype: 0.626,
    fair_price_cr: 1.46,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Tushar Raheja": {
    hype: 0.564,
    fair_price_cr: 1.24,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Jakeem Pollard": {
    hype: 0.644,
    fair_price_cr: 2.04,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "KM Asif": {
    hype: 0.507,
    fair_price_cr: 1.14,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Kuldip Yadav": {
    hype: 0.548,
    fair_price_cr: 1.19,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Navpreet Singh": {
    hype: 0.604,
    fair_price_cr: 1.38,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Pranav Ragavendra": {
    hype: 0.644,
    fair_price_cr: 1.53,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Sahil Bhaskar": {
    hype: 0.644,
    fair_price_cr: 1.53,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Sayan Ghosh": {
    hype: 0.507,
    fair_price_cr: 1.14,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Tom Balkin": {
    hype: 0.626,
    fair_price_cr: 1.46,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Aniket Rahal": {
    hype: 0.626,
    fair_price_cr: 1.46,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Jassinder Singh": {
    hype: 0.524,
    fair_price_cr: 1.14,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Jikku Bright": {
    hype: 0.524,
    fair_price_cr: 1.14,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Jishan Adil": {
    hype: 0.564,
    fair_price_cr: 1.24,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Khairullah Nikmal": {
    hype: 0.644,
    fair_price_cr: 1.53,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Mayur Patel": {
    hype: 0.604,
    fair_price_cr: 1.38,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Ramesh Kumar": {
    hype: 0.564,
    fair_price_cr: 1.24,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Tejpreet Singh": {
    hype: 0.564,
    fair_price_cr: 1.24,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Chris Green": {
    hype: 0.652,
    fair_price_cr: 3.95,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Dunith Wellalage": {
    hype: 0.782,
    fair_price_cr: 7.43,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Eathan Bosch": {
    hype: 0.708,
    fair_price_cr: 4.61,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Jason Smith": {
    hype: 0.668,
    fair_price_cr: 4.12,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Zak Foulkes": {
    hype: 0.806,
    fair_price_cr: 8.59,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Billy Stanlake": {
    hype: 0.692,
    fair_price_cr: 7.35,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Dushmantha Chameera": {
    hype: 0.7,
    fair_price_cr: 6.03,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Kwena Maphaka": {
    hype: 0.8,
    fair_price_cr: 5.83,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Lizaad Williams": {
    hype: 0.652,
    fair_price_cr: 3.95,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Matthew Fisher": {
    hype: 0.732,
    fair_price_cr: 6.56,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Aarya Desai": {
    hype: 0.626,
    fair_price_cr: 1.46,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Adarsh Singh": {
    hype: 0.644,
    fair_price_cr: 1.53,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Danish Malewar": {
    hype: 0.65,
    fair_price_cr: 1.56,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Parth Choudhary": {
    hype: 0.644,
    fair_price_cr: 1.53,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Rohan Kunnummal": {
    hype: 0.564,
    fair_price_cr: 1.24,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Sachin Yadav": {
    hype: 0.644,
    fair_price_cr: 1.53,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Salman Nizar": {
    hype: 0.564,
    fair_price_cr: 1.24,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Yajas Sharma": {
    hype: 0.644,
    fair_price_cr: 1.53,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Aman Bhadoriya": {
    hype: 0.604,
    fair_price_cr: 1.38,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Arjun Azad": {
    hype: 0.604,
    fair_price_cr: 1.38,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Aryaman Singh": {
    hype: 0.626,
    fair_price_cr: 1.46,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Maxwell Swaminathan": {
    hype: 0.564,
    fair_price_cr: 1.24,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Pugazhendi Akash": {
    hype: 0.626,
    fair_price_cr: 1.46,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Ritik Tada": {
    hype: 0.626,
    fair_price_cr: 1.46,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Sunny Sandhu": {
    hype: 0.626,
    fair_price_cr: 1.46,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Yash Kadam": {
    hype: 0.564,
    fair_price_cr: 1.24,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Anshuman Hooda": {
    hype: 0.564,
    fair_price_cr: 1.24,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Arbind Rai": {
    hype: 0.604,
    fair_price_cr: 1.38,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Atif Mushtaq": {
    hype: 0.626,
    fair_price_cr: 1.46,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Ishant Bhardwaj": {
    hype: 0.626,
    fair_price_cr: 1.46,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "JJ Basson": {
    hype: 0.644,
    fair_price_cr: 1.53,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Rakshan Readdi": {
    hype: 0.564,
    fair_price_cr: 1.24,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Vidwath Kaverappa": {
    hype: 0.564,
    fair_price_cr: 1.24,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Vijay Kumar": {
    hype: 0.644,
    fair_price_cr: 1.53,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Blair Tickner": {
    hype: 0.676,
    fair_price_cr: 5.64,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Jayden Seales": {
    hype: 0.792,
    fair_price_cr: 11.49,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Matthew Potts": {
    hype: 0.708,
    fair_price_cr: 4.61,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Reece Topley": {
    hype: 0.652,
    fair_price_cr: 3.95,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Richard Gleeson": {
    hype: 0.732,
    fair_price_cr: 9.86,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Anirudh Singh": {
    hype: 0.626,
    fair_price_cr: 1.46,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Anmol Sharma": {
    hype: 0.564,
    fair_price_cr: 1.24,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Matthew de Villiers": {
    hype: 0.564,
    fair_price_cr: 1.24,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Musaif Ajaz": {
    hype: 0.626,
    fair_price_cr: 1.46,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Rahul Raj Namala": {
    hype: 0.564,
    fair_price_cr: 1.24,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Atharva Ankolekar": {
    hype: 0.588,
    fair_price_cr: 1.32,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Daksh Kamra": {
    hype: 0.65,
    fair_price_cr: 1.56,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Dev Lakra": {
    hype: 0.626,
    fair_price_cr: 1.46,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Eden Apple Tom": {
    hype: 0.644,
    fair_price_cr: 1.53,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Jordan Thompson": {
    hype: 0.524,
    fair_price_cr: 1.91,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Madhav Singh Pathania": {
    hype: 0.564,
    fair_price_cr: 1.24,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Sairaj Patil": {
    hype: 0.524,
    fair_price_cr: 1.14,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Swapnil Singh": {
    hype: 0.531,
    fair_price_cr: 1.16,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Divansh Rawat": {
    hype: 0.644,
    fair_price_cr: 2.55,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Ganesh Suthar": {
    hype: 0.626,
    fair_price_cr: 1.46,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Jitender Rana": {
    hype: 0.564,
    fair_price_cr: 1.24,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Lalit Yadav": {
    hype: 0.524,
    fair_price_cr: 1.14,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Manit Jasrotia": {
    hype: 0.626,
    fair_price_cr: 1.46,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Parush Mandal": {
    hype: 0.626,
    fair_price_cr: 1.46,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Dheeraj Kumar": {
    hype: 0.564,
    fair_price_cr: 1.24,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "S Sooraj Varma": {
    hype: 0.626,
    fair_price_cr: 1.46,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Shubham Khajuria": {
    hype: 0.524,
    fair_price_cr: 1.14,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Sumeir Zaveri": {
    hype: 0.626,
    fair_price_cr: 1.46,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Yash Bhatia": {
    hype: 0.644,
    fair_price_cr: 1.53,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Aman Khan": {
    hype: 0.548,
    fair_price_cr: 1.19,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Atit Sheth": {
    hype: 0.524,
    fair_price_cr: 1.14,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Chiragvir Dhindsa": {
    hype: 0.564,
    fair_price_cr: 1.24,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Hrithik Shokeen": {
    hype: 0.564,
    fair_price_cr: 1.24,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Mayank Rawat": {
    hype: 0.588,
    fair_price_cr: 1.32,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Praveen Dubey": {
    hype: 0.531,
    fair_price_cr: 1.16,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Tanush Kotian": {
    hype: 0.564,
    fair_price_cr: 1.24,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Yuvraj Chaudhary": {
    hype: 0.604,
    fair_price_cr: 1.38,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Ajay Yadav": {
    hype: 0.564,
    fair_price_cr: 1.24,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Gideon Peters": {
    hype: 0.564,
    fair_price_cr: 1.24,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Harsh Tanna": {
    hype: 0.564,
    fair_price_cr: 1.24,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Irfan Umair": {
    hype: 0.524,
    fair_price_cr: 1.14,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Sayed Irfan Aftab": {
    hype: 0.626,
    fair_price_cr: 1.46,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Sunil Kumar": {
    hype: 0.524,
    fair_price_cr: 1.14,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Divyansh Joshi": {
    hype: 0.604,
    fair_price_cr: 1.38,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Kartik Siddhu": {
    hype: 0.644,
    fair_price_cr: 1.53,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "R Rajkumar": {
    hype: 0.507,
    fair_price_cr: 1.14,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Rajandeep Singh": {
    hype: 0.626,
    fair_price_cr: 1.46,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Sammar Gajjar": {
    hype: 0.626,
    fair_price_cr: 1.46,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Shubhang Hegde": {
    hype: 0.564,
    fair_price_cr: 1.24,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Vanshaj Sharma": {
    hype: 0.626,
    fair_price_cr: 1.46,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Yash Dabas": {
    hype: 0.644,
    fair_price_cr: 1.53,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Amshi de Silva": {
    hype: 0.648,
    fair_price_cr: 2.08,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.16
  },
  "Aryan Pandey": {
    hype: 0.626,
    fair_price_cr: 1.46,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Ashwanth Valthapa": {
    hype: 0.604,
    fair_price_cr: 1.38,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Harsh Tyagi": {
    hype: 0.564,
    fair_price_cr: 1.24,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Luckyraj Vaghela": {
    hype: 0.626,
    fair_price_cr: 1.46,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Mopada Ravikiran": {
    hype: 0.626,
    fair_price_cr: 1.46,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Rohit Kumar": {
    hype: 0.604,
    fair_price_cr: 1.38,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Yash Rathod": {
    hype: 0.564,
    fair_price_cr: 1.24,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Ankit Dabas": {
    hype: 0.507,
    fair_price_cr: 1.14,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Irfan ul-Haq": {
    hype: 0.524,
    fair_price_cr: 1.14,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Jitender Pal": {
    hype: 0.564,
    fair_price_cr: 1.24,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Jonty Sidhu": {
    hype: 0.564,
    fair_price_cr: 1.24,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Pavan Shankar": {
    hype: 0.564,
    fair_price_cr: 1.24,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Rohan Rana": {
    hype: 0.604,
    fair_price_cr: 1.38,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Siddhant Bansal": {
    hype: 0.564,
    fair_price_cr: 1.24,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  },
  "Sumit Sharma": {
    hype: 0.564,
    fair_price_cr: 1.24,
    buzz_modifier: 0,
    availability: 1,
    variance_sigma: 0.28
  }
};

// src/engine/fairPrice.ts
function formCurve(formScore, confidence, sampleInnings) {
  let mult = 1;
  if (formScore < 0.4) {
    mult = 0.7 + formScore / 0.4 * 0.2;
  } else if (formScore <= 0.58) {
    mult = 0.9 + (formScore - 0.4) / 0.18 * 0.25;
  } else {
    const excess = (formScore - 0.58) / 0.42;
    mult = 1.15 + Math.pow(excess, 1.25) * 1.75 * (0.4 + 0.6 * confidence);
  }
  if (sampleInnings < 5) {
    mult = Math.min(1.5, mult);
  }
  return Number(Math.min(3, Math.max(0.65, mult)).toFixed(3));
}
function computeDynamicFairPriceCr(player) {
  const formEntry = player_form_default[player.name];
  const hypeEntry = player_hype_default[player.name];
  const formScore = formEntry?.form_score ?? hypeEntry?.hype ?? 0.52;
  const confidence = formEntry?.confidence ?? 0.75;
  const sampleInnings = formEntry?.sample_innings ?? 8;
  const isBreakout = Boolean(formEntry?.flags?.breakout);
  const recentSummary = formEntry?.recent_summary ?? "";
  let profileBase = player.base_price_cr;
  if (player.status === "Capped" && player.previous_team && player.base_price_cr >= 2) {
    profileBase = 7.5;
  } else if (player.status === "Capped" && player.previous_team) {
    profileBase = Math.max(player.base_price_cr * 2, 3.2);
  } else if (player.status === "Capped") {
    profileBase = Math.min(2.6, Math.max(player.base_price_cr, 1.5));
  } else if (!player.overseas && formScore >= 0.68) {
    profileBase = Math.max(player.base_price_cr, 1.25);
  }
  const mult = formCurve(formScore, confidence, sampleInnings);
  let fairPriceCr = Math.max(player.base_price_cr, profileBase * mult);
  const age = player.age ?? 26;
  if (age >= 33) {
    fairPriceCr *= 0.62;
    if (profileBase < 7) fairPriceCr = Math.min(fairPriceCr, 4.5);
  } else if (age >= 30) {
    fairPriceCr *= 0.95;
  } else if (age >= 22 && age <= 29) {
    fairPriceCr *= 1.08;
  }
  if (!player.overseas && (player.previous_team || formScore >= 0.75) && age <= 29) {
    fairPriceCr = Math.max(fairPriceCr * 1.65, 3);
  }
  const isUnprovenOverseas = player.overseas && !player.previous_team;
  if (isUnprovenOverseas) {
    fairPriceCr = Math.min(fairPriceCr, 2.25);
  }
  const isProvenTier1 = player.status === "Capped" && Boolean(player.previous_team) && player.base_price_cr >= 2 && age <= 31;
  const isConfirmedElite = formScore >= 0.85 && confidence >= 0.75;
  if (!isProvenTier1 && !isConfirmedElite) {
    fairPriceCr = Math.min(fairPriceCr, 11.5);
  }
  fairPriceCr = Number(Math.max(player.base_price_cr, fairPriceCr).toFixed(2));
  return { fairPriceCr, formScore, confidence, isBreakout, recentSummary };
}

// data/franchise_profiles.json
var franchise_profiles_default = {
  CSK: {
    aggression: 0.45,
    starChasing: 0.5,
    veteranLoyalty: 0.85,
    youthBias: 0.45,
    overseasBias: 0.55,
    spinBias: 0.8,
    paceBias: 0.55,
    valueHunting: 0.75,
    riskTolerance: 0.4,
    patience: 0.85,
    analyticsTrust: 0.7
  },
  MI: {
    aggression: 0.65,
    starChasing: 0.6,
    veteranLoyalty: 0.5,
    youthBias: 0.8,
    overseasBias: 0.6,
    spinBias: 0.5,
    paceBias: 0.82,
    valueHunting: 0.65,
    riskTolerance: 0.6,
    patience: 0.65,
    analyticsTrust: 0.85
  },
  RCB: {
    aggression: 0.75,
    starChasing: 0.88,
    veteranLoyalty: 0.4,
    youthBias: 0.55,
    overseasBias: 0.7,
    spinBias: 0.5,
    paceBias: 0.72,
    valueHunting: 0.35,
    riskTolerance: 0.75,
    patience: 0.4,
    analyticsTrust: 0.6
  },
  KKR: {
    aggression: 0.8,
    starChasing: 0.75,
    veteranLoyalty: 0.55,
    youthBias: 0.65,
    overseasBias: 0.72,
    spinBias: 0.75,
    paceBias: 0.65,
    valueHunting: 0.45,
    riskTolerance: 0.75,
    patience: 0.45,
    analyticsTrust: 0.75
  },
  LSG: {
    aggression: 0.82,
    starChasing: 0.78,
    veteranLoyalty: 0.45,
    youthBias: 0.6,
    overseasBias: 0.65,
    spinBias: 0.6,
    paceBias: 0.75,
    valueHunting: 0.42,
    riskTolerance: 0.78,
    patience: 0.42,
    analyticsTrust: 0.72
  },
  SRH: {
    aggression: 0.78,
    starChasing: 0.72,
    veteranLoyalty: 0.4,
    youthBias: 0.62,
    overseasBias: 0.82,
    spinBias: 0.48,
    paceBias: 0.72,
    valueHunting: 0.5,
    riskTolerance: 0.72,
    patience: 0.48,
    analyticsTrust: 0.7
  },
  DC: {
    aggression: 0.68,
    starChasing: 0.58,
    veteranLoyalty: 0.45,
    youthBias: 0.82,
    overseasBias: 0.62,
    spinBias: 0.62,
    paceBias: 0.68,
    valueHunting: 0.62,
    riskTolerance: 0.65,
    patience: 0.58,
    analyticsTrust: 0.75
  },
  RR: {
    aggression: 0.62,
    starChasing: 0.52,
    veteranLoyalty: 0.48,
    youthBias: 0.86,
    overseasBias: 0.6,
    spinBias: 0.68,
    paceBias: 0.65,
    valueHunting: 0.72,
    riskTolerance: 0.62,
    patience: 0.65,
    analyticsTrust: 0.85
  },
  PBKS: {
    aggression: 0.76,
    starChasing: 0.7,
    veteranLoyalty: 0.35,
    youthBias: 0.68,
    overseasBias: 0.68,
    spinBias: 0.52,
    paceBias: 0.74,
    valueHunting: 0.48,
    riskTolerance: 0.76,
    patience: 0.4,
    analyticsTrust: 0.62
  },
  GT: {
    aggression: 0.42,
    starChasing: 0.4,
    veteranLoyalty: 0.6,
    youthBias: 0.65,
    overseasBias: 0.52,
    spinBias: 0.65,
    paceBias: 0.72,
    valueHunting: 0.88,
    riskTolerance: 0.38,
    patience: 0.82,
    analyticsTrust: 0.85
  }
};

// data/brain_params.json
var brain_params_default = {
  need_weight: 0.85,
  form_weight: 6e-3,
  risk_penalty: 3e-3,
  scarcity_weight: 0.225,
  variance_pct: 0.08,
  jump_bid_chance: 0.08,
  accelerated_discount: 0.65,
  min_need_threshold: 0.18,
  overseas_18cr_penalty: 0.35,
  fever_per_bid: 0.03,
  block_bid_chance: 0.04
};

// data/team_priorities.json
var team_priorities_default = {
  LSG: {
    "Sonny Baker": {
      priority: "P1",
      category: "Overseas Pace",
      min_price_cr: 8,
      max_price_cr: 12,
      tactical_fit: "Express 90 mph pace; leads overseas seam rebuild"
    },
    "Deepak Chahar": {
      priority: "P1",
      category: "Indian Pace",
      min_price_cr: 7.5,
      max_price_cr: 11,
      tactical_fit: "Powerplay swing leader; replaces Avesh Khan"
    },
    "Anrich Nortje": {
      priority: "P1",
      category: "Overseas Pace",
      min_price_cr: 7.5,
      max_price_cr: 11,
      tactical_fit: "Express pace buy-back option"
    },
    "Ben Stokes": {
      priority: "P1",
      category: "Overseas All-Rounder",
      min_price_cr: 11,
      max_price_cr: 15.5,
      tactical_fit: "Marquee seam all-rounder & leadership"
    },
    "Abishek Porel": {
      priority: "P1",
      category: "Indian WK-Batter",
      min_price_cr: 4.5,
      max_price_cr: 7.5,
      tactical_fit: "Primary Indian WK replacement"
    },
    "Mohammed Azharuddeen": {
      priority: "P2",
      category: "Indian WK-Batter",
      min_price_cr: 2.5,
      max_price_cr: 5,
      tactical_fit: "Experienced domestic WK-batter"
    },
    "Nikhil Chaudhary": {
      priority: "P2",
      category: "Overseas All-Rounder",
      min_price_cr: 4,
      max_price_cr: 7,
      tactical_fit: "Middle-order hitter + leg-spin balance"
    },
    "Wanindu Hasaranga": {
      priority: "P2",
      category: "Overseas Spin",
      min_price_cr: 8,
      max_price_cr: 11.5,
      tactical_fit: "Frontline wrist-spin buy-back"
    },
    "Avesh Khan": {
      priority: "P2",
      category: "Indian Pace",
      min_price_cr: 8,
      max_price_cr: 11.5,
      tactical_fit: "Proven death-over buy-back"
    },
    "Shai Hope": {
      priority: "P2",
      category: "Overseas WK-Batter",
      min_price_cr: 3.5,
      max_price_cr: 6,
      tactical_fit: "Top-3 anchor + overseas WK cover"
    },
    "Satyanarayana Raju": {
      priority: "P2",
      category: "Uncapped Pace",
      min_price_cr: 2,
      max_price_cr: 4,
      tactical_fit: "SMAT 2026-27 record wicket-taker"
    },
    "Tejasvi Dahiya": {
      priority: "P3",
      category: "Uncapped WK",
      min_price_cr: 1.5,
      max_price_cr: 3.5,
      tactical_fit: "High-SR Delhi WK-batter"
    },
    "Akash Deep": {
      priority: "P3",
      category: "Indian Pace",
      min_price_cr: 4,
      max_price_cr: 6.5,
      tactical_fit: "Indian hit-the-deck seam depth"
    },
    "Mahli Beardman": {
      priority: "P3",
      category: "Overseas Pace",
      min_price_cr: 4,
      max_price_cr: 7,
      tactical_fit: "High-upside young Australian quick"
    },
    "Nitish Rana": {
      priority: "P3",
      category: "Indian Middle-Order",
      min_price_cr: 2.5,
      max_price_cr: 4.5,
      tactical_fit: "Left-handed middle-order anchor"
    },
    "Deepak Hooda": {
      priority: "P3",
      category: "Indian All-Rounder",
      min_price_cr: 1.5,
      max_price_cr: 3,
      tactical_fit: "Familiar middle-order utility option"
    },
    "Yash Dhull": {
      priority: "P4",
      category: "Uncapped Batter",
      min_price_cr: 1.5,
      max_price_cr: 3,
      tactical_fit: "Top-order Indian batting depth"
    },
    "Krish Bhagat": {
      priority: "P4",
      category: "Uncapped All-Rounder",
      min_price_cr: 0.8,
      max_price_cr: 1.8,
      tactical_fit: "Emerging domestic all-rounder"
    },
    "Bailapudi Yeswanth": {
      priority: "P4",
      category: "Uncapped Spinner",
      min_price_cr: 0.5,
      max_price_cr: 1.2,
      tactical_fit: "Budget domestic spin backup"
    },
    "Yash Dalal": {
      priority: "P4",
      category: "Uncapped WK",
      min_price_cr: 0.5,
      max_price_cr: 1.2,
      tactical_fit: "Backup domestic keeper"
    }
  },
  KKR: {
    "Ben Stokes": {
      priority: "P1",
      category: "Marquee All-Rounder",
      min_price_cr: 11,
      max_price_cr: 16,
      tactical_fit: "Prime seam all-rounder & leadership"
    },
    "Matheesha Pathirana": {
      priority: "P1",
      category: "Overseas Death Pace",
      min_price_cr: 9,
      max_price_cr: 13.5,
      tactical_fit: "Elite death-over specialist"
    },
    "Abishek Porel": {
      priority: "P1",
      category: "Indian WK-Batter",
      min_price_cr: 4.5,
      max_price_cr: 7.5,
      tactical_fit: "Local Bengal keeper; Eden Gardens fit"
    },
    "Anrich Nortje": {
      priority: "P1",
      category: "Overseas Pace",
      min_price_cr: 7,
      max_price_cr: 10.5,
      tactical_fit: "Express pace enforcer"
    },
    "Avesh Khan": {
      priority: "P1",
      category: "Indian Pace",
      min_price_cr: 8,
      max_price_cr: 11.5,
      tactical_fit: "All-phase Indian pacer"
    },
    "Shai Hope": {
      priority: "P2",
      category: "Overseas WK-Batter",
      min_price_cr: 3.5,
      max_price_cr: 6,
      tactical_fit: "Consistent top-order OS keeper"
    },
    "Sonny Baker": {
      priority: "P2",
      category: "Overseas Pace",
      min_price_cr: 7.5,
      max_price_cr: 11,
      tactical_fit: "High-pace English quick"
    },
    "Deepak Chahar": {
      priority: "P2",
      category: "Indian Pace",
      min_price_cr: 7,
      max_price_cr: 10,
      tactical_fit: "Powerplay swing specialist"
    },
    "Satyanarayana Raju": {
      priority: "P2",
      category: "Uncapped Pace",
      min_price_cr: 2,
      max_price_cr: 4,
      tactical_fit: "SMAT breakout Indian pacer"
    },
    "Nitish Rana": {
      priority: "P2",
      category: "Indian Middle-Order",
      min_price_cr: 2.5,
      max_price_cr: 4.5,
      tactical_fit: "Former KKR captain; LHB middle order"
    },
    "Wiaan Mulder": {
      priority: "P2",
      category: "Overseas All-Rounder",
      min_price_cr: 3,
      max_price_cr: 5.5,
      tactical_fit: "Seam-bowling all-rounder backup"
    },
    "Kusal Mendis": {
      priority: "P3",
      category: "Overseas WK-Batter",
      min_price_cr: 2,
      max_price_cr: 4,
      tactical_fit: "Aggressive OS keeper alternative"
    },
    "Akash Deep": {
      priority: "P3",
      category: "Indian Pace",
      min_price_cr: 4,
      max_price_cr: 6.5,
      tactical_fit: "Bengal local; Eden pitch specialist"
    },
    "Shimron Hetmyer": {
      priority: "P3",
      category: "Overseas Finisher",
      min_price_cr: 6.5,
      max_price_cr: 9.5,
      tactical_fit: "Left-handed lower-order power"
    },
    "Duan Jansen": {
      priority: "P3",
      category: "Overseas All-Rounder",
      min_price_cr: 2,
      max_price_cr: 4,
      tactical_fit: "Left-arm pace all-rounder"
    },
    "Tejasvi Dahiya": {
      priority: "P3",
      category: "Uncapped WK",
      min_price_cr: 1.5,
      max_price_cr: 3,
      tactical_fit: "Explosive domestic WK backup"
    },
    "Ravi Singh": {
      priority: "P4",
      category: "Uncapped WK",
      min_price_cr: 0.6,
      max_price_cr: 1.4,
      tactical_fit: "Budget domestic WK"
    },
    "Sahil Parakh": {
      priority: "P4",
      category: "Uncapped Batter",
      min_price_cr: 1,
      max_price_cr: 2.2,
      tactical_fit: "High-upside young Indian batter"
    },
    "Kartik Chadha": {
      priority: "P4",
      category: "Uncapped Spinner",
      min_price_cr: 0.5,
      max_price_cr: 1.2,
      tactical_fit: "Domestic spin depth"
    },
    "Onkar Tarmale": {
      priority: "P4",
      category: "Uncapped Pace",
      min_price_cr: 0.5,
      max_price_cr: 1.2,
      tactical_fit: "Budget domestic seam backup"
    }
  },
  SRH: {
    "Jake Fraser-McGurk": {
      priority: "P1",
      category: "Overseas Opener",
      min_price_cr: 9,
      max_price_cr: 13.5,
      tactical_fit: "Ultra-aggressive Travis Head replacement"
    },
    "Wanindu Hasaranga": {
      priority: "P1",
      category: "Frontline Spinner",
      min_price_cr: 8.5,
      max_price_cr: 12.5,
      tactical_fit: "Middle-overs wicket-taking spinner"
    },
    "Anrich Nortje": {
      priority: "P1",
      category: "Overseas Pace",
      min_price_cr: 7,
      max_price_cr: 10.5,
      tactical_fit: "Express pace partner for Pat Cummins"
    },
    "Matheesha Pathirana": {
      priority: "P1",
      category: "Overseas Death Pace",
      min_price_cr: 9,
      max_price_cr: 13,
      tactical_fit: "Death-overs specialist"
    },
    "Avesh Khan": {
      priority: "P1",
      category: "Indian Pace",
      min_price_cr: 7.5,
      max_price_cr: 11,
      tactical_fit: "Proven Indian death-over pacer"
    },
    "Allah Mohammad Ghazanfar": {
      priority: "P2",
      category: "Mystery Spin",
      min_price_cr: 3.5,
      max_price_cr: 6.5,
      tactical_fit: "Young mystery spin strike option"
    },
    "Pathum Nissanka": {
      priority: "P2",
      category: "Overseas Opener",
      min_price_cr: 3.5,
      max_price_cr: 6,
      tactical_fit: "High-tempo OS opener alternative"
    },
    "Mujeeb Ur Rahman": {
      priority: "P2",
      category: "Overseas Spin",
      min_price_cr: 3,
      max_price_cr: 5.5,
      tactical_fit: "Powerplay/middle-overs mystery spin"
    },
    "Sonny Baker": {
      priority: "P2",
      category: "Overseas Pace",
      min_price_cr: 7,
      max_price_cr: 10.5,
      tactical_fit: "Express pace option"
    },
    "Satyanarayana Raju": {
      priority: "P2",
      category: "Uncapped Pace",
      min_price_cr: 2,
      max_price_cr: 4,
      tactical_fit: "Local Andhra SMAT wicket-taker"
    },
    "Deepak Chahar": {
      priority: "P2",
      category: "Indian Pace",
      min_price_cr: 7,
      max_price_cr: 10,
      tactical_fit: "New-ball Indian swing bowler"
    },
    "Sineth Jayawardena": {
      priority: "P3",
      category: "Overseas Opener",
      min_price_cr: 1.5,
      max_price_cr: 3,
      tactical_fit: "Left-handed young OS opener"
    },
    "Maheesh Theekshana": {
      priority: "P3",
      category: "Overseas Spin",
      min_price_cr: 2.5,
      max_price_cr: 4.5,
      tactical_fit: "Defensive powerplay/death spinner"
    },
    "Tushar Deshpande": {
      priority: "P3",
      category: "Indian Pace",
      min_price_cr: 3.5,
      max_price_cr: 6,
      tactical_fit: "Indian pace depth"
    },
    "Mahipal Lomror": {
      priority: "P3",
      category: "Indian Middle-Order",
      min_price_cr: 2,
      max_price_cr: 4,
      tactical_fit: "LHB spin-hitter for middle order"
    },
    "Abishek Porel": {
      priority: "P3",
      category: "Indian WK-Batter",
      min_price_cr: 4,
      max_price_cr: 6.5,
      tactical_fit: "Explosive Indian WK-opener"
    },
    "M Hemanth Reddy": {
      priority: "P4",
      category: "Uncapped All-Rounder",
      min_price_cr: 0.6,
      max_price_cr: 1.5,
      tactical_fit: "Local domestic all-rounder"
    },
    "Mohammed Izhar": {
      priority: "P4",
      category: "Uncapped Pace",
      min_price_cr: 0.6,
      max_price_cr: 1.4,
      tactical_fit: "Domestic seam backup"
    },
    "Satvik Deswal": {
      priority: "P4",
      category: "Uncapped Spinner",
      min_price_cr: 0.5,
      max_price_cr: 1.2,
      tactical_fit: "Domestic spin backup"
    },
    "Himmat Singh": {
      priority: "P4",
      category: "Uncapped Batter",
      min_price_cr: 0.5,
      max_price_cr: 1.2,
      tactical_fit: "Middle-order batting cover"
    }
  },
  DC: {
    "Jake Fraser-McGurk": {
      priority: "P1",
      category: "Overseas Opener",
      min_price_cr: 9,
      max_price_cr: 13.5,
      tactical_fit: "Top target; 199+ IPL SR at Kotla"
    },
    "Anrich Nortje": {
      priority: "P1",
      category: "Overseas Pace",
      min_price_cr: 7,
      max_price_cr: 10.5,
      tactical_fit: "Former DC spearhead; fills OS pace slot"
    },
    "Ben Stokes": {
      priority: "P1",
      category: "Overseas All-Rounder",
      min_price_cr: 10.5,
      max_price_cr: 15,
      tactical_fit: "Marquee OS all-rounder for 4 open OS slots"
    },
    "Shai Hope": {
      priority: "P1",
      category: "Overseas WK/Opener",
      min_price_cr: 3.5,
      max_price_cr: 6.5,
      tactical_fit: "Former DC top-3 anchor & WK cover"
    },
    "Daryl Mitchell": {
      priority: "P1",
      category: "Overseas Middle-Order",
      min_price_cr: 6.5,
      max_price_cr: 9.5,
      tactical_fit: "Reliable No. 4/5 stabilizer"
    },
    "Pathum Nissanka": {
      priority: "P2",
      category: "Overseas Opener",
      min_price_cr: 3.5,
      max_price_cr: 6,
      tactical_fit: "Consistent OS opener alternative"
    },
    "Matheesha Pathirana": {
      priority: "P2",
      category: "Overseas Pace",
      min_price_cr: 8.5,
      max_price_cr: 12.5,
      tactical_fit: "Death-over OS spearhead"
    },
    "Wiaan Mulder": {
      priority: "P2",
      category: "Overseas All-Rounder",
      min_price_cr: 3,
      max_price_cr: 5.5,
      tactical_fit: "Seam all-rounder depth"
    },
    "Sineth Jayawardena": {
      priority: "P2",
      category: "Overseas Young Opener",
      min_price_cr: 1.5,
      max_price_cr: 3,
      tactical_fit: "21-year-old LHB opener prospect"
    },
    "Satyanarayana Raju": {
      priority: "P2",
      category: "Uncapped Pace",
      min_price_cr: 2,
      max_price_cr: 4,
      tactical_fit: "Linked with DC; Indian seam depth"
    },
    "Wanindu Hasaranga": {
      priority: "P2",
      category: "Overseas Spin",
      min_price_cr: 8,
      max_price_cr: 11.5,
      tactical_fit: "Leg-spin all-rounder option"
    },
    "Karun Nair": {
      priority: "P3",
      category: "Indian Top-Order",
      min_price_cr: 2.5,
      max_price_cr: 5,
      tactical_fit: "Experienced Indian top-3 anchor"
    },
    "Yash Dhull": {
      priority: "P3",
      category: "Indian Opener",
      min_price_cr: 2,
      max_price_cr: 4,
      tactical_fit: "Delhi local; former DC batter"
    },
    "Sonny Baker": {
      priority: "P3",
      category: "Overseas Pace",
      min_price_cr: 7,
      max_price_cr: 10,
      tactical_fit: "Express OS pace option"
    },
    "Connor Esterhuizen": {
      priority: "P3",
      category: "Overseas WK-Batter",
      min_price_cr: 1.5,
      max_price_cr: 3,
      tactical_fit: "Young OS keeper-batter"
    },
    "Aaryavir Sehwag": {
      priority: "P3",
      category: "Uncapped Opener",
      min_price_cr: 0.5,
      max_price_cr: 1.5,
      tactical_fit: "Delhi local U19 Asia Cup top scorer"
    },
    "Tejasvi Dahiya": {
      priority: "P4",
      category: "Uncapped WK",
      min_price_cr: 1.5,
      max_price_cr: 3,
      tactical_fit: "Local Delhi keeper-batter"
    },
    "Naman Tiwari": {
      priority: "P4",
      category: "Uncapped Pace",
      min_price_cr: 0.8,
      max_price_cr: 1.8,
      tactical_fit: "Left-arm U19 Indian quick"
    },
    "Money Grewal": {
      priority: "P4",
      category: "Uncapped Pace",
      min_price_cr: 0.5,
      max_price_cr: 1.2,
      tactical_fit: "Local Delhi seam backup"
    },
    "Shivam Shukla": {
      priority: "P4",
      category: "Uncapped Spinner",
      min_price_cr: 0.4,
      max_price_cr: 1,
      tactical_fit: "Budget domestic spin cover"
    }
  },
  MI: {
    "Sonny Baker": {
      priority: "P1",
      category: "Overseas Pace",
      min_price_cr: 7.5,
      max_price_cr: 11.5,
      tactical_fit: "90 mph quick to pair with Bumrah & Arshdeep"
    },
    "Avesh Khan": {
      priority: "P1",
      category: "Indian Pace",
      min_price_cr: 8,
      max_price_cr: 11.5,
      tactical_fit: "Experienced Indian all-phase seamer"
    },
    "Wanindu Hasaranga": {
      priority: "P1",
      category: "Frontline Spin",
      min_price_cr: 8,
      max_price_cr: 11.5,
      tactical_fit: "Replaces exited spin core"
    },
    "Matheesha Pathirana": {
      priority: "P1",
      category: "Overseas Death Pace",
      min_price_cr: 8.5,
      max_price_cr: 12,
      tactical_fit: "Death-overs specialist"
    },
    "Deepak Chahar": {
      priority: "P1",
      category: "Indian Pace",
      min_price_cr: 6.5,
      max_price_cr: 9.5,
      tactical_fit: "Powerplay swing buy-back"
    },
    "Allah Mohammad Ghazanfar": {
      priority: "P2",
      category: "Mystery Spin",
      min_price_cr: 3.5,
      max_price_cr: 6,
      tactical_fit: "High-upside spin buy-back"
    },
    "Tushar Deshpande": {
      priority: "P2",
      category: "Indian Pace",
      min_price_cr: 3.5,
      max_price_cr: 6,
      tactical_fit: "Local Mumbai pacer; Wankhede fit"
    },
    "Mayank Markande": {
      priority: "P2",
      category: "Indian Spin",
      min_price_cr: 1.5,
      max_price_cr: 3,
      tactical_fit: "Affordable Indian leg-spin buy-back"
    },
    "Mujeeb Ur Rahman": {
      priority: "P2",
      category: "Overseas Spin",
      min_price_cr: 2.5,
      max_price_cr: 5,
      tactical_fit: "Powerplay mystery spin option"
    },
    "Nehal Wadhera": {
      priority: "P2",
      category: "Indian Middle-Order",
      min_price_cr: 3,
      max_price_cr: 5.5,
      tactical_fit: "Former MI LHB middle-order hitter"
    },
    "Trent Boult": {
      priority: "P2",
      category: "Overseas Pace",
      min_price_cr: 5,
      max_price_cr: 7.5,
      tactical_fit: "New-ball left-arm buy-back"
    },
    "Tanush Kotian": {
      priority: "P3",
      category: "Indian All-Rounder",
      min_price_cr: 1,
      max_price_cr: 2.5,
      tactical_fit: "Mumbai local off-spin all-rounder"
    },
    "Atharva Taide": {
      priority: "P3",
      category: "Indian Batter",
      min_price_cr: 1.5,
      max_price_cr: 3,
      tactical_fit: "Domestic LHB top-order depth"
    },
    "Nathan Smith": {
      priority: "P3",
      category: "Overseas All-Rounder",
      min_price_cr: 2,
      max_price_cr: 4,
      tactical_fit: "Seam-bowling lower-order all-rounder"
    },
    "Akash Deep": {
      priority: "P3",
      category: "Indian Pace",
      min_price_cr: 3.5,
      max_price_cr: 5.5,
      tactical_fit: "Indian seam backup"
    },
    "Raj Limbani": {
      priority: "P3",
      category: "Uncapped Pace",
      min_price_cr: 1,
      max_price_cr: 2.5,
      tactical_fit: "Young Indian swing bowler"
    },
    "Prashant Veer": {
      priority: "P4",
      category: "Uncapped All-Rounder",
      min_price_cr: 0.8,
      max_price_cr: 1.8,
      tactical_fit: "Emerging domestic all-rounder"
    },
    "Kumar Kartikeya": {
      priority: "P4",
      category: "Uncapped Spin",
      min_price_cr: 0.6,
      max_price_cr: 1.4,
      tactical_fit: "Former MI left-arm wrist-spinner"
    },
    "SDNV Prasad": {
      priority: "P4",
      category: "Uncapped WK",
      min_price_cr: 0.5,
      max_price_cr: 1.2,
      tactical_fit: "Budget domestic WK backup"
    },
    "Pukhraj Mann": {
      priority: "P4",
      category: "Uncapped Batter",
      min_price_cr: 0.5,
      max_price_cr: 1.2,
      tactical_fit: "Domestic batting reserve"
    }
  },
  CSK: {
    "Deepak Chahar": {
      priority: "P1",
      category: "Indian Powerplay Pace",
      min_price_cr: 7,
      max_price_cr: 10.5,
      tactical_fit: "Ideal homecoming; solves powerplay swing gap"
    },
    "Avesh Khan": {
      priority: "P1",
      category: "Indian All-Phase Pace",
      min_price_cr: 7.5,
      max_price_cr: 11,
      tactical_fit: "Direct Khaleel Ahmed replacement"
    },
    "Trent Boult": {
      priority: "P1",
      category: "Overseas Pace",
      min_price_cr: 5,
      max_price_cr: 8,
      tactical_fit: "Left-arm new-ball upgrade"
    },
    "Matheesha Pathirana": {
      priority: "P1",
      category: "Overseas Death Pace",
      min_price_cr: 8.5,
      max_price_cr: 12,
      tactical_fit: "Former CSK death-overs star"
    },
    "Mahli Beardman": {
      priority: "P2",
      category: "Overseas Pace",
      min_price_cr: 4,
      max_price_cr: 7,
      tactical_fit: "21-year-old Australian express quick"
    },
    "Akash Deep": {
      priority: "P2",
      category: "Indian Pace",
      min_price_cr: 3.5,
      max_price_cr: 6,
      tactical_fit: "Hit-the-deck Indian seamer"
    },
    "Tushar Deshpande": {
      priority: "P2",
      category: "Indian Pace",
      min_price_cr: 3.5,
      max_price_cr: 5.5,
      tactical_fit: "Former CSK wicket-taker"
    },
    "Rachin Ravindra": {
      priority: "P2",
      category: "Overseas All-Rounder",
      min_price_cr: 6,
      max_price_cr: 9,
      tactical_fit: "Former CSK LHB + left-arm spin for Chepauk"
    },
    "Shimron Hetmyer": {
      priority: "P2",
      category: "Overseas Finisher",
      min_price_cr: 6,
      max_price_cr: 9,
      tactical_fit: "Lower-order power-hitter"
    },
    "Daryl Mitchell": {
      priority: "P2",
      category: "Overseas Middle-Order",
      min_price_cr: 5.5,
      max_price_cr: 8.5,
      tactical_fit: "Former CSK middle-order anchor"
    },
    "Uday Saharan": {
      priority: "P3",
      category: "Uncapped Finisher",
      min_price_cr: 1.5,
      max_price_cr: 3.5,
      tactical_fit: "SMAT 2026-27 standout (171.11 SR)"
    },
    "Vikalp Tiwari": {
      priority: "P3",
      category: "Uncapped All-Rounder",
      min_price_cr: 1,
      max_price_cr: 2.5,
      tactical_fit: "17yo LHB/SLA; 191.12 SR in SMAT"
    },
    "Mahipal Lomror": {
      priority: "P3",
      category: "Indian Middle-Order",
      min_price_cr: 2,
      max_price_cr: 4,
      tactical_fit: "LHB spin-hitter for Chepauk middle overs"
    },
    "Nitish Rana": {
      priority: "P3",
      category: "Indian Middle-Order",
      min_price_cr: 2.5,
      max_price_cr: 4.5,
      tactical_fit: "Experienced LHB batter + part-time off-spin"
    },
    "Duan Jansen": {
      priority: "P3",
      category: "Overseas All-Rounder",
      min_price_cr: 2,
      max_price_cr: 4,
      tactical_fit: "Left-arm pace + lower-order hitting"
    },
    "Jaydev Unadkat": {
      priority: "P3",
      category: "Indian Pace",
      min_price_cr: 1.5,
      max_price_cr: 3.5,
      tactical_fit: "Experienced left-arm cutter bowler for Chepauk"
    },
    "Satyanarayana Raju": {
      priority: "P4",
      category: "Uncapped Pace",
      min_price_cr: 1.5,
      max_price_cr: 3.5,
      tactical_fit: "SMAT leading wicket-taker"
    },
    "Siddharth Joon": {
      priority: "P4",
      category: "Uncapped WK",
      min_price_cr: 0.5,
      max_price_cr: 1.2,
      tactical_fit: "Domestic WK backup"
    },
    "Pratyush Kumar": {
      priority: "P4",
      category: "Uncapped Pace",
      min_price_cr: 0.4,
      max_price_cr: 1,
      tactical_fit: "Domestic seam reserve"
    },
    "Badal Rawat": {
      priority: "P4",
      category: "Uncapped Spinner",
      min_price_cr: 0.4,
      max_price_cr: 1,
      tactical_fit: "Domestic spin reserve"
    }
  },
  RR: {
    "Daryl Mitchell": {
      priority: "P1",
      category: "Overseas Middle-Order",
      min_price_cr: 6.5,
      max_price_cr: 9.5,
      tactical_fit: "Ideal No. 4 ahead of Riyan Parag"
    },
    "Sonny Baker": {
      priority: "P1",
      category: "Overseas Pace",
      min_price_cr: 7,
      max_price_cr: 10.5,
      tactical_fit: "Direct high-pace/yorker cover for Jofra Archer"
    },
    "Shimron Hetmyer": {
      priority: "P1",
      category: "Overseas Finisher",
      min_price_cr: 6.5,
      max_price_cr: 9.5,
      tactical_fit: "Former RR finisher buy-back"
    },
    "Anrich Nortje": {
      priority: "P1",
      category: "Overseas Pace",
      min_price_cr: 6.5,
      max_price_cr: 9.5,
      tactical_fit: "Express pace partner/cover for Archer"
    },
    "Mahli Beardman": {
      priority: "P2",
      category: "Overseas Pace",
      min_price_cr: 4,
      max_price_cr: 7,
      tactical_fit: "Young Australian all-phase quick"
    },
    "Wiaan Mulder": {
      priority: "P2",
      category: "Overseas All-Rounder",
      min_price_cr: 3,
      max_price_cr: 5.5,
      tactical_fit: "Seam-bowling middle-order all-rounder"
    },
    "James Coles": {
      priority: "P2",
      category: "Overseas Spin AR",
      min_price_cr: 2,
      max_price_cr: 4.5,
      tactical_fit: "Middle-order bat + defensive left-arm spin"
    },
    "Manvanth Kumar": {
      priority: "P2",
      category: "Indian Pace AR",
      min_price_cr: 1.5,
      max_price_cr: 3.5,
      tactical_fit: "Lower-order slogger + Indian seam"
    },
    "Dian Forrester": {
      priority: "P2",
      category: "Overseas Lower-Order",
      min_price_cr: 1.5,
      max_price_cr: 3,
      tactical_fit: "Lower-order pace hitter"
    },
    "Michael Bracewell": {
      priority: "P2",
      category: "Overseas All-Rounder",
      min_price_cr: 2.5,
      max_price_cr: 5,
      tactical_fit: "No. 5/6 spin-hitter + off-spin"
    },
    "Shahrukh Khan": {
      priority: "P3",
      category: "Indian Finisher",
      min_price_cr: 2,
      max_price_cr: 4,
      tactical_fit: "Indian No. 6/7 power-hitter"
    },
    "Mahipal Lomror": {
      priority: "P3",
      category: "Indian Middle-Order",
      min_price_cr: 2,
      max_price_cr: 4,
      tactical_fit: "Former RR LHB middle-order batter"
    },
    "Jaydev Unadkat": {
      priority: "P3",
      category: "Indian Pace",
      min_price_cr: 1.5,
      max_price_cr: 3.5,
      tactical_fit: "Left-arm Indian seam backup"
    },
    "Shamar Springer": {
      priority: "P3",
      category: "Overseas All-Rounder",
      min_price_cr: 1.5,
      max_price_cr: 3,
      tactical_fit: "Seam-bowling lower-order hitter"
    },
    "Nehal Wadhera": {
      priority: "P3",
      category: "Indian Middle-Order",
      min_price_cr: 2.5,
      max_price_cr: 5,
      tactical_fit: "Young LHB Indian middle-order option"
    },
    "Jayden Seales": {
      priority: "P3",
      category: "Overseas Pace",
      min_price_cr: 2,
      max_price_cr: 4,
      tactical_fit: "Powerplay seam movement backup"
    },
    "Khilan Patel": {
      priority: "P4",
      category: "Uncapped All-Rounder",
      min_price_cr: 0.8,
      max_price_cr: 1.8,
      tactical_fit: "Domestic all-rounder depth"
    },
    "Sahil Parakh": {
      priority: "P4",
      category: "Uncapped Batter",
      min_price_cr: 1,
      max_price_cr: 2.2,
      tactical_fit: "Emerging domestic batting talent"
    },
    "Sukhdeep Singh Bajwa": {
      priority: "P4",
      category: "Uncapped All-Rounder",
      min_price_cr: 0.5,
      max_price_cr: 1.2,
      tactical_fit: "Budget all-round reserve"
    },
    "Mangesh Yadav": {
      priority: "P4",
      category: "Uncapped All-Rounder",
      min_price_cr: 0.5,
      max_price_cr: 1.2,
      tactical_fit: "Domestic lower-order depth"
    }
  },
  PBKS: {
    "Trent Boult": {
      priority: "P1",
      category: "Overseas Left-Arm Pace",
      min_price_cr: 5.5,
      max_price_cr: 8.5,
      tactical_fit: "Direct left-arm powerplay replacement"
    },
    "Duan Jansen": {
      priority: "P1",
      category: "Overseas Pace AR",
      min_price_cr: 2.5,
      max_price_cr: 5,
      tactical_fit: "Left-arm pace + hitting; Marco Jansen cover"
    },
    "Akash Deep": {
      priority: "P1",
      category: "Indian Pace",
      min_price_cr: 3.5,
      max_price_cr: 6,
      tactical_fit: "Capped Indian seamer to support Hardik"
    },
    "Tushar Deshpande": {
      priority: "P1",
      category: "Indian Pace",
      min_price_cr: 3.5,
      max_price_cr: 5.5,
      tactical_fit: "Wicket-taking Indian pacer"
    },
    "Jayden Seales": {
      priority: "P2",
      category: "Overseas Pace",
      min_price_cr: 2.5,
      max_price_cr: 4.5,
      tactical_fit: "Budget-friendly new-ball seam"
    },
    "Nehal Wadhera": {
      priority: "P2",
      category: "Indian Middle-Order",
      min_price_cr: 2.5,
      max_price_cr: 4.5,
      tactical_fit: "Local Punjab LHB middle-order batter"
    },
    "Mahli Beardman": {
      priority: "P2",
      category: "Overseas Pace",
      min_price_cr: 3.5,
      max_price_cr: 6,
      tactical_fit: "High-upside Australian quick"
    },
    "Karun Nair": {
      priority: "P2",
      category: "Indian Top-Order",
      min_price_cr: 2,
      max_price_cr: 4,
      tactical_fit: "Experienced Indian top-order anchor"
    },
    "Nathan Smith": {
      priority: "P2",
      category: "Overseas All-Rounder",
      min_price_cr: 2,
      max_price_cr: 4,
      tactical_fit: "Seam-bowling all-rounder value pick"
    },
    "Jaydev Unadkat": {
      priority: "P2",
      category: "Indian Pace",
      min_price_cr: 1.5,
      max_price_cr: 3,
      tactical_fit: "Left-arm Indian seam experience"
    },
    "Uday Saharan": {
      priority: "P3",
      category: "Uncapped Batter",
      min_price_cr: 1,
      max_price_cr: 2.5,
      tactical_fit: "Local Punjab SMAT breakout (171 SR)"
    },
    "Rahul Tripathi": {
      priority: "P3",
      category: "Indian Middle-Order",
      min_price_cr: 2,
      max_price_cr: 4,
      tactical_fit: "Aggressive Indian top-3/middle batter"
    },
    "Mujeeb Ur Rahman": {
      priority: "P3",
      category: "Overseas Spin",
      min_price_cr: 2.5,
      max_price_cr: 4.5,
      tactical_fit: "Former PBKS powerplay spinner"
    },
    "Pathum Nissanka": {
      priority: "P3",
      category: "Overseas Opener",
      min_price_cr: 3,
      max_price_cr: 5,
      tactical_fit: "Value OS top-order option"
    },
    "Raj Limbani": {
      priority: "P3",
      category: "Uncapped Pace",
      min_price_cr: 1,
      max_price_cr: 2.5,
      tactical_fit: "Young Indian new-ball pacer"
    },
    "Manvanth Kumar": {
      priority: "P3",
      category: "Uncapped All-Rounder",
      min_price_cr: 1,
      max_price_cr: 2.5,
      tactical_fit: "Domestic seam-bowling all-rounder"
    },
    "Pukhraj Mann": {
      priority: "P4",
      category: "Uncapped Batter",
      min_price_cr: 0.5,
      max_price_cr: 1.2,
      tactical_fit: "Local Punjab batting depth"
    },
    "Abhilash Shetty": {
      priority: "P4",
      category: "Uncapped Pace",
      min_price_cr: 0.5,
      max_price_cr: 1.2,
      tactical_fit: "Left-arm domestic pacer"
    },
    "Vishal Nishad": {
      priority: "P4",
      category: "Uncapped Spinner",
      min_price_cr: 0.4,
      max_price_cr: 1,
      tactical_fit: "Budget domestic spin backup"
    },
    "Bipin Saurabh": {
      priority: "P4",
      category: "Uncapped WK",
      min_price_cr: 0.4,
      max_price_cr: 1,
      tactical_fit: "Budget domestic WK reserve"
    }
  },
  RCB: {
    "Rachin Ravindra": {
      priority: "P1",
      category: "Overseas Top-Order / AR",
      min_price_cr: 5.5,
      max_price_cr: 8.5,
      tactical_fit: "LHB cover for Phil Salt + left-arm spin"
    },
    "Pathum Nissanka": {
      priority: "P1",
      category: "Overseas Opener",
      min_price_cr: 3.5,
      max_price_cr: 6,
      tactical_fit: "Budget-friendly consistent OS opener"
    },
    "Abishek Porel": {
      priority: "P1",
      category: "Indian WK Backup",
      min_price_cr: 3.5,
      max_price_cr: 5.5,
      tactical_fit: "Proven IPL Indian WK backup for Jitesh"
    },
    "Shai Hope": {
      priority: "P1",
      category: "Overseas WK/Opener",
      min_price_cr: 3,
      max_price_cr: 5,
      tactical_fit: "Dual top-order + WK overseas cover"
    },
    "Mohammed Azharuddeen": {
      priority: "P2",
      category: "Indian WK Backup",
      min_price_cr: 1.5,
      max_price_cr: 3,
      tactical_fit: "Former RCB domestic WK; fits 14.15 Cr purse"
    },
    "Michael Bracewell": {
      priority: "P2",
      category: "Overseas All-Rounder",
      min_price_cr: 2.5,
      max_price_cr: 4.5,
      tactical_fit: "Former RCB off-spin finisher"
    },
    "Sineth Jayawardena": {
      priority: "P2",
      category: "Overseas Opener",
      min_price_cr: 1.5,
      max_price_cr: 3,
      tactical_fit: "Value young OS LHB opener"
    },
    "Mahipal Lomror": {
      priority: "P2",
      category: "Indian Middle-Order",
      min_price_cr: 1.5,
      max_price_cr: 3,
      tactical_fit: "Former RCB LHB spin-hitter"
    },
    "Akash Deep": {
      priority: "P2",
      category: "Indian Pace",
      min_price_cr: 3,
      max_price_cr: 5,
      tactical_fit: "Former RCB Indian pacer"
    },
    "Tushar Deshpande": {
      priority: "P2",
      category: "Indian Pace",
      min_price_cr: 2.5,
      max_price_cr: 4.5,
      tactical_fit: "Domestic seam backup"
    },
    "Mayank Markande": {
      priority: "P3",
      category: "Indian Spin",
      min_price_cr: 1.5,
      max_price_cr: 2.8,
      tactical_fit: "Indian leg-spin backup"
    },
    "Tejasvi Dahiya": {
      priority: "P3",
      category: "Uncapped WK",
      min_price_cr: 1,
      max_price_cr: 2.2,
      tactical_fit: "Explosive domestic WK backup"
    },
    "Jaydev Unadkat": {
      priority: "P3",
      category: "Indian Pace",
      min_price_cr: 1.5,
      max_price_cr: 3,
      tactical_fit: "Experienced left-arm seam cover"
    },
    "Naman Tiwari": {
      priority: "P3",
      category: "Uncapped Pace",
      min_price_cr: 0.8,
      max_price_cr: 1.8,
      tactical_fit: "Left-arm Indian pace prospect"
    },
    "Vignesh Puthur": {
      priority: "P3",
      category: "Uncapped Spinner",
      min_price_cr: 0.8,
      max_price_cr: 1.8,
      tactical_fit: "Left-arm wrist-spin prospect"
    },
    "Onkar Tarmale": {
      priority: "P3",
      category: "Uncapped Pace",
      min_price_cr: 0.5,
      max_price_cr: 1.2,
      tactical_fit: "Budget domestic seam depth"
    },
    "Kartik Yadav": {
      priority: "P4",
      category: "Uncapped Domestic",
      min_price_cr: 0.5,
      max_price_cr: 1.5,
      tactical_fit: "Targeted domestic bench prospect"
    },
    "Ravi Singh": {
      priority: "P4",
      category: "Uncapped WK",
      min_price_cr: 0.5,
      max_price_cr: 1.2,
      tactical_fit: "Budget Indian WK cover"
    },
    "Abhilash Shetty": {
      priority: "P4",
      category: "Uncapped Pace",
      min_price_cr: 0.5,
      max_price_cr: 1.2,
      tactical_fit: "Local Karnataka left-arm quick"
    },
    "Badal Rawat": {
      priority: "P4",
      category: "Uncapped Spinner",
      min_price_cr: 0.4,
      max_price_cr: 1,
      tactical_fit: "Budget domestic spin reserve"
    }
  },
  GT: {
    "Michael Bracewell": {
      priority: "P1",
      category: "Overseas Finisher / AR",
      min_price_cr: 2.5,
      max_price_cr: 4.5,
      tactical_fit: "High-tempo No. 5/6 hitter + off-spin"
    },
    "Dian Forrester": {
      priority: "P1",
      category: "Overseas Finisher",
      min_price_cr: 1.5,
      max_price_cr: 3,
      tactical_fit: "Value OS lower-order power-hitter"
    },
    "Shahrukh Khan": {
      priority: "P1",
      category: "Indian Finisher",
      min_price_cr: 1.5,
      max_price_cr: 3.5,
      tactical_fit: "Familiar GT No. 6/7 power-hitter"
    },
    "Nikhil Chaudhary": {
      priority: "P1",
      category: "Overseas All-Rounder",
      min_price_cr: 2.5,
      max_price_cr: 4.5,
      tactical_fit: "Middle-order hitter + leg-spin"
    },
    "Mahipal Lomror": {
      priority: "P2",
      category: "Indian Middle-Order",
      min_price_cr: 1.5,
      max_price_cr: 3,
      tactical_fit: "LHB spin-hitter for No. 5"
    },
    "Abhinav Manohar": {
      priority: "P2",
      category: "Indian Finisher",
      min_price_cr: 1,
      max_price_cr: 2.5,
      tactical_fit: "Former GT finisher; budget power"
    },
    "James Coles": {
      priority: "P2",
      category: "Overseas All-Rounder",
      min_price_cr: 1.5,
      max_price_cr: 3,
      tactical_fit: "Budget OS middle-order + SLA"
    },
    "Shamar Springer": {
      priority: "P2",
      category: "Overseas All-Rounder",
      min_price_cr: 1.5,
      max_price_cr: 2.8,
      tactical_fit: "Lower-order OS hitting + seam"
    },
    "Dan Lawrence": {
      priority: "P2",
      category: "Overseas All-Rounder",
      min_price_cr: 1.5,
      max_price_cr: 3,
      tactical_fit: "Versatile middle-order bat + off-spin"
    },
    "Deepak Hooda": {
      priority: "P2",
      category: "Indian Middle-Order",
      min_price_cr: 1,
      max_price_cr: 2.5,
      tactical_fit: "Experienced Indian middle-order utility"
    },
    "Nehal Wadhera": {
      priority: "P3",
      category: "Indian Middle-Order",
      min_price_cr: 2,
      max_price_cr: 3.5,
      tactical_fit: "Young LHB middle-order hitter"
    },
    "Sineth Jayawardena": {
      priority: "P3",
      category: "Overseas Batter",
      min_price_cr: 1,
      max_price_cr: 2.5,
      tactical_fit: "Budget OS batting cover"
    },
    "Connor Esterhuizen": {
      priority: "P3",
      category: "Overseas WK-Batter",
      min_price_cr: 1,
      max_price_cr: 2.5,
      tactical_fit: "Value OS keeper-batter backup"
    },
    "Duan Jansen": {
      priority: "P3",
      category: "Overseas All-Rounder",
      min_price_cr: 1.5,
      max_price_cr: 3,
      tactical_fit: "Lower-order OS pace all-rounder"
    },
    "Uday Saharan": {
      priority: "P3",
      category: "Uncapped Finisher",
      min_price_cr: 1,
      max_price_cr: 2.2,
      tactical_fit: "High-SR domestic finisher (171 SR)"
    },
    "Vikalp Tiwari": {
      priority: "P3",
      category: "Uncapped All-Rounder",
      min_price_cr: 0.8,
      max_price_cr: 1.8,
      tactical_fit: "191 SR SMAT left-handed hitter"
    },
    "Manvanth Kumar": {
      priority: "P4",
      category: "Uncapped All-Rounder",
      min_price_cr: 0.8,
      max_price_cr: 1.8,
      tactical_fit: "Lower-order domestic hitter + seam"
    },
    "Himmat Singh": {
      priority: "P4",
      category: "Uncapped Batter",
      min_price_cr: 0.5,
      max_price_cr: 1.2,
      tactical_fit: "Budget Indian middle-order cover"
    },
    "Sukhdeep Singh Bajwa": {
      priority: "P4",
      category: "Uncapped All-Rounder",
      min_price_cr: 0.4,
      max_price_cr: 1,
      tactical_fit: "Budget domestic all-rounder"
    },
    "Tejasvi Dahiya": {
      priority: "P4",
      category: "Uncapped WK",
      min_price_cr: 0.8,
      max_price_cr: 1.8,
      tactical_fit: "Budget explosive domestic WK"
    }
  }
};

// data/team_secondary_priorities.json
var team_secondary_priorities_default = {
  LSG: {
    "Gerald Coetzee": {
      priority: "S1",
      category: "Overseas Pace",
      min_price_cr: 5.5,
      max_price_cr: 8.5,
      tactical_fit: "Express hit-the-deck contingency if Baker/Nortje missed"
    },
    "Spencer Johnson": {
      priority: "S1",
      category: "Overseas Pace",
      min_price_cr: 4.5,
      max_price_cr: 7.5,
      tactical_fit: "Left-arm express pace alternative"
    },
    "Will O'Rourke": {
      priority: "S1",
      category: "Overseas Pace",
      min_price_cr: 4.5,
      max_price_cr: 7.5,
      tactical_fit: "Tall bounce-generating NZ quick for Ekana"
    },
    "Fazalhaq Farooqi": {
      priority: "S1",
      category: "Overseas Pace",
      min_price_cr: 3.5,
      max_price_cr: 6,
      tactical_fit: "Left-arm powerplay swing & death yorkers"
    },
    "Adam Milne": {
      priority: "S1",
      category: "Overseas Pace",
      min_price_cr: 3,
      max_price_cr: 5.5,
      tactical_fit: "145+ kph experienced T20 pacer"
    },
    "Wiaan Mulder": {
      priority: "S2",
      category: "Overseas Pace AR",
      min_price_cr: 3,
      max_price_cr: 5.5,
      tactical_fit: "Backup seam all-rounder if Stokes missed"
    },
    "Matthew Forde": {
      priority: "S2",
      category: "Overseas Pace AR",
      min_price_cr: 2,
      max_price_cr: 4,
      tactical_fit: "Powerplay seam + lower-order hitting"
    },
    "Andries Gous": {
      priority: "S2",
      category: "Overseas WK-Batter",
      min_price_cr: 1.5,
      max_price_cr: 3.5,
      tactical_fit: "Explosive USA keeper-opener backup"
    },
    "Kusal Mendis": {
      priority: "S2",
      category: "Overseas WK-Batter",
      min_price_cr: 2,
      max_price_cr: 4,
      tactical_fit: "Aggressive top-order WK contingency"
    },
    "Tushar Deshpande": {
      priority: "S2",
      category: "Indian Pace",
      min_price_cr: 3.5,
      max_price_cr: 6,
      tactical_fit: "Wicket-taking Indian seamer backup"
    },
    "Umesh Yadav": {
      priority: "S2",
      category: "Indian Pace",
      min_price_cr: 1.5,
      max_price_cr: 3,
      tactical_fit: "Experienced Indian powerplay pacer"
    },
    "Ishant Sharma": {
      priority: "S3",
      category: "Indian Pace",
      min_price_cr: 1,
      max_price_cr: 2.5,
      tactical_fit: "Veteran Indian seam cover"
    },
    "Rahul Tripathi": {
      priority: "S3",
      category: "Indian Middle-Order",
      min_price_cr: 2.5,
      max_price_cr: 4.5,
      tactical_fit: "High-intent Indian top-3/middle batter"
    },
    "Nehal Wadhera": {
      priority: "S3",
      category: "Indian Middle-Order",
      min_price_cr: 3,
      max_price_cr: 5.5,
      tactical_fit: "Young LHB middle-order finisher"
    },
    "Paul Walter": {
      priority: "S3",
      category: "Overseas All-Rounder",
      min_price_cr: 1,
      max_price_cr: 2.2,
      tactical_fit: "Tall left-arm seam + lower-order LHB"
    },
    "Jordan Thompson": {
      priority: "S3",
      category: "Overseas All-Rounder",
      min_price_cr: 1,
      max_price_cr: 2.2,
      tactical_fit: "Death-overs seam + lower-order hitting"
    },
    "Ravi Singh": {
      priority: "S4",
      category: "Uncapped WK",
      min_price_cr: 0.5,
      max_price_cr: 1.2,
      tactical_fit: "Backup domestic keeper"
    },
    "Raj Limbani": {
      priority: "S4",
      category: "Uncapped Pace",
      min_price_cr: 1,
      max_price_cr: 2.2,
      tactical_fit: "Young Indian swing bowler"
    },
    "Vignesh Puthur": {
      priority: "S4",
      category: "Uncapped Spinner",
      min_price_cr: 0.6,
      max_price_cr: 1.5,
      tactical_fit: "Left-arm wrist-spin prospect"
    },
    "Naman Tiwari": {
      priority: "S4",
      category: "Uncapped Pace",
      min_price_cr: 0.8,
      max_price_cr: 1.8,
      tactical_fit: "Left-arm U19 Indian pace depth"
    }
  },
  KKR: {
    "Gerald Coetzee": {
      priority: "S1",
      category: "Overseas Pace",
      min_price_cr: 5.5,
      max_price_cr: 8.5,
      tactical_fit: "Express OS pace contingency if Pathirana/Nortje missed"
    },
    "Will O'Rourke": {
      priority: "S1",
      category: "Overseas Pace",
      min_price_cr: 4.5,
      max_price_cr: 7.5,
      tactical_fit: "High-bounce OS seamer for Eden Gardens"
    },
    "Spencer Johnson": {
      priority: "S1",
      category: "Overseas Pace",
      min_price_cr: 4.5,
      max_price_cr: 7.5,
      tactical_fit: "Left-arm express pace alternative"
    },
    "Fazalhaq Farooqi": {
      priority: "S1",
      category: "Overseas Pace",
      min_price_cr: 3.5,
      max_price_cr: 6,
      tactical_fit: "Left-arm swing + death option"
    },
    "Tom Curran": {
      priority: "S1",
      category: "Overseas All-Rounder",
      min_price_cr: 2.5,
      max_price_cr: 4.5,
      tactical_fit: "Death-overs seam all-rounder contingency"
    },
    "Matthew Forde": {
      priority: "S2",
      category: "Overseas Pace AR",
      min_price_cr: 2,
      max_price_cr: 4,
      tactical_fit: "Value OS seam all-rounder"
    },
    "Adam Milne": {
      priority: "S2",
      category: "Overseas Pace",
      min_price_cr: 3,
      max_price_cr: 5,
      tactical_fit: "Express pace backup"
    },
    "Billy Stanlake": {
      priority: "S2",
      category: "Overseas Pace",
      min_price_cr: 1.5,
      max_price_cr: 3,
      tactical_fit: "Tall bounce-generating OS quick"
    },
    "Mohammed Azharuddeen": {
      priority: "S2",
      category: "Indian WK-Batter",
      min_price_cr: 2,
      max_price_cr: 4,
      tactical_fit: "Domestic WK contingency if Porel missed"
    },
    "Andries Gous": {
      priority: "S2",
      category: "Overseas WK-Batter",
      min_price_cr: 1.5,
      max_price_cr: 3.5,
      tactical_fit: "Explosive OS keeper-opener"
    },
    "Tushar Deshpande": {
      priority: "S2",
      category: "Indian Pace",
      min_price_cr: 3.5,
      max_price_cr: 6,
      tactical_fit: "Indian pace depth"
    },
    "Umesh Yadav": {
      priority: "S3",
      category: "Indian Pace",
      min_price_cr: 1.5,
      max_price_cr: 3,
      tactical_fit: "Former KKR powerplay pacer"
    },
    "Rahul Tripathi": {
      priority: "S3",
      category: "Indian Middle-Order",
      min_price_cr: 2.5,
      max_price_cr: 4.5,
      tactical_fit: "Former KKR aggressive top-3 batter"
    },
    "Shahrukh Khan": {
      priority: "S3",
      category: "Indian Finisher",
      min_price_cr: 2,
      max_price_cr: 4,
      tactical_fit: "Lower-order Indian power-hitter"
    },
    "Jordan Thompson": {
      priority: "S3",
      category: "Overseas All-Rounder",
      min_price_cr: 1,
      max_price_cr: 2.2,
      tactical_fit: "Uncapped OS seam all-rounder"
    },
    "Gideon Peters": {
      priority: "S3",
      category: "Overseas Pace",
      min_price_cr: 0.8,
      max_price_cr: 1.8,
      tactical_fit: "Uncapped SA express quick"
    },
    "SDNV Prasad": {
      priority: "S4",
      category: "Uncapped WK",
      min_price_cr: 0.5,
      max_price_cr: 1.2,
      tactical_fit: "Budget domestic WK reserve"
    },
    "Mohammed Izhar": {
      priority: "S4",
      category: "Uncapped Pace",
      min_price_cr: 0.6,
      max_price_cr: 1.4,
      tactical_fit: "Domestic seam backup"
    },
    "Aaryavir Sehwag": {
      priority: "S4",
      category: "Uncapped Batter",
      min_price_cr: 0.6,
      max_price_cr: 1.5,
      tactical_fit: "High-upside young opener"
    },
    "Abhilash Shetty": {
      priority: "S4",
      category: "Uncapped Pace",
      min_price_cr: 0.5,
      max_price_cr: 1.2,
      tactical_fit: "Left-arm domestic seam reserve"
    }
  },
  SRH: {
    "Gerald Coetzee": {
      priority: "S1",
      category: "Overseas Pace",
      min_price_cr: 5.5,
      max_price_cr: 8.5,
      tactical_fit: "Express pace contingency if Nortje/Pathirana missed"
    },
    "Spencer Johnson": {
      priority: "S1",
      category: "Overseas Pace",
      min_price_cr: 4.5,
      max_price_cr: 7.5,
      tactical_fit: "Left-arm pace partner for Cummins"
    },
    "Fazalhaq Farooqi": {
      priority: "S1",
      category: "Overseas Pace",
      min_price_cr: 3.5,
      max_price_cr: 6,
      tactical_fit: "Former SRH left-arm powerplay/death bowler"
    },
    "Will O'Rourke": {
      priority: "S1",
      category: "Overseas Pace",
      min_price_cr: 4.5,
      max_price_cr: 7.5,
      tactical_fit: "High-release NZ quick"
    },
    "Bevon Jacobs": {
      priority: "S1",
      category: "Overseas Opener",
      min_price_cr: 2.5,
      max_price_cr: 5,
      tactical_fit: "Explosive NZ power-hitter contingency"
    },
    "Adam Milne": {
      priority: "S2",
      category: "Overseas Pace",
      min_price_cr: 3,
      max_price_cr: 5,
      tactical_fit: "Experienced 145+ kph backup"
    },
    "Andries Gous": {
      priority: "S2",
      category: "Overseas WK-Opener",
      min_price_cr: 1.5,
      max_price_cr: 3.5,
      tactical_fit: "Aggressive powerplay keeper-opener"
    },
    "Michael Bracewell": {
      priority: "S2",
      category: "Overseas All-Rounder",
      min_price_cr: 2.5,
      max_price_cr: 5,
      tactical_fit: "Off-spin + lower-order hitting"
    },
    "Mayank Markande": {
      priority: "S2",
      category: "Indian Spin",
      min_price_cr: 1.5,
      max_price_cr: 3,
      tactical_fit: "Former SRH Indian leg-spinner"
    },
    "Akash Deep": {
      priority: "S2",
      category: "Indian Pace",
      min_price_cr: 3.5,
      max_price_cr: 6,
      tactical_fit: "Capped Indian seam backup"
    },
    "Jaydev Unadkat": {
      priority: "S2",
      category: "Indian Pace",
      min_price_cr: 1.5,
      max_price_cr: 3,
      tactical_fit: "Former SRH left-arm pacer"
    },
    "Rahul Tripathi": {
      priority: "S3",
      category: "Indian Middle-Order",
      min_price_cr: 2.5,
      max_price_cr: 4.5,
      tactical_fit: "Former SRH intent-heavy No. 3"
    },
    "Nehal Wadhera": {
      priority: "S3",
      category: "Indian Middle-Order",
      min_price_cr: 3,
      max_price_cr: 5,
      tactical_fit: "Young LHB middle-order hitter"
    },
    "Arab Gul": {
      priority: "S3",
      category: "Overseas Spin",
      min_price_cr: 1,
      max_price_cr: 2.2,
      tactical_fit: "Mystery spin depth option"
    },
    "Tom Balkin": {
      priority: "S3",
      category: "Overseas Pace",
      min_price_cr: 0.8,
      max_price_cr: 1.8,
      tactical_fit: "Uncapped Australian quick"
    },
    "Umesh Yadav": {
      priority: "S3",
      category: "Indian Pace",
      min_price_cr: 1.5,
      max_price_cr: 3,
      tactical_fit: "Experienced Indian seam cover"
    },
    "Vignesh Puthur": {
      priority: "S4",
      category: "Uncapped Spinner",
      min_price_cr: 0.8,
      max_price_cr: 1.6,
      tactical_fit: "Left-arm wrist-spin prospect"
    },
    "Kumar Kartikeya": {
      priority: "S4",
      category: "Uncapped Spinner",
      min_price_cr: 0.6,
      max_price_cr: 1.4,
      tactical_fit: "Domestic left-arm wrist-spin backup"
    },
    "Raj Limbani": {
      priority: "S4",
      category: "Uncapped Pace",
      min_price_cr: 1,
      max_price_cr: 2.2,
      tactical_fit: "Young Indian swing bowler"
    },
    "Gurdeep Singh Sodhi": {
      priority: "S4",
      category: "Uncapped Spinner",
      min_price_cr: 0.5,
      max_price_cr: 1.2,
      tactical_fit: "Budget domestic spin reserve"
    }
  },
  DC: {
    "Gerald Coetzee": {
      priority: "S1",
      category: "Overseas Pace",
      min_price_cr: 5.5,
      max_price_cr: 8.5,
      tactical_fit: "Express SA quick contingency if Nortje missed"
    },
    "Spencer Johnson": {
      priority: "S1",
      category: "Overseas Pace",
      min_price_cr: 4.5,
      max_price_cr: 7.5,
      tactical_fit: "Left-arm express OS pace"
    },
    "Will O'Rourke": {
      priority: "S1",
      category: "Overseas Pace",
      min_price_cr: 4.5,
      max_price_cr: 7.5,
      tactical_fit: "Bounce-generating OS seamer"
    },
    "Fazalhaq Farooqi": {
      priority: "S1",
      category: "Overseas Pace",
      min_price_cr: 3.5,
      max_price_cr: 6,
      tactical_fit: "Left-arm powerplay/death specialist"
    },
    "Bevon Jacobs": {
      priority: "S1",
      category: "Overseas Batter",
      min_price_cr: 2.5,
      max_price_cr: 5,
      tactical_fit: "Explosive NZ batter for Kotla"
    },
    "Adam Milne": {
      priority: "S2",
      category: "Overseas Pace",
      min_price_cr: 3,
      max_price_cr: 5,
      tactical_fit: "Experienced express pace backup"
    },
    "Matthew Forde": {
      priority: "S2",
      category: "Overseas Pace AR",
      min_price_cr: 2,
      max_price_cr: 4,
      tactical_fit: "Seam-bowling lower-order hitter"
    },
    "Andries Gous": {
      priority: "S2",
      category: "Overseas WK-Batter",
      min_price_cr: 1.5,
      max_price_cr: 3.5,
      tactical_fit: "Aggressive OS opener-keeper"
    },
    "Dan Lawrence": {
      priority: "S2",
      category: "Overseas All-Rounder",
      min_price_cr: 2,
      max_price_cr: 4,
      tactical_fit: "Middle-order bat + off-spin"
    },
    "Ishant Sharma": {
      priority: "S2",
      category: "Indian Pace",
      min_price_cr: 1,
      max_price_cr: 2.5,
      tactical_fit: "Former DC Delhi veteran pacer"
    },
    "Akash Deep": {
      priority: "S2",
      category: "Indian Pace",
      min_price_cr: 3.5,
      max_price_cr: 6,
      tactical_fit: "Capped Indian seam depth"
    },
    "Tushar Deshpande": {
      priority: "S3",
      category: "Indian Pace",
      min_price_cr: 3.5,
      max_price_cr: 5.5,
      tactical_fit: "Indian wicket-taking seamer"
    },
    "Nitish Rana": {
      priority: "S3",
      category: "Indian Middle-Order",
      min_price_cr: 2.5,
      max_price_cr: 4.5,
      tactical_fit: "Delhi local LHB middle-order batter"
    },
    "Paul Walter": {
      priority: "S3",
      category: "Overseas All-Rounder",
      min_price_cr: 1,
      max_price_cr: 2.2,
      tactical_fit: "Tall left-arm seam + LHB depth"
    },
    "Billy Stanlake": {
      priority: "S3",
      category: "Overseas Pace",
      min_price_cr: 1.5,
      max_price_cr: 3,
      tactical_fit: "Tall express OS backup"
    },
    "Matthew de Villiers": {
      priority: "S3",
      category: "Overseas Batter",
      min_price_cr: 0.8,
      max_price_cr: 1.8,
      tactical_fit: "Uncapped SA batting prospect"
    },
    "Himmat Singh": {
      priority: "S4",
      category: "Uncapped Batter",
      min_price_cr: 0.5,
      max_price_cr: 1.2,
      tactical_fit: "Delhi local middle-order batter"
    },
    "Manvanth Kumar": {
      priority: "S4",
      category: "Uncapped All-Rounder",
      min_price_cr: 1,
      max_price_cr: 2.2,
      tactical_fit: "Domestic seam all-rounder"
    },
    "Satvik Deswal": {
      priority: "S4",
      category: "Uncapped Spinner",
      min_price_cr: 0.5,
      max_price_cr: 1.2,
      tactical_fit: "Domestic spin backup"
    },
    "Yash Dalal": {
      priority: "S4",
      category: "Uncapped WK",
      min_price_cr: 0.5,
      max_price_cr: 1.2,
      tactical_fit: "Budget domestic WK reserve"
    }
  },
  MI: {
    "Gerald Coetzee": {
      priority: "S1",
      category: "Overseas Pace",
      min_price_cr: 5,
      max_price_cr: 8,
      tactical_fit: "Former MI express quick; Wankhede fit"
    },
    "Will O'Rourke": {
      priority: "S1",
      category: "Overseas Pace",
      min_price_cr: 4.5,
      max_price_cr: 7,
      tactical_fit: "Tall NZ quick to partner Bumrah & Arshdeep"
    },
    "Spencer Johnson": {
      priority: "S1",
      category: "Overseas Pace",
      min_price_cr: 4.5,
      max_price_cr: 7,
      tactical_fit: "Left-arm express pace backup"
    },
    "Adam Milne": {
      priority: "S1",
      category: "Overseas Pace",
      min_price_cr: 3,
      max_price_cr: 5,
      tactical_fit: "Former MI 145+ kph quick"
    },
    "Fazalhaq Farooqi": {
      priority: "S1",
      category: "Overseas Pace",
      min_price_cr: 3.5,
      max_price_cr: 6,
      tactical_fit: "Left-arm swing + death backup"
    },
    "Wiaan Mulder": {
      priority: "S2",
      category: "Overseas All-Rounder",
      min_price_cr: 3,
      max_price_cr: 5.5,
      tactical_fit: "Seam all-rounder depth"
    },
    "Matthew Forde": {
      priority: "S2",
      category: "Overseas Pace AR",
      min_price_cr: 2,
      max_price_cr: 4,
      tactical_fit: "Powerplay seam + lower-order hitting"
    },
    "Maheesh Theekshana": {
      priority: "S2",
      category: "Overseas Spin",
      min_price_cr: 2.5,
      max_price_cr: 4.5,
      tactical_fit: "Defensive spin option if Hasaranga missed"
    },
    "Umesh Yadav": {
      priority: "S2",
      category: "Indian Pace",
      min_price_cr: 1.5,
      max_price_cr: 3,
      tactical_fit: "Experienced Indian powerplay pacer"
    },
    "Jaydev Unadkat": {
      priority: "S2",
      category: "Indian Pace",
      min_price_cr: 1.5,
      max_price_cr: 3,
      tactical_fit: "Former MI left-arm seamer"
    },
    "Mahipal Lomror": {
      priority: "S2",
      category: "Indian Middle-Order",
      min_price_cr: 2,
      max_price_cr: 4,
      tactical_fit: "LHB spin-hitter backup"
    },
    "Abhinav Manohar": {
      priority: "S3",
      category: "Indian Finisher",
      min_price_cr: 1.5,
      max_price_cr: 3,
      tactical_fit: "Lower-order Indian power-hitter"
    },
    "Jordan Thompson": {
      priority: "S3",
      category: "Overseas All-Rounder",
      min_price_cr: 1,
      max_price_cr: 2.2,
      tactical_fit: "Uncapped OS seam all-rounder"
    },
    "JJ Basson": {
      priority: "S3",
      category: "Overseas Pace",
      min_price_cr: 0.8,
      max_price_cr: 1.8,
      tactical_fit: "Uncapped SA pace prospect"
    },
    "Satyanarayana Raju": {
      priority: "S3",
      category: "Uncapped Pace",
      min_price_cr: 2,
      max_price_cr: 4,
      tactical_fit: "SMAT 2026-27 record wicket-taker"
    },
    "Vikalp Tiwari": {
      priority: "S3",
      category: "Uncapped All-Rounder",
      min_price_cr: 1,
      max_price_cr: 2.2,
      tactical_fit: "191 SR SMAT LHB/SLA prospect"
    },
    "Vignesh Puthur": {
      priority: "S4",
      category: "Uncapped Spinner",
      min_price_cr: 0.8,
      max_price_cr: 1.6,
      tactical_fit: "Former MI scouted left-arm wrist-spinner"
    },
    "Onkar Tarmale": {
      priority: "S4",
      category: "Uncapped Pace",
      min_price_cr: 0.5,
      max_price_cr: 1.2,
      tactical_fit: "Local Maharashtra seam depth"
    },
    "Sahil Parakh": {
      priority: "S4",
      category: "Uncapped Batter",
      min_price_cr: 1,
      max_price_cr: 2,
      tactical_fit: "Local Maharashtra young batter"
    },
    "Amit Kumar": {
      priority: "S4",
      category: "Uncapped Spinner",
      min_price_cr: 0.5,
      max_price_cr: 1.2,
      tactical_fit: "Budget domestic spin reserve"
    }
  },
  CSK: {
    "Fazalhaq Farooqi": {
      priority: "S1",
      category: "Overseas Pace",
      min_price_cr: 3.5,
      max_price_cr: 6,
      tactical_fit: "Left-arm powerplay swing if Boult missed"
    },
    "Spencer Johnson": {
      priority: "S1",
      category: "Overseas Pace",
      min_price_cr: 4.5,
      max_price_cr: 7,
      tactical_fit: "Left-arm express pace alternative"
    },
    "Gerald Coetzee": {
      priority: "S1",
      category: "Overseas Pace",
      min_price_cr: 5,
      max_price_cr: 8,
      tactical_fit: "Hit-the-deck OS pace contingency"
    },
    "Will O'Rourke": {
      priority: "S1",
      category: "Overseas Pace",
      min_price_cr: 4.5,
      max_price_cr: 7,
      tactical_fit: "Tall NZ seamer for middle overs"
    },
    "Adam Milne": {
      priority: "S1",
      category: "Overseas Pace",
      min_price_cr: 3,
      max_price_cr: 5,
      tactical_fit: "Former CSK express pacer"
    },
    "Matthew Forde": {
      priority: "S2",
      category: "Overseas Pace AR",
      min_price_cr: 2,
      max_price_cr: 4,
      tactical_fit: "Seam all-rounder + lower-order power"
    },
    "Michael Bracewell": {
      priority: "S2",
      category: "Overseas All-Rounder",
      min_price_cr: 2.5,
      max_price_cr: 5,
      tactical_fit: "Off-spin + LHB finisher for Chepauk"
    },
    "Maheesh Theekshana": {
      priority: "S2",
      category: "Overseas Spin",
      min_price_cr: 2.5,
      max_price_cr: 4.5,
      tactical_fit: "Former CSK powerplay/death spinner"
    },
    "Umesh Yadav": {
      priority: "S2",
      category: "Indian Pace",
      min_price_cr: 1.5,
      max_price_cr: 3,
      tactical_fit: "Experienced Indian powerplay swing"
    },
    "Ishant Sharma": {
      priority: "S2",
      category: "Indian Pace",
      min_price_cr: 1,
      max_price_cr: 2.5,
      tactical_fit: "Veteran Indian seam backup"
    },
    "Shahrukh Khan": {
      priority: "S2",
      category: "Indian Finisher",
      min_price_cr: 2,
      max_price_cr: 4,
      tactical_fit: "Local Tamil Nadu lower-order hitter"
    },
    "Abhinav Manohar": {
      priority: "S3",
      category: "Indian Finisher",
      min_price_cr: 1.5,
      max_price_cr: 3,
      tactical_fit: "Lower-order Indian power-hitter"
    },
    "Rahul Tripathi": {
      priority: "S3",
      category: "Indian Middle-Order",
      min_price_cr: 2.5,
      max_price_cr: 4.5,
      tactical_fit: "Former CSK aggressive batter"
    },
    "Deepak Hooda": {
      priority: "S3",
      category: "Indian Middle-Order",
      min_price_cr: 1.5,
      max_price_cr: 3,
      tactical_fit: "Former CSK utility all-rounder"
    },
    "Paul Walter": {
      priority: "S3",
      category: "Overseas All-Rounder",
      min_price_cr: 1,
      max_price_cr: 2.2,
      tactical_fit: "Left-arm seam + lower-order LHB"
    },
    "Gideon Peters": {
      priority: "S3",
      category: "Overseas Pace",
      min_price_cr: 0.8,
      max_price_cr: 1.8,
      tactical_fit: "Uncapped SA quick"
    },
    "Raj Limbani": {
      priority: "S4",
      category: "Uncapped Pace",
      min_price_cr: 1,
      max_price_cr: 2.2,
      tactical_fit: "Young Indian swing bowler"
    },
    "Money Grewal": {
      priority: "S4",
      category: "Uncapped Pace",
      min_price_cr: 0.5,
      max_price_cr: 1.2,
      tactical_fit: "Budget domestic seam cover"
    },
    "Bipin Saurabh": {
      priority: "S4",
      category: "Uncapped WK",
      min_price_cr: 0.5,
      max_price_cr: 1.2,
      tactical_fit: "Budget domestic WK reserve"
    },
    "Bailapudi Yeswanth": {
      priority: "S4",
      category: "Uncapped Spinner",
      min_price_cr: 0.5,
      max_price_cr: 1.2,
      tactical_fit: "Domestic spin backup"
    }
  },
  RR: {
    "Gerald Coetzee": {
      priority: "S1",
      category: "Overseas Pace",
      min_price_cr: 5,
      max_price_cr: 8,
      tactical_fit: "Express SA quick to back up Archer"
    },
    "Will O'Rourke": {
      priority: "S1",
      category: "Overseas Pace",
      min_price_cr: 4.5,
      max_price_cr: 7,
      tactical_fit: "Tall bounce-generating NZ quick"
    },
    "Spencer Johnson": {
      priority: "S1",
      category: "Overseas Pace",
      min_price_cr: 4.5,
      max_price_cr: 7,
      tactical_fit: "Left-arm express pace cover"
    },
    "Adam Milne": {
      priority: "S1",
      category: "Overseas Pace",
      min_price_cr: 3,
      max_price_cr: 5,
      tactical_fit: "145+ kph experienced Archer cover"
    },
    "Fazalhaq Farooqi": {
      priority: "S1",
      category: "Overseas Pace",
      min_price_cr: 3.5,
      max_price_cr: 6,
      tactical_fit: "Former RR left-arm powerplay bowler"
    },
    "Matthew Forde": {
      priority: "S2",
      category: "Overseas Pace AR",
      min_price_cr: 2,
      max_price_cr: 4,
      tactical_fit: "Seam all-rounder + lower-order power"
    },
    "Tom Curran": {
      priority: "S2",
      category: "Overseas All-Rounder",
      min_price_cr: 2,
      max_price_cr: 4,
      tactical_fit: "Former RR death-overs seam AR"
    },
    "Bevon Jacobs": {
      priority: "S2",
      category: "Overseas Batter",
      min_price_cr: 2.5,
      max_price_cr: 4.5,
      tactical_fit: "Explosive NZ middle-order hitter"
    },
    "Dan Lawrence": {
      priority: "S2",
      category: "Overseas All-Rounder",
      min_price_cr: 2,
      max_price_cr: 4,
      tactical_fit: "Middle-order bat + off-spin"
    },
    "Akash Deep": {
      priority: "S2",
      category: "Indian Pace",
      min_price_cr: 3.5,
      max_price_cr: 5.5,
      tactical_fit: "Capped Indian seam backup"
    },
    "Tushar Deshpande": {
      priority: "S2",
      category: "Indian Pace",
      min_price_cr: 3.5,
      max_price_cr: 5.5,
      tactical_fit: "Former RR Indian pacer"
    },
    "Abhinav Manohar": {
      priority: "S3",
      category: "Indian Finisher",
      min_price_cr: 1.5,
      max_price_cr: 3,
      tactical_fit: "Indian No. 6/7 power-hitter"
    },
    "Nitish Rana": {
      priority: "S3",
      category: "Indian Middle-Order",
      min_price_cr: 2.5,
      max_price_cr: 4.5,
      tactical_fit: "Former RR LHB middle-order batter"
    },
    "Jordan Thompson": {
      priority: "S3",
      category: "Overseas All-Rounder",
      min_price_cr: 1,
      max_price_cr: 2.2,
      tactical_fit: "Uncapped OS seam all-rounder"
    },
    "Jakeem Pollard": {
      priority: "S3",
      category: "Overseas All-Rounder",
      min_price_cr: 0.8,
      max_price_cr: 1.8,
      tactical_fit: "Uncapped WI power-hitting all-rounder"
    },
    "Billy Stanlake": {
      priority: "S3",
      category: "Overseas Pace",
      min_price_cr: 1.5,
      max_price_cr: 3,
      tactical_fit: "Tall express OS backup"
    },
    "Naman Tiwari": {
      priority: "S4",
      category: "Uncapped Pace",
      min_price_cr: 0.8,
      max_price_cr: 1.8,
      tactical_fit: "Left-arm Indian pace prospect"
    },
    "Raj Limbani": {
      priority: "S4",
      category: "Uncapped Pace",
      min_price_cr: 1,
      max_price_cr: 2.2,
      tactical_fit: "Young Indian swing bowler"
    },
    "Uday Saharan": {
      priority: "S4",
      category: "Uncapped Batter",
      min_price_cr: 1,
      max_price_cr: 2.5,
      tactical_fit: "Rajasthan/Punjab SMAT finisher"
    },
    "Tejasvi Dahiya": {
      priority: "S4",
      category: "Uncapped WK",
      min_price_cr: 1,
      max_price_cr: 2.2,
      tactical_fit: "Explosive domestic WK backup"
    }
  },
  PBKS: {
    "Fazalhaq Farooqi": {
      priority: "S1",
      category: "Overseas Pace",
      min_price_cr: 3.5,
      max_price_cr: 6,
      tactical_fit: "Left-arm new-ball replacement if Boult missed"
    },
    "Spencer Johnson": {
      priority: "S1",
      category: "Overseas Pace",
      min_price_cr: 4,
      max_price_cr: 6.5,
      tactical_fit: "Left-arm express pace alternative"
    },
    "Will O'Rourke": {
      priority: "S1",
      category: "Overseas Pace",
      min_price_cr: 4,
      max_price_cr: 6.5,
      tactical_fit: "Tall bounce-generating NZ quick"
    },
    "Adam Milne": {
      priority: "S1",
      category: "Overseas Pace",
      min_price_cr: 3,
      max_price_cr: 5,
      tactical_fit: "Experienced 145+ kph quick"
    },
    "Matthew Forde": {
      priority: "S1",
      category: "Overseas Pace AR",
      min_price_cr: 2,
      max_price_cr: 4,
      tactical_fit: "Seam all-rounder + lower-order hitting"
    },
    "Billy Stanlake": {
      priority: "S2",
      category: "Overseas Pace",
      min_price_cr: 1.5,
      max_price_cr: 3,
      tactical_fit: "Tall new-ball OS seamer"
    },
    "Wiaan Mulder": {
      priority: "S2",
      category: "Overseas All-Rounder",
      min_price_cr: 3,
      max_price_cr: 5,
      tactical_fit: "Seam all-rounder contingency"
    },
    "Paul Walter": {
      priority: "S2",
      category: "Overseas All-Rounder",
      min_price_cr: 1,
      max_price_cr: 2.2,
      tactical_fit: "Left-arm seam + lower-order LHB"
    },
    "Umesh Yadav": {
      priority: "S2",
      category: "Indian Pace",
      min_price_cr: 1.5,
      max_price_cr: 3,
      tactical_fit: "Experienced Indian powerplay swing"
    },
    "Ishant Sharma": {
      priority: "S2",
      category: "Indian Pace",
      min_price_cr: 1,
      max_price_cr: 2.2,
      tactical_fit: "Former PBKS veteran Indian pacer"
    },
    "Shahrukh Khan": {
      priority: "S2",
      category: "Indian Finisher",
      min_price_cr: 2,
      max_price_cr: 3.8,
      tactical_fit: "Former PBKS lower-order power-hitter"
    },
    "Abhinav Manohar": {
      priority: "S3",
      category: "Indian Finisher",
      min_price_cr: 1.5,
      max_price_cr: 2.8,
      tactical_fit: "Value Indian No. 6/7 finisher"
    },
    "Mahipal Lomror": {
      priority: "S3",
      category: "Indian Middle-Order",
      min_price_cr: 1.5,
      max_price_cr: 3,
      tactical_fit: "LHB spin-hitter backup"
    },
    "Andries Gous": {
      priority: "S3",
      category: "Overseas WK-Opener",
      min_price_cr: 1.5,
      max_price_cr: 3,
      tactical_fit: "Explosive USA keeper-opener"
    },
    "Tom Balkin": {
      priority: "S3",
      category: "Overseas Pace",
      min_price_cr: 0.8,
      max_price_cr: 1.8,
      tactical_fit: "Uncapped Australian quick"
    },
    "Jordan Thompson": {
      priority: "S3",
      category: "Overseas All-Rounder",
      min_price_cr: 1,
      max_price_cr: 2,
      tactical_fit: "Death-overs seam all-rounder"
    },
    "Atharva Taide": {
      priority: "S4",
      category: "Uncapped Batter",
      min_price_cr: 1,
      max_price_cr: 2.2,
      tactical_fit: "Former PBKS LHB opener"
    },
    "Naman Tiwari": {
      priority: "S4",
      category: "Uncapped Pace",
      min_price_cr: 0.8,
      max_price_cr: 1.6,
      tactical_fit: "Left-arm Indian pace prospect"
    },
    "Sukhdeep Singh Bajwa": {
      priority: "S4",
      category: "Uncapped All-Rounder",
      min_price_cr: 0.5,
      max_price_cr: 1.2,
      tactical_fit: "Local Punjab all-rounder"
    },
    "Gurdeep Singh Sodhi": {
      priority: "S4",
      category: "Uncapped Spinner",
      min_price_cr: 0.5,
      max_price_cr: 1.2,
      tactical_fit: "Local Punjab spin backup"
    }
  },
  RCB: {
    "Andries Gous": {
      priority: "S1",
      category: "Overseas WK-Opener",
      min_price_cr: 1.5,
      max_price_cr: 3.5,
      tactical_fit: "Budget OS Salt cover + WK insurance"
    },
    "Kusal Mendis": {
      priority: "S1",
      category: "Overseas WK-Opener",
      min_price_cr: 2,
      max_price_cr: 4,
      tactical_fit: "Aggressive OS top-order + WK cover"
    },
    "Bevon Jacobs": {
      priority: "S1",
      category: "Overseas Batter",
      min_price_cr: 2,
      max_price_cr: 4,
      tactical_fit: "Explosive NZ power-hitter for Chinnaswamy"
    },
    "Dan Lawrence": {
      priority: "S1",
      category: "Overseas All-Rounder",
      min_price_cr: 1.5,
      max_price_cr: 3.5,
      tactical_fit: "Versatile top/middle-order + off-spin"
    },
    "Nikhil Chaudhary": {
      priority: "S1",
      category: "Overseas All-Rounder",
      min_price_cr: 2.5,
      max_price_cr: 4.5,
      tactical_fit: "Middle-order hitter + leg-spin"
    },
    "Fazalhaq Farooqi": {
      priority: "S2",
      category: "Overseas Pace",
      min_price_cr: 3,
      max_price_cr: 5,
      tactical_fit: "Left-arm OS pace backup if Hazlewood rested"
    },
    "Adam Milne": {
      priority: "S2",
      category: "Overseas Pace",
      min_price_cr: 2.5,
      max_price_cr: 4.5,
      tactical_fit: "Former RCB express pace backup"
    },
    "Matthew Forde": {
      priority: "S2",
      category: "Overseas Pace AR",
      min_price_cr: 2,
      max_price_cr: 3.5,
      tactical_fit: "Budget OS seam all-rounder"
    },
    "Umesh Yadav": {
      priority: "S2",
      category: "Indian Pace",
      min_price_cr: 1.5,
      max_price_cr: 3,
      tactical_fit: "Former RCB Indian powerplay pacer"
    },
    "Ishant Sharma": {
      priority: "S2",
      category: "Indian Pace",
      min_price_cr: 1,
      max_price_cr: 2.2,
      tactical_fit: "Veteran Indian seam cover"
    },
    "Karun Nair": {
      priority: "S2",
      category: "Indian Top-Order",
      min_price_cr: 2,
      max_price_cr: 4,
      tactical_fit: "Local Karnataka experienced batter"
    },
    "Abhinav Manohar": {
      priority: "S3",
      category: "Indian Finisher",
      min_price_cr: 1.5,
      max_price_cr: 2.8,
      tactical_fit: "Local Karnataka lower-order hitter"
    },
    "Deepak Hooda": {
      priority: "S3",
      category: "Indian Middle-Order",
      min_price_cr: 1,
      max_price_cr: 2.5,
      tactical_fit: "Experienced Indian utility batter"
    },
    "James Coles": {
      priority: "S3",
      category: "Overseas All-Rounder",
      min_price_cr: 1.5,
      max_price_cr: 3,
      tactical_fit: "Budget OS middle-order + SLA"
    },
    "Matthew de Villiers": {
      priority: "S3",
      category: "Overseas Batter",
      min_price_cr: 0.8,
      max_price_cr: 1.8,
      tactical_fit: "Uncapped SA batting prospect"
    },
    "Satyanarayana Raju": {
      priority: "S3",
      category: "Uncapped Pace",
      min_price_cr: 1.5,
      max_price_cr: 3,
      tactical_fit: "SMAT breakout Indian quick"
    },
    "Siddharth Joon": {
      priority: "S4",
      category: "Uncapped WK",
      min_price_cr: 0.5,
      max_price_cr: 1.2,
      tactical_fit: "Budget Indian WK backup"
    },
    "Yash Dalal": {
      priority: "S4",
      category: "Uncapped WK",
      min_price_cr: 0.5,
      max_price_cr: 1.2,
      tactical_fit: "Budget domestic WK reserve"
    },
    "Raj Limbani": {
      priority: "S4",
      category: "Uncapped Pace",
      min_price_cr: 1,
      max_price_cr: 2,
      tactical_fit: "Young Indian swing bowler"
    },
    "Kumar Kartikeya": {
      priority: "S4",
      category: "Uncapped Spinner",
      min_price_cr: 0.6,
      max_price_cr: 1.4,
      tactical_fit: "Domestic left-arm wrist-spin cover"
    }
  },
  GT: {
    "Paul Walter": {
      priority: "S1",
      category: "Overseas All-Rounder",
      min_price_cr: 1,
      max_price_cr: 2.2,
      tactical_fit: "Budget OS LHB finisher + left-arm seam"
    },
    "Jordan Thompson": {
      priority: "S1",
      category: "Overseas All-Rounder",
      min_price_cr: 1,
      max_price_cr: 2.2,
      tactical_fit: "Budget OS death seam + lower-order hitting"
    },
    "Jakeem Pollard": {
      priority: "S1",
      category: "Overseas All-Rounder",
      min_price_cr: 0.8,
      max_price_cr: 1.8,
      tactical_fit: "Uncapped WI power-hitting all-rounder"
    },
    "Matthew Forde": {
      priority: "S1",
      category: "Overseas Pace AR",
      min_price_cr: 1.5,
      max_price_cr: 3,
      tactical_fit: "Budget OS seam all-rounder"
    },
    "Andries Gous": {
      priority: "S1",
      category: "Overseas WK-Batter",
      min_price_cr: 1.5,
      max_price_cr: 3,
      tactical_fit: "Value OS top/middle-order hitter + WK"
    },
    "Matthew de Villiers": {
      priority: "S2",
      category: "Overseas Batter",
      min_price_cr: 0.8,
      max_price_cr: 1.8,
      tactical_fit: "Uncapped SA middle-order prospect"
    },
    "Nathan Smith": {
      priority: "S2",
      category: "Overseas All-Rounder",
      min_price_cr: 1.5,
      max_price_cr: 2.8,
      tactical_fit: "Value NZ seam all-rounder"
    },
    "Tom Curran": {
      priority: "S2",
      category: "Overseas All-Rounder",
      min_price_cr: 2,
      max_price_cr: 3.5,
      tactical_fit: "Experienced OS lower-order seam AR"
    },
    "Khairullah Nikmal": {
      priority: "S2",
      category: "Overseas All-Rounder",
      min_price_cr: 0.6,
      max_price_cr: 1.5,
      tactical_fit: "Uncapped AFG all-rounder"
    },
    "Amshi de Silva": {
      priority: "S2",
      category: "Overseas Batter",
      min_price_cr: 0.5,
      max_price_cr: 1.2,
      tactical_fit: "Budget Associate batting depth"
    },
    "Rahul Tripathi": {
      priority: "S2",
      category: "Indian Middle-Order",
      min_price_cr: 2,
      max_price_cr: 3.5,
      tactical_fit: "Experienced Indian intent batter"
    },
    "Atharva Taide": {
      priority: "S3",
      category: "Indian Top-Order",
      min_price_cr: 1,
      max_price_cr: 2.2,
      tactical_fit: "Budget LHB Indian batting cover"
    },
    "Tanush Kotian": {
      priority: "S3",
      category: "Indian All-Rounder",
      min_price_cr: 1,
      max_price_cr: 2.2,
      tactical_fit: "Lower-order Indian bat + off-spin"
    },
    "Sahil Parakh": {
      priority: "S3",
      category: "Uncapped Batter",
      min_price_cr: 0.8,
      max_price_cr: 1.8,
      tactical_fit: "Emerging young Indian hitter"
    },
    "Khilan Patel": {
      priority: "S3",
      category: "Uncapped All-Rounder",
      min_price_cr: 0.6,
      max_price_cr: 1.4,
      tactical_fit: "Local Gujarat domestic all-rounder"
    },
    "Prashant Veer": {
      priority: "S3",
      category: "Uncapped All-Rounder",
      min_price_cr: 0.8,
      max_price_cr: 1.6,
      tactical_fit: "Emerging domestic finisher/AR"
    },
    "Krish Bhagat": {
      priority: "S4",
      category: "Uncapped All-Rounder",
      min_price_cr: 0.6,
      max_price_cr: 1.4,
      tactical_fit: "Budget domestic all-rounder"
    },
    "M Hemanth Reddy": {
      priority: "S4",
      category: "Uncapped All-Rounder",
      min_price_cr: 0.5,
      max_price_cr: 1.2,
      tactical_fit: "Budget domestic lower-order AR"
    },
    "Mangesh Yadav": {
      priority: "S4",
      category: "Uncapped All-Rounder",
      min_price_cr: 0.5,
      max_price_cr: 1.2,
      tactical_fit: "Budget domestic lower-order hitter"
    },
    "Pukhraj Mann": {
      priority: "S4",
      category: "Uncapped Batter",
      min_price_cr: 0.5,
      max_price_cr: 1.2,
      tactical_fit: "Budget Indian batting reserve"
    }
  }
};

// src/engine/brain.ts
var missedTargetsByRole = {};
var filledCategories = {};
var missedCategories = {};
function findTargetEntry(map, teamCode, playerName) {
  const teamMap = map[teamCode];
  if (!teamMap) return void 0;
  if (teamMap[playerName]) return teamMap[playerName];
  const norm = playerName.trim().toLowerCase();
  for (const [k, v] of Object.entries(teamMap)) {
    if (k.trim().toLowerCase() === norm) return v;
  }
  return void 0;
}
function recordSaleOutcome(buyerCode, losingBidders, player) {
  const subRole = classifySubRole(player);
  if (buyerCode) {
    const pEntry = findTargetEntry(team_priorities_default, buyerCode, player.name) ?? findTargetEntry(team_secondary_priorities_default, buyerCode, player.name);
    if (pEntry?.category) {
      filledCategories[buyerCode] = filledCategories[buyerCode] || /* @__PURE__ */ new Set();
      filledCategories[buyerCode].add(pEntry.category);
    }
    if (typeof window !== "undefined") {
      console.log(
        `[TARGET_SALE] ${player.name} -> ${buyerCode} | Source=${pEntry?.priority || "Opportunistic"} | Category=${pEntry?.category || subRole}`
      );
    }
  }
  for (const loser of losingBidders) {
    if (loser === buyerCode) continue;
    missedTargetsByRole[loser] = missedTargetsByRole[loser] || {};
    const nextMisses = (missedTargetsByRole[loser][subRole] || 0) + 1;
    missedTargetsByRole[loser][subRole] = nextMisses;
    const lEntry = findTargetEntry(team_priorities_default, loser, player.name);
    if (lEntry?.category) {
      missedCategories[loser] = missedCategories[loser] || {};
      missedCategories[loser][lEntry.category] = (missedCategories[loser][lEntry.category] || 0) + 1;
    }
  }
}
function decide(teamState, auctionState) {
  const { player, nextBidCr, currentBidderCode, rules: rules2, isAccelerated = false } = auctionState;
  if (teamState.code === currentBidderCode) {
    return { action: "pass", ceiling: 0, reason: "Already leading bid (never bid against self)" };
  }
  const afford = canTeamAffordBid(teamState, player, nextBidCr, rules2);
  if (!afford.ok) {
    return { action: "pass", ceiling: 0, reason: afford.reason || "Cannot afford bid" };
  }
  const audit2 = auditTeamSquad(teamState, rules2);
  const subNeed = getSubRoleNeed(teamState, player);
  let needScore = subNeed.need;
  if (player.overseas && audit2.overseasSlotsLeft <= 2 && subNeed.tier !== "STARTER_GAP" && subNeed.tier !== "XI_UPGRADE") {
    return {
      action: "pass",
      ceiling: 0,
      reason: `Passed: scarce OS slot (${audit2.overseasSlotsLeft} left) reserved for Starter Gap`
    };
  }
  if (subNeed.tier === "SURPLUS" && audit2.minSlotsNeeded === 0) {
    return {
      action: "pass",
      ceiling: 0,
      reason: `Passed: sub-role surplus (${subNeed.count} already in squad)`
    };
  }
  const { fairPriceCr, formScore, isBreakout, recentSummary } = computeDynamicFairPriceCr(player);
  const profile = franchise_profiles_default[teamState.code] || { analyticsTrust: 0.7, starChasing: 0.6 };
  const params = brain_params_default;
  const primaryEntry = findTargetEntry(team_priorities_default, teamState.code, player.name);
  const secondaryEntry = findTargetEntry(team_secondary_priorities_default, teamState.code, player.name);
  const priorityEntry = primaryEntry ?? secondaryEntry;
  const isProven = player.status === "Capped" && Boolean(player.previous_team);
  const sigma = (isProven ? 0.12 : 0.22) * (1.15 - profile.analyticsTrust * 0.25);
  const noise = Math.exp((Math.random() * 2 - 1) * sigma);
  let privateValue;
  if (priorityEntry) {
    const isFilled = filledCategories[teamState.code]?.has(priorityEntry.category);
    if (isFilled && audit2.minSlotsNeeded === 0) {
      return {
        action: "pass",
        ceiling: 0,
        reason: `Passed: category ${priorityEntry.category} already filled`
      };
    }
    const range = Math.max(0, priorityEntry.max_price_cr - priorityEntry.min_price_cr);
    const prio = priorityEntry.priority;
    const catMisses = missedCategories[teamState.code]?.[priorityEntry.category] || 0;
    const avgBudgetPerSlot = teamState.remaining_purse_cr / Math.max(1, audit2.slotsLeft);
    let purseAggression = 1;
    if (avgBudgetPerSlot >= 5) {
      purseAggression = prio === "P1" || prio === "P2" ? 1.4 : 1.25;
    } else if (avgBudgetPerSlot >= 2.5) {
      purseAggression = prio === "P1" || prio === "P2" ? 1.2 : 1.1;
    } else {
      purseAggression = 1.08;
    }
    if (primaryEntry) {
      const weight = prio === "P1" ? 0.9 : prio === "P2" ? 0.7 : prio === "P3" ? 0.55 : 0.35;
      privateValue = priorityEntry.min_price_cr + range * weight;
      if (prio === "P1" && catMisses > 0) {
        privateValue *= Math.min(1.25, 1 + catMisses * 0.12);
      }
    } else {
      const isPromoted = catMisses > 0;
      privateValue = isPromoted ? priorityEntry.min_price_cr + range * 1.05 : priorityEntry.min_price_cr + range * 0.8;
    }
    privateValue *= purseAggression;
    if (audit2.slotsLeft <= 3 && teamState.remaining_purse_cr > teamState.initial_purse_cr * 0.35) {
      privateValue *= 1.2;
    }
    privateValue = Math.max(player.base_price_cr, privateValue * noise * (isAccelerated ? params.accelerated_discount : 1));
  } else {
    const { fairPriceCr: fairPriceCr2 } = computeDynamicFairPriceCr(player);
    if (nextBidCr < 0.65 * fairPriceCr2 && teamState.remaining_purse_cr > 10 && subNeed.tier !== "SURPLUS") {
      privateValue = 0.75 * fairPriceCr2;
    } else if (!isAccelerated && audit2.minSlotsNeeded === 0) {
      return {
        action: "pass",
        ceiling: 0,
        reason: "Passed: not on team target list"
      };
    } else {
      privateValue = player.base_price_cr * (1 + Math.random() * 0.25);
    }
  }
  if (player.overseas && nextBidCr > rules2.overseas_salary_cap.max_player_payout_cr) {
    privateValue *= 1 - params.overseas_18cr_penalty;
  }
  const reserve = getMinReserveCr(teamState, rules2);
  const remainingStarterGaps = Math.max(0, audit2.xiHoles - (subNeed.tier === "STARTER_GAP" ? 1 : 0));
  const reservedStarterBudget = Math.min(teamState.remaining_purse_cr * 0.45, remainingStarterGaps * 1.8);
  const feasibleMax = Math.max(0, teamState.remaining_purse_cr - reserve - reservedStarterBudget);
  const ceiling = Number(Math.min(feasibleMax, privateValue).toFixed(2));
  if (needScore <= 0.05 && audit2.minSlotsNeeded === 0) {
    return {
      action: "pass",
      ceiling,
      reason: `Passed: redundant role (need ${(needScore * 100).toFixed(0)}%)`
    };
  }
  if (nextBidCr <= ceiling) {
    const isJump = currentBidderCode !== null && ceiling - nextBidCr > 1.5 && Math.random() < params.jump_bid_chance;
    const formTag = recentSummary ? ` | ${recentSummary}` : ` | form ${(formScore * 100).toFixed(0)}%`;
    if (typeof window !== "undefined") {
      console.log(
        `[BID] ${player.name} | base: ${player.base_price_cr} | fair: ${fairPriceCr} | ${teamState.code} | subRole: ${classifySubRole(player)} | incumbentCount: ${subNeed.count} | needMultiplier: ${needScore} | finalMaxBid: ${ceiling}`
      );
    }
    return {
      action: isJump ? "jump" : "bid",
      ceiling,
      reason: priorityEntry ? `[${priorityEntry.priority}] ${priorityEntry.tactical_fit}` : `Bid: need ${(needScore * 100).toFixed(0)}%${isBreakout ? " [BREAKOUT]" : ""}${formTag}`
    };
  }
  return {
    action: "pass",
    ceiling,
    reason: `Passed: \u20B9${nextBidCr.toFixed(2)}Cr > private val \u20B9${ceiling.toFixed(2)}Cr`
  };
}

// src/engine/aiEngine.ts
function evaluateAIBid(player, nextBidCr, currentBidderCode, teams, humanTeamCodes, scarcity, rules2, isAccelerated) {
  const decisions = [];
  for (const team of teams) {
    if (humanTeamCodes.has(team.code)) continue;
    const res = decide(team, {
      player,
      nextBidCr,
      currentBidderCode,
      scarcity,
      rules: rules2,
      isAccelerated
    });
    decisions.push({
      teamCode: team.code,
      shouldBid: res.action === "bid" || res.action === "jump",
      maxWillingPriceCr: res.ceiling,
      reason: res.reason,
      isJumpBid: res.action === "jump"
    });
  }
  return decisions;
}

// src/engine/headlessSim.ts
function resolvePlayerHeadless(player, teams, scarcity, rules2, humanTeamCodes = /* @__PURE__ */ new Set(), isAccelerated = false) {
  let currentBidCr = player.base_price_cr;
  let currentBidder = null;
  const bidders = /* @__PURE__ */ new Set();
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
    bidders.add(chosen.teamCode);
    currentBidCr = chosen.isJumpBid ? getNextBidCr(nextBidCr, rules2) : nextBidCr;
  }
  recordSaleOutcome(currentBidder, [...bidders], player);
  return { soldTo: currentBidder, priceCr: currentBidder ? currentBidCr : 0 };
}

// scripts/run_tests.ts
var rules = JSON.parse(fs.readFileSync("data/rules.json", "utf8"));
var teamsRaw = JSON.parse(fs.readFileSync("data/teams.json", "utf8"));
var poolRaw = JSON.parse(fs.readFileSync("data/auction_pool.json", "utf8"));
assert.equal(getNextBidCr(0.3, rules), 0.35);
assert.equal(getNextBidCr(0.95, rules), 1);
assert.equal(getNextBidCr(1, rules), 1.1);
assert.equal(getNextBidCr(1.9, rules), 2);
assert.equal(getNextBidCr(2, rules), 2.2);
assert.equal(getNextBidCr(4.8, rules), 5);
assert.equal(getNextBidCr(5, rules), 5.25);
console.log("PASS: Bid increments");
var mockTeam = {
  code: "TEST",
  name: "Test Team",
  color: "#000",
  secondaryColor: "#fff",
  remaining_purse_cr: 5,
  initial_purse_cr: 5,
  retained_count: 16,
  overseas_count: 7,
  available_slots: 9,
  available_overseas_slots: 1,
  squad: Array.from({ length: 16 }, (_, i) => ({
    name: `P${i}`,
    price_cr: 1,
    price_lakhs: 100,
    overseas: i < 7,
    traded: false,
    role: null,
    batting_style: null,
    bowling_style: null,
    verified: false
  }))
};
assert.equal(getMinReserveCr(mockTeam, rules), 0.3);
assert.equal(canTeamAffordBid(mockTeam, poolRaw[0], 4.8, rules).ok, false);
assert.equal(canTeamAffordBid(mockTeam, poolRaw[0], 4.5, rules).ok, true);
assert.equal(getEffectivePlayerPayoutCr(24, true, rules), 18);
assert.equal(getEffectivePlayerPayoutCr(24, false, rules), 24);
console.log("PASS: Purse reserve, squad limits, and Rs 18 Cr overseas cap");
var roles = classifyPlayerRoles({ role: "BOWLER", bowling_style: "RIGHT ARM Off Spin", bowling_subtype: "off-spin" });
assert.ok(roles.includes("off_spin"));
var audit = auditTeamSquad(mockTeam, rules);
assert.equal(audit.slotsLeft, 9);
assert.equal(audit.overseasSlotsLeft, 1);
console.log("PASS: Squad audit & role classification");
var RUNS = 100;
var rolePrices = {};
var teamSpends = {};
var totalUnsoldPct = 0;
for (let run = 0; run < RUNS; run++) {
  const simTeams = Object.values(teamsRaw).map((t) => ({
    ...t,
    color: "#000",
    secondaryColor: "#fff",
    initial_purse_cr: t.remaining_purse_cr,
    squad: t.squad.map((p) => ({ ...p }))
  }));
  const simPool = poolRaw.map((p) => ({ ...p, isSold: false, isUnsold: false }));
  const scarcity = analyzeRemainingPool(simPool);
  let soldCount = 0;
  for (const player of simPool) {
    const { soldTo, priceCr } = resolvePlayerHeadless(player, simTeams, scarcity, rules);
    if (soldTo) {
      soldCount++;
      const t = simTeams.find((x) => x.code === soldTo);
      t.remaining_purse_cr = Number((t.remaining_purse_cr - priceCr).toFixed(2));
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
      if (player.overseas) t.overseas_count++;
      rolePrices[player.role] = rolePrices[player.role] || [];
      rolePrices[player.role].push(priceCr);
    }
  }
  totalUnsoldPct += (simPool.length - soldCount) / simPool.length * 100;
  for (const t of simTeams) {
    teamSpends[t.code] = teamSpends[t.code] || [];
    teamSpends[t.code].push(Number((t.initial_purse_cr - t.remaining_purse_cr).toFixed(2)));
  }
}
console.log(`
=== HEADLESS ${RUNS}-RUN CALIBRATION ===`);
console.log(`Avg Unsold %: ${(totalUnsoldPct / RUNS).toFixed(1)}%`);
for (const [role, prices] of Object.entries(rolePrices)) {
  const sorted = [...prices].sort((a, b) => a - b);
  const avg = prices.reduce((a, b) => a + b, 0) / prices.length;
  const med = sorted[Math.floor(sorted.length / 2)];
  const max = sorted[sorted.length - 1];
  console.log(`  ${role.padEnd(13)} | avg: Rs ${avg.toFixed(2)}Cr | med: Rs ${med.toFixed(2)}Cr | max: Rs ${max.toFixed(2)}Cr`);
}
