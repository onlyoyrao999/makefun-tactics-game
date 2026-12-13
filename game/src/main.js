// Bannerfall Tactics — an original turn-based tactics game.
// Command five heroes across three maps: move on the grid, mind the terrain,
// strike, heal, and break the Ash Warlord's banner. Keyboard and mouse.

import { COLS, ROWS, TERRAIN, CLASSES, COMPANY, MAPS } from './data.js';
import { sfx, setMuted, isMuted } from './audio.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
const W = 1280, H = 800;
const TILE = 72;
const BX = 24, BY = 92;                 // board origin (top-left tile corner)
const PANEL_X = BX + COLS * TILE + 20;  // right-hand command panel

// Deterministic RNG when ?seed= is present (screenshots, replays); Math.random otherwise.
const params = new URLSearchParams(location.search);
let rngState = (parseInt(params.get('seed') || '0', 10) >>> 0) || 0;
function rand() {
  if (!rngState) return Math.random();
  rngState |= 0; rngState = (rngState + 0x6D2B79F5) | 0;
  let t = Math.imul(rngState ^ (rngState >>> 15), 1 | rngState);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const ri = (lo, hi) => lo + Math.floor(rand() * (hi - lo + 1));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const key = (x, y) => x + ',' + y;
const dist = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
const inBoard = (x, y) => x >= 0 && y >= 0 && x < COLS && y < ROWS;
const tileCenter = (x, y) => ({ x: BX + x * TILE + TILE / 2, y: BY + y * TILE + TILE / 2 });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const G = {
  screen: 'title',        // title | battle | mapclear | victory | defeat
  phase: 'player',        // player | enemy
  mapIndex: 0,
  round: 1,
  units: [],
  selected: null,         // unit currently commanded
  mode: 'move',           // move (choosing a tile) | act (choosing a target / wait)
  reachable: new Map(),   // "x,y" -> {cost, prev}
  targets: [],            // enemy units the selected hero can strike right now
  healTargets: [],        // allies the cleric can mend right now
  hover: null,            // {x,y} tile under the mouse
  cursor: { x: 2, y: 4 }, // keyboard cursor tile
  busy: false,            // an animation / enemy phase is running; input locked
  banner: null,           // {text, sub, until}
  floats: [],             // floating combat text
  particles: [],
  log: [],
  buttons: [],            // rebuilt every frame: {id,x,y,w,h,label,enabled}
  help: false,
  stats: { kills: 0, losses: 0, rounds: 0 },
  heroHp: COMPANY.map(() => null), // carried between maps (null = full)
  time: 0,
};

function announce(text) { statusEl.textContent = text; }
function logLine(text) {
  G.log.unshift(text);
  if (G.log.length > 5) G.log.pop();
}
function showBanner(text, sub = '', ms = 1500) {
  G.banner = { text, sub, until: performance.now() + ms, born: performance.now() };
}

function terrainAt(x, y) { return TERRAIN[MAPS[G.mapIndex].rows[y][x]]; }
function terrainChar(x, y) { return MAPS[G.mapIndex].rows[y][x]; }
function unitAt(x, y) { return G.units.find((u) => !u.dead && u.x === x && u.y === y) || null; }
function living(side) { return G.units.filter((u) => !u.dead && u.side === side); }

let nextId = 1;
function makeUnit(cls, name, side, x, y, hpOverride = null) {
  const c = CLASSES[cls];
  const p = tileCenter(x, y);
  return {
    id: nextId++, cls, name, side, x, y,
    hp: hpOverride ?? c.hp, maxhp: c.hp,
    acted: false, moved: 0, dead: false,
    px: p.x, py: p.y, flash: 0, lungeX: 0, lungeY: 0, bobSeed: rand() * Math.PI * 2,
  };
}

function loadMap(index) {
  G.mapIndex = index;
  G.round = 1;
  G.phase = 'player';
  G.selected = null;
  G.mode = 'move';
  G.floats = [];
  G.particles = [];
  G.log = [];
  const map = MAPS[index];
  G.units = [];
  COMPANY.forEach((hero, i) => {
    const [x, y] = map.heroes[i];
    const carried = G.heroHp[i];
    G.units.push(makeUnit(hero.cls, hero.name, 'hero', x, y, carried));
  });
  for (const foe of map.foes) G.units.push(makeUnit(foe.cls, foe.name, 'foe', foe.x, foe.y));
  G.cursor = { x: map.heroes[0][0], y: map.heroes[0][1] };
  logLine(map.brief);
  announce(`${map.title}. ${map.brief}`);
}

// --- Movement ---------------------------------------------------------------
// Dijkstra over terrain costs. Enemies block passage; allies may be passed
// through but no unit may stop on an occupied tile.
function computeReachable(unit) {
  const c = CLASSES[unit.cls];
  const best = new Map();
  best.set(key(unit.x, unit.y), { cost: 0, prev: null, x: unit.x, y: unit.y });
  const frontier = [{ x: unit.x, y: unit.y, cost: 0 }];
  while (frontier.length) {
    frontier.sort((a, b) => a.cost - b.cost);
    const cur = frontier.shift();
    if (cur.cost > best.get(key(cur.x, cur.y)).cost) continue;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cur.x + dx, ny = cur.y + dy;
      if (!inBoard(nx, ny)) continue;
      const step = terrainAt(nx, ny).cost;
      if (!isFinite(step)) continue;
      const occupant = unitAt(nx, ny);
      if (occupant && occupant.side !== unit.side) continue;
      const cost = cur.cost + step;
      if (cost > c.move) continue;
      const k = key(nx, ny);
      if (!best.has(k) || cost < best.get(k).cost) {
        best.set(k, { cost, prev: key(cur.x, cur.y), x: nx, y: ny });
        frontier.push({ x: nx, y: ny, cost });
      }
    }
  }
  // Tiles occupied by anyone else are pass-through only, never a destination.
  for (const [k, node] of [...best]) {
    const occupant = unitAt(node.x, node.y);
    if (occupant && occupant !== unit) best.delete(k);
  }
  return best;
}

function pathTo(reachable, x, y) {
  const path = [];
  let node = reachable.get(key(x, y));
  while (node) {
    path.unshift({ x: node.x, y: node.y });
    node = node.prev ? reachable.get(node.prev) : null;
  }
  return path;
}

// --- Combat math --------------------------------------------------------------
function attackRange(unit, fromX = unit.x, fromY = unit.y) {
  const c = CLASSES[unit.cls];
  let maxR = c.maxR;
  // High ground stretches a bow or a spell by one tile.
  if (c.maxR > 1 && terrainChar(fromX, fromY) === 'H') maxR += 1;
  return { minR: c.minR, maxR };
}

function canStrike(attacker, defender, fromX = attacker.x, fromY = attacker.y) {
  const { minR, maxR } = attackRange(attacker, fromX, fromY);
  const d = Math.abs(fromX - defender.x) + Math.abs(fromY - defender.y);
  return d >= minR && d <= maxR;
}

function strikePreview(attacker, defender, movedTiles = attacker.moved) {
  const a = CLASSES[attacker.cls];
  const d = CLASSES[defender.cls];
  const ground = terrainAt(defender.x, defender.y);
  let dmg = a.atk - d.def - ground.def;
  if (a.charge && movedTiles >= 3) dmg += a.charge;
  dmg = Math.max(1, dmg);
  const hit = clamp(92 - ground.evade, 55, 98);
  return { dmg, hit, lethal: dmg >= defender.hp };
}

function refreshTargets() {
  G.targets = [];
  G.healTargets = [];
  const u = G.selected;
  if (!u) return;
  G.targets = living('foe').filter((foe) => canStrike(u, foe));
  const c = CLASSES[u.cls];
  if (c.heal) {
    G.healTargets = living('hero').filter(
      (ally) => ally.hp < ally.maxhp && dist(u, ally) <= c.healRange);
  }
}

// --- Effects ------------------------------------------------------------------
function addFloat(x, y, text, color, big = false) {
  const p = tileCenter(x, y);
  G.floats.push({ x: p.x, y: p.y - 34, text, color, big, born: performance.now(), life: 1300 });
}
function burst(x, y, color, n = 16, speed = 130) {
  const p = tileCenter(x, y);
  for (let i = 0; i < n; i++) {
    const a = rand() * Math.PI * 2;
    const v = speed * (0.35 + rand() * 0.85);
    G.particles.push({
      x: p.x, y: p.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 60,
      born: performance.now(), life: 480 + rand() * 420, color, r: 2 + rand() * 3,
    });
  }
}

