// Pure curling physics in metres. No DOM here: the same module runs in the
// browser game and in Node tuning tests, so AI search and the live shot agree.
export const SHEET = {
  length: 42,          // hack to back line, simplified broadcast sheet
  width: 4.75,
  hackX: 1.6,
  hogNearX: 8.4,       // delivery hog line
  hogFarX: 33.6,       // far hog line: a stone must fully cross it
  teeX: 38.4,          // centre of the house
  backX: 40.9,
  houseR: 1.83,        // 12-foot ring
  stoneR: 0.145,
};
export const TUNE = {
  friction: 0.46,      // m/s^2 deceleration on unswept ice
  sweepFactor: 0.80,   // friction multiplier while sweeping hard
  curl: 0.019,         // lateral acceleration scale from handle rotation
  restitution: 0.94,   // stone-on-stone energy kept
  stopSpeed: 0.035,
  timeScale: 1.55,     // game clock vs physics clock, keeps a shot lively
};

export function makeStone(team, x, y) {
  return { team, x, y, vx: 0, vy: 0, spin: 0, moving: false, out: false, touched: false, id: Math.random().toString(36).slice(2, 8) };
}
export function cloneStones(stones) {
  return stones.map(s => ({ ...s }));
}
export function speed(s) { return Math.hypot(s.vx, s.vy); }
export function distToTee(s) { return Math.hypot(s.x - SHEET.teeX, s.y); }
export function inHouse(s) { return distToTee(s) <= SHEET.houseR + SHEET.stoneR; }
export function inPlay(s) {
  return !s.out && Math.abs(s.y) <= SHEET.width / 2 + SHEET.stoneR && s.x <= SHEET.backX + SHEET.stoneR && s.x > 0;
}

// Advance every moving stone by dt physics-seconds.
// sweep: 0..1 sweeping effort applied to the delivered stone only.
// events: optional array receiving {type:'hit',a,b,force} for sound/particles.
export function step(stones, dt, delivered = null, sweep = 0, events = null, tune = TUNE) {
  let anyMoving = false;
  for (const s of stones) {
    if (s.out || !s.moving) continue;
    const v = speed(s);
    if (v <= tune.stopSpeed) { s.vx = 0; s.vy = 0; s.moving = false; continue; }
    anyMoving = true;
    const ux = s.vx / v, uy = s.vy / v;
    const swept = s === delivered ? sweep : 0;
    const fric = tune.friction * (1 - swept * (1 - tune.sweepFactor));
    // Curl grows as the stone slows; sweeping also straightens the line.
    const lat = s.spin * tune.curl * (1 - 0.55 * swept) / Math.max(0.55, v * 0.42);
    s.vx += (-ux * fric - uy * lat) * dt;
    s.vy += (-uy * fric + ux * lat) * dt;
    s.x += s.vx * dt;
    s.y += s.vy * dt;
    if (Math.abs(s.y) > SHEET.width / 2 + SHEET.stoneR || s.x > SHEET.backX + SHEET.stoneR) {
      s.out = true; s.moving = false; s.vx = 0; s.vy = 0;
      if (events) events.push({ type: 'out', stone: s });
    }
  }
  // Stone collisions: equal masses, exchange the normal component.
  for (let i = 0; i < stones.length; i++) {
    const a = stones[i];
    if (a.out) continue;
    for (let j = i + 1; j < stones.length; j++) {
      const b = stones[j];
      if (b.out) continue;
      const dx = b.x - a.x, dy = b.y - a.y;
      const d2 = dx * dx + dy * dy, min = SHEET.stoneR * 2;
      if (d2 >= min * min || d2 === 0) continue;
      const d = Math.sqrt(d2), nx = dx / d, ny = dy / d;
      const push = (min - d) / 2;
      a.x -= nx * push; a.y -= ny * push;
      b.x += nx * push; b.y += ny * push;
      const rvn = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
      if (rvn >= 0) continue;
      const imp = -(1 + tune.restitution) / 2 * rvn;
      a.vx -= imp * nx; a.vy -= imp * ny;
      b.vx += imp * nx; b.vy += imp * ny;
      a.moving = speed(a) > tune.stopSpeed;
      b.moving = speed(b) > tune.stopSpeed;
      a.touched = b.touched = true;
      if (events) events.push({ type: 'hit', a, b, force: Math.abs(rvn) });
    }
  }
  return anyMoving;
}

