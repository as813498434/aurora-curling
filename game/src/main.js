// Aurora Curling: a complete curling match in one canvas.
// Mouse aims, hold/release throws, wiggling the mouse (or holding S) sweeps.
// Physics and the AI skip live in physics.js / ai.js and are shared with the
// Node tuning tests, so what the preview shows is what the stone does.
import { SHEET, TUNE, makeStone, cloneStones, step, scoreEnd, drawPower, distToTee, inHouse, speed } from './physics.js';
import { chooseShot, DIFFICULTY } from './ai.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
const params = new URLSearchParams(location.search);
const TEAMS = [
  { name: 'AURORA', color: '#19b8c9', dark: '#0b6e7c', light: '#8fe8f2' },
  { name: 'EMBER', color: '#f2762e', dark: '#a34a14', light: '#ffc59a' },
];
const STONES_PER_END = 8;

let W = 1280, H = 720, DPR = 1;
function resize() {
  DPR = Math.min(2, window.devicePixelRatio || 1);
  W = window.innerWidth; H = window.innerHeight;
  canvas.width = W * DPR; canvas.height = H * DPR;
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
}
window.addEventListener('resize', resize); resize();

// Seeded RNG for demo/shot scenes; live games use Math.random via rng().
let seed = Number(params.get('seed') || 0) || 0;
function rng() {
  if (!seed) return Math.random();
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x7fffffff;
}

const G = {
  screen: 'menu',           // menu | aim | charge | slide | endScore | over | help
  mode: 'ai',               // ai | 2p | demo
  difficulty: 'pro',
  endsTotal: 4,
  end: 1,
  hammer: 1,                // Ember starts with hammer; Aurora throws first
  scores: [0, 0],
  endScores: [],            // per-end [a, b]
  stones: [],
  thrown: [0, 0],           // stones thrown this end per team
  turn: 0,
  aimY: 0,                  // aim point lateral offset at the tee (metres)
  spin: 1,
  power: 0,                 // charge 0..1
  chargeDir: 1,
  delivered: null,
  sweep: 0,
  brushTrail: [],           // {x,y,a} fading sweep marks in world coords
  particles: [],
  cameraX: SHEET.teeX - 6,
  message: '',
  commentary: 'Welcome to Aurora Curling.',
  lastShot: '',
  aiTimer: 0,
  muted: false,
  shotSnapshot: null,       // pre-shot stones, for free-guard-zone restore
  shotNumber: 0,
  demoShot: params.get('shot') || '',
  time: 0,
};
function say(t) { G.commentary = t; statusEl.textContent = t; }
function isHumanTurn() {
  if (G.mode === '2p') return true;
  if (G.mode === 'demo') return false;
  return G.turn === 0;
}
function firstThrower() { return 1 - G.hammer; }

function newMatch() {
  G.scores = [0, 0]; G.endScores = []; G.end = 1; G.hammer = 1;
  startEnd();
}
function startEnd() {
  G.stones = []; G.thrown = [0, 0]; G.shotNumber = 0;
  G.turn = firstThrower();
  G.aimY = 0; G.spin = 1; G.power = 0; G.delivered = null; G.brushTrail = [];
  G.screen = 'aim';
  G.cameraX = SHEET.hackX + 6;
  say(`End ${G.end} of ${G.endsTotal}. ${TEAMS[G.hammer].name} has the hammer. ${TEAMS[G.turn].name} to throw.`);
  maybeAi();
}
function endComplete() { return G.thrown[0] >= STONES_PER_END && G.thrown[1] >= STONES_PER_END; }

// --- throwing -------------------------------------------------------------
function aimAngle() {
  // Aim point sits at the tee line, offset by aimY; curl bends it back.
  return Math.atan2(G.aimY, SHEET.teeX - SHEET.hackX);
}
function chargePower() {
  // Charge 0..1 maps to guard weight .. heavy takeout weight.
  const lo = drawPower(SHEET.hogFarX + 0.6) * 0.94;
  const hi = drawPower(SHEET.teeX) * 1.62;
  return lo + (hi - lo) * G.power;
}
function throwStone(shot, kindLabel) {
  G.shotSnapshot = cloneStones(G.stones);
  const s = makeStone(G.turn, SHEET.hackX, 0);
  s.vx = Math.cos(shot.angle) * shot.power;
  s.vy = Math.sin(shot.angle) * shot.power;
  s.spin = shot.spin; s.moving = true;
  G.stones.push(s);
  G.delivered = s;
  G.thrown[G.turn]++;
  G.shotNumber++;
  G.screen = 'slide';
  G.sweep = 0;
  G.lastShot = kindLabel || '';
  slideSound(true);
}
function humanThrow() {
  const p = chargePower();
  const kind = p < drawPower(SHEET.teeX - 1.6) ? 'guard weight'
    : p < drawPower(SHEET.teeX) * 1.08 ? 'draw weight' : 'takeout weight';
  throwStone({ angle: aimAngle(), power: p, spin: G.spin }, kind);
  say(`${TEAMS[G.turn].name} throws, ${kind}, handle ${G.spin > 0 ? 'in-turn' : 'out-turn'}. Sweep to carry it!`);
}
function maybeAi() {
  if (G.screen === 'aim' && !isHumanTurn() && !endComplete()) G.aiTimer = 0.9;
}
function aiThrow() {
  const shot = chooseShot(G.stones, G.turn, {
    difficulty: G.difficulty, hammer: G.hammer,
    stonesLeft: STONES_PER_END - G.thrown[G.turn], rng,
  });
  throwStone(shot, shot.kind);
  say(`${TEAMS[G.turn].name} skip calls a ${shot.kind}.`);
}

