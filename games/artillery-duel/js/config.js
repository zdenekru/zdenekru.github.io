// Artillery Duel - shared constants and data tables.

export const VERSION = '0.1.0';

// Logical screen / world size in pixels. The canvas is scaled up with CSS.
export const W = 640;
export const H = 360;

export const DT = 1 / 60;            // fixed simulation step (seconds)
export const GRAVITY = 220;          // px / s^2
export const MAX_SPEED = 440;        // muzzle speed at 100% power, px / s
export const MAX_TURNS_PER_ROUND = 150;
export const SETTLE_STEPS = 3;       // dirt falling speed (px per tick)

export const PLAYER_COLORS = [
  { id: 'red', name: 'Red', hex: '#e8483f' },
  { id: 'blue', name: 'Blue', hex: '#3f7fe8' },
  { id: 'green', name: 'Green', hex: '#45c24a' },
  { id: 'yellow', name: 'Yellow', hex: '#f0d030' },
  { id: 'purple', name: 'Purple', hex: '#a35ee8' },
  { id: 'orange', name: 'Orange', hex: '#f08a24' },
  { id: 'cyan', name: 'Cyan', hex: '#35d0d8' },
  { id: 'pink', name: 'Pink', hex: '#f070b8' },
];

// Sprite legend: a = light, b = base (player colour), c = dark,
// k = outline, t = track grey, s = stone grey, '.' = transparent.
export const UNIT_TYPES = {
  rover: {
    id: 'rover', name: 'Rover', hp: 100, armor: 1, mobile: true, fuel: 80,
    w: 11, h: 6, pivotY: 5, barrel: 7,
    sprite: [
      '....aab....',
      '...abbbc...',
      '.aabbbbbbc.',
      'abbbbbbbbbc',
      'ktktktktktk',
      '.kkkkkkkkk.',
    ],
  },
  fort: {
    id: 'fort', name: 'Fort', hp: 120, armor: 0.85, mobile: false, fuel: 0,
    w: 13, h: 7, pivotY: 6, barrel: 8,
    sprite: [
      '.....abc.....',
      '....abbbc....',
      '...abbbbbc...',
      '.aaaaaaaaaac.',
      'abbbbbbbbbbbc',
      'sskssksskssks',
      'kkkkkkkkkkkkk',
    ],
  },
};

// behavior: shell | splitter | bounce | roll | drill | lava | dirt
export const WEAPONS = [
  { id: 'shell', name: 'Shell', stock: Infinity, behavior: 'shell', radius: 10, damage: 45, color: '#ffffff',
    desc: 'Standard round. Unlimited.' },
  { id: 'heavy', name: 'Heavy Shell', stock: 4, behavior: 'shell', radius: 17, damage: 65, color: '#ffd24a',
    desc: 'Bigger blast, more damage.' },
  { id: 'splitter', name: 'Splitter', stock: 3, behavior: 'splitter', radius: 9, damage: 26, count: 5, color: '#7fe0ff',
    desc: 'Splits into 5 bomblets at the top of its arc.' },
  { id: 'hopper', name: 'Hopper', stock: 3, behavior: 'bounce', radius: 12, damage: 48, bounces: 3, color: '#9cff6a',
    desc: 'Bounces up to 3 times before exploding.' },
  { id: 'roller', name: 'Roller', stock: 3, behavior: 'roll', radius: 14, damage: 52, color: '#d0d0d8',
    desc: 'Rolls along the ground until it hits something.' },
  { id: 'driller', name: 'Driller', stock: 3, behavior: 'drill', radius: 13, damage: 50, dig: 70, color: '#ff9a3c',
    desc: 'Tunnels through dirt, then explodes. Digs you out.' },
  { id: 'magma', name: 'Magma', stock: 2, behavior: 'lava', radius: 7, damage: 12, count: 40, color: '#ff5a1a',
    desc: 'Splashes burning magma that flows downhill.' },
  { id: 'mudball', name: 'Mud Ball', stock: 3, behavior: 'dirt', radius: 22, damage: 0, color: '#b07a40',
    desc: 'Adds a ball of dirt. Bury enemies or build cover.' },
  { id: 'megaton', name: 'Megaton', stock: 1, behavior: 'shell', radius: 46, damage: 110, color: '#ff4040',
    desc: 'Huge blast. One per round.' },
];

