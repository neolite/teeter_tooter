// Базовый ИИ «в духе Генерала»: жадные эвристики без заглядывания вперёд.
// Служит и соперником-эталоном, и моделью противника для продвинутого ИИ.

const C = require('../constants');
const { neighborsOf, movesAllowed, upgradeCost } = require('../engine');
const { basePower, winProbability } = require('../battle');

function gangPower(state, gangId) {
  const gang = state.gangs[gangId];
  return state.districts
    .filter((d) => d.owner === gangId)
    .reduce((sum, d) => sum + basePower(d.troops, gang.upgrades.weapons, false), 0);
}

function frontierDistricts(state, gangId) {
  return state.districts.filter(
    (d) =>
      d.owner === gangId &&
      neighborsOf(d.id).some((n) => state.districts[n].owner !== gangId)
  );
}

function getOrders(state, gangId, rng) {
  const gang = state.gangs[gangId];
  if (!gang || !gang.alive) return {};
  const orders = { moves: [], recruits: [], extorts: [], upgrades: [], hire: 0 };
  const owned = state.districts.filter((d) => d.owner === gangId);
  const limit = movesAllowed(gang);
  const atWar = state.districts.some(
    (d) =>
      d.owner === gangId &&
      neighborsOf(d.id).some((n) => {
        const nd = state.districts[n];
        return nd.owner !== null && nd.owner !== gangId;
      })
  );

  // --- Движение: оценить все атаки с фронтира, взять лучшие ---
  const candidates = [];
  for (const d of owned) {
    if (d.troops < 4) continue;
    const attackers = Math.max(1, d.troops - 2); // маленький гарнизон остаётся
    for (const n of neighborsOf(d.id)) {
      const target = state.districts[n];
      if (target.owner === gangId) continue;
      const defWeapons =
        target.owner !== null ? state.gangs[target.owner].upgrades.weapons : 0;
      const pAtk = basePower(attackers, gang.upgrades.weapons, false);
      const pDef = basePower(target.troops, defWeapons, true);
      const prob = winProbability(pAtk, pDef);
      if (prob < 0.55) continue;
      const value =
        target.income * (target.owner !== null ? 1.6 : 1) * prob -
        target.troops * 0.5;
      candidates.push({ from: d.id, to: n, troops: attackers, value });
    }
  }
  candidates.sort((a, b) => b.value - a.value);
  const usedFrom = new Set();
  for (const c of candidates) {
    if (orders.moves.length >= limit) break;
    if (usedFrom.has(c.from)) continue;
    usedFrom.add(c.from);
    orders.moves.push({ from: c.from, to: c.to, troops: c.troops });
  }
  // если атак нет — подтянуть тыловые войска к фронтиру
  if (orders.moves.length < limit) {
    const frontier = new Set(frontierDistricts(state, gangId).map((d) => d.id));
    for (const d of owned) {
      if (orders.moves.length >= limit) break;
      if (frontier.has(d.id) || d.troops < 6 || usedFrom.has(d.id)) continue;
      const toFront = neighborsOf(d.id).find(
        (n) => state.districts[n].owner === gangId && frontier.has(n)
      );
      if (toFront != null) {
        usedFrom.add(d.id);
        orders.moves.push({ from: d.id, to: toFront, troops: d.troops - 1 });
      }
    }
  }

  // --- Дань с соседних нейтралов, которых пока не по зубам захватить ---
  for (const d of frontierDistricts(state, gangId)) {
    for (const n of neighborsOf(d.id)) {
      const t = state.districts[n];
      if (t.owner === null && t.tributeTo === null && t.income >= 12) {
        orders.extorts.push(n);
      }
    }
  }

  // --- Закупки ---
  const reserve = 60;
  let cash = gang.cash;
  const buy = (kind) => {
    const cost = upgradeCost(kind, gang.upgrades[kind]);
    if (
      gang.upgrades[kind] < C.UPGRADES[kind].maxLevel &&
      cash - cost >= reserve
    ) {
      orders.upgrades.push(kind);
      cash -= cost;
    }
  };
  if (gang.heat > 10) buy('corruption');
  if (atWar) buy('weapons');
  else buy('business');

  const armies = owned.filter((d) => d.troops >= 8).length;
  if (armies > limit && cash - C.LIEUTENANT_COST >= reserve) {
    orders.hire = 1;
    cash -= C.LIEUTENANT_COST;
  }

  // вербовка в лучших для этого районах
  const recruitSpots = owned
    .slice()
    .sort(
      (a, b) =>
        C.DISTRICT_TYPES[b.type].recruitBonus - C.DISTRICT_TYPES[a.type].recruitBonus
    );
  for (const d of recruitSpots.slice(0, 2)) {
    const afford = Math.floor((cash - reserve) / C.RECRUIT_COST);
    if (afford <= 0) break;
    const cap = Math.round(
      C.MAX_RECRUITS_PER_TURN * C.DISTRICT_TYPES[d.type].recruitBonus
    );
    const troops = Math.min(afford, cap);
    orders.recruits.push({ district: d.id, troops });
    cash -= troops * C.RECRUIT_COST;
  }

  return orders;
}

module.exports = { getOrders, gangPower, frontierDistricts };