// --- shot resolution --------------------------------------------------------
function resolveShot() {
  slideSound(false);
  const s = G.delivered;
  // Hog-line violation.
  if (s && !s.out && !s.touched && s.x - SHEET.stoneR < SHEET.hogFarX) {
    s.out = true;
    say('Hogged! The stone never fully crossed the far hog line and is removed.');
  }
  // Free guard zone: in the first four stones, an opponent guard between the
  // hog line and the house may not be removed. Restore it, remove the shooter.
  if (G.shotNumber <= 4 && G.shotSnapshot) {
    for (const before of G.shotSnapshot) {
      const inFgz = before.team !== G.turn && before.x > SHEET.hogFarX &&
        before.x < SHEET.teeX - SHEET.houseR && Math.abs(before.y) <= SHEET.width / 2;
      if (!inFgz) continue;
      const now = G.stones.find(x => x.id === before.id);
      if (!now || now.out) {
        if (now) { now.x = before.x; now.y = before.y; now.out = false; now.vx = 0; now.vy = 0; }
        if (s) s.out = true;
        say('Free guard zone violation: the guard is restored and the delivered stone is removed.');
      }
    }
  }
  G.stones = G.stones.filter(x => !x.out);
  G.delivered = null;
  if (endComplete()) { finishEnd(); return; }
  G.turn = 1 - G.turn;
  G.screen = 'aim'; G.power = 0; G.aimY = 0;
  const sc = scoreEnd(G.stones);
  const standing = sc.team === -1 ? 'Blank so far.' : `${TEAMS[sc.team].name} counts ${sc.points}.`;
  say(`${standing} ${TEAMS[G.turn].name} to throw, stone ${G.thrown[G.turn] + 1} of ${STONES_PER_END}.`);
  maybeAi();
}
function finishEnd() {
  const sc = scoreEnd(G.stones);
  const row = [0, 0];
  if (sc.team !== -1) { row[sc.team] = sc.points; G.scores[sc.team] += sc.points; }
  G.endScores.push(row);
  G.screen = 'endScore';
  if (sc.team === -1) say(`End ${G.end} blanked. ${TEAMS[G.hammer].name} keeps the hammer.`);
  else say(`${TEAMS[sc.team].name} scores ${sc.points} in end ${G.end}. Total ${G.scores[0]}–${G.scores[1]}.`);
  // Hammer passes to the team that did not score; blank keeps it.
  if (sc.team !== -1) G.hammer = 1 - sc.team;
}
function nextEndOrOver() {
  const tied = G.scores[0] === G.scores[1];
  if (G.end >= G.endsTotal && !tied) {
    G.screen = 'over';
    const w = G.scores[0] > G.scores[1] ? 0 : 1;
    say(`${TEAMS[w].name} wins ${G.scores[w]}–${Math.min(...G.scores)}.`);
  } else {
    if (G.end >= G.endsTotal && tied) { G.endsTotal++; say('Tied match — extra end!'); }
    G.end++;
    startEnd();
  }
}

// --- audio: synthesized, no files -------------------------------------------
let AC = null, slideGain = null;
function audio() {
  if (!AC) {
    try {
      AC = new (window.AudioContext || window.webkitAudioContext)();
      const len = AC.sampleRate * 2, buf = AC.createBuffer(1, len, AC.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * 0.5;
      const src = AC.createBufferSource(); src.buffer = buf; src.loop = true;
      const filt = AC.createBiquadFilter(); filt.type = 'lowpass'; filt.frequency.value = 420;
      slideGain = AC.createGain(); slideGain.gain.value = 0;
      src.connect(filt).connect(slideGain).connect(AC.destination); src.start();
    } catch { AC = null; }
  }
  if (AC && AC.state === 'suspended') AC.resume();
  return AC;
}
function slideSound(on) {
  if (G.muted || !audio() || !slideGain) return;
  slideGain.gain.linearRampToValueAtTime(on ? 0.05 : 0, AC.currentTime + 0.25);
}
function clack(force) {
  if (G.muted || !audio()) return;
  const t = AC.currentTime, o = AC.createOscillator(), g = AC.createGain();
  o.type = 'triangle'; o.frequency.setValueAtTime(1900 + force * 300, t);
  o.frequency.exponentialRampToValueAtTime(700, t + 0.07);
  g.gain.setValueAtTime(Math.min(0.22, 0.05 + force * 0.06), t);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
  o.connect(g).connect(AC.destination); o.start(t); o.stop(t + 0.13);
}
function chime(win) {
  if (G.muted || !audio()) return;
  [523, 659, 784].forEach((f, i) => {
    const t = AC.currentTime + i * 0.13, o = AC.createOscillator(), g = AC.createGain();
    o.type = 'sine'; o.frequency.value = win ? f : f / 2;
    g.gain.setValueAtTime(0.09, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.5);
    o.connect(g).connect(AC.destination); o.start(t); o.stop(t + 0.55);
  });
}

// --- input --------------------------------------------------------------------
const mouse = { x: 0, y: 0, down: false, lastX: 0, wiggle: 0 };
const keys = {};
canvas.addEventListener('pointermove', e => {
  mouse.wiggle += Math.abs(e.clientX - mouse.lastX);
  mouse.lastX = e.clientX; mouse.x = e.clientX; mouse.y = e.clientY;
  if (G.screen === 'aim' && isHumanTurn()) {
    // Vertical mouse position maps to the aim point across the house.
    G.aimY = Math.max(-2.2, Math.min(2.2, (e.clientY / H - 0.5) * 4.6));
  }
});
canvas.addEventListener('pointerdown', e => {
  audio(); mouse.down = true; mouse.x = e.clientX; mouse.y = e.clientY;
  handleClick(e.clientX, e.clientY);
});
window.addEventListener('pointerup', () => {
  if (G.screen === 'charge' && isHumanTurn()) humanThrow();
  mouse.down = false;
});
window.addEventListener('keydown', e => {
  keys[e.key.toLowerCase()] = true;
  audio();
  if (e.key === 'm' || e.key === 'M') { G.muted = !G.muted; if (G.muted) slideSound(false); }
  if (G.screen === 'aim' && isHumanTurn()) {
    if (e.key === 'ArrowUp' || e.key === 'w') G.aimY = Math.max(-2.2, G.aimY - 0.06);
    if (e.key === 'ArrowDown' || e.key === 's' && false) G.aimY = Math.min(2.2, G.aimY + 0.06);
    if (e.key === 'ArrowDown') G.aimY = Math.min(2.2, G.aimY + 0.06);
    if (e.key === 'q' || e.key === 'Q') G.spin = 1;
    if (e.key === 'e' || e.key === 'E') G.spin = -1;
    if (e.key === ' ' && !e.repeat) { G.screen = 'charge'; G.power = 0; G.chargeDir = 1; e.preventDefault(); }
  } else if (e.key === ' ' && (G.screen === 'endScore' || G.screen === 'over')) {
    if (G.screen === 'endScore') nextEndOrOver(); else G.screen = 'menu';
    e.preventDefault();
  }
  if (e.key === 'Escape' && G.screen === 'help') G.screen = 'menu';
});
window.addEventListener('keyup', e => {
  keys[e.key.toLowerCase()] = false;
  if (e.key === ' ' && G.screen === 'charge' && isHumanTurn()) humanThrow();
});

// Clickable regions, rebuilt each frame by the renderer.
let buttons = [];
function button(x, y, w, h, label, action, active = false) {
  buttons.push({ x, y, w, h, label, action, active });
}
function handleClick(x, y) {
  for (const b of buttons) {
    if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) { b.action(); return; }
  }
  if (G.screen === 'aim' && isHumanTurn()) { G.screen = 'charge'; G.power = 0; G.chargeDir = 1; }
  else if (G.screen === 'endScore') nextEndOrOver();
}

