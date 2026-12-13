// Bannerfall Tactics — static game data: terrain, unit classes and the three campaign maps.
// Everything here is original: names, numbers and maps were written for this entry.

export const COLS = 12;
export const ROWS = 9;

// cost: movement points to enter (Infinity = impassable). def: flat damage reduction.
// evade: hit-chance penalty for attackers shooting into this tile.
export const TERRAIN = {
  '.': { name: 'Plain',  cost: 1,        def: 0, evade: 0 },
  'F': { name: 'Forest', cost: 2,        def: 2, evade: 15 },
  'H': { name: 'Hill',   cost: 2,        def: 1, evade: 10 },
  '+': { name: 'Fort',   cost: 1,        def: 2, evade: 10, heal: 4 },
  '~': { name: 'River',  cost: Infinity, def: 0, evade: 0 },
  '#': { name: 'Wall',   cost: Infinity, def: 0, evade: 0 },
};

// minR/maxR: attack range in Manhattan tiles. glyph: drawn on the unit token.
// robe: token body colour, trim: accent colour. side is assigned per map spawn.
export const CLASSES = {
  knight:   { name: 'Knight',   hp: 26, atk: 9,  def: 4, move: 4, minR: 1, maxR: 1, glyph: 'K', robe: '#3e6fb0', trim: '#d9e6f5' },
  lancer:   { name: 'Lancer',   hp: 22, atk: 8,  def: 3, move: 6, minR: 1, maxR: 1, glyph: 'L', robe: '#2e8f86', trim: '#d8f3ee', charge: 3 },
  archer:   { name: 'Archer',   hp: 18, atk: 8,  def: 2, move: 4, minR: 2, maxR: 3, glyph: 'A', robe: '#4c9450', trim: '#e4f2d8' },
  mage:     { name: 'Mage',     hp: 17, atk: 10, def: 1, move: 4, minR: 1, maxR: 2, glyph: 'M', robe: '#7a4fa3', trim: '#ecdcff', splash: 3 },
  cleric:   { name: 'Cleric',   hp: 19, atk: 5,  def: 2, move: 4, minR: 1, maxR: 1, glyph: 'C', robe: '#c9a13b', trim: '#fff3cf', heal: 9, healRange: 2 },
  raider:   { name: 'Raider',   hp: 20, atk: 8,  def: 2, move: 5, minR: 1, maxR: 1, glyph: 'R', robe: '#a8433a', trim: '#f6d9d2' },
  crossbow: { name: 'Crossbow', hp: 17, atk: 7,  def: 2, move: 4, minR: 2, maxR: 3, glyph: 'X', robe: '#8a5a34', trim: '#f3e2cd' },
  hexer:    { name: 'Hexer',    hp: 16, atk: 9,  def: 1, move: 4, minR: 1, maxR: 2, glyph: 'H', robe: '#5d3a6e', trim: '#e6d4f5', splash: 2 },
  brute:    { name: 'Brute',    hp: 34, atk: 11, def: 3, move: 3, minR: 1, maxR: 1, glyph: 'B', robe: '#6e4a2f', trim: '#efd9c2' },
  warlord:  { name: 'Warlord',  hp: 44, atk: 12, def: 4, move: 4, minR: 1, maxR: 2, glyph: 'W', robe: '#7d1f24', trim: '#ffd9a8', boss: true },
};

// Your banner company: the same five heroes march through all three maps.
export const COMPANY = [
  { cls: 'knight', name: 'Ser Branna' },
  { cls: 'lancer', name: 'Tommas' },
  { cls: 'archer', name: 'Wren' },
  { cls: 'mage',   name: 'Odile' },
  { cls: 'cleric', name: 'Father Ansel' },
];

export const MAPS = [
  {
    title: 'I. Ember Ford',
    brief: 'Raiders hold the far bank. Cross the ford, take the fort, break them.',
    rows: [
      '..F....~..F.',
      '....F..~....',
      '.F.....~.F..',
      '....H..~..H.',
      '..F....+....',
      '....H..~..H.',
      '.F.....~.F..',
      '....F..~....',
      '..F....~..F.',
    ],
    heroes: [[2, 4], [2, 1], [1, 2], [1, 6], [1, 4]],
    foes: [
      { cls: 'raider',   name: 'Raider',   x: 9,  y: 4 },
      { cls: 'raider',   name: 'Raider',   x: 10, y: 2 },
      { cls: 'crossbow', name: 'Crossbow', x: 10, y: 6 },
      { cls: 'hexer',    name: 'Hexer',    x: 11, y: 4 },
      { cls: 'brute',    name: 'Brute',    x: 9,  y: 7 },
    ],
  },
  {
    title: 'II. The Sunken Chapel',
    brief: 'The chapel garrison rings its twin forts. Mind the walls — archers love the hills.',
    rows: [
      '..F..##..F..',
      '....#..#....',
      '.F..#++#..F.',
      '....#..#..H.',
      '.H......H...',
      '....#..#....',
      '.F..####..F.',
      '....F..F....',
      '..H......H..',
    ],
    heroes: [[1, 4], [2, 7], [1, 1], [1, 7], [2, 4]],
    foes: [
      { cls: 'raider',   name: 'Raider',   x: 9,  y: 4 },
      { cls: 'crossbow', name: 'Crossbow', x: 10, y: 3 },
      { cls: 'hexer',    name: 'Hexer',    x: 5,  y: 2 },
      { cls: 'brute',    name: 'Brute',    x: 6,  y: 4 },
      { cls: 'raider',   name: 'Raider',   x: 10, y: 7 },
      { cls: 'crossbow', name: 'Crossbow', x: 6,  y: 1 },
    ],
  },
  {
    title: 'III. The Ashen Throne',
    brief: 'Warlord Vesk sits the ash throne. End the banner war here.',
    rows: [
      'F...#....#..',
      '..F.#.++.#F.',
      '....#....#..',
      '.H...~....H.',
      '....~~~~....',
      '.H...~~...H.',
      '..F......F..',
      '....F..F....',
      '.F........F.',
    ],
    heroes: [[2, 8], [5, 8], [1, 7], [8, 8], [4, 8]],
    foes: [
      { cls: 'warlord',  name: 'Vesk, the Ash Warlord', x: 6, y: 1 },
      { cls: 'brute',    name: 'Brute',    x: 5,  y: 2 },
      { cls: 'hexer',    name: 'Hexer',    x: 7,  y: 2 },
      { cls: 'crossbow', name: 'Crossbow', x: 2,  y: 1 },
      { cls: 'crossbow', name: 'Crossbow', x: 10, y: 1 },
      { cls: 'raider',   name: 'Raider',   x: 3,  y: 6 },
      { cls: 'raider',   name: 'Raider',   x: 8,  y: 6 },
    ],
  },
];
