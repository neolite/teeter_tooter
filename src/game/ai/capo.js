// Продвинутый ИИ «Капо». Превосходит базовый за счёт трёх вещей:
//   1. Предсказание противников: моделирует их ходы базовым ИИ (level-1 reasoning)
//      — одновременные ходы позволяют играть против прогноза, а не реагировать.
//   2. Симуляция: каждый план-кандидат проигрывается движком несколько раз
//      (случайность боёв сэмплируется) против предсказанных чужих приказов,
//      выбирается план с лучшей ожидаемой оценкой.
//   3. Стратегическая оценка позиции: экономика, армия, безопасность районов,
//      сила относительно опаснейшего соперника, heat.

const C = require('../constants');
const { step, movesAllowed, upgradeCost, neighborsOf } = require('../engine');
const { basePower, winProbability } = require('../battle');
const baseline = require('./baseline');
const { createRng } = require('../rng');

const SAMPLES = 4; // симуляций на план-кандидат
const HORIZON = 6; // глубина rollout в ходах: первый ход — план-кандидат,
// дальше все банды (включая нас) играют базовой политикой. Это позволяет
// увидеть сложный процент от захваченной экономики, а не только потери боя.

function clone(state) {
  return JSON.parse(JSON.stringify(state));
}

// --- Оценка позиции для банды ---
function evaluate(state, gangId) {
  const gang = state.gangs[gangId];
  if (!gang || !gang.alive) return -1e9;
  const owned = state.districts.filter((d) => d.owner === gangId);
  let income = 0;
  let troops = 0;
  for (const d of owned) {
    income += d.income;
    troops += d.troops;
  }
  for (const d of state.districts) {
    if (d.tributeTo === gangId && d.owner === null) {
      income += d.income * C.TRIBUTE_INCOME_SHARE;
    }
  }

  // угроза: чужая сила у наших границ против нашей обороны там
  let exposure = 0;
  for (const d of owned) {
    let threat = 0;
    for (const n of neighborsOf(d.id)) {
      const nd = state.districts[n];
      if (nd.owner !== null && nd.owner !== gangId) {
        threat += basePower(nd.troops, state.gangs[nd.owner].upgrades.weapons, false);
      }
    }
    const defense = basePower(d.troops, gang.upgrades.weapons, true);
    if (threat > defense) exposure += (threat - defense) * (d.id === gang.hq ? 3 : 1);
  }

  // относительная сила против сильнейшего живого соперника
  const myPower = baseline.gangPower(state, gangId);
  let rivalPower = 0;
  for (const g of state.gangs) {
    if (g.alive && g.id !== gangId) {
      rivalPower = Math.max(rivalPower, baseline.gangPower(state, g.id));
    }
  }
  const relative = myPower - rivalPower * 0.8;

  return (
    income * 10 +
    owned.length * 16 +
    troops * 1.0 +
    gang.cash * 0.12 +
    relative * 0.6 -
    exposure * 0.9 -
    gang.heat * 3 +
    (state.winner === gangId ? 1e6 : 0) +
    (state.winner !== null && state.winner !== gangId ? -1e6 : 0)
  );
}

