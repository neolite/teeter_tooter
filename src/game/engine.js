// Игровой движок: создание партии и одновременное разрешение хода.
//
// Ход разрешается фазами:
//   1) закупки (апгрейды, лейтенанты, вербовка — оплата сразу)
//   2) дань (extort) — конфликтующие заявки взаимно отменяются
//   3) движение всех армий одновременно + бои по формуле из battle.js
//   4) прибытие завербованных (после боёв — вербовка не защищает в ту же ночь)
//   5) экономика: доход, содержание, heat
//   6) устранение банд, проверка победы

const C = require('./constants');
const { generateDistricts, placeGangs, neighborsOf } = require('./map');
const { resolveBattle } = require('./battle');
const { createRng } = require('./rng');

function createGame(options = {}) {
  const seed = options.seed == null ? 1 : options.seed;
  const gangCount = options.gangCount || 4;
  const rng = createRng(seed);
  const districts = generateDistricts(rng);
  const hqs = placeGangs(districts, gangCount, rng);
  const gangs = hqs.map((hq, id) => ({
    id,
    alive: true,
    cash: C.START_CASH,
    heat: 0,
    lieutenants: 0,
    upgrades: { weapons: 0, business: 0, corruption: 0 },
    hq,
  }));
  return { seed, turn: 0, districts, gangs, winner: null, log: [] };
}

function upgradeCost(kind, currentLevel) {
  const u = C.UPGRADES[kind];
  return Math.round(u.baseCost * Math.pow(u.costGrowth, currentLevel));
}

function ownedDistricts(state, gangId) {
  return state.districts.filter((d) => d.owner === gangId);
}

function movesAllowed(gang) {
  return C.BASE_MOVES + gang.lieutenants;
}

