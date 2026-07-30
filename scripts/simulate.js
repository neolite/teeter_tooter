#!/usr/bin/env node
// Бенчмарк ИИ против ИИ: прогоняет партии и печатает статистику побед.
//
//   node scripts/simulate.js [games] [gangs] [capoSlots]
//
// По умолчанию: 100 партий, 4 банды, 1 «Капо» против 3 базовых.
// Слот Капо ротируется по стартовым позициям, чтобы исключить позиционное
// преимущество.

const { createGame, step } = require('../src/game/engine');
const { createRng } = require('../src/game/rng');
const baseline = require('../src/game/ai/baseline');
const capo = require('../src/game/ai/capo');

const games = parseInt(process.argv[2] || '100', 10);
const gangCount = parseInt(process.argv[3] || '4', 10);
const capoSlots = parseInt(process.argv[4] || '1', 10);

let capoWins = 0;
let baselineWins = 0;
let draws = 0;
let totalTurns = 0;

const started = process.hrtime.bigint();

for (let i = 0; i < games; i++) {
  const state = createGame({ seed: 1000 + i, gangCount });
  const rng = createRng(9000 + i);
  // ротация: в партии i Капо занимает слоты, сдвинутые на i
  const capoIds = new Set();
  for (let k = 0; k < capoSlots; k++) capoIds.add((i + k) % gangCount);

  while (state.winner === null) {
    const orders = {};
    for (const gang of state.gangs) {
      if (!gang.alive) continue;
      const ai = capoIds.has(gang.id) ? capo : baseline;
      orders[gang.id] = ai.getOrders(state, gang.id, rng);
    }
    step(state, orders, rng);
  }
  totalTurns += state.turn;
  if (state.winner === -1) draws++;
  else if (capoIds.has(state.winner)) capoWins++;
  else baselineWins++;

  if ((i + 1) % 10 === 0) {
    process.stdout.write(
      `  ${i + 1}/${games}: capo ${capoWins}, baseline ${baselineWins}, draws ${draws}\n`
    );
  }
}

const elapsed = Number(process.hrtime.bigint() - started) / 1e9;
const expected = (capoSlots / gangCount) * 100;

console.log('\n=== Results ===');
console.log(`Games: ${games}, gangs per game: ${gangCount}, capo slots: ${capoSlots}`);
console.log(`Capo wins:     ${capoWins} (${((capoWins / games) * 100).toFixed(1)}%)`);
console.log(`Baseline wins: ${baselineWins} (${((baselineWins / games) * 100).toFixed(1)}%)`);
console.log(`Draws:         ${draws}`);
console.log(`Expected capo win rate if AIs were equal: ${expected.toFixed(1)}%`);
console.log(`Avg game length: ${(totalTurns / games).toFixed(1)} turns`);
console.log(`Elapsed: ${elapsed.toFixed(1)}s`);