export const BOMBLET = { id: 'bomblet', name: 'Bomblet', behavior: 'shell', radius: 9, damage: 26, color: '#7fe0ff' };

export const WEAPON_BY_ID = Object.fromEntries([...WEAPONS, BOMBLET].map(w => [w.id, w]));

export const WIND_LEVELS = { none: 0, light: 20, normal: 40, strong: 70, wild: 70 };

export const TERRAIN_STYLES = ['hills', 'mountains', 'plains', 'canyon'];

// Terrain palette indices: 1-2 surface, 3-6 dirt bands, 7 scorch, 8-9 mud.
export const THEMES = {
  meadow: {
    name: 'Meadow', sky: ['#3a6ea5', '#6fa3d6', '#b9dcf2'], stars: 0, far: '#93b4cc', near: '#7397b0',
    surface: ['#62b545', '#469432'], dirt: ['#8d5c33', '#774d2a', '#603e22', '#4b301a'],
    scorch: '#2b1c12', mud: ['#6e4c2e', '#5a3d24'],
  },
  dusk: {
    name: 'Dusk', sky: ['#22143e', '#5e2a5e', '#c85a50', '#f2a463'], stars: 40, far: '#53284a', near: '#3d1d38',
    surface: ['#4f7d3b', '#3a612c'], dirt: ['#5c3f36', '#4c342d', '#3c2924', '#2e1f1b'],
    scorch: '#1a1010', mud: ['#5a4030', '#483226'],
  },
  desert: {
    name: 'Desert', sky: ['#e19a50', '#f0c47e', '#fbe6b4'], stars: 0, far: '#d09a62', near: '#b9824e',
    surface: ['#f2d488', '#ddb965'], dirt: ['#d4a658', '#c09149', '#a77b3c', '#8d6631'],
    scorch: '#4a3018', mud: ['#9a6e3e', '#835c32'],
  },
  arctic: {
    name: 'Arctic', sky: ['#1b3152', '#41739a', '#a9d6e0'], stars: 10, far: '#c8dce8', near: '#a6c2d3',
    surface: ['#f6fafc', '#d8e6ef'], dirt: ['#8ca5ba', '#748ea4', '#5e788e', '#486177'],
    scorch: '#2a3440', mud: ['#7d8f9e', '#68798a'],
  },
  lunar: {
    name: 'Lunar', sky: ['#03030a', '#0b0b1c', '#191932'], stars: 160, far: '#2a2a3c', near: '#1f1f2e',
    surface: ['#bdbdc6', '#9e9eaa'], dirt: ['#7c7c88', '#686871', '#55555d', '#42424a'],
    scorch: '#1c1c22', mud: ['#6c6c74', '#5a5a62'],
  },
  mars: {
    name: 'Mars', sky: ['#250b09', '#62261a', '#bf6a40'], stars: 30, far: '#7c3222', near: '#5f2519',
    surface: ['#d2733f', '#b95e31'], dirt: ['#9e4b29', '#863e23', '#6e331d', '#562817'],
    scorch: '#2a120a', mud: ['#7a3a20', '#66301a'],
  },
};

export const DEFAULT_SETTINGS = {
  players: [
    { name: 'Player 1', color: '#e8483f', control: 'human', level: 'normal', units: 3, mobile: 2 },
    { name: 'CPU Blue', color: '#3f7fe8', control: 'ai', level: 'normal', units: 3, mobile: 2 },
    { name: 'CPU Green', color: '#45c24a', control: 'off', level: 'normal', units: 3, mobile: 2 },
    { name: 'CPU Yellow', color: '#f0d030', control: 'off', level: 'normal', units: 3, mobile: 2 },
  ],
  rounds: 3,
  wind: 'normal',
  walls: 'open',
  terrain: 'random',
  theme: 'random',
  ammo: 'normal',
  turnTime: 0,
  seedText: '',
};
