// AI skip: generates candidate deliveries (draws, guards, takeouts, freezes),
// simulates each one with the real physics, and keeps the best evaluated
// position. Difficulty adds execution noise, never different physics.
import { SHEET, simulate, evaluate, drawPower, distToTee, inHouse } from './physics.js';

export const DIFFICULTY = {
  club:  { label: 'Club',  angleNoise: 0.0038, powerNoise: 0.030, pickTop: 6 },
  pro:   { label: 'Pro',   angleNoise: 0.0016, powerNoise: 0.014, pickTop: 3 },
  world: { label: 'World', angleNoise: 0.0006, powerNoise: 0.006, pickTop: 1 },
};

function angleTo(x, y) { return Math.atan2(y, x - SHEET.hackX); }

// Candidate shots around a target point. Curl bends the stone toward its
// spin side, so aim off-line opposite the handle and let it curl back.
function candidatesFor(stones, team, stonesLeft, hammer) {
  const out = [];
  const opp = stones.filter(s => s.team !== team && !s.out);
  const mine = stones.filter(s => s.team === team && !s.out);
  const add = (kind, angle, power, spin) => out.push({ kind, angle, power, spin });

  // Draws: button, top of the house, behind the tee, either side.
  const drawSpots = [
    [SHEET.teeX, 0], [SHEET.teeX - 0.7, 0.25], [SHEET.teeX - 0.7, -0.25],
    [SHEET.teeX + 0.75, 0], [SHEET.teeX - 1.25, 0], [SHEET.teeX, 0.85], [SHEET.teeX, -0.85],
  ];
  for (const [x, y] of drawSpots) {
    for (const spin of [1, -1]) {
      for (const dp of [-0.06, 0, 0.06]) {
        add('draw', angleTo(x, y - spin * 0.55), drawPower(x) * (1 + dp), spin);
      }
    }
  }
  // Guards: centre and corner, short of the house.
  for (const [x, y] of [[35.2, 0], [35.6, 0.55], [35.6, -0.55], [34.9, 0.2], [34.9, -0.2]]) {
    for (const spin of [1, -1]) {
      add('guard', angleTo(x, y - spin * 0.4), drawPower(x), spin);
    }
  }
  // Takeouts and freezes on every opponent stone that matters.
  for (const s of opp) {
    if (distToTee(s) > SHEET.houseR + 0.9 && s.x < SHEET.teeX - SHEET.houseR) continue;
    for (const spin of [1, -1]) {
      for (const w of [1.16, 1.3, 1.48]) {
        // Hit weight: enough pace left at contact to remove and roll/stay.
        add('takeout', angleTo(s.x, s.y - spin * 0.30), drawPower(s.x) * w, spin);
      }
      // Freeze: stop touching the opponent stone.
      add('freeze', angleTo(s.x - 0.30, s.y - spin * 0.45), drawPower(s.x - 0.30), spin);
    }
  }
  // Raise / tap own stones deeper when they sit in front.
  for (const s of mine) {
    if (s.x > SHEET.hogFarX && s.x < SHEET.teeX - 0.4 && Math.abs(s.y) < 1.1) {
      for (const spin of [1, -1]) {
        add('raise', angleTo(s.x, s.y - spin * 0.3), drawPower(s.x) * 1.08, spin);
      }
    }
  }
  // Late with hammer and already counting: a soft draw to add one more is in
  // the draw set; without hammer late, takeouts dominate via evaluation.
  void stonesLeft; void hammer;
  return out;
}

export function chooseShot(stones, team, opts = {}) {
  const level = DIFFICULTY[opts.difficulty || 'pro'];
  const hammer = opts.hammer ?? -1;
  const rng = opts.rng || Math.random;
  const scored = [];
  for (const c of candidatesFor(stones, team, opts.stonesLeft ?? 8, hammer)) {
    const r = simulate(stones, team, c);
    if (r.hogged) continue;
    // Small preference for keeping the delivered stone in play.
    const keep = r.delivered.out ? -0.12 : 0.05;
    scored.push({ ...c, value: evaluate(r.stones, team, hammer) + keep });
  }
  scored.sort((a, b) => b.value - a.value);
  const pool = scored.slice(0, Math.max(1, level.pickTop));
  const pick = pool[Math.floor(rng() * pool.length)] || scored[0];
  // Execution noise: the skip calls it, the thrower is human.
  const gauss = () => (rng() + rng() + rng() - 1.5) / 1.5;
  return {
    kind: pick.kind,
    angle: pick.angle + gauss() * level.angleNoise,
    power: pick.power * (1 + gauss() * level.powerNoise),
    spin: pick.spin,
    value: pick.value,
    candidates: scored.length,
  };
}

// Human shot helper: predicted path points for the aim preview, using the
// same simulate() the AI uses, sampled from a lightweight re-run.
export function previewPath(stones, team, shot) {
  const r = simulate(stones, team, shot);
  return r;
}
export { inHouse };