// Simulate a delivery to rest. shot: {angle (rad from +x), power (m/s), spin -1..1, sweepAt: fn(t,stone)->0..1}
export function simulate(stonesIn, team, shot, tune = TUNE) {
  const stones = cloneStones(stonesIn).filter(s => !s.out);
  const delivered = makeStone(team, SHEET.hackX, 0);
  delivered.vx = Math.cos(shot.angle) * shot.power;
  delivered.vy = Math.sin(shot.angle) * shot.power;
  delivered.spin = shot.spin;
  delivered.moving = true;
  stones.push(delivered);
  const dt = 1 / 120;
  let t = 0, hitAny = false;
  const events = [];
  while (t < 30) {
    const sweep = shot.sweepAt ? shot.sweepAt(t, delivered) : 0;
    const moving = step(stones, dt, delivered, sweep, events, tune);
    if (events.length) { hitAny = hitAny || events.some(e => e.type === 'hit'); events.length = 0; }
    t += dt;
    if (!moving && !stones.some(s => s.moving)) break;
  }
  // Hog-line violation: never fully crossed the far hog line and touched nothing.
  const hogged = !delivered.out && !hitAny && delivered.x - SHEET.stoneR < SHEET.hogFarX;
  if (hogged) delivered.out = true;
  return { stones: stones.filter(s => !s.out), delivered, hogged, hitAny, time: t };
}

// Score an end: only the team with the closest stone scores, one per stone
// closer than the opponent's best. Returns {team, points} team=-1 for blank.
export function scoreEnd(stones) {
  const live = stones.filter(s => !s.out && inHouse(s)).sort((a, b) => distToTee(a) - distToTee(b));
  if (!live.length) return { team: -1, points: 0 };
  const team = live[0].team;
  let points = 0;
  for (const s of live) { if (s.team !== team) break; points++; }
  return { team, points };
}

// Position value from `team`'s view, for AI search. Rewards counting stones,
// shot rock, guards in front of the house and centre control; punishes
// opponent stones the same way. `hammer` team gets a small bonus per end state.
export function evaluate(stones, team, hammer) {
  const live = stones.filter(s => !s.out);
  const mine = live.filter(s => s.team === team);
  const theirs = live.filter(s => s.team !== team);
  const sc = scoreEnd(live);
  let v = 0;
  if (sc.team === team) v += 2.2 + sc.points * 1.15;
  else if (sc.team !== -1) v -= 2.2 + sc.points * 1.15;
  const closest = arr => arr.length ? Math.min(...arr.map(distToTee)) : 9;
  v += Math.max(0, 2.4 - closest(mine)) * 0.55;
  v -= Math.max(0, 2.4 - closest(theirs)) * 0.55;
  for (const s of live) {
    const sign = s.team === team ? 1 : -1;
    const d = distToTee(s);
    if (d <= SHEET.houseR + SHEET.stoneR) v += sign * (0.5 - d * 0.16);
    // Guard: between far hog line and house, near centre line.
    if (s.x > SHEET.hogFarX && s.x < SHEET.teeX - SHEET.houseR && Math.abs(s.y) < 0.85) {
      v += sign * 0.34 * (1 - Math.abs(s.y));
    }
    // Buried behind a guard is harder to remove.
    if (d <= SHEET.houseR) {
      const guarded = live.some(g => g.team === s.team && g !== s && g.x < s.x - 0.4 && Math.abs(g.y - s.y) < 0.32 && g.x > SHEET.hogFarX);
      if (guarded) v += sign * 0.28;
    }
  }
  if (hammer === team) v += 0.18;
  return v;
}

// Power that stops an untouched stone near targetX on a straight line.
export function drawPower(targetX, tune = TUNE) {
  return Math.sqrt(2 * tune.friction * Math.max(1, targetX - SHEET.hackX));
}