// orders: { [gangId]: { moves, recruits, extorts, upgrades, hire } }
//   moves:    [{ from, to, troops }]  — to должен быть соседом from
//   recruits: [{ district, troops }]
//   extorts:  [districtId]            — соседний нейтральный район
//   upgrades: ['weapons' | 'business' | 'corruption']
//   hire:     число новых лейтенантов
function step(state, orders, rng) {
  const s = state;
  s.turn += 1;
  const logEvent = (e) => {
    s.log.push({ turn: s.turn, ...e });
    if (s.log.length > 300) s.log.splice(0, s.log.length - 300);
  };
  const arrivals = new Map(); // districtId -> Map(gangId -> troops)
  const pendingRecruits = []; // { district, gangId, troops }
  const heatGain = new Map();
  const addHeat = (gangId, amount) =>
    heatGain.set(gangId, (heatGain.get(gangId) || 0) + amount);

  // --- Фаза 1: закупки ---
  for (const gang of s.gangs) {
    if (!gang.alive) continue;
    const o = orders[gang.id] || {};
    for (const kind of o.upgrades || []) {
      const u = C.UPGRADES[kind];
      if (!u || gang.upgrades[kind] >= u.maxLevel) continue;
      const cost = upgradeCost(kind, gang.upgrades[kind]);
      if (gang.cash >= cost) {
        gang.cash -= cost;
        gang.upgrades[kind] += 1;
      }
    }
    for (let i = 0; i < (o.hire || 0); i++) {
      if (gang.cash >= C.LIEUTENANT_COST) {
        gang.cash -= C.LIEUTENANT_COST;
        gang.lieutenants += 1;
      }
    }
    for (const r of o.recruits || []) {
      const d = s.districts[r.district];
      if (!d || d.owner !== gang.id) continue;
      const bonus = C.DISTRICT_TYPES[d.type].recruitBonus;
      const cap = Math.round(C.MAX_RECRUITS_PER_TURN * bonus);
      const troops = Math.min(r.troops, cap, Math.floor(gang.cash / C.RECRUIT_COST));
      if (troops > 0) {
        gang.cash -= troops * C.RECRUIT_COST;
        pendingRecruits.push({ district: d.id, gangId: gang.id, troops });
      }
    }
  }

  // --- Фаза 2: дань ---
  const extortClaims = new Map(); // districtId -> [gangId]
  for (const gang of s.gangs) {
    if (!gang.alive) continue;
    const o = orders[gang.id] || {};
    for (const id of o.extorts || []) {
      const d = s.districts[id];
      if (!d || d.owner !== null) continue;
      const adjacent = neighborsOf(id).some((n) => s.districts[n].owner === gang.id);
      if (!adjacent) continue;
      if (!extortClaims.has(id)) extortClaims.set(id, []);
      extortClaims.get(id).push(gang.id);
    }
  }
  for (const [id, claimants] of extortClaims) {
    if (claimants.length === 1) {
      if (s.districts[id].tributeTo !== claimants[0]) {
        logEvent({ type: 'extort', district: id, gangId: claimants[0] });
      }
      s.districts[id].tributeTo = claimants[0];
      addHeat(claimants[0], C.HEAT_PER_EXTORT);
    }
    // спорные заявки взаимно отменяются
  }

  // --- Фаза 3: движение и бои ---
  for (const gang of s.gangs) {
    if (!gang.alive) continue;
    const o = orders[gang.id] || {};
    const limit = movesAllowed(gang);
    for (const mv of (o.moves || []).slice(0, limit)) {
      const from = s.districts[mv.from];
      const to = s.districts[mv.to];
      if (!from || !to || from.owner !== gang.id) continue;
      if (!neighborsOf(from.id).includes(to.id)) continue;
      const troops = Math.min(mv.troops, from.troops);
      if (troops <= 0) continue;
      from.troops -= troops;
      if (!arrivals.has(to.id)) arrivals.set(to.id, new Map());
      const byGang = arrivals.get(to.id);
      byGang.set(gang.id, (byGang.get(gang.id) || 0) + troops);
      if (to.owner !== gang.id) addHeat(gang.id, C.HEAT_PER_ATTACK);
    }
  }

  for (const [districtId, byGang] of arrivals) {
    const d = s.districts[districtId];
    const sides = [];
    // обороняющийся: владелец или нейтральный гарнизон
    if (d.troops > 0) {
      const ownerGang = d.owner !== null ? s.gangs[d.owner] : null;
      sides.push({
        gangId: d.owner,
        troops: d.troops + (d.owner !== null ? byGang.get(d.owner) || 0 : 0),
        weaponsLevel: ownerGang ? ownerGang.upgrades.weapons : 0,
        isDefender: true,
      });
    } else if (d.owner !== null && byGang.has(d.owner)) {
      sides.push({
        gangId: d.owner,
        troops: byGang.get(d.owner),
        weaponsLevel: s.gangs[d.owner].upgrades.weapons,
        isDefender: true,
      });
    }
    for (const [gangId, troops] of byGang) {
      if (gangId === d.owner) continue; // уже учтены как подкрепление
      sides.push({
        gangId,
        troops,
        weaponsLevel: s.gangs[gangId].upgrades.weapons,
        isDefender: false,
      });
    }
    if (sides.length === 1) {
      // без боя: подкрепление или занятие пустого района
      if (d.owner !== sides[0].gangId) {
        logEvent({ type: 'capture', district: d.id, gangId: sides[0].gangId, from: d.owner });
      }
      d.owner = sides[0].gangId;
      d.troops = sides[0].troops;
      d.tributeTo = null;
      continue;
    }
    const result = resolveBattle(sides, rng);
    if (result.winner) {
      logEvent({
        type: 'battle',
        district: d.id,
        winner: result.winner.gangId,
        prevOwner: d.owner,
        survivors: result.survivors,
        sides: sides.map((x) => ({ gangId: x.gangId, troops: x.troops })),
      });
      d.owner = result.winner.gangId;
      d.troops = result.survivors;
      d.tributeTo = null;
    }
  }

  // --- Фаза 4: прибытие завербованных ---
  for (const r of pendingRecruits) {
    const d = s.districts[r.district];
    if (d.owner === r.gangId) d.troops += r.troops;
  }

  // --- Фаза 5: экономика ---
  const totalDistricts = s.districts.length;
  for (const gang of s.gangs) {
    if (!gang.alive) continue;
    const owned = ownedDistricts(s, gang.id);
    const bizMult = 1 + C.UPGRADES.business.incomePerLevel * gang.upgrades.business;
    let income = 0;
    for (const d of owned) income += d.income * bizMult;
    for (const d of s.districts) {
      if (d.tributeTo === gang.id && d.owner === null) {
        income += d.income * C.TRIBUTE_INCOME_SHARE;
      }
    }
    const troops = owned.reduce((sum, d) => sum + d.troops, 0);
    const upkeep =
      troops * C.TROOP_UPKEEP +
      gang.lieutenants * C.LIEUTENANT_UPKEEP +
      gang.heat * C.HEAT_UPKEEP;
    gang.cash += Math.round(income - upkeep);

    if (owned.length > C.HEAT_DISTRICT_THRESHOLD) {
      addHeat(gang.id, owned.length - C.HEAT_DISTRICT_THRESHOLD);
    }
    const decay =
      C.HEAT_BASE_DECAY +
      C.UPGRADES.corruption.heatDecayPerLevel * gang.upgrades.corruption;
    gang.heat = Math.max(0, gang.heat + (heatGain.get(gang.id) || 0) - decay);

    // банкротство: бойцы дезертируют
    if (gang.cash < 0) {
      const deficit = -gang.cash;
      let desertions = Math.ceil(deficit / C.RECRUIT_COST);
      for (const d of owned) {
        if (desertions <= 0) break;
        const lost = Math.min(d.troops - (d.id === gang.hq ? 1 : 0), desertions);
        d.troops -= Math.max(0, lost);
        desertions -= Math.max(0, lost);
      }
      gang.cash = 0;
    }
  }

  // --- Фаза 6: устранение и победа ---
  for (const gang of s.gangs) {
    if (!gang.alive) continue;
    const owned = ownedDistricts(s, gang.id);
    const troops = owned.reduce((sum, d) => sum + d.troops, 0);
    if (owned.length === 0 || troops === 0) {
      gang.alive = false;
      logEvent({ type: 'eliminated', gangId: gang.id });
      for (const d of s.districts) {
        if (d.owner === gang.id) {
          d.owner = null;
          d.tributeTo = null;
        }
        if (d.tributeTo === gang.id) d.tributeTo = null;
      }
    }
  }

  const alive = s.gangs.filter((g) => g.alive);
  if (alive.length === 1) {
    s.winner = alive[0].id;
  } else if (alive.length === 0) {
    s.winner = -1; // все погибли
  } else {
    for (const gang of alive) {
      if (ownedDistricts(s, gang.id).length / totalDistricts >= C.DOMINATION_SHARE) {
        s.winner = gang.id;
        break;
      }
    }
  }
  if (s.winner === null && s.turn >= C.TURN_CAP) {
    // лимит ходов: побеждает банда с максимальным счётом
    let best = null;
    for (const gang of alive) {
      const owned = ownedDistricts(s, gang.id);
      const troops = owned.reduce((sum, d) => sum + d.troops, 0);
      const income = owned.reduce((sum, d) => sum + d.income, 0);
      const score = income * 3 + troops + owned.length * 10 + gang.cash * 0.1;
      if (!best || score > best.score) best = { id: gang.id, score };
    }
    s.winner = best ? best.id : -1;
  }
  return s;
}

module.exports = {
  createGame,
  step,
  upgradeCost,
  movesAllowed,
  ownedDistricts,
  neighborsOf,
};