// --- Turn actions ---------------------------------------------------------------
function selectUnit(unit) {
  G.selected = unit;
  G.mode = 'move';
  G.reachable = computeReachable(unit);
  refreshTargets();
  G.cursor = { x: unit.x, y: unit.y };
  sfx.select();
  announce(`${unit.name}, ${CLASSES[unit.cls].name}. Choose a tile to move, or a foe in range.`);
}

function deselect() {
  G.selected = null;
  G.reachable = new Map();
  G.targets = [];
  G.healTargets = [];
}

async function animateMove(unit, path) {
  for (let i = 1; i < path.length; i++) {
    const from = tileCenter(path[i - 1].x, path[i - 1].y);
    const to = tileCenter(path[i].x, path[i].y);
    const t0 = performance.now();
    const dur = 150;
    sfx.step();
    await new Promise((resolve) => {
      const stepFn = () => {
        const t = clamp((performance.now() - t0) / dur, 0, 1);
        unit.px = from.x + (to.x - from.x) * t;
        unit.py = from.y + (to.y - from.y) * t - Math.sin(t * Math.PI) * 5;
        if (t < 1) requestAnimationFrame(stepFn); else resolve();
      };
      stepFn();
    });
    unit.x = path[i].x;
    unit.y = path[i].y;
  }
  const p = tileCenter(unit.x, unit.y);
  unit.px = p.x; unit.py = p.y;
}

async function moveSelectedTo(x, y) {
  const unit = G.selected;
  const path = pathTo(G.reachable, x, y);
  G.busy = true;
  unit.moved = path.length - 1;
  await animateMove(unit, path);
  G.busy = false;
  G.mode = 'act';
  G.reachable = new Map();
  refreshTargets();
  if (!G.targets.length && !G.healTargets.length) {
    finishActivation(unit, `${unit.name} advances.`);
  } else {
    announce(`${unit.name} moved. Strike a highlighted foe, mend an ally, or wait.`);
  }
}

async function lunge(unit, toward) {
  const dx = Math.sign(toward.x - unit.x), dy = Math.sign(toward.y - unit.y);
  unit.lungeX = dx * 16; unit.lungeY = dy * 16;
  await sleep(130);
  unit.lungeX = 0; unit.lungeY = 0;
  await sleep(90);
}

async function resolveStrike(attacker, defender, isCounter = false) {
  const preview = strikePreview(attacker, defender);
  const a = CLASSES[attacker.cls];
  if (a.maxR >= 3) sfx.bow(); else if (a.splash) sfx.spell(); else sfx.swing();
  await lunge(attacker, defender);
  if (rand() * 100 >= preview.hit) {
    addFloat(defender.x, defender.y, 'MISS', '#cfd6e4');
    sfx.miss();
    logLine(`${attacker.name} misses ${defender.name}.`);
    await sleep(320);
    return;
  }
  const dmg = Math.max(1, preview.dmg + ri(-1, 1));
  defender.hp -= dmg;
  defender.flash = performance.now();
  addFloat(defender.x, defender.y, `-${dmg}`, defender.side === 'hero' ? '#ff8a7a' : '#ffd166', dmg >= 10);
  burst(defender.x, defender.y, defender.side === 'hero' ? '#e2604f' : '#f2c14e', 14);
  sfx.hit();
  logLine(`${attacker.name} hits ${defender.name} for ${dmg}${isCounter ? ' (counter)' : ''}.`);
  await sleep(380);
  // Splash: mage-fire and hexes scorch everyone standing beside the target.
  if (a.splash && !defender.dead) {
    for (const other of living(defender.side)) {
      if (other !== defender && dist(other, defender) === 1) {
        other.hp -= a.splash;
        other.flash = performance.now();
        addFloat(other.x, other.y, `-${a.splash}`, '#c9a7eb');
        burst(other.x, other.y, '#9b6dd6', 8, 90);
        logLine(`${other.name} is scorched for ${a.splash}.`);
      }
    }
    await sleep(300);
  }
  for (const u of G.units) if (!u.dead && u.hp <= 0) await killUnit(u);
}

async function killUnit(unit) {
  unit.dead = true;
  unit.hp = 0;
  addFloat(unit.x, unit.y, 'FALLEN', '#ffffff', true);
  burst(unit.x, unit.y, CLASSES[unit.cls].robe, 26, 170);
  sfx.fall();
  logLine(`${unit.name} has fallen.`);
  if (unit.side === 'foe') G.stats.kills++; else G.stats.losses++;
  announce(`${unit.name} has fallen.`);
  await sleep(420);
}

async function attackWith(unit, target) {
  G.busy = true;
  deselectKeep(unit);
  await resolveStrike(unit, target);
  // A surviving defender strikes back if the attacker stands in its range.
  if (!target.dead && !unit.dead && canStrike(target, unit)) {
    await sleep(160);
    await resolveStrike(target, unit, true);
  }
  G.busy = false;
  finishActivation(unit);
}

function deselectKeep(unit) {
  G.selected = null;
  G.reachable = new Map();
  G.targets = [];
  G.healTargets = [];
  G.cursor = { x: unit.x, y: unit.y };
}

async function healWith(unit, ally) {
  G.busy = true;
  deselectKeep(unit);
  const amount = Math.min(CLASSES[unit.cls].heal, ally.maxhp - ally.hp);
  ally.hp += amount;
  addFloat(ally.x, ally.y, `+${amount}`, '#8fe388', true);
  burst(ally.x, ally.y, '#8fe388', 18, 80);
  sfx.heal();
  logLine(`${unit.name} mends ${ally.name} for ${amount}.`);
  await sleep(520);
  G.busy = false;
  finishActivation(unit);
}

function finishActivation(unit, note = null) {
  if (note) logLine(note);
  unit.acted = true;
  unit.moved = 0;
  if (G.selected === unit) deselect();
  if (checkBattleEnd()) return;
  const ready = living('hero').filter((u) => !u.acted);
  if (G.phase === 'player' && ready.length === 0) {
    setTimeout(() => { if (G.screen === 'battle' && G.phase === 'player') endPlayerTurn(); }, 450);
  } else if (ready.length) {
    announce(`${ready.length} hero${ready.length > 1 ? 'es' : ''} still to act. Tab cycles, Enter ends the turn.`);
  }
}

function checkBattleEnd() {
  if (G.screen !== 'battle') return true;
  if (living('foe').length === 0) {
    G.stats.rounds += G.round;
    // Carry the company's wounds (and the fallen, at half strength) onward.
    COMPANY.forEach((hero, i) => {
      const u = G.units.find((x) => x.side === 'hero' && x.cls === hero.cls);
      G.heroHp[i] = u.dead ? Math.ceil(u.maxhp / 2)
        : clamp(u.hp + Math.ceil((u.maxhp - u.hp) * 0.6), 1, u.maxhp);
    });
    if (G.mapIndex >= MAPS.length - 1) {
      G.screen = 'victory';
      sfx.victory();
      announce('Victory. The Ash Warlord has fallen and the vale is free.');
    } else {
      G.screen = 'mapclear';
      sfx.victory();
      announce(`${MAPS[G.mapIndex].title} cleared. The company marches on.`);
    }
    deselect();
    return true;
  }
  if (living('hero').length === 0) {
    G.screen = 'defeat';
    sfx.defeat();
    announce('Defeat. The banner has fallen.');
    deselect();
    return true;
  }
  return false;
}

async function endPlayerTurn() {
  if (G.busy || G.screen !== 'battle' || G.phase !== 'player') return;
  deselect();
  G.phase = 'enemy';
  G.busy = true;
  showBanner('Enemy Turn', `Round ${G.round}`, 1100);
  sfx.enemy();
  announce('Enemy turn.');
  await sleep(950);
  for (const foe of living('foe')) {
    if (G.screen !== 'battle') break;
    await enemyAct(foe);
    if (checkBattleEnd()) break;
    await sleep(180);
  }
  G.busy = false;
  if (G.screen !== 'battle') return;
  G.round++;
  G.phase = 'player';
  for (const u of G.units) { u.acted = false; u.moved = 0; }
  // Forts patch up whoever holds them at the start of your turn.
  for (const hero of living('hero')) {
    const heal = terrainAt(hero.x, hero.y).heal;
    if (heal && hero.hp < hero.maxhp) {
      const amount = Math.min(heal, hero.maxhp - hero.hp);
      hero.hp += amount;
      addFloat(hero.x, hero.y, `+${amount}`, '#8fe388');
      logLine(`${hero.name} recovers ${amount} holding the fort.`);
    }
  }
  showBanner('Your Turn', `Round ${G.round} — ${MAPS[G.mapIndex].title}`, 1100);
  sfx.turn();
  announce(`Your turn, round ${G.round}.`);
  const first = living('hero')[0];
  if (first) selectUnit(first);
}

