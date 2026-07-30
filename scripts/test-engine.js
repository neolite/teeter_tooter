#!/usr/bin/env node
// Быстрые проверки движка и боевой формулы: node scripts/test-engine.js

const assert = require('assert');
const { createGame, step, ownedDistricts } = require('../src/game/engine');
const { basePower, winProbability, resolveBattle } = require('../src/game/battle');
const { createRng } = require('../src/game/rng');
const baseline = require('../src/game/ai/baseline');
const capo = require('../src/game/ai/capo');

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`ok - ${name}`);
}

test('createGame: детерминирован по seed', () => {
  const a = createGame({ seed: 42, gangCount: 4 });
  const b = createGame({ seed: 42, gangCount: 4 });
  assert.deepStrictEqual(a, b);
  assert.strictEqual(a.gangs.length, 4);
  assert.strictEqual(a.districts.length, 100);
  for (const g of a.gangs) {
    assert.strictEqual(ownedDistricts(a, g.id).length, 1);
  }
});

test('формула силы: оружие и оборона учитываются', () => {
  assert.strictEqual(basePower(10, 0, false), 10);
  assert.ok(basePower(10, 2, false) > basePower(10, 0, false));
  assert.ok(basePower(10, 0, true) > basePower(10, 0, false));
});

test('вероятность победы: монотонна и допускает апсеты', () => {
  assert.strictEqual(winProbability(100, 10), 1); // разрыв > 2x — апсет невозможен
  assert.strictEqual(winProbability(10, 100), 0);
  const even = winProbability(50, 50);
  assert.ok(even > 0.4 && even < 0.6);
  // слабейший (70% силы) иногда выигрывает — элемент случайности работает
  const upset = winProbability(70, 100);
  assert.ok(upset > 0.05 && upset < 0.5, `upset prob = ${upset}`);
});

test('бой: слабая сторона иногда побеждает по факту бросков', () => {
  const rng = createRng(7);
  let weakWins = 0;
  const runs = 500;
  for (let i = 0; i < runs; i++) {
    const result = resolveBattle(
      [
        { gangId: 0, troops: 100, weaponsLevel: 0, isDefender: false },
        { gangId: 1, troops: 75, weaponsLevel: 0, isDefender: false },
      ],
      rng
    );
    if (result.winner.gangId === 1) weakWins++;
  }
  assert.ok(weakWins > 10 && weakWins < runs / 2, `weak wins: ${weakWins}/${runs}`);
});

test('step: захват пустого соседнего района', () => {
  const state = createGame({ seed: 5, gangCount: 2 });
  const rng = createRng(5);
  const hq = state.gangs[0].hq;
  const target = require('../src/game/map').neighborsOf(hq)[0];
  state.districts[target].troops = 0;
  step(state, { 0: { moves: [{ from: hq, to: target, troops: 10 }] } }, rng);
  assert.strictEqual(state.districts[target].owner, 0);
  assert.strictEqual(state.districts[target].troops, 10);
});

test('партия ИИ против ИИ доигрывается до победителя', () => {
  const state = createGame({ seed: 123, gangCount: 3 });
  const rng = createRng(321);
  while (state.winner === null) {
    const orders = {};
    for (const g of state.gangs) {
      if (!g.alive) continue;
      orders[g.id] = (g.id === 0 ? capo : baseline).getOrders(state, g.id, rng);
    }
    step(state, orders, rng);
  }
  assert.ok(state.winner !== null);
  assert.ok(state.turn <= 150);
});

console.log(`\n${passed} tests passed`);