// --- update ---------------------------------------------------------------------
function update(dt) {
  G.time += dt;
  if (G.screen === 'charge') {
    G.power += G.chargeDir * dt * 0.55;
    if (G.power >= 1) { G.power = 1; G.chargeDir = -1; }
    if (G.power <= 0) { G.power = 0; G.chargeDir = 1; }
  }
  if (G.aiTimer > 0) {
    G.aiTimer -= dt;
    if (G.aiTimer <= 0 && G.screen === 'aim' && !isHumanTurn()) aiThrow();
  }
  if (G.screen === 'slide') {
    // Sweeping: mouse wiggle or holding S (human), AI sweeps its own draws.
    let target = 0;
    if (isHumanTurn()) {
      target = Math.min(1, mouse.wiggle / 260 + (keys['s'] ? 0.75 : 0));
    } else if (G.delivered && speed(G.delivered) < 2.6 && G.delivered.x > SHEET.hogFarX - 6) {
      target = 0.65;
    }
    G.sweep += (target - G.sweep) * Math.min(1, dt * 7);
    mouse.wiggle *= Math.pow(0.02, dt);
    const steps = 4, sdt = dt * TUNE.timeScale / steps;
    const events = [];
    for (let i = 0; i < steps; i++) step(G.stones, sdt, G.delivered, G.sweep, events);
    for (const ev of events) {
      if (ev.type === 'hit') { clack(ev.force); burst(ev.b.x, ev.b.y, 10, '#dff4ff'); }
    }
    if (G.delivered && !G.delivered.out && G.sweep > 0.25 && speed(G.delivered) > 0.4) {
      G.brushTrail.push({ x: G.delivered.x + 0.35, y: G.delivered.y, a: 0.34 * G.sweep });
      if (G.brushTrail.length > 260) G.brushTrail.shift();
      if (Math.random() < G.sweep * 0.7) burst(G.delivered.x + 0.4, G.delivered.y, 2, '#ffffff');
    }
    if (!G.stones.some(s => s.moving)) resolveShot();
  }
  for (const p of G.particles) { p.x += p.vx * dt; p.y += p.vy * dt; p.life -= dt; }
  G.particles = G.particles.filter(p => p.life > 0);
  for (const t of G.brushTrail) t.a *= Math.pow(0.55, dt);
  G.brushTrail = G.brushTrail.filter(t => t.a > 0.02);
  // Camera: hack view while aiming, follow the stone, settle on the house.
  let targetX = SHEET.teeX - 5.5;
  if (G.screen === 'aim' || G.screen === 'charge') targetX = isHumanTurn() ? SHEET.teeX - 6.5 : SHEET.hackX + 7;
  if (G.screen === 'slide' && G.delivered) targetX = Math.max(SHEET.hackX + 7, Math.min(SHEET.teeX - 4.5, G.delivered.x + 4.5));
  if (G.screen === 'menu' || G.demoShot) targetX = SHEET.teeX - 5.5;
  G.cameraX += (targetX - G.cameraX) * Math.min(1, dt * 2.4);
}
function burst(x, y, n, color) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, v = 0.3 + Math.random() * 1.1;
    G.particles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0.35 + Math.random() * 0.4, color });
  }
}

// Aim preview: run the same physics on a clone and sample the path.
function previewPoints() {
  const stones = cloneStones(G.stones);
  const s = makeStone(G.turn, SHEET.hackX, 0);
  const power = G.screen === 'charge' ? chargePower() : drawPower(SHEET.teeX);
  s.vx = Math.cos(aimAngle()) * power; s.vy = Math.sin(aimAngle()) * power;
  s.spin = G.spin; s.moving = true; stones.push(s);
  const pts = [];
  for (let i = 0; i < 1600; i++) {
    step(stones, 1 / 120, s, 0);
    if (i % 26 === 0) pts.push({ x: s.x, y: s.y });
    if (!stones.some(x => x.moving)) break;
  }
  return { pts, end: { x: s.x, y: s.y, out: s.out } };
}

