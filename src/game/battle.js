// Точечная формула боя.
//
// Сила стороны:
//   P = T × Wmult × Dmult
//     T     — бойцы
//     Wmult = 1 + 0.15 × уровень оружия
//     Dmult = 1.3 для обороняющегося (свой район / нейтральный гарнизон)
//
// Элемент случайности:
//   Peff = P × λ, где λ ~ U(1 − LUCK, 1 + LUCK), LUCK = 0.35.
//   Каждая сторона бросает свою λ, поэтому банда с ~70% силы противника
//   всё ещё может выиграть бой; при разрыве больше ~2× апсет невозможен.
//
// Победитель — сторона с максимальной Peff. Потери победителя:
//   losses = T_w × CASUALTY × (Σ Peff проигравших / Peff победителя)
// Проигравшие уничтожаются полностью.

const C = require('./constants');

const LUCK = 0.35;

function weaponMult(level) {
  return 1 + C.UPGRADES.weapons.powerPerLevel * (level || 0);
}

function basePower(troops, weaponsLevel, isDefender) {
  return troops * weaponMult(weaponsLevel) * (isDefender ? C.DEFENDER_BONUS : 1);
}

// Вероятность победы стороны A против B без бросков (для оценки ИИ):
// доля пар (λa, λb), где Pa·λa > Pb·λb. Считается аналитически.
function winProbability(powerA, powerB) {
  if (powerA <= 0) return 0;
  if (powerB <= 0) return 1;
  // r = Pb/Pa; A побеждает когда λa/λb > r. λ равномерны на [1-L, 1+L].
  const lo = 1 - LUCK;
  const hi = 1 + LUCK;
  const r = powerB / powerA;
  if (r <= lo / hi) return 1;
  if (r >= hi / lo) return 0;
  // Численно: интегрируем по λb долю λa > r·λb.
  const steps = 32;
  let acc = 0;
  for (let i = 0; i < steps; i++) {
    const lb = lo + ((i + 0.5) / steps) * (hi - lo);
    const threshold = r * lb;
    acc += Math.max(0, Math.min(1, (hi - threshold) / (hi - lo)));
  }
  return acc / steps;
}

// sides: [{ gangId|null, troops, weaponsLevel, isDefender }]
// Возвращает { winner: side|null, survivors, rolls }
function resolveBattle(sides, rng) {
  const rolled = sides
    .filter((s) => s.troops > 0)
    .map((s) => {
      const luck = 1 - LUCK + rng.next() * 2 * LUCK;
      const power = basePower(s.troops, s.weaponsLevel, s.isDefender);
      return { side: s, power, luck, eff: power * luck };
    });
  if (rolled.length === 0) return { winner: null, survivors: 0, rolls: rolled };
  if (rolled.length === 1) {
    return { winner: rolled[0].side, survivors: rolled[0].side.troops, rolls: rolled };
  }
  rolled.sort((a, b) => b.eff - a.eff);
  const top = rolled[0];
  const othersEff = rolled.slice(1).reduce((sum, r) => sum + r.eff, 0);
  const losses = Math.round(
    top.side.troops * C.BATTLE_CASUALTY_FACTOR * Math.min(1, othersEff / top.eff)
  );
  const survivors = Math.max(1, top.side.troops - losses);
  return { winner: top.side, survivors, rolls: rolled };
}

module.exports = { basePower, weaponMult, winProbability, resolveBattle, LUCK };