// --- Генерация планов-кандидатов ---
// predicted — прогноз чужих приказов: позволяет строить планы против того,
// что противник сделает этой же ночью, а не против текущей картинки.
function movesCandidates(state, gangId, predicted) {
  const gang = state.gangs[gangId];
  const owned = state.districts.filter((d) => d.owner === gangId);
  const limit = movesAllowed(gang);
  const attacks = [];
  for (const d of owned) {
    if (d.troops < 4) continue;
    const attackers = Math.max(1, d.troops - 2);
    for (const n of neighborsOf(d.id)) {
      const t = state.districts[n];
      if (t.owner === gangId) continue;
      const defW = t.owner !== null ? state.gangs[t.owner].upgrades.weapons : 0;
      const prob = winProbability(
        basePower(attackers, gang.upgrades.weapons, false),
        basePower(t.troops, defW, true)
      );
      attacks.push({
        from: d.id,
        to: n,
        troops: attackers,
        prob,
        enemy: t.owner !== null,
        income: t.income,
      });
    }
  }

  const plans = [];
  const takeTop = (list, why) => {
    const usedFrom = new Set();
    const moves = [];
    for (const a of list) {
      if (moves.length >= limit || usedFrom.has(a.from)) continue;
      usedFrom.add(a.from);
      moves.push({ from: a.from, to: a.to, troops: a.troops });
    }
    if (moves.length) plans.push({ moves, why });
  };

  // агрессивный: бить банды, где вероятность приемлемая
  takeTop(
    attacks
      .filter((a) => a.enemy && a.prob >= 0.45)
      .sort((x, y) => y.prob * y.income - x.prob * x.income),
    'aggressive'
  );
  // экспансия: только надёжные захваты нейтралов по доходности
  takeTop(
    attacks
      .filter((a) => !a.enemy && a.prob >= 0.7)
      .sort((x, y) => y.income - x.income),
    'expand'
  );
  // концентрация: весь удар в одну самую ценную цель с нескольких районов
  const best = attacks
    .filter((a) => a.prob >= 0.3)
    .sort((x, y) => y.income * (y.enemy ? 1.6 : 1) - x.income * (x.enemy ? 1.6 : 1))[0];
  if (best) {
    const moves = [];
    const usedFrom = new Set();
    for (const a of attacks) {
      if (a.to === best.to && !usedFrom.has(a.from) && moves.length < limit) {
        usedFrom.add(a.from);
        moves.push({ from: a.from, to: a.to, troops: a.troops });
      }
    }
    plans.push({ moves, why: 'concentrate' });
  }
  // смешанный: лучшие ходы по ожидаемой ценности, враги и нейтралы вперемешку
  takeTop(
    attacks
      .filter((a) => a.prob >= 0.55)
      .sort(
        (x, y) =>
          y.prob * y.income * (y.enemy ? 1.5 : 1) -
          x.prob * x.income * (x.enemy ? 1.5 : 1)
      ),
    'mixed'
  );
  // оборона: стянуть тыловые войска к самому угрожаемому своему району
  let worst = null;
  for (const d of owned) {
    let threat = 0;
    for (const n of neighborsOf(d.id)) {
      const nd = state.districts[n];
      if (nd.owner !== null && nd.owner !== gangId) threat += nd.troops;
    }
    if (threat > 0 && (!worst || threat > worst.threat)) worst = { id: d.id, threat };
  }
  if (worst) {
    const moves = [];
    for (const n of neighborsOf(worst.id)) {
      const nd = state.districts[n];
      if (nd.owner === gangId && nd.troops > 4 && moves.length < limit) {
        moves.push({ from: nd.id, to: worst.id, troops: nd.troops - 2 });
      }
    }
    if (moves.length) plans.push({ moves, why: 'defend' });
  }
  // засада: атаковать районы, откуда противник этой ночью уводит войска —
  // вероятность победы считаем по гарнизону ПОСЛЕ предсказанных уходов
  const departures = new Map(); // districtId -> уходящие бойцы
  for (const [otherId, o] of Object.entries(predicted || {})) {
    const other = state.gangs[otherId];
    for (const mv of (o.moves || []).slice(0, movesAllowed(other))) {
      departures.set(mv.from, (departures.get(mv.from) || 0) + mv.troops);
    }
  }
  if (departures.size > 0) {
    const ambushes = [];
    for (const d of owned) {
      if (d.troops < 4) continue;
      const attackers = Math.max(1, d.troops - 2);
      for (const n of neighborsOf(d.id)) {
        const t = state.districts[n];
        if (t.owner === gangId || t.owner === null) continue;
        const remaining = Math.max(0, t.troops - (departures.get(n) || 0));
        if (remaining >= t.troops) continue; // никто не уходит — не засада
        const prob = winProbability(
          basePower(attackers, gang.upgrades.weapons, false),
          basePower(remaining, state.gangs[t.owner].upgrades.weapons, true)
        );
        if (prob >= 0.6) {
          ambushes.push({ from: d.id, to: n, troops: attackers, prob, income: t.income });
        }
      }
    }
    takeTop(
      ambushes.sort((x, y) => y.prob * y.income - x.prob * x.income),
      'ambush'
    );
  }
  // не двигаться (войска остаются гарнизонами)
  plans.push({ moves: [], why: 'hold' });
  return plans;
}