// --- rendering ------------------------------------------------------------------
function scale() { return Math.min(W / 15.5, (H - 175) / 5.7); }
function sx(x) { return W / 2 + (x - G.cameraX) * scale(); }
function sy(y) { return H * 0.545 + y * scale(); }
function rr(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function hash(n) { const v = Math.sin(n * 127.1) * 43758.5453; return v - Math.floor(v); }

function drawIce() {
  const sc = scale(), top = sy(-SHEET.width / 2), bot = sy(SHEET.width / 2);
  const grad = ctx.createLinearGradient(0, top, 0, bot);
  grad.addColorStop(0, '#dceef7'); grad.addColorStop(0.5, '#f4fafd'); grad.addColorStop(1, '#d3e6f2');
  ctx.fillStyle = '#0e2233'; ctx.fillRect(0, 0, W, H);
  // Arena glow behind the sheet.
  const glow = ctx.createRadialGradient(W / 2, H * 0.54, 60, W / 2, H * 0.54, W * 0.62);
  glow.addColorStop(0, 'rgba(70,150,190,0.35)'); glow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = glow; ctx.fillRect(0, 0, W, H);
  // Boards with original rink advertising.
  ctx.fillStyle = '#12344d'; ctx.fillRect(0, top - 34, W, 30); ctx.fillRect(0, bot + 4, W, 30);
  ctx.font = `700 ${Math.max(11, sc * 0.17)}px system-ui, sans-serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const ads = ['AURORA ICE', 'SWEEP HARD', 'HOUSE OF STONES', 'GRANITE & GLIDE', 'END BY END'];
  for (let i = 0; i < 5; i++) {
    const ax = (i + 0.5) * W / 5;
    ctx.fillStyle = i % 2 ? '#f2a65a' : '#7fd4e6';
    ctx.fillText(ads[i], ax, top - 19);
    ctx.fillStyle = i % 2 ? '#7fd4e6' : '#f2a65a';
    ctx.fillText(ads[(i + 2) % 5], ax, bot + 19);
  }
  ctx.fillStyle = grad; ctx.fillRect(0, top, W, bot - top);
  // Pebbled ice texture, deterministic so it does not swim.
  ctx.fillStyle = 'rgba(140,180,205,0.35)';
  const x0 = Math.floor(G.cameraX - W / sc / 2), x1 = Math.ceil(G.cameraX + W / sc / 2);
  for (let gx = x0; gx <= x1; gx++) for (let gy = -8; gy <= 8; gy++) {
    for (let k = 0; k < 3; k++) {
      const px = sx(gx + hash(gx * 31 + gy * 7 + k)), py = sy(gy * 0.3 + hash(gx + gy * 57 + k * 13) * 0.28);
      if (py > top && py < bot) ctx.fillRect(px, py, 2, 2);
    }
  }
  // Lines.
  const line = (x, color, wdt) => { ctx.fillStyle = color; ctx.fillRect(sx(x) - wdt / 2, top, wdt, bot - top); };
  line(SHEET.hogNearX, 'rgba(200,40,50,0.75)', 5);
  line(SHEET.hogFarX, 'rgba(200,40,50,0.85)', 6);
  line(SHEET.teeX, 'rgba(30,80,140,0.55)', 3);
  line(SHEET.backX, 'rgba(30,80,140,0.55)', 3);
  ctx.fillStyle = 'rgba(30,80,140,0.5)';
  ctx.fillRect(0, sy(0) - 1.5, W, 3);
  // Hack.
  ctx.fillStyle = '#33475c';
  ctx.fillRect(sx(SHEET.hackX) - 4, sy(-0.28), 8, 0.24 * sc);
  ctx.fillRect(sx(SHEET.hackX) - 4, sy(0.04), 8, 0.24 * sc);
  // House rings: 12ft, 8ft, 4ft, button.
  const rings = [[1.83, '#2b6cb0'], [1.22, '#f7fafc'], [0.61, '#c53030'], [0.15, '#f7fafc']];
  for (const [r, c] of rings) {
    ctx.beginPath(); ctx.arc(sx(SHEET.teeX), sy(0), r * sc, 0, Math.PI * 2);
    ctx.fillStyle = c; ctx.fill();
    ctx.strokeStyle = 'rgba(20,50,80,0.35)'; ctx.lineWidth = 1.5; ctx.stroke();
  }
  ctx.fillStyle = 'rgba(20,50,80,0.75)';
  ctx.font = `600 ${Math.max(10, sc * 0.15)}px system-ui, sans-serif`;
  ctx.fillText('HOG LINE', sx(SHEET.hogFarX), top + 14);
  ctx.fillText('TEE', sx(SHEET.teeX), top + 14);
  // Free-guard-zone tint while it applies.
  if (G.shotNumber < 4 && (G.screen === 'aim' || G.screen === 'charge')) {
    ctx.fillStyle = 'rgba(242,166,90,0.13)';
    ctx.fillRect(sx(SHEET.hogFarX), top, sx(SHEET.teeX - SHEET.houseR) - sx(SHEET.hogFarX), bot - top);
  }
}

function drawStone(s, ghost = false) {
  const sc = scale(), x = sx(s.x), y = sy(s.y), r = SHEET.stoneR * sc;
  const t = TEAMS[s.team];
  ctx.save();
  if (ghost) ctx.globalAlpha = 0.45;
  ctx.beginPath(); ctx.ellipse(x + r * 0.18, y + r * 0.34, r * 1.02, r * 0.42, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(25,55,80,0.28)'; ctx.fill();
  const body = ctx.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.15, x, y, r);
  body.addColorStop(0, '#f2f5f7'); body.addColorStop(0.55, '#aeb9c2'); body.addColorStop(1, '#5d6a75');
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fillStyle = body; ctx.fill();
  ctx.strokeStyle = 'rgba(30,45,60,0.6)'; ctx.lineWidth = 1.5; ctx.stroke();
  // Running band + coloured top and handle, rotating with the handle.
  ctx.beginPath(); ctx.arc(x, y, r * 0.78, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(70,85,98,0.65)'; ctx.lineWidth = r * 0.16; ctx.stroke();
  ctx.beginPath(); ctx.arc(x, y, r * 0.62, 0, Math.PI * 2);
  ctx.fillStyle = t.color; ctx.fill();
  ctx.strokeStyle = t.dark; ctx.lineWidth = 2; ctx.stroke();
  const ang = (s.spin || 1) * (G.time * 0.7 + s.x) + (s.team ? 0.6 : -0.4);
  ctx.save(); ctx.translate(x, y); ctx.rotate(ang);
  ctx.fillStyle = t.dark; rr(-r * 0.5, -r * 0.13, r, r * 0.26, r * 0.13); ctx.fill();
  ctx.fillStyle = t.light; rr(-r * 0.5, -r * 0.13, r, r * 0.1, r * 0.05); ctx.fill();
  ctx.restore();
  ctx.restore();
}

function drawSweeper(x, y, team, phase) {
  const sc = scale(), px = sx(x), py = sy(y), u = sc / 82;
  ctx.save(); ctx.translate(px, py); ctx.scale(u, u);
  const bob = Math.sin(G.time * 14 + phase) * 3;
  ctx.strokeStyle = 'rgba(25,55,80,0.3)'; ctx.lineWidth = 5;
  ctx.beginPath(); ctx.ellipse(2, 26, 17, 6, 0, 0, Math.PI * 2); ctx.stroke();
  // Legs, body leaning into the sweep, arms to the broom.
  ctx.strokeStyle = '#22384e'; ctx.lineWidth = 6; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(0, 4); ctx.lineTo(-9, 24); ctx.moveTo(0, 4); ctx.lineTo(10, 23); ctx.stroke();
  ctx.strokeStyle = TEAMS[team].color; ctx.lineWidth = 10;
  ctx.beginPath(); ctx.moveTo(0, 5); ctx.lineTo(7, -17 + bob * 0.3); ctx.stroke();
  ctx.fillStyle = '#e8b48c'; ctx.beginPath(); ctx.arc(10, -24 + bob * 0.3, 7, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = TEAMS[team].dark; ctx.beginPath(); ctx.arc(10, -27 + bob * 0.3, 7, Math.PI, Math.PI * 2); ctx.fill();
  const bx = 30 + Math.sin(G.time * 14 + phase) * 7;
  ctx.strokeStyle = '#8a5a33'; ctx.lineWidth = 4;
  ctx.beginPath(); ctx.moveTo(8, -12); ctx.lineTo(bx, 20); ctx.stroke();
  ctx.fillStyle = TEAMS[team].light; rr(bx - 11, 18, 22, 7, 3); ctx.fill();
  ctx.restore();
}

function drawTrailAndParticles() {
  const sc = scale();
  for (const t of G.brushTrail) {
    ctx.beginPath();
    ctx.ellipse(sx(t.x), sy(t.y), 0.34 * sc, 0.13 * sc, 0, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(255,255,255,${t.a})`; ctx.fill();
    ctx.strokeStyle = `rgba(150,190,215,${t.a * 0.8})`; ctx.lineWidth = 1; ctx.stroke();
  }
  for (const p of G.particles) {
    ctx.fillStyle = p.color; ctx.globalAlpha = Math.min(1, p.life * 2);
    ctx.fillRect(sx(p.x), sy(p.y), 3, 3);
  }
  ctx.globalAlpha = 1;
}

