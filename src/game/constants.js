// Game balance constants. All tuning lives here so the engine and AIs
// share one source of truth.

const DISTRICT_TYPES = {
  residential: { income: [8, 14], recruitBonus: 2.0, weight: 0.35 },
  business: { income: [18, 30], recruitBonus: 0.8, weight: 0.3 },
  industrial: { income: [12, 22], recruitBonus: 1.2, weight: 0.25 },
  downtown: { income: [26, 40], recruitBonus: 1.0, weight: 0.1 },
};

module.exports = {
  DISTRICT_TYPES,

  MAP_WIDTH: 10,
  MAP_HEIGHT: 10,

  START_CASH: 250,
  START_TROOPS: 30,
  NEUTRAL_GARRISON: [4, 14], // scaled by district income

  RECRUIT_COST: 8, // cash per troop
  MAX_RECRUITS_PER_TURN: 12, // per district, before residential bonus

  LIEUTENANT_COST: 220,
  LIEUTENANT_UPKEEP: 8,
  // Armies that may receive a move order per turn = 1 + lieutenants
  BASE_MOVES: 1,

  UPGRADES: {
    weapons: { baseCost: 150, costGrowth: 1.7, maxLevel: 5, powerPerLevel: 0.15 },
    business: { baseCost: 140, costGrowth: 1.6, maxLevel: 5, incomePerLevel: 0.12 },
    corruption: { baseCost: 130, costGrowth: 1.6, maxLevel: 5, heatDecayPerLevel: 2 },
  },

  DEFENDER_BONUS: 1.3,
  BATTLE_CASUALTY_FACTOR: 0.65, // winner losses scale with loser/winner power ratio

  TRIBUTE_INCOME_SHARE: 0.4,
  TROOP_UPKEEP: 0.5,

  HEAT_PER_ATTACK: 3,
  HEAT_PER_EXTORT: 1,
  HEAT_DISTRICT_THRESHOLD: 10, // districts above this add heat each turn
  HEAT_BASE_DECAY: 2,
  HEAT_UPKEEP: 1.5, // cash per heat point per turn

  DOMINATION_SHARE: 0.6, // control this share of all districts -> instant win
  TURN_CAP: 150,
};
