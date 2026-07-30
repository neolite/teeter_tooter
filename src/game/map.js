// Procedural city generation: a grid of typed districts, gangs seeded far apart.

const C = require('./constants');

function weightedType(rng) {
  const roll = rng.next();
  let acc = 0;
  for (const [type, def] of Object.entries(C.DISTRICT_TYPES)) {
    acc += def.weight;
    if (roll <= acc) return type;
  }
  return 'residential';
}

function generateDistricts(rng) {
  const districts = [];
  for (let y = 0; y < C.MAP_HEIGHT; y++) {
    for (let x = 0; x < C.MAP_WIDTH; x++) {
      const type = weightedType(rng);
      const [lo, hi] = C.DISTRICT_TYPES[type].income;
      const income = rng.int(lo, hi);
      const garrisonScale = income / C.DISTRICT_TYPES.downtown.income[1];
      districts.push({
        id: y * C.MAP_WIDTH + x,
        x,
        y,
        type,
        income,
        owner: null, // gang id, or null for neutral
        tributeTo: null, // gang id extorting this neutral district
        troops: Math.max(
          C.NEUTRAL_GARRISON[0],
          Math.round(C.NEUTRAL_GARRISON[1] * garrisonScale)
        ),
      });
    }
  }
  return districts;
}

function neighborsOf(id) {
  const x = id % C.MAP_WIDTH;
  const y = Math.floor(id / C.MAP_WIDTH);
  const out = [];
  if (x > 0) out.push(id - 1);
  if (x < C.MAP_WIDTH - 1) out.push(id + 1);
  if (y > 0) out.push(id - C.MAP_WIDTH);
  if (y < C.MAP_HEIGHT - 1) out.push(id + C.MAP_WIDTH);
  return out;
}

// Spread gang HQs so nobody starts boxed in.
function placeGangs(districts, gangCount, rng) {
  const corners = [
    [1, 1],
    [C.MAP_WIDTH - 2, C.MAP_HEIGHT - 2],
    [C.MAP_WIDTH - 2, 1],
    [1, C.MAP_HEIGHT - 2],
  ];
  const spots = [];
  for (let i = 0; i < gangCount; i++) {
    if (i < corners.length) {
      spots.push(corners[i]);
    } else {
      // farthest-point placement for extra gangs
      let best = null;
      let bestDist = -1;
      for (let tries = 0; tries < 60; tries++) {
        const x = rng.int(0, C.MAP_WIDTH - 1);
        const y = rng.int(0, C.MAP_HEIGHT - 1);
        const d = Math.min(
          ...spots.map(([sx, sy]) => Math.abs(sx - x) + Math.abs(sy - y))
        );
        if (d > bestDist) {
          bestDist = d;
          best = [x, y];
        }
      }
      spots.push(best);
    }
  }
  return spots.map(([x, y], gangId) => {
    const district = districts[y * C.MAP_WIDTH + x];
    district.owner = gangId;
    district.troops = C.START_TROOPS;
    district.tributeTo = null;
    return district.id;
  });
}

module.exports = { generateDistricts, placeGangs, neighborsOf };