// --- Enemy AI -------------------------------------------------------------------
// Each foe weighs every tile it can reach against every hero it could strike
// from there: expected damage, a kill bonus, counter risk and good ground.
// With no shot on offer it advances on the nearest hero, favouring cover.
async function enemyAct(foe) {
  const heroes = living('hero');
  if (!heroes.length) return;
  const reachable = computeReachable(foe);
  let best = null;
  for (const node of reachable.values()) {
    const movedTiles = pathTo(reachable, node.x, node.y).length - 1;
    for (const hero of heroes) {
      if (!canStrike(foe, hero, node.x, node.y)) continue;
      const p = strikePreview(foe, hero, movedTiles);
      let score = p.dmg * (p.hit / 100) * 2 + (p.lethal ? 40 : 0);
      score += terrainAt(node.x, node.y).def * 1.6;
      if (!hero.dead && canStrike(hero, foe, hero.x, hero.y) && dist(hero, { x: node.x, y: node.y }) >= CLASSES[hero.cls].minR) {
        score -= strikePreview(hero, foe, 0).dmg * 0.55;
      }
      score -= movedTiles * 0.05;
      if (!best || score > best.score) best = { score, x: node.x, y: node.y, target: hero };
    }
  }
  let destination;
  if (best) {
    destination = { x: best.x, y: best.y };
  } else {
    let bestScore = -Infinity;
    for (const node of reachable.values()) {
      const nearest = Math.min(...heroes.map((h) => Math.abs(h.x - node.x) + Math.abs(h.y - node.y)));
      const score = -nearest * 3 + terrainAt(node.x, node.y).def * 1.4 + rand() * 0.6;
      if (score > bestScore) { bestScore = score; destination = { x: node.x, y: node.y }; }
    }
  }
  const path = pathTo(reachable, destination.x, destination.y);
  foe.moved = path.length - 1;
  if (path.length > 1) await animateMove(foe, path);
  foe.acted = true;
  if (best && !best.target.dead && canStrike(foe, best.target)) {
    await resolveStrike(foe, best.target);
    if (!best.target.dead && !foe.dead && canStrike(best.target, foe)) {
      await sleep(160);
      await resolveStrike(best.target, foe, true);
    }
  }
  foe.moved = 0;
}

// --- Input ----------------------------------------------------------------------
function boardTileFromEvent(e) {
  const rect = canvas.getBoundingClientRect();
  const px = (e.clientX - rect.left) * (W / rect.width);
  const py = (e.clientY - rect.top) * (H / rect.height);
  const x = Math.floor((px - BX) / TILE);
  const y = Math.floor((py - BY) / TILE);
  return { px, py, tile: inBoard(x, y) ? { x, y } : null };
}

function startCampaign() {
  G.heroHp = COMPANY.map(() => null);
  G.stats = { kills: 0, losses: 0, rounds: 0 };
  G.screen = 'battle';
  loadMap(0);
  showBanner(MAPS[0].title, MAPS[0].brief, 2200);
  sfx.turn();
  selectUnit(living('hero')[0]);
}

function nextMap() {
  G.screen = 'battle';
  loadMap(G.mapIndex + 1);
  showBanner(MAPS[G.mapIndex].title, MAPS[G.mapIndex].brief, 2200);
  sfx.turn();
  selectUnit(living('hero')[0]);
}

function handleButton(id) {
  if (id === 'start') startCampaign();
  else if (id === 'next') nextMap();
  else if (id === 'again') { G.screen = 'title'; loadMap(0); }
  else if (id === 'endturn') endPlayerTurn();
  else if (id === 'wait' && G.selected) { const u = G.selected; deselect(); finishActivation(u, `${u.name} holds position.`); }
  else if (id === 'mute') setMuted(!isMuted());
  else if (id === 'help') G.help = !G.help;
  else if (id === 'restart') startCampaign();
}

function clickTile(tile) {
  if (G.screen !== 'battle' || G.phase !== 'player' || G.busy || !tile) return;
  const { x, y } = tile;
  G.cursor = { x, y };
  const clicked = unitAt(x, y);
  const sel = G.selected;
  if (sel && G.mode === 'act') {
    if (clicked && G.targets.includes(clicked)) { attackWith(sel, clicked); return; }
    if (clicked && G.healTargets.includes(clicked)) { healWith(sel, clicked); return; }
    if (clicked === sel) { deselect(); finishActivation(sel, `${sel.name} holds position.`); return; }
    return; // must strike, mend or wait once moved
  }
  if (sel && G.mode === 'move') {
    if (clicked && G.targets.includes(clicked)) { attackWith(sel, clicked); return; }
    if (clicked && G.healTargets.includes(clicked)) { healWith(sel, clicked); return; }
    if (G.reachable.has(key(x, y)) && !(x === sel.x && y === sel.y)) { moveSelectedTo(x, y); return; }
    if (clicked === sel) { // stay put, go straight to acting
      G.mode = 'act'; G.reachable = new Map(); refreshTargets();
      if (!G.targets.length && !G.healTargets.length) { deselect(); finishActivation(sel, `${sel.name} holds position.`); }
      return;
    }
  }
  if (clicked && clicked.side === 'hero' && !clicked.acted) selectUnit(clicked);
  else if (!clicked) deselect();
}

canvas.addEventListener('pointermove', (e) => {
  const { tile } = boardTileFromEvent(e);
  G.hover = tile;
  if (tile) G.cursor = tile;
});
canvas.addEventListener('pointerdown', (e) => {
  const { px, py, tile } = boardTileFromEvent(e);
  if (e.button === 2) { if (G.selected && G.mode === 'move') deselect(); return; }
  for (const b of G.buttons) {
    if (b.enabled && px >= b.x && px <= b.x + b.w && py >= b.y && py <= b.y + b.h) {
      handleButton(b.id);
      return;
    }
  }
  if (G.help) { G.help = false; return; }
  clickTile(tile);
});
canvas.addEventListener('contextmenu', (e) => e.preventDefault());

window.addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  if (k === 'm') { setMuted(!isMuted()); return; }
  if (k === 'h') { G.help = !G.help; return; }
  if (G.screen === 'title' && (k === 'enter' || k === ' ')) { e.preventDefault(); startCampaign(); return; }
  if (G.screen === 'mapclear' && k === 'enter') { nextMap(); return; }
  if ((G.screen === 'victory' || G.screen === 'defeat') && k === 'enter') { G.screen = 'title'; loadMap(0); return; }
  if (k === 'r' && G.screen === 'battle') { startCampaign(); return; }
  if (G.screen !== 'battle' || G.phase !== 'player' || G.busy) return;
  if (k === 'tab') {
    e.preventDefault();
    const ready = living('hero').filter((u) => !u.acted);
    if (!ready.length) return;
    const idx = G.selected ? ready.indexOf(G.selected) : -1;
    selectUnit(ready[(idx + 1) % ready.length]);
  } else if (k === 'enter') {
    endPlayerTurn();
  } else if (k === 'escape') {
    if (G.selected && G.mode === 'move') deselect();
    G.help = false;
  } else if (k === 'w' && G.selected && G.mode === 'act') {
    const u = G.selected; deselect(); finishActivation(u, `${u.name} holds position.`);
  } else if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'w', 'a', 's', 'd'].includes(k) && !(k === 'w' && G.selected)) {
    e.preventDefault();
    const d = { arrowup: [0, -1], w: [0, -1], arrowdown: [0, 1], s: [0, 1], arrowleft: [-1, 0], a: [-1, 0], arrowright: [1, 0], d: [1, 0] }[k];
    G.cursor = { x: clamp(G.cursor.x + d[0], 0, COLS - 1), y: clamp(G.cursor.y + d[1], 0, ROWS - 1) };
    G.hover = G.cursor;
  } else if (k === ' ') {
    e.preventDefault();
    clickTile(G.cursor);
  }
});