function drawPreview() {
  if (!(G.screen === 'aim' || G.screen === 'charge') || !isHumanTurn()) return;
  const { pts, end } = previewPoints();
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  pts.forEach((p, i) => {
    if (p.x < G.cameraX - 8) return;
    ctx.beginPath(); ctx.arc(sx(p.x), sy(p.y), i % 2 ? 3 : 4.2, 0, Math.PI * 2);
    ctx.fillStyle = TEAMS[G.turn].color; ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.lineWidth = 1.2; ctx.stroke();
  });
  if (!end.out) drawStone({ team: G.turn, x: end.x, y: end.y, spin: G.spin }, true);
  // Skip's broom target at the aim point.
  const ax = sx(SHEET.teeX), ay = sy(G.aimY);
  ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(ax, ay - 26); ctx.lineTo(ax, ay + 8); ctx.stroke();
  ctx.fillStyle = TEAMS[G.turn].color; rr(ax - 13, ay + 6, 26, 8, 3); ctx.fill();
}

function drawHud() {
  buttons = buttons.filter(b => b.keep);
  // Top scoreboard bar.
  ctx.fillStyle = 'rgba(8,24,38,0.92)'; ctx.fillRect(0, 0, W, 86);
  ctx.fillStyle = '#7fd4e6'; ctx.font = '800 21px system-ui, sans-serif';
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.fillText('AURORA CURLING', 18, 24);
  ctx.fillStyle = '#b9d4e4'; ctx.font = '600 13px system-ui, sans-serif';
  const modeLabel = G.mode === 'ai' ? `vs AI · ${DIFFICULTY[G.difficulty].label}` : G.mode === '2p' ? '2 players' : 'AI vs AI demo';
  ctx.fillText(`End ${Math.min(G.end, G.endsTotal)} of ${G.endsTotal} · ${modeLabel}${G.muted ? ' · muted (M)' : ''}`, 18, 50);
  // Per-end table, centred.
  const cols = Math.max(G.endsTotal, G.endScores.length);
  const cw = 34, tableW = 150 + cols * cw + 52, tx = Math.max(300, W / 2 - tableW / 2 + 90);
  ctx.font = '700 13px system-ui, sans-serif'; ctx.textAlign = 'center';
  ctx.fillStyle = '#8fb6cc';
  for (let i = 0; i < cols; i++) ctx.fillText(String(i + 1), tx + 150 + i * cw + cw / 2, 16);
  ctx.fillText('TOTAL', tx + 150 + cols * cw + 26, 16);
  for (let team = 0; team < 2; team++) {
    const y = 40 + team * 27;
    ctx.textAlign = 'left'; ctx.fillStyle = TEAMS[team].color; ctx.font = '800 15px system-ui, sans-serif';
    ctx.fillText(TEAMS[team].name, tx, y);
    if (G.hammer === team) {
      ctx.fillStyle = '#ffd166'; rr(tx + 86, y - 10, 58, 20, 5); ctx.fill();
      ctx.fillStyle = '#4a3200'; ctx.font = '800 11px system-ui, sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('HAMMER', tx + 115, y + 1); ctx.textAlign = 'left';
    }
    ctx.textAlign = 'center'; ctx.font = '700 15px system-ui, sans-serif';
    for (let i = 0; i < cols; i++) {
      const v = G.endScores[i] ? G.endScores[i][team] : null;
      ctx.fillStyle = i + 1 === G.end && G.screen !== 'over' ? 'rgba(255,209,102,0.18)' : 'rgba(255,255,255,0.05)';
      ctx.fillRect(tx + 150 + i * cw + 2, y - 12, cw - 4, 24);
      ctx.fillStyle = '#eaf6fc';
      ctx.fillText(v === null ? '·' : String(v), tx + 150 + i * cw + cw / 2, y + 1);
    }
    ctx.fillStyle = '#ffd166'; ctx.font = '800 19px system-ui, sans-serif';
    ctx.fillText(String(G.scores[team]), tx + 150 + cols * cw + 26, y + 1);
    // Stones remaining this end.
    for (let i = 0; i < STONES_PER_END; i++) {
      const px = W - 178 + i * 20, py = y;
      ctx.beginPath(); ctx.arc(px, py, 7.5, 0, Math.PI * 2);
      ctx.fillStyle = i < G.thrown[team] ? 'rgba(255,255,255,0.14)' : TEAMS[team].color;
      ctx.fill(); ctx.strokeStyle = 'rgba(255,255,255,0.5)'; ctx.lineWidth = 1; ctx.stroke();
    }
  }
  // Commentary + controls strip.
  ctx.fillStyle = 'rgba(8,24,38,0.9)'; ctx.fillRect(0, H - 64, W, 64);
  ctx.textAlign = 'left'; ctx.fillStyle = '#eaf6fc'; ctx.font = '600 16px system-ui, sans-serif';
  ctx.fillText(G.commentary, 18, H - 40);
  ctx.fillStyle = '#8fb6cc'; ctx.font = '500 13px system-ui, sans-serif';
  const help = G.screen === 'slide'
    ? 'SWEEP: wiggle the mouse side to side (or hold S) to carry the stone farther and straighter'
    : 'Mouse aims · hold click / Space to charge, release to throw · Q/E handle · ↑↓ fine aim · M mute';
  ctx.fillText(help, 18, H - 16);
  drawMinimap();
  if (G.screen === 'charge' || G.screen === 'aim') drawPowerMeter();
  if (G.screen === 'slide') drawSweepMeter();
}