function economyOrders(state, gangId, aggressive) {
  const gang = state.gangs[gangId];
  const orders = { recruits: [], extorts: [], upgrades: [], hire: 0 };
  let cash = gang.cash;
  const reserve = aggressive ? 30 : 80;

  const buy = (kind) => {
    const cost = upgradeCost(kind, gang.upgrades[kind]);
    if (gang.upgrades[kind] < C.UPGRADES[kind].maxLevel && cash - cost >= reserve) {
      orders.upgrades.push(kind);
      cash -= cost;
    }
  };
  if (gang.heat > 12) buy('corruption');
  if (aggressive) buy('weapons');
  else {
    buy('business');
    buy('weapons');
  }

  const owned = state.districts.filter((d) => d.owner === gangId);
  const armies = owned.filter((d) => d.troops >= 8).length;
  if (armies > movesAllowed(gang) && cash - C.LIEUTENANT_COST >= reserve) {
    orders.hire = 1;
    cash -= C.LIEUTENANT_COST;
  }

  const spots = owned
    .slice()
    .sort(
      (a, b) =>
        C.DISTRICT_TYPES[b.type].recruitBonus - C.DISTRICT_TYPES[a.type].recruitBonus
    );
  for (const d of spots.slice(0, 3)) {
    const afford = Math.floor((cash - reserve) / C.RECRUIT_COST);
    if (afford <= 0) break;
    const cap = Math.round(
      C.MAX_RECRUITS_PER_TURN * C.DISTRICT_TYPES[d.type].recruitBonus
    );
    const troops = Math.min(afford, cap);
    orders.recruits.push({ district: d.id, troops });
    cash -= troops * C.RECRUIT_COST;
  }

  for (const d of baseline.frontierDistricts(state, gangId)) {
    for (const n of neighborsOf(d.id)) {
      const t = state.districts[n];
      if (t.owner === null && t.tributeTo === null && t.income >= 10) {
        orders.extorts.push(n);
      }
    }
  }
  return orders;
}

function getOrders(state, gangId, rng) {
  const gang = state.gangs[gangId];
  if (!gang || !gang.alive) return {};

  // прогноз чужих приказов базовой моделью
  const predicted = {};
  for (const g of state.gangs) {
    if (g.alive && g.id !== gangId) {
      predicted[g.id] = baseline.getOrders(state, g.id, rng);
    }
  }

  const movePlans = movesCandidates(state, gangId, predicted);
  const candidates = [];
  for (const plan of movePlans) {
    const aggressive = plan.why === 'aggressive' || plan.why === 'concentrate';
    candidates.push({
      ...economyOrders(state, gangId, aggressive),
      moves: plan.moves,
      why: plan.why,
    });
  }

  let bestOrders = candidates[candidates.length - 1];
  let bestScore = -Infinity;
  for (const cand of candidates) {
    let total = 0;
    for (let sample = 0; sample < SAMPLES; sample++) {
      const sim = clone(state);
      const simRng = createRng(state.seed * 7919 + state.turn * 131 + sample * 17 + 1);
      // ход 1: наш план против предсказанных приказов противников
      step(sim, { ...predicted, [gangId]: cand }, simRng);
      // ходы 2..HORIZON: все играют базовой политикой — видно, как решение
      // первого хода отражается на экономике и позиции через несколько ходов
      for (let t = 1; t < HORIZON && sim.winner === null; t++) {
        const rolloutOrders = {};
        for (const g of sim.gangs) {
          if (g.alive) rolloutOrders[g.id] = baseline.getOrders(sim, g.id, simRng);
        }
        step(sim, rolloutOrders, simRng);
      }
      total += evaluate(sim, gangId);
    }
    const score = total / SAMPLES;
    if (score > bestScore) {
      bestScore = score;
      bestOrders = cand;
    }
  }
  if (process.env.DEBUG_CAPO) {
    console.log(
      `turn ${state.turn} gang ${gangId}: plan=${bestOrders.why} moves=${bestOrders.moves.length}`
    );
  }
  return bestOrders;
}

module.exports = { getOrders, evaluate };
