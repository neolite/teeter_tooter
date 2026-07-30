#!/usr/bin/env node
// Собирает играбельный артефакт: упаковывает CommonJS-модули из src/game
// в один HTML (artifact/game.html + шим require) и прогоняет smoke-тест
// собранного бандла в vm. Использование:
//   node scripts/build-artifact.js [outPath]

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const MODULES = [
  ['game/constants', 'src/game/constants.js'],
  ['game/rng', 'src/game/rng.js'],
  ['game/map', 'src/game/map.js'],
  ['game/battle', 'src/game/battle.js'],
  ['game/engine', 'src/game/engine.js'],
  ['game/ai/baseline', 'src/game/ai/baseline.js'],
  ['game/ai/capo', 'src/game/ai/capo.js'],
];

let defs = '';
for (const [id, file] of MODULES) {
  const src = fs.readFileSync(path.join(root, file), 'utf8');
  defs += `define(${JSON.stringify(id)}, function (require, module, exports) {\n${src}\n});\n`;
}

const bundle = `var Game = (function () {
  var process = { env: {} }; // модули могут читать process.env
  var registry = {};
  var cache = {};
  function define(id, fn) { registry[id] = fn; }
  function resolve(from, spec) {
    var parts = from.split('/'); parts.pop();
    spec.split('/').forEach(function (seg) {
      if (seg === '.' || seg === '') return;
      if (seg === '..') parts.pop(); else parts.push(seg);
    });
    return parts.join('/');
  }
  function load(id) {
    if (cache[id]) return cache[id].exports;
    var m = { exports: {} };
    cache[id] = m;
    registry[id](function (spec) { return load(resolve(id, spec)); }, m, m.exports);
    return m.exports;
  }
${defs}
  return {
    constants: load('game/constants'),
    rng: load('game/rng'),
    map: load('game/map'),
    battle: load('game/battle'),
    engine: load('game/engine'),
    baseline: load('game/ai/baseline'),
    capo: load('game/ai/capo'),
  };
})();`;

// --- smoke-тест ровно того кода, что уйдёт в артефакт ---
const ctx = {};
vm.createContext(ctx);
vm.runInContext(bundle, ctx);
vm.runInContext(
  `
  var g = Game.engine.createGame({ seed: 7, gangCount: 4 });
  var rng = Game.rng.createRng(7);
  for (var t = 0; t < 5 && g.winner === null; t++) {
    var orders = { 0: Game.baseline.getOrders(g, 0, rng) };
    for (var i = 1; i < 4; i++) {
      if (g.gangs[i].alive) orders[i] = Game.capo.getOrders(g, i, rng);
    }
    Game.engine.step(g, orders, rng);
  }
  if (g.turn !== 5) throw new Error('smoke: game did not advance');
  if (!g.log.length) throw new Error('smoke: empty event log');
  `,
  ctx
);
console.log('smoke test: bundle runs 5 turns OK');

const template = fs.readFileSync(path.join(root, 'artifact/game.html'), 'utf8');
const marker = '/*__GAME_BUNDLE__*/';
if (!template.includes(marker)) throw new Error('marker not found in template');
const out = template.replace(marker, () => bundle);
const outPath =
  process.argv[2] || path.join(root, 'artifact/dist/dry-law.html');
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, out);
console.log(`written: ${outPath} (${Math.round(out.length / 1024)} KB)`);