function drawMinimap() {
  const mw = Math.min(430, W * 0.36), mh = 34, mx = W - mw - 16, my = H - 58;
  ctx.fillStyle = 'rgba(220,238,247,0.95)'; rr(mx, my, mw, mh, 6); ctx.fill();
  const px = x => mx + (x / SHEET.length) * mw;
  ctx.fillStyle = '#2b6cb0';
  ctx.beginPath(); ctx.arc(px(SHEET.teeX), my + mh / 2, 13, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#f7fafc'; ctx.beginPath(); ctx.arc(px(SHEET.teeX), my + mh / 2, 8, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#c53030'; ctx.beginPath(); ctx.arc(px(SHEET.teeX), my + mh / 2, 4, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = 'rgba(200,40,50,0.8)'; ctx.fillRect(px(SHEET.hogFarX), my + 3, 2, mh - 6);
  for (const s of G.stones) {
    ctx.beginPath(); ctx.arc(px(s.x), my + mh / 2 + (s.y / SHEET.width) * (mh - 8), 4.4, 0, Math.PI * 2);
    ctx.fillStyle = TEAMS[s.team].color; ctx.fill();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.2; ctx.stroke();
  }
  ctx.fillStyle = '#8fb6cc'; ctx.font = '600 10px system-ui, sans-serif'; ctx.textAlign = 'right';
  ctx.fillText('FULL SHEET', mx + mw, my - 7);
}

function drawPowerMeter() {
  const x = W - 64, y0 = 130, h = Math.min(360, H - 300), w = 30;
  ctx.fillStyle = 'rgba(8,24,38,0.88)'; rr(x - 12, y0 - 34, w + 24, h + 74, 10); ctx.fill();
  ctx.fillStyle = '#eaf6fc'; ctx.font = '800 12px system-ui, sans-serif'; ctx.textAlign = 'center';
  ctx.fillText('WEIGHT', x + w / 2, y0 - 18);
  const grad = ctx.createLinearGradient(0, y0 + h, 0, y0);
  grad.addColorStop(0, '#39c2d7'); grad.addColorStop(0.55, '#ffd166'); grad.addColorStop(1, '#ef476f');
  ctx.fillStyle = 'rgba(255,255,255,0.12)'; rr(x, y0, w, h, 6); ctx.fill();
  const fh = h * (G.screen === 'charge' ? G.power : 0);
  ctx.save(); rr(x, y0, w, h, 6); ctx.clip();
  ctx.fillStyle = grad; ctx.fillRect(x, y0 + h - fh, w, fh); ctx.restore();
  // Zone markers: guard / draw / takeout weights in charge units.
  const lo = drawPower(SHEET.hogFarX + 0.6) * 0.94, hi = drawPower(SHEET.teeX) * 1.62;
  const zone = (p, label) => {
    const f = (p - lo) / (hi - lo), y = y0 + h - f * h;
    ctx.fillStyle = '#fff'; ctx.fillRect(x - 5, y - 1, w + 10, 2);
    ctx.font = '700 10px system-ui, sans-serif'; ctx.fillText(label, x + w / 2, y - 9);
  };
  zone(drawPower(35.4), 'GUARD'); zone(drawPower(SHEET.teeX), 'DRAW'); zone(drawPower(SHEET.teeX) * 1.3, 'HIT');
  ctx.fillStyle = '#b9d4e4'; ctx.font = '600 11px system-ui, sans-serif';
  ctx.fillText(G.spin > 0 ? 'Q in-turn' : 'E out-turn', x + w / 2, y0 + h + 22);
}

function drawSweepMeter() {
  const x = W - 64, y0 = 130, h = Math.min(360, H - 300), w = 30;
  ctx.fillStyle = 'rgba(8,24,38,0.88)'; rr(x - 12, y0 - 34, w + 24, h + 74, 10); ctx.fill();
  ctx.fillStyle = '#eaf6fc'; ctx.font = '800 12px system-ui, sans-serif'; ctx.textAlign = 'center';
  ctx.fillText('SWEEP', x + w / 2, y0 - 18);
  ctx.fillStyle = 'rgba(255,255,255,0.12)'; rr(x, y0, w, h, 6); ctx.fill();
  ctx.fillStyle = G.sweep > 0.6 ? '#ffd166' : '#39c2d7';
  const fh = h * G.sweep; rr(x, y0 + h - fh, w, fh, 6); ctx.fill();
  ctx.fillStyle = '#b9d4e4'; ctx.font = '600 11px system-ui, sans-serif';
  ctx.fillText(G.sweep > 0.6 ? 'HARD!' : 'wiggle!', x + w / 2, y0 + h + 22);
}

function drawButton(b) {
  const hover = mouse.x >= b.x && mouse.x <= b.x + b.w && mouse.y >= b.y && mouse.y <= b.y + b.h;
  ctx.fillStyle = b.active ? '#ffd166' : hover ? '#1d4e6b' : 'rgba(18,52,77,0.95)';
  rr(b.x, b.y, b.w, b.h, 9); ctx.fill();
  ctx.strokeStyle = b.active ? '#fff3c4' : 'rgba(127,212,230,0.55)'; ctx.lineWidth = 1.5; ctx.stroke();
  ctx.fillStyle = b.active ? '#4a3200' : '#eaf6fc';
  ctx.font = '700 15px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(b.label, b.x + b.w / 2, b.y + b.h / 2 + 1);
}

function drawMenu() {
  const pw = Math.min(560, W - 40), px = 44, py = 118;
  ctx.fillStyle = 'rgba(8,24,38,0.93)'; rr(px, py, pw, 452, 16); ctx.fill();
  ctx.strokeStyle = 'rgba(127,212,230,0.5)'; ctx.lineWidth = 1.5; ctx.stroke();
  ctx.textAlign = 'left'; ctx.fillStyle = '#eaf6fc'; ctx.font = '800 34px system-ui, sans-serif';
  ctx.fillText('Aurora Curling', px + 28, py + 46);
  ctx.fillStyle = '#b9d4e4'; ctx.font = '500 15px system-ui, sans-serif';
  ctx.fillText('A complete match: ends, hammer, guards, takeouts,', px + 28, py + 78);
  ctx.fillText('free-guard zone and a skip who plans every shot.', px + 28, py + 100);
  const row = (label, y, opts) => {
    ctx.fillStyle = '#8fb6cc'; ctx.font = '700 12px system-ui, sans-serif';
    ctx.fillText(label, px + 28, y - 8);
    opts.forEach((o, i) => button(px + 28 + i * 132, y, 122, 38, o.label, o.action, o.active));
  };
  row('MODE', py + 140, [
    { label: 'Vs AI', active: G.mode === 'ai', action: () => { G.mode = 'ai'; } },
    { label: '2 Players', active: G.mode === '2p', action: () => { G.mode = '2p'; } },
    { label: 'AI vs AI', active: G.mode === 'demo', action: () => { G.mode = 'demo'; } },
  ]);
  row('AI SKIP', py + 216, Object.keys(DIFFICULTY).map(k => ({
    label: DIFFICULTY[k].label, active: G.difficulty === k, action: () => { G.difficulty = k; },
  })));
  row('ENDS', py + 292, [2, 4, 8].map(n => ({
    label: `${n} ends`, active: G.endsTotal === n, action: () => { G.endsTotal = n; },
  })));
  button(px + 28, py + 356, 250, 52, '▶  Play match', () => { audio(); newMatch(); });
  button(px + 292, py + 356, 160, 52, 'How to play', () => { G.screen = 'help'; });
  for (const b of buttons) drawButton(b);
}

function drawHelp() {
  const pw = Math.min(680, W - 40), px = W / 2 - pw / 2, py = 112;
  ctx.fillStyle = 'rgba(8,24,38,0.96)'; rr(px, py, pw, 478, 16); ctx.fill();
  ctx.strokeStyle = 'rgba(127,212,230,0.5)'; ctx.stroke();
  ctx.textAlign = 'left'; ctx.fillStyle = '#eaf6fc'; ctx.font = '800 26px system-ui, sans-serif';
  ctx.fillText('How to play', px + 30, py + 42);
  const lines = [
    'Goal: finish each end with your stone closest to the button.',
    'Only one team scores per end — one point per stone closer',
    'than the opponent\u2019s best. The team that did not score gets',
    'the hammer (last stone) next end; a blank end keeps it.',
    '',
    'Aim: move the mouse — the dotted line previews the real path,',
    'curl included. Q / E choose the handle (in-turn / out-turn).',
    'Throw: hold click or Space to charge weight, release to slide.',
    'Sweep: wiggle the mouse or hold S. Sweeping carries the stone',
    'farther and holds it straighter — the brush trail shows it.',
    '',
    'Rules in force: hog line, free-guard zone for the first four',
    'stones, out-of-bounds removal, extra end if tied. The AI skip',
    'simulates draws, guards, freezes and takeouts before calling.',
  ];
  ctx.font = '500 16px system-ui, sans-serif'; ctx.fillStyle = '#cfe6f2';
  lines.forEach((l, i) => ctx.fillText(l, px + 30, py + 84 + i * 25));
  button(px + 30, py + 412, 170, 44, '← Back', () => { G.screen = 'menu'; });
  for (const b of buttons) drawButton(b);
}

function drawBanner(title, sub, btnLabel, action) {
  const pw = Math.min(520, W - 40), px = W / 2 - pw / 2, py = H * 0.30;
  ctx.fillStyle = 'rgba(8,24,38,0.93)'; rr(px, py, pw, 196, 16); ctx.fill();
  ctx.strokeStyle = 'rgba(255,209,102,0.65)'; ctx.lineWidth = 1.5; ctx.stroke();
  ctx.textAlign = 'center'; ctx.fillStyle = '#ffd166'; ctx.font = '800 30px system-ui, sans-serif';
  ctx.fillText(title, W / 2, py + 52);
  ctx.fillStyle = '#eaf6fc'; ctx.font = '600 17px system-ui, sans-serif';
  ctx.fillText(sub, W / 2, py + 92);
  button(W / 2 - 110, py + 120, 220, 48, btnLabel, action);
  for (const b of buttons) drawButton(b);
}

function render() {
  buttons = [];
  drawIce();
  drawPreview();
  drawTrailAndParticles();
  const sorted = [...G.stones].sort((a, b) => a.y - b.y);
  for (const s of sorted) drawStone(s);
  if (G.screen === 'slide' && G.delivered && !G.delivered.out && speed(G.delivered) > 0.25) {
    const d = G.delivered;
    drawSweeper(d.x + 0.55, d.y - 0.42, d.team, 0);
    drawSweeper(d.x + 0.55, d.y + 0.42, d.team, Math.PI);
  }
  drawHud();
  if (G.screen === 'menu') drawMenu();
  else if (G.screen === 'help') drawHelp();
  else if (G.screen === 'endScore') {
    const sc = scoreEnd(G.stones);
    drawBanner(
      sc.team === -1 ? `End ${G.end} blanked` : `${TEAMS[sc.team].name} scores ${sc.points}`,
      `Match score  ${G.scores[0]} – ${G.scores[1]}   ·   hammer: ${TEAMS[G.hammer].name}`,
      G.end >= G.endsTotal && G.scores[0] !== G.scores[1] ? 'Final result' : 'Next end →',
      () => nextEndOrOver());
  } else if (G.screen === 'over') {
    const w = G.scores[0] > G.scores[1] ? 0 : 1;
    drawBanner(`${TEAMS[w].name} wins the match`, `Final score  ${G.scores[0]} – ${G.scores[1]}`,
      'Play again', () => { G.screen = 'menu'; });
  }
}

// --- staged scenes for screenshots (?shot=start|play|end&seed=N) ----------------
function stageShot(kind) {
  const put = (team, x, y) => { const s = makeStone(team, x, y); G.stones.push(s); return s; };
  if (kind === 'start') {
    G.screen = 'menu'; G.end = 1; G.hammer = 1;
    put(0, SHEET.teeX - 0.35, 0.3); put(1, SHEET.teeX + 0.5, -0.55);
    put(0, 35.4, 0.15); put(1, SHEET.teeX - 1.1, -0.8);
    say('Welcome to Aurora Curling. Ember has the hammer in end 1.');
  } else if (kind === 'play') {
    G.screen = 'slide'; G.end = 3; G.endsTotal = 4; G.scores = [2, 1];
    G.endScores = [[2, 0], [0, 1]]; G.hammer = 1; G.turn = 0;
    G.thrown = [5, 5]; G.shotNumber = 10;
    put(1, SHEET.teeX + 0.22, -0.18); put(0, SHEET.teeX - 0.62, 0.42);
    put(1, SHEET.teeX - 1.35, 0.75); put(0, 35.5, -0.1); put(1, SHEET.teeX + 0.95, 0.7);
    const d = put(0, 36.9, 0.28); d.vx = 1.7; d.vy = 0.05; d.spin = 1; d.moving = true;
    G.delivered = d; G.sweep = 0.85;
    for (let i = 0; i < 46; i++) {
      const t = i / 46;
      G.brushTrail.push({ x: 33.9 + t * 3.35, y: 0.62 - t * 0.34 + Math.sin(t * 22) * 0.09, a: 0.16 + t * 0.4 });
    }
    say('Ember counts one. Sweeping hard to carry the draw behind the guard!');
  } else if (kind === 'aim') {
    G.screen = 'charge'; G.end = 2; G.endsTotal = 4; G.scores = [2, 0];
    G.endScores = [[2, 0]]; G.hammer = 1; G.turn = 0; G.thrown = [3, 3];
    G.shotNumber = 6; G.aimY = -0.55; G.spin = 1; G.power = 0.30;
    put(1, SHEET.teeX + 0.22, -0.18); put(0, SHEET.teeX - 0.62, 0.42);
    put(1, 35.5, -0.1); put(0, SHEET.teeX + 0.95, 0.7);
    say('Aurora to throw: aim the broom, charge draw weight, let it curl in.');
  } else if (kind === 'end') {
    G.screen = 'endScore'; G.end = 4; G.endsTotal = 4; G.scores = [4, 3];
    G.endScores = [[2, 0], [0, 1], [0, 2], [2, 0]]; G.hammer = 1;
    G.thrown = [8, 8];
    put(0, SHEET.teeX - 0.12, 0.1); put(0, SHEET.teeX + 0.55, -0.4);
    put(1, SHEET.teeX - 0.95, 0.65); put(1, SHEET.teeX + 1.15, 0.5);
    put(0, 35.6, -0.2); put(1, SHEET.teeX - 1.6, -0.9);
    say('Aurora scores 2 in end 4. Total 4–3.');
  }
  G.cameraX = SHEET.teeX - 5.5;
}
if (G.demoShot) stageShot(G.demoShot);
else if (params.get('demo') === '1') { G.mode = 'demo'; newMatch(); }

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  if (!G.demoShot) update(dt);
  else G.time += dt * 0.25; // gentle handle rotation in staged scenes
  render();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