// --- Rendering ------------------------------------------------------------------
function rr(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function text(str, x, y, size, color, align = 'left', font = 'Georgia, serif', weight = '') {
  ctx.font = `${weight} ${size}px ${font}`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(str, x, y);
}
const SANS = 'system-ui, -apple-system, "Segoe UI", sans-serif';
// Stable per-tile jitter so terrain art never shimmers between frames.
function tileHash(x, y, n) {
  let h = (x * 374761393 + y * 668265263 + n * 2246822519) >>> 0;
  h = (h ^ (h >> 13)) >>> 0;
  return ((h * 1274126177) >>> 0) / 4294967296;
}

const TILE_FILL = { '.': ['#7d9b57', '#749150'], 'F': ['#4d7038', '#456636'], 'H': ['#a98d5a', '#9d8252'],
  '+': ['#8d8578', '#837b6d'], '~': ['#3d6f9e', '#37678f'], '#': ['#5d564c', '#544e44'] };

function drawTerrain(x, y) {
  const ch = terrainChar(x, y);
  const px = BX + x * TILE, py = BY + y * TILE;
  ctx.fillStyle = TILE_FILL[ch][(x + y) % 2];
  ctx.fillRect(px, py, TILE, TILE);
  if (ch === '.') {
    ctx.strokeStyle = 'rgba(46,74,32,.5)';
    ctx.lineWidth = 1.6;
    for (let i = 0; i < 3; i++) {
      const gx = px + 10 + tileHash(x, y, i) * 52, gy = py + 14 + tileHash(x, y, i + 9) * 46;
      ctx.beginPath(); ctx.moveTo(gx, gy); ctx.lineTo(gx - 2.5, gy - 6);
      ctx.moveTo(gx + 3, gy); ctx.lineTo(gx + 5, gy - 7); ctx.stroke();
    }
  } else if (ch === 'F') {
    for (let i = 0; i < 3; i++) {
      const tx = px + 16 + tileHash(x, y, i) * 40, ty = py + 20 + tileHash(x, y, i + 4) * 34;
      ctx.fillStyle = '#5a4126';
      ctx.fillRect(tx - 2, ty + 6, 4, 8);
      ctx.fillStyle = i % 2 ? '#2f5527' : '#38632e';
      ctx.beginPath();
      ctx.moveTo(tx, ty - 16); ctx.lineTo(tx - 11, ty + 8); ctx.lineTo(tx + 11, ty + 8);
      ctx.closePath(); ctx.fill();
      ctx.beginPath();
      ctx.moveTo(tx, ty - 22); ctx.lineTo(tx - 8, ty - 2); ctx.lineTo(tx + 8, ty - 2);
      ctx.closePath(); ctx.fill();
    }
  } else if (ch === 'H') {
    ctx.strokeStyle = 'rgba(90,66,34,.75)';
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    for (const [ox, oy, s] of [[22, 34, 13], [48, 48, 10]]) {
      ctx.beginPath();
      ctx.moveTo(px + ox - s, py + oy);
      ctx.lineTo(px + ox, py + oy - s * 0.85);
      ctx.lineTo(px + ox + s, py + oy);
      ctx.stroke();
    }
  } else if (ch === '~') {
    ctx.strokeStyle = 'rgba(190,225,250,.65)';
    ctx.lineWidth = 2.4;
    ctx.lineCap = 'round';
    for (let i = 0; i < 3; i++) {
      const wy = py + 16 + i * 20 + tileHash(x, y, i) * 6;
      const wx = px + 8 + tileHash(x, y, i + 3) * 18;
      ctx.beginPath();
      ctx.moveTo(wx, wy);
      ctx.quadraticCurveTo(wx + 9, wy - 5, wx + 18, wy);
      ctx.quadraticCurveTo(wx + 27, wy + 5, wx + 36, wy);
      ctx.stroke();
    }
  } else if (ch === '#') {
    ctx.fillStyle = '#6b6357';
    ctx.fillRect(px + 3, py + 8, TILE - 6, TILE - 14);
    ctx.fillStyle = '#7b7263';
    ctx.fillRect(px + 3, py + 8, TILE - 6, 9);
    ctx.strokeStyle = 'rgba(30,26,20,.55)';
    ctx.lineWidth = 1.6;
    for (const ly of [30, 46]) { ctx.beginPath(); ctx.moveTo(px + 3, py + ly); ctx.lineTo(px + TILE - 3, py + ly); ctx.stroke(); }
    for (const [lx, ly] of [[24, 8], [48, 30], [24, 46]]) {
      ctx.beginPath(); ctx.moveTo(px + lx, py + ly); ctx.lineTo(px + lx, py + ly + 16); ctx.stroke();
    }
  } else if (ch === '+') {
    ctx.fillStyle = '#9a917f';
    ctx.fillRect(px + 12, py + 18, TILE - 24, TILE - 26);
    ctx.fillStyle = '#7d7462';
    for (let i = 0; i < 4; i++) ctx.fillRect(px + 12 + i * 13, py + 10, 8, 10);
    ctx.fillStyle = '#4a4234';
    rr(px + 30, py + 38, 12, 22, 5); ctx.fill();
    ctx.fillStyle = '#c9403d';
    ctx.beginPath();
    ctx.moveTo(px + 36, py + 6); ctx.lineTo(px + 52, py + 11); ctx.lineTo(px + 36, py + 16);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = '#4a4234'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(px + 36, py + 4); ctx.lineTo(px + 36, py + 20); ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(24,32,18,.35)';
  ctx.lineWidth = 1;
  ctx.strokeRect(px + 0.5, py + 0.5, TILE - 1, TILE - 1);
}

function drawHighlights(now) {
  const pulse = 0.5 + 0.5 * Math.sin(now / 240);
  if (G.selected && G.mode === 'move') {
    for (const node of G.reachable.values()) {
      if (node.x === G.selected.x && node.y === G.selected.y) continue;
      const px = BX + node.x * TILE, py = BY + node.y * TILE;
      ctx.fillStyle = 'rgba(84,160,255,.34)';
      ctx.fillRect(px + 2, py + 2, TILE - 4, TILE - 4);
      ctx.strokeStyle = 'rgba(170,214,255,.8)';
      ctx.lineWidth = 1.6;
      ctx.strokeRect(px + 2.5, py + 2.5, TILE - 5, TILE - 5);
    }
    // Path preview to the hovered destination.
    if (G.hover && G.reachable.has(key(G.hover.x, G.hover.y))) {
      const path = pathTo(G.reachable, G.hover.x, G.hover.y);
      ctx.fillStyle = 'rgba(255,255,255,.92)';
      for (const step of path.slice(1)) {
        const p = tileCenter(step.x, step.y);
        ctx.beginPath(); ctx.arc(p.x, p.y, 4.5, 0, Math.PI * 2); ctx.fill();
      }
    }
  }
  for (const target of G.targets) {
    const px = BX + target.x * TILE, py = BY + target.y * TILE;
    ctx.fillStyle = `rgba(230,60,50,${0.20 + pulse * 0.14})`;
    ctx.fillRect(px + 2, py + 2, TILE - 4, TILE - 4);
    ctx.strokeStyle = '#ff5a4d';
    ctx.lineWidth = 2.6;
    const c = 13, o = 4;
    for (const [cx, cy, sx, sy] of [[px + o, py + o, 1, 1], [px + TILE - o, py + o, -1, 1],
      [px + o, py + TILE - o, 1, -1], [px + TILE - o, py + TILE - o, -1, -1]]) {
      ctx.beginPath();
      ctx.moveTo(cx + sx * c, cy); ctx.lineTo(cx, cy); ctx.lineTo(cx, cy + sy * c);
      ctx.stroke();
    }
  }
  for (const ally of G.healTargets) {
    const p = tileCenter(ally.x, ally.y);
    ctx.strokeStyle = '#8fe388';
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(p.x, p.y, 27 + pulse * 3, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = '#8fe388';
    ctx.fillRect(p.x - 3, p.y - 40, 6, 14);
    ctx.fillRect(p.x - 7, p.y - 36, 14, 6);
  }
  // Mouse / keyboard cursor.
  const cur = G.hover || G.cursor;
  if (cur && G.screen === 'battle') {
    ctx.strokeStyle = 'rgba(255,240,200,.95)';
    ctx.lineWidth = 2.4;
    ctx.strokeRect(BX + cur.x * TILE + 1.5, BY + cur.y * TILE + 1.5, TILE - 3, TILE - 3);
  }
}

function drawUnit(unit, now) {
  const c = CLASSES[unit.cls];
  const bob = unit.dead ? 0 : Math.sin(now / 620 + unit.bobSeed) * 1.6;
  const cx = unit.px + unit.lungeX;
  const cy = unit.py + unit.lungeY + bob;
  const R = c.boss ? 27 : 23;
  // Ground shadow + side ring.
  ctx.fillStyle = 'rgba(0,0,0,.30)';
  ctx.beginPath(); ctx.ellipse(unit.px, unit.py + 24, 21, 6.5, 0, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = unit.side === 'hero' ? '#e8c584' : '#e2604f';
  ctx.lineWidth = 3;
  ctx.beginPath(); ctx.ellipse(unit.px, unit.py + 23, 22, 7.5, 0, 0, Math.PI * 2); ctx.stroke();
  if (G.selected === unit) {
    ctx.strokeStyle = `rgba(255,255,255,${0.65 + 0.35 * Math.sin(now / 180)})`;
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(cx, cy, R + 7, 0, Math.PI * 2); ctx.stroke();
  }
  ctx.save();
  if (unit.acted && unit.side === 'hero' && G.phase === 'player') ctx.globalAlpha = 0.55;
  // Token body.
  const grad = ctx.createRadialGradient(cx - 8, cy - 12, 4, cx, cy, R + 4);
  grad.addColorStop(0, c.trim);
  grad.addColorStop(0.35, c.robe);
  grad.addColorStop(1, c.robe);
  ctx.fillStyle = grad;
  ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = 'rgba(20,14,8,.65)';
  ctx.lineWidth = 2;
  ctx.stroke();
  // Robe / armour wedge.
  ctx.fillStyle = 'rgba(0,0,0,.22)';
  ctx.beginPath();
  ctx.moveTo(cx - 13, cy + R - 3);
  ctx.quadraticCurveTo(cx, cy + 2, cx + 13, cy + R - 3);
  ctx.quadraticCurveTo(cx, cy + R + 3, cx - 13, cy + R - 3);
  ctx.fill();
  // Head.
  ctx.fillStyle = '#eec39a';
  ctx.beginPath(); ctx.arc(cx, cy - 9, 8.5, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = 'rgba(20,14,8,.4)'; ctx.lineWidth = 1.2; ctx.stroke();
  drawGear(unit, cx, cy, R);
  // Hit flash.
  if (now - unit.flash < 180) {
    ctx.fillStyle = `rgba(255,255,255,${0.55 * (1 - (now - unit.flash) / 180)})`;
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
  // Class glyph badge.
  ctx.fillStyle = '#221a12';
  ctx.beginPath(); ctx.arc(cx + R - 4, cy + R - 6, 9.5, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = c.trim; ctx.lineWidth = 1.6; ctx.stroke();
  text(c.glyph, cx + R - 4, cy + R - 5.5, 11, '#fff6e0', 'center', SANS, 'bold');
  if (unit.acted && unit.side === 'hero' && G.phase === 'player' && !unit.dead) {
    text('✓', cx - R + 3, cy - R + 4, 15, '#d8f3c8', 'center', SANS, 'bold');
  }
  // HP bar.
  const bw = 46, bx = unit.px - bw / 2, by = unit.py + 31;
  ctx.fillStyle = 'rgba(16,12,8,.78)';
  rr(bx - 1.5, by - 1.5, bw + 3, 9, 4); ctx.fill();
  const frac = clamp(unit.hp / unit.maxhp, 0, 1);
  ctx.fillStyle = frac > 0.5 ? '#7fc95e' : frac > 0.25 ? '#e8b84b' : '#e2604f';
  if (frac > 0) { rr(bx, by, bw * frac, 6, 3); ctx.fill(); }
  text(`${unit.hp}`, unit.px, by - 9, 10.5, 'rgba(255,248,230,.95)', 'center', SANS, 'bold');
}

function drawGear(unit, cx, cy, R) {
  const c = CLASSES[unit.cls];
  ctx.lineCap = 'round';
  const steel = '#dfe6ee', wood = '#7a5636';
  switch (unit.cls) {
    case 'knight': // helm plume, shield, sword
      ctx.strokeStyle = '#c9403d'; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.arc(cx, cy - 12, 8, Math.PI * 1.05, Math.PI * 1.95); ctx.stroke();
      ctx.fillStyle = '#2c4f7d';
      rr(cx - 17, cy - 2, 13, 17, 4); ctx.fill();
      ctx.strokeStyle = c.trim; ctx.lineWidth = 1.6; ctx.stroke();
      ctx.strokeStyle = steel; ctx.lineWidth = 3.4;
      ctx.beginPath(); ctx.moveTo(cx + 12, cy + 8); ctx.lineTo(cx + 21, cy - 12); ctx.stroke();
      break;
    case 'lancer': // long spear + pennant
      ctx.strokeStyle = wood; ctx.lineWidth = 3.4;
      ctx.beginPath(); ctx.moveTo(cx - 14, cy + 14); ctx.lineTo(cx + 16, cy - 20); ctx.stroke();
      ctx.fillStyle = steel;
      ctx.beginPath(); ctx.moveTo(cx + 16, cy - 20); ctx.lineTo(cx + 11, cy - 13); ctx.lineTo(cx + 19, cy - 12); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#2e8f86';
      ctx.beginPath(); ctx.moveTo(cx + 12, cy - 15); ctx.lineTo(cx + 23, cy - 11); ctx.lineTo(cx + 12, cy - 7); ctx.closePath(); ctx.fill();
      break;
    case 'archer': // bow + quiver
      ctx.strokeStyle = wood; ctx.lineWidth = 3.2;
      ctx.beginPath(); ctx.arc(cx + 13, cy, 14, -Math.PI * 0.42, Math.PI * 0.42); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,.8)'; ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(cx + 13 + 14 * Math.cos(-Math.PI * 0.42), cy + 14 * Math.sin(-Math.PI * 0.42));
      ctx.lineTo(cx + 13 + 14 * Math.cos(Math.PI * 0.42), cy + 14 * Math.sin(Math.PI * 0.42));
      ctx.stroke();
      ctx.strokeStyle = '#4c9450'; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.arc(cx, cy - 12, 8.5, Math.PI * 1.1, Math.PI * 1.9); ctx.stroke();
      break;
    case 'mage': case 'hexer': // pointed hat / hood + staff orb
      ctx.fillStyle = c.robe;
      ctx.beginPath();
      ctx.moveTo(cx - 11, cy - 13); ctx.lineTo(cx + 3, cy - 30); ctx.lineTo(cx + 11, cy - 13);
      ctx.closePath(); ctx.fill();
      ctx.strokeStyle = wood; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(cx + 15, cy + 14); ctx.lineTo(cx + 17, cy - 14); ctx.stroke();
      ctx.fillStyle = unit.cls === 'mage' ? '#b78fe8' : '#e2604f';
      ctx.beginPath(); ctx.arc(cx + 17, cy - 17, 5.5, 0, Math.PI * 2); ctx.fill();
      break;
    case 'cleric': // halo + mace
      ctx.strokeStyle = '#ffe9a8'; ctx.lineWidth = 2.6;
      ctx.beginPath(); ctx.ellipse(cx, cy - 21, 8, 3, 0, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = wood; ctx.lineWidth = 3.2;
      ctx.beginPath(); ctx.moveTo(cx + 12, cy + 10); ctx.lineTo(cx + 18, cy - 6); ctx.stroke();
      ctx.fillStyle = '#e8c584';
      ctx.beginPath(); ctx.arc(cx + 18.5, cy - 9, 5, 0, Math.PI * 2); ctx.fill();
      break;
    case 'raider': // axe
      ctx.strokeStyle = wood; ctx.lineWidth = 3.4;
      ctx.beginPath(); ctx.moveTo(cx + 10, cy + 12); ctx.lineTo(cx + 18, cy - 10); ctx.stroke();
      ctx.fillStyle = steel;
      ctx.beginPath();
      ctx.moveTo(cx + 18, cy - 14); ctx.quadraticCurveTo(cx + 28, cy - 8, cx + 19, cy + 1);
      ctx.closePath(); ctx.fill();
      break;
    case 'crossbow':
      ctx.strokeStyle = wood; ctx.lineWidth = 3.4;
      ctx.beginPath(); ctx.moveTo(cx + 4, cy + 4); ctx.lineTo(cx + 20, cy - 4); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(cx + 14, cy - 13); ctx.lineTo(cx + 22, cy + 3); ctx.stroke();
      break;
    case 'brute': // pauldrons + club
      ctx.fillStyle = '#54402c';
      ctx.beginPath(); ctx.arc(cx - 15, cy - 4, 8, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(cx + 15, cy - 4, 8, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = wood; ctx.lineWidth = 5;
      ctx.beginPath(); ctx.moveTo(cx + 14, cy + 12); ctx.lineTo(cx + 22, cy - 12); ctx.stroke();
      break;
    case 'warlord': // crown + greatsword
      ctx.fillStyle = '#e8c584';
      ctx.beginPath();
      ctx.moveTo(cx - 10, cy - 16);
      for (let i = 0; i < 4; i++) { ctx.lineTo(cx - 10 + i * 6.6, cy - 25); ctx.lineTo(cx - 6.6 + i * 6.6, cy - 16); }
      ctx.closePath(); ctx.fill();
      ctx.strokeStyle = steel; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.moveTo(cx + 14, cy + 12); ctx.lineTo(cx + 24, cy - 16); ctx.stroke();
      ctx.strokeStyle = '#e8c584'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(cx + 11, cy + 4); ctx.lineTo(cx + 19, cy + 9); ctx.stroke();
      break;
  }
}

function drawButton(id, x, y, w, h, label, enabled = true, primary = false) {
  G.buttons.push({ id, x, y, w, h, enabled });
  ctx.fillStyle = !enabled ? 'rgba(90,78,60,.45)' : primary ? '#a8433a' : 'rgba(62,48,34,.92)';
  rr(x, y, w, h, 9); ctx.fill();
  ctx.strokeStyle = enabled ? 'rgba(232,197,132,.75)' : 'rgba(160,145,120,.4)';
  ctx.lineWidth = 1.6; ctx.stroke();
  text(label, x + w / 2, y + h / 2 + 1, 16, enabled ? '#fff3da' : 'rgba(230,218,196,.5)', 'center', SANS, 'bold');
}

function hpBar(x, y, w, unit, h = 10) {
  ctx.fillStyle = 'rgba(0,0,0,.55)';
  rr(x, y, w, h, h / 2); ctx.fill();
  const frac = clamp(unit.hp / unit.maxhp, 0, 1);
  ctx.fillStyle = frac > 0.5 ? '#7fc95e' : frac > 0.25 ? '#e8b84b' : '#e2604f';
  if (frac > 0) { rr(x + 1.5, y + 1.5, (w - 3) * frac, h - 3, (h - 3) / 2); ctx.fill(); }
}

function inspectedUnit() {
  if (G.hover) { const u = unitAt(G.hover.x, G.hover.y); if (u) return u; }
  if (G.selected) return G.selected;
  return unitAt(G.cursor.x, G.cursor.y);
}

function drawPanel(now) {
  const x = PANEL_X, w = W - PANEL_X - 24;
  ctx.fillStyle = 'rgba(34,26,19,.94)';
  rr(x, BY, w, ROWS * TILE, 14); ctx.fill();
  ctx.strokeStyle = 'rgba(232,197,132,.4)'; ctx.lineWidth = 1.6; ctx.stroke();
  let y = BY + 26;
  const map = MAPS[G.mapIndex];
  text(map.title, x + 18, y, 21, '#f2ddae', 'left', 'Georgia, serif', 'bold');
  y += 26;
  text(`Round ${G.round} · ${G.phase === 'player' ? 'Your turn' : 'Enemy turn'} · Foes left ${living('foe').length}`,
    x + 18, y, 14.5, '#cbb894', 'left', SANS);
  y += 18;
  ctx.strokeStyle = 'rgba(232,197,132,.3)';
  ctx.beginPath(); ctx.moveTo(x + 18, y); ctx.lineTo(x + w - 18, y); ctx.stroke();
  y += 16;

  // Inspect card.
  const u = inspectedUnit();
  if (u) {
    const c = CLASSES[u.cls];
    ctx.fillStyle = c.robe;
    ctx.beginPath(); ctx.arc(x + 38, y + 20, 19, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = u.side === 'hero' ? '#e8c584' : '#e2604f'; ctx.lineWidth = 2.4; ctx.stroke();
    text(c.glyph, x + 38, y + 21, 17, '#fff6e0', 'center', SANS, 'bold');
    text(u.name, x + 66, y + 10, 18, '#fff3da', 'left', 'Georgia, serif', 'bold');
    text(`${c.name} · ${u.side === 'hero' ? 'Your banner' : 'Ashen foe'}${u.acted && u.side === 'hero' ? ' · acted' : ''}`,
      x + 66, y + 31, 13, '#c9b894', 'left', SANS);
    y += 52;
    hpBar(x + 18, y, w - 116, u, 12);
    text(`${u.hp} / ${u.maxhp} HP`, x + w - 18, y + 6, 13.5, '#e8dcc0', 'right', SANS, 'bold');
    y += 26;
    const range = attackRange(u);
    const rangeText = range.minR === range.maxR ? `${range.maxR}` : `${range.minR}–${range.maxR}`;
    const ground = terrainAt(u.x, u.y);
    text(`ATK ${c.atk}   DEF ${c.def}   MOV ${c.move}   RNG ${rangeText}`, x + 18, y, 14.5, '#e8dcc0', 'left', SANS, 'bold');
    y += 21;
    const perks = [];
    if (c.charge) perks.push(`Charge +${c.charge} after moving 3+`);
    if (c.splash) perks.push(`Splash ${c.splash} to neighbours`);
    if (c.heal) perks.push(`Mend ${c.heal} HP, range ${c.healRange}`);
    if (c.boss) perks.push('The Ash Warlord himself');
    text(`Ground: ${ground.name}${ground.def ? ` (+${ground.def} DEF)` : ''}${ground.heal ? `, heals ${ground.heal}` : ''}`,
      x + 18, y, 13, '#b8a888', 'left', SANS);
    y += 19;
    if (perks.length) { text(perks.join(' · '), x + 18, y, 13, '#b8a888', 'left', SANS); y += 19; }
  } else if (G.hover) {
    const ground = terrainAt(G.hover.x, G.hover.y);
    text(ground.name, x + 18, y + 10, 18, '#fff3da', 'left', 'Georgia, serif', 'bold');
    const bits = [];
    bits.push(isFinite(ground.cost) ? `Move cost ${ground.cost}` : 'Impassable');
    if (ground.def) bits.push(`+${ground.def} DEF`);
    if (ground.evade) bits.push(`attackers −${ground.evade}% hit`);
    if (ground.heal) bits.push(`heals ${ground.heal} per round`);
    if (terrainChar(G.hover.x, G.hover.y) === 'H') bits.push('+1 range for bows & spells');
    text(bits.join(' · '), x + 18, y + 34, 13, '#c9b894', 'left', SANS);
    y += 74;
  }
  y += 6;

  // Damage preview when hovering a strikeable foe (or a mendable ally).
  const hovered = G.hover ? unitAt(G.hover.x, G.hover.y) : null;
  if (G.selected && hovered && G.targets.includes(hovered)) {
    const p = strikePreview(G.selected, hovered);
    ctx.fillStyle = 'rgba(140,44,36,.5)';
    rr(x + 14, y, w - 28, 58, 10); ctx.fill();
    ctx.strokeStyle = 'rgba(255,120,100,.7)'; ctx.lineWidth = 1.4; ctx.stroke();
    text(`${G.selected.name} → ${hovered.name}`, x + 26, y + 17, 14.5, '#ffd9d2', 'left', SANS, 'bold');
    let line = `${p.dmg} dmg · ${p.hit}% hit${p.lethal ? ' · LETHAL' : ''}`;
    if (!p.lethal && canStrike(hovered, G.selected)) {
      const back = strikePreview(hovered, G.selected, 0);
      line += ` · counter ${back.dmg} (${back.hit}%)`;
    }
    text(line, x + 26, y + 39, 14, '#fff3da', 'left', SANS);
    y += 68;
  } else if (G.selected && hovered && G.healTargets.includes(hovered)) {
    const amount = Math.min(CLASSES[G.selected.cls].heal, hovered.maxhp - hovered.hp);
    ctx.fillStyle = 'rgba(46,110,52,.5)';
    rr(x + 14, y, w - 28, 44, 10); ctx.fill();
    text(`Mend ${hovered.name} for +${amount} HP`, x + 26, y + 22, 14.5, '#d8f3c8', 'left', SANS, 'bold');
    y += 54;
  } else if (G.selected) {
    text(G.mode === 'move' ? 'Blue tiles: move · red foe: strike now' : 'Strike a red foe, mend, or Wait (W)',
      x + 18, y + 12, 13.5, '#a8c8f0', 'left', SANS, 'bold');
    y += 34;
  }

  // Turn-order roster.
  text('TURN ORDER', x + 18, y + 8, 12, '#9a8a6c', 'left', SANS, 'bold');
  y += 22;
  const roster = [...living('hero'), ...living('foe')];
  const rowH = roster.length > 10 ? 18 : roster.length > 9 ? 20 : 23;
  for (const unit of roster) {
    const c = CLASSES[unit.cls];
    const done = unit.side === 'hero' && unit.acted && G.phase === 'player';
    ctx.globalAlpha = done ? 0.45 : 1;
    ctx.fillStyle = c.robe;
    ctx.beginPath(); ctx.arc(x + 28, y + 9, 8, 0, Math.PI * 2); ctx.fill();
    text(c.glyph, x + 28, y + 9.5, 9.5, '#fff6e0', 'center', SANS, 'bold');
    text(unit.name, x + 44, y + 9, 13, unit.side === 'hero' ? '#f0e4c8' : '#e8b8ae', 'left', SANS);
    hpBar(x + w - 118, y + 4, 62, unit, 9);
    text(`${unit.hp}`, x + w - 18, y + 9, 12.5, '#c9b894', 'right', SANS, 'bold');
    if (G.selected === unit) {
      ctx.strokeStyle = 'rgba(255,255,255,.75)'; ctx.lineWidth = 1.4;
      rr(x + 14, y - 3, w - 28, 24, 7); ctx.stroke();
    }
    ctx.globalAlpha = 1;
    y += rowH;
  }
  y += 8;
  // Battle log, drawn only when the roster leaves it room above the buttons.
  const logLines = G.log.slice(0, 3);
  if (y + 24 + logLines.length * 18 < BY + ROWS * TILE - 108) {
    ctx.strokeStyle = 'rgba(232,197,132,.3)';
    ctx.beginPath(); ctx.moveTo(x + 18, y); ctx.lineTo(x + w - 18, y); ctx.stroke();
    y += 15;
    for (const line of logLines) {
      text(line.length > 46 ? line.slice(0, 45) + '…' : line, x + 18, y, 12.5, '#a99a7e', 'left', SANS);
      y += 18;
    }
  }

  // Command buttons pinned to the panel foot.
  const by = BY + ROWS * TILE - 102;
  const canAct = G.screen === 'battle' && G.phase === 'player' && !G.busy;
  drawButton('wait', x + 16, by, (w - 44) / 2, 40, 'Wait (W)', canAct && !!G.selected && G.mode === 'act');
  drawButton('endturn', x + 28 + (w - 44) / 2, by, (w - 44) / 2, 40, 'End Turn ⏎', canAct, true);
  drawButton('help', x + 16, by + 48, (w - 56) / 3, 36, 'Help (H)');
  drawButton('mute', x + 28 + (w - 56) / 3, by + 48, (w - 56) / 3, 36, isMuted() ? 'Unmute' : 'Mute (M)');
  drawButton('restart', x + 40 + 2 * (w - 56) / 3, by + 48, (w - 56) / 3, 36, 'Restart (R)');
}

function drawTopBar() {
  ctx.fillStyle = 'rgba(26,20,14,.96)';
  ctx.fillRect(0, 0, W, 76);
  ctx.strokeStyle = 'rgba(232,197,132,.35)';
  ctx.beginPath(); ctx.moveTo(0, 76); ctx.lineTo(W, 76); ctx.stroke();
  // Little banner mark.
  ctx.fillStyle = '#a8433a';
  ctx.beginPath();
  ctx.moveTo(30, 16); ctx.lineTo(58, 23); ctx.lineTo(30, 32); ctx.lineTo(36, 24);
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = '#e8c584'; ctx.lineWidth = 2.4;
  ctx.beginPath(); ctx.moveTo(30, 12); ctx.lineTo(30, 62); ctx.stroke();
  text('BANNERFALL TACTICS', 72, 30, 25, '#f2ddae', 'left', 'Georgia, serif', 'bold');
  text('Five heroes · three maps · one ash warlord', 72, 56, 13.5, '#b8a888', 'left', SANS);
  const phaseText = G.screen !== 'battle' ? '' :
    G.phase === 'player' ? `YOUR TURN — ROUND ${G.round}` : `ENEMY TURN — ROUND ${G.round}`;
  if (phaseText) {
    ctx.fillStyle = G.phase === 'player' ? 'rgba(62,111,176,.85)' : 'rgba(168,67,58,.9)';
    rr(W - 330, 18, 300, 40, 20); ctx.fill();
    text(phaseText, W - 180, 39, 16, '#fff6e0', 'center', SANS, 'bold');
  }
  text('Tab cycle · Space confirm · Esc cancel', BX, H - 26, 13, 'rgba(220,204,170,.75)', 'left', SANS);
  text('Click a hero, a blue tile, then a red foe. Terrain is armour: forests, hills and forts blunt every blow.',
    BX + COLS * TILE, H - 26, 13, 'rgba(220,204,170,.75)', 'right', SANS);
}

function drawFloatsAndParticles(now) {
  G.particles = G.particles.filter((p) => now - p.born < p.life);
  for (const p of G.particles) {
    const t = (now - p.born) / 1000;
    ctx.globalAlpha = 1 - (now - p.born) / p.life;
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.arc(p.x + p.vx * t, p.y + p.vy * t + 190 * t * t, p.r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  G.floats = G.floats.filter((f) => now - f.born < f.life);
  for (const f of G.floats) {
    const t = (now - f.born) / f.life;
    ctx.globalAlpha = t < 0.7 ? 1 : 1 - (t - 0.7) / 0.3;
    ctx.font = `bold ${f.big ? 27 : 20}px ${SANS}`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(20,14,8,.85)';
    const fy = f.y - t * 46;
    ctx.strokeText(f.text, f.x, fy);
    ctx.fillStyle = f.color;
    ctx.fillText(f.text, f.x, fy);
  }
  ctx.globalAlpha = 1;
}

function drawBanner(now) {
  if (!G.banner || now > G.banner.until) return;
  const age = now - G.banner.born;
  const fade = clamp(age / 220, 0, 1) * clamp((G.banner.until - now) / 300, 0, 1);
  ctx.globalAlpha = fade;
  ctx.fillStyle = 'rgba(22,16,11,.82)';
  const bw = 640;
  rr(W / 2 - bw / 2, 300, bw, G.banner.sub ? 118 : 88, 16); ctx.fill();
  ctx.strokeStyle = 'rgba(232,197,132,.8)'; ctx.lineWidth = 2; ctx.stroke();
  text(G.banner.text, W / 2, G.banner.sub ? 338 : 344, 40, '#f2ddae', 'center', 'Georgia, serif', 'bold');
  if (G.banner.sub) text(G.banner.sub, W / 2, 382, 16.5, '#d8c8a4', 'center', SANS);
  ctx.globalAlpha = 1;
}

function overlayPanel(w, h) {
  ctx.fillStyle = 'rgba(14,10,7,.68)';
  ctx.fillRect(0, 0, W, H);
  const x = W / 2 - w / 2, y = H / 2 - h / 2;
  ctx.fillStyle = 'rgba(36,27,19,.97)';
  rr(x, y, w, h, 18); ctx.fill();
  ctx.strokeStyle = 'rgba(232,197,132,.65)'; ctx.lineWidth = 2; ctx.stroke();
  return { x, y };
}

function drawTitle(now) {
  const { x, y } = overlayPanel(760, 560);
  text('BANNERFALL', W / 2, y + 78, 64, '#f2ddae', 'center', 'Georgia, serif', 'bold');
  text('T A C T I C S', W / 2, y + 128, 30, '#e2604f', 'center', 'Georgia, serif', 'bold');
  text('The Ash Warlord has burned the vale. Five heroes remain under one banner.',
    W / 2, y + 168, 16.5, '#d8c8a4', 'center', SANS);
  text('Lead them over three maps — ford, chapel, throne — and break his host.',
    W / 2, y + 192, 16.5, '#d8c8a4', 'center', SANS);
  // Company cards.
  COMPANY.forEach((hero, i) => {
    const c = CLASSES[hero.cls];
    const cx = x + 52 + i * 136, cy = y + 226;
    ctx.fillStyle = 'rgba(255,243,218,.06)';
    rr(cx, cy, 122, 118, 12); ctx.fill();
    ctx.strokeStyle = 'rgba(232,197,132,.35)'; ctx.lineWidth = 1.3; ctx.stroke();
    ctx.fillStyle = c.robe;
    ctx.beginPath(); ctx.arc(cx + 61, cy + 36, 21, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#e8c584'; ctx.lineWidth = 2.2; ctx.stroke();
    text(c.glyph, cx + 61, cy + 37, 18, '#fff6e0', 'center', SANS, 'bold');
    text(hero.name.replace('Ser ', '').replace('Father ', ''), cx + 61, cy + 72, 14.5, '#fff3da', 'center', SANS, 'bold');
    text(c.name, cx + 61, cy + 91, 12.5, '#b8a888', 'center', SANS);
    text(`MOV ${c.move} · RNG ${c.minR === c.maxR ? c.maxR : c.minR + '–' + c.maxR}`, cx + 61, cy + 107, 11.5, '#9a8a6c', 'center', SANS);
  });
  const lines = [
    'Click a hero → blue tiles are its move → red foes can be struck (hover for the damage preview).',
    'Forests, hills and forts grant defence; hills stretch bows and spells; forts heal. Foes strike back!',
    'Tab cycles heroes · Enter ends turn · Esc cancels · W waits · M mutes · R restarts.',
  ];
  lines.forEach((line, i) => text(line, W / 2, y + 382 + i * 25, 14.5, '#c9b894', 'center', SANS));
  drawButton('start', W / 2 - 150, y + 468, 300, 56, '⚔  Raise the Banner', true, true);
}

function drawHelp() {
  const { x, y } = overlayPanel(680, 520);
  text('How to Play', W / 2, y + 52, 34, '#f2ddae', 'center', 'Georgia, serif', 'bold');
  const lines = [
    ['Goal', 'Defeat every foe on the map. Clear all three maps to win the campaign.'],
    ['Your turn', 'Each hero may move once and act once: strike, mend (cleric), or wait.'],
    ['Moving', 'Blue tiles are reachable. Forest and hills cost 2; rivers and walls block.'],
    ['Striking', 'Red-framed foes are in range. Hover one for damage, hit chance and counter.'],
    ['Terrain', 'Forest +2 DEF, hill +1 DEF and +1 bow/spell range, fort +2 DEF and heals 4.'],
    ['Classes', 'Lancer charges (+3 after moving 3+). Mage splashes neighbours. Cleric mends 9.'],
    ['Enemy', 'Foes hunt your weakest hero and favour cover. Guard Odile and Father Ansel!'],
    ['Keys', 'Tab cycle · Arrows/WASD cursor · Space confirm · Enter end turn · Esc cancel'],
    ['', 'W wait · H help · M mute · R restart. Right-click cancels a selection.'],
  ];
  lines.forEach(([head, body], i) => {
    text(head, x + 48, y + 104 + i * 40, 15, '#e8c584', 'left', SANS, 'bold');
    text(body, x + 150, y + 104 + i * 40, 14.5, '#e8dcc0', 'left', SANS);
  });
  drawButton('help', W / 2 - 110, y + 452, 220, 46, 'Back to Battle', true, true);
}

function drawEndScreen() {
  const victory = G.screen === 'victory';
  const clear = G.screen === 'mapclear';
  const { y } = overlayPanel(640, 430);
  text(clear ? 'Map Cleared!' : victory ? 'VICTORY' : 'DEFEAT', W / 2, y + 84, 56,
    victory || clear ? '#f2ddae' : '#e2604f', 'center', 'Georgia, serif', 'bold');
  const sub = clear ? `${MAPS[G.mapIndex].title} is yours. The company rests, mends its wounds, and marches on.`
    : victory ? 'Vesk the Ash Warlord has fallen. The vale breathes again under your banner.'
    : 'The last hero has fallen and the banner burns. The vale will remember the attempt.';
  text(sub, W / 2, y + 140, 15.5, '#d8c8a4', 'center', SANS);
  const rows = [
    ['Foes defeated', `${G.stats.kills}`],
    ['Heroes fallen', `${G.stats.losses}`],
    ['Rounds fought', `${G.stats.rounds + (clear || victory ? 0 : G.round)}`],
    ['Maps cleared', `${clear ? G.mapIndex + 1 : victory ? MAPS.length : G.mapIndex} / ${MAPS.length}`],
  ];
  rows.forEach(([label, value], i) => {
    text(label, W / 2 - 150, y + 196 + i * 36, 16, '#b8a888', 'left', SANS);
    text(value, W / 2 + 150, y + 196 + i * 36, 17, '#fff3da', 'right', SANS, 'bold');
  });
  if (clear) drawButton('next', W / 2 - 150, y + 348, 300, 54, `March On — ${MAPS[G.mapIndex + 1].title}`, true, true);
  else drawButton('again', W / 2 - 150, y + 348, 300, 54, 'Return to Title (Enter)', true, true);
}

let embers = [];
function drawEmbers(now) {
  if (embers.length < 46 && rand() < 0.5) {
    embers.push({ x: rand() * W, y: H + 8, v: 24 + rand() * 46, drift: rand() * Math.PI * 2, r: 1.4 + rand() * 2.6 });
  }
  embers = embers.filter((e) => e.y > -12);
  for (const e of embers) {
    e.y -= e.v / 60;
    e.x += Math.sin(now / 900 + e.drift) * 0.5;
    ctx.globalAlpha = 0.35 + 0.4 * Math.abs(Math.sin(now / 500 + e.drift));
    ctx.fillStyle = '#f2a541';
    ctx.beginPath(); ctx.arc(e.x, e.y, e.r, 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function draw(now) {
  G.buttons = [];
  ctx.fillStyle = '#241b12';
  ctx.fillRect(0, 0, W, H);
  // Board frame.
  ctx.fillStyle = 'rgba(0,0,0,.45)';
  rr(BX - 10, BY - 10, COLS * TILE + 20, ROWS * TILE + 20, 14); ctx.fill();
  for (let yy = 0; yy < ROWS; yy++) for (let xx = 0; xx < COLS; xx++) drawTerrain(xx, yy);
  drawHighlights(now);
  const sorted = [...G.units].filter((u) => !u.dead).sort((a, b) => a.py - b.py);
  for (const unit of sorted) drawUnit(unit, now);
  drawFloatsAndParticles(now);
  drawTopBar();
  drawPanel(now);
  if (G.screen === 'title') { drawEmbers(now); drawTitle(now); }
  else if (G.screen !== 'battle') drawEndScreen();
  if (G.help && G.screen === 'battle') drawHelp();
  drawBanner(now);
}

function fitCanvas() {
  const scale = Math.min(window.innerWidth / W, window.innerHeight / H);
  canvas.style.width = `${Math.floor(W * scale)}px`;
  canvas.style.height = `${Math.floor(H * scale)}px`;
}
window.addEventListener('resize', fitCanvas);
fitCanvas();

// --- Screenshot scenes ------------------------------------------------------------
// ?shot=title|battle|combat|victory stages an honest moment of play through the
// game's own state (used for the entry screenshots; harmless in normal play).
function stageShot(name) {
  if (name === 'title') { G.screen = 'title'; loadMap(0); return; }
  if (name === 'battle') {
    G.screen = 'battle';
    loadMap(1);
    G.round = 3;
    const byCls = (cls) => G.units.find((u) => u.cls === cls && u.side === 'hero');
    // A mid-battle moment: heroes advanced, some wounds taken, archer commanding.
    const spots = { knight: [4, 4], lancer: [5, 5], archer: [4, 3], mage: [3, 5], cleric: [3, 4] };
    for (const [cls, [x, y]] of Object.entries(spots)) {
      const u = byCls(cls); u.x = x; u.y = y;
      const p = tileCenter(x, y); u.px = p.x; u.py = p.y;
    }
    byCls('knight').hp = 19; byCls('lancer').hp = 14; byCls('mage').hp = 12;
    G.units.find((u) => u.cls === 'brute').hp = 22;
    byCls('lancer').acted = true;
    selectUnit(byCls('archer'));
    G.hover = { x: 6, y: 4 }; // the brute: damage preview shows
    G.cursor = G.hover;
    logLine('Tommas charges the chapel brute for 9.');
    logLine('Odile is scorched by hex-fire for 2.');
    return;
  }
  if (name === 'combat') {
    G.screen = 'battle';
    loadMap(0);
    G.round = 2;
    G.phase = 'enemy';
    const hero = (cls) => G.units.find((u) => u.cls === cls && u.side === 'hero');
    const foe = (cls, n = 0) => G.units.filter((u) => u.cls === cls && u.side === 'foe')[n];
    const spots = [[hero('knight'), 6, 4], [hero('lancer'), 5, 2], [hero('archer'), 4, 3],
      [hero('mage'), 4, 6], [hero('cleric'), 5, 5], [foe('raider'), 7, 4], [foe('brute'), 8, 5]];
    for (const [u, x, y] of spots) { u.x = x; u.y = y; const p = tileCenter(x, y); u.px = p.x; u.py = p.y; }
    hero('knight').hp = 17; foe('raider').hp = 11;
    foe('raider').flash = performance.now();
    foe('raider').lungeX = -14;
    addFloat(7, 4, '-9', '#ffd166', true);
    addFloat(6, 4, '-6', '#ff8a7a');
    for (const f of G.floats) f.life = 60000;
    burst(7, 4, '#f2c14e', 18);
    burst(6, 4, '#e2604f', 12);
    for (const p of G.particles) p.life = 60000;
    G.hover = { x: 7, y: 4 };
    G.cursor = G.hover;
    logLine('Ser Branna hits Raider for 9.');
    logLine('Raider counters for 6.');
    return;
  }
  if (name === 'victory') {
    G.screen = 'victory';
    loadMap(2);
    G.screen = 'victory';
    G.stats = { kills: 18, losses: 2, rounds: 21 };
    for (const foe of living('foe')) foe.dead = true;
    return;
  }
  G.screen = 'title';
  loadMap(0);
}

stageShot(params.get('shot') || 'title');
function frame(now) {
  G.time = now;
  draw(now);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
