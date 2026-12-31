/**
 * Every physical sound in the game, built the way a sound designer layers a
 * recording: a crack, a body, the mechanics, then the place it echoes in.
 *
 * Each sound is worked out once into a few slightly different takes and played
 * back from memory, so no two shots or steps are quite the same and nothing is
 * a bare beep. `Cut` is one take on the bench; `RECIPES` says how each is made.
 */

const RATE = 44100;
const TAKES = 4;
const VOICES = 44;

const rnd = (a: number, b: number): number => a + (b - a) * Math.random();

interface Shape {
  attack?: number;
  /** Where the top end has fallen to by the time it fades. */
  to?: number;
}

class Cut {
  readonly data: Float32Array;
  constructor(seconds: number) {
    this.data = new Float32Array(Math.ceil(seconds * RATE));
  }

  /** Air, grit, cloth, water, fire: noise between two pitches, dying away. */
  hiss(at: number, dur: number, gain: number, lo: number, hi: number, { attack = 0.0008, to = hi }: Shape = {}): this {
    const d = this.data;
    const i0 = Math.max(0, Math.floor(at * RATE));
    const n = Math.min(d.length - i0, Math.floor(dur * 1.25 * RATE));
    const kl = 1 - Math.exp((-2 * Math.PI * lo) / RATE);
    const fade = Math.exp(-5 / (dur * RATE));
    const rise = Math.max(1, attack * RATE);
    let env = gain * 1.7;
    let a = 0;
    let b = 0;
    let l1 = 0;
    let l2 = 0;
    let k = 0;
    for (let i = 0; i < n; i++) {
      if (i % 64 === 0) k = 1 - Math.exp((-2 * Math.PI * hi * (to / hi) ** Math.min(1, i / (dur * RATE))) / RATE);
      a += k * (Math.random() * 2 - 1 - a);
      b += k * (a - b);
      l1 += kl * (b - l1);
      l2 += kl * (b - l1 - l2);
      env *= i > rise ? fade : 1;
      d[i0 + i] += (b - l1 - l2) * env * (i < rise ? i / rise : 1);
    }
    return this;
  }

  /** Weight: a pressure wave whose pitch drops as it spends itself. */
  thump(at: number, from: number, to: number, dur: number, gain: number): this {
    const d = this.data;
    const i0 = Math.floor(at * RATE);
    const n = Math.min(d.length - i0, Math.floor(dur * 1.3 * RATE));
    let phase = 0;
    for (let i = 0; i < n; i++) {
      const t = i / (dur * RATE);
      phase += (2 * Math.PI * (to + (from - to) * Math.exp(-t * 6))) / RATE;
      d[i0 + i] += Math.sin(phase) * gain * Math.exp(-4.6 * t) * Math.min(1, i / 60);
    }
    return this;
  }

  /** A thing struck: its own few pitches ringing, each for its own time. */
  ring(at: number, gain: number, modes: readonly (readonly [hz: number, seconds: number, level: number])[]): this {
    const d = this.data;
    const i0 = Math.floor(at * RATE);
    const tune = rnd(0.95, 1.05);
    for (const [hz, seconds, level] of modes) {
      const w = (2 * Math.PI * hz * tune * rnd(0.985, 1.015)) / RATE;
      const n = Math.min(d.length - i0, Math.floor(seconds * 1.4 * RATE));
      const fade = Math.exp(-5 / (seconds * RATE));
      let env = gain * level * rnd(0.7, 1.1);
      for (let i = 0; i < n; i++) {
        d[i0 + i] += Math.sin(w * i) * env * Math.min(1, i / 12);
        env *= fade;
      }
    }
    return this;
  }

  many(n: number, from: number, to: number, make: (at: number, k: number) => void): this {
    for (let i = 0; i < n; i++) make(rnd(from, to), i / n);
    return this;
  }

  /** Push it into the red, as a real microphone would be. */
  drive(k: number): this {
    const d = this.data;
    for (let i = 0; i < d.length; i++) d[i] = Math.tanh(d[i] * k);
    return this;
  }
}

const cut = (seconds: number): Cut => new Cut(seconds);

const STEEL = [[1870, 0.09, 1], [2930, 0.07, 0.7], [4410, 0.05, 0.5], [6230, 0.03, 0.3]] as const;
const HEAVY_STEEL = [[410, 0.3, 0.8], [733, 0.26, 1], [1290, 0.18, 0.7], [2210, 0.12, 0.45], [3570, 0.08, 0.3]] as const;
const WOOD = [[210, 0.05, 1], [345, 0.045, 0.8], [620, 0.03, 0.5], [1080, 0.02, 0.3]] as const;
const GLASS = [[3140, 0.16, 1], [4720, 0.12, 0.8], [6480, 0.09, 0.6], [8350, 0.06, 0.4]] as const;

/** One part of a gun working: metal on metal, muffled by the hand and the housing. */
const clack = (c: Cut, at: number, gain: number, low = 1): Cut =>
  c.hiss(at, 0.014, gain, 900 * low, 7500).ring(at, gain * 0.16, STEEL).ring(at, gain * 0.35, WOOD);

interface Gun { pitch: number; len: number; crack: number; body: number; low: number; bright: number; tail: number }

const gun = (o: Gun) => (): Cut => {
  const j = rnd(0.93, 1.07);
  const c = cut(o.len)
    .hiss(0, 0.01, 1.5 * o.crack, 1500, 15000)
    .hiss(0.0004, 0.045 * o.body, 1.5, 240, 7800 * o.bright * j, { to: 1600 })
    .hiss(0.001, 0.145 * o.body, 1.5 * o.body, 80, 2300 * j, { to: 420 })
    .thump(0.0008, o.pitch * j, o.pitch * 0.31, 0.1 * o.low, 0.95 * o.low)
    .drive(1.55);
  // The bolt cycles faster on lighter actions. Keep it audible between reports.
  const cycle = 0.044 * Math.sqrt(o.body) * j;
  clack(c, cycle, 0.23);
  clack(c, cycle * 1.55, 0.15, 0.7);
  c.hiss(0.009, 0.18 * o.body, 0.72, 95, 1850 * o.bright, { to: 380, attack: 0.005 });
  // The shot coming back off the house, the walls and the trees.
  for (const [t, g] of [[0.075, 0.34], [0.135, 0.24], [0.22, 0.17], [0.35, 0.1]]) c.hiss(t * rnd(0.85, 1.15), 0.16, g * o.tail, 130, 2700 * (1 - t), { attack: 0.014 });
  return c.hiss(0.035, o.len * 0.78, 0.46 * o.tail, 60, 1500 * o.bright, { to: 210, attack: 0.03 });
};

const quietGun = (): Cut =>
  clack(clack(cut(0.35).hiss(0, 0.05, 0.75, 180, 3000, { to: 700 }).thump(0, 190, 80, 0.05, 0.35).drive(1.5), 0.022, 0.26), 0.05, 0.2, 0.7).hiss(0.02, 0.2, 0.05, 200, 1400);

export type Footing = 'stepStair' | 'stepMetal' | 'stepStone' | 'stepGrass' | 'stepGravel' | 'stepWood' | 'stepGlass' | 'stepWet';

const step = (surface: Footing) => (): Cut => {
  const soft = surface === 'stepGrass';
  const roll = rnd(0.038, 0.078);
  const c = cut(0.34)
    .hiss(0, 0.095, 0.85, 80, soft ? 760 : 1900, { to: 380, attack: 0.004 })
    .thump(0.004, rnd(95, 135), 58, 0.068, 0.2)
    .hiss(roll, 0.09, 0.32, 170, soft ? 920 : 2100, { attack: 0.009 })
    .hiss(roll + 0.026, 0.14, 0.095, 570, 3200, { attack: 0.018 });
  if (soft) return c.many(26, 0, 0.15, t => c.hiss(t, rnd(0.016, 0.05), rnd(0.03, 0.11), 950, 4700, { attack: 0.004 }));
  if (surface === 'stepStair') {
    // Hard sole on marble, with a short return from the riser.
    return c.hiss(0.002, 0.024, 0.53, 650, 4800)
      .hiss(0.026, 0.045, 0.25, 340, 2400)
      .hiss(roll, 0.065, 0.2, 700, 3100, { to: 950 });
  }
  if (surface === 'stepMetal') return c.ring(0.002, 0.24, HEAVY_STEEL).ring(roll, 0.07, STEEL);
  if (surface === 'stepWood') {
    c.ring(0.005, 0.21, [[116, 0.19, 1], [268, 0.12, 0.55], [470, 0.05, 0.35]]).ring(roll, 0.09, WOOD);
    // A board flexes under the toe as the weight rolls forward.
    const pitch = rnd(310, 490);
    for (let t = roll; t < roll + 0.075; t += rnd(0.009, 0.019)) {
      c.ring(t, 0.031, [[pitch * (1 + t), 0.035, 1], [pitch * 2, 0.022, 0.4]]);
    }
  }
  if (surface === 'stepGlass') shards(c, 7, 0.01, 0.13, 0.075);
  if (surface === 'stepGravel' || surface === 'stepGlass') {
    c.many(22, 0, 0.14, t => c.hiss(t, rnd(0.008, 0.025), rnd(0.08, 0.26), 460, rnd(2100, 6500)));
  }
  return c;
};

const shards = (c: Cut, n: number, from: number, to: number, gain: number): Cut =>
  c.many(n, from, to, (t, k) => c.ring(t, gain * rnd(0.3, 1) * (1 - k * 0.5), GLASS.map(([hz, s, l]) => [hz * rnd(0.6, 1.5), s * rnd(0.4, 1.2), l] as const)));

const rubble = (c: Cut, n: number, from: number, to: number, gain: number): Cut =>
  c.many(n, from, to, (t) => {
    const g = gain * rnd(0.25, 1);
    c.hiss(t, rnd(0.015, 0.045), g, 220, rnd(1200, 4200)).thump(t, rnd(140, 300), 90, 0.03, g * 0.4);
  });

const explosion = (len: number, size: number) => (): Cut => {
  const c = cut(len)
    .hiss(0, 0.02, 2, 700, 15000)
    .hiss(0.001, 0.2 * size, 2, 60, 5200, { to: 500 })
    .thump(0, 120, 26, 0.42 * size, 1.5)
    .hiss(0.01, 0.55 * size, 1.4, 35, 900, { to: 120 })
    .drive(2.4)
    .hiss(0.12, len * 0.75, 0.75, 35, 850, { to: 90, attack: 0.09 });
  for (const t of [0.16, 0.29, 0.47, 0.72]) c.hiss(t * rnd(0.9, 1.1), 0.3, 0.34 * (1 - t), 60, 1500, { attack: 0.03 });
  return rubble(c, 34, 0.35, len * 0.8, 0.2);
};

/** Wings: soft slaps of air, quick at first. */
const wings = (birds: number) => (): Cut => {
  const c = cut(1.3);
  for (let b = 0; b < birds; b++) {
    let t = rnd(0, 0.16);
    for (let i = 0; i < 13 && t < 1.2; i++) {
      c.hiss(t, 0.032, rnd(0.25, 0.5) * (1 - t * 0.7), 320, rnd(1700, 2900), { attack: 0.008 });
      t += rnd(0.07, 0.095);
    }
  }
  return c;
};

const water = (len: number, size: number) => (): Cut => {
  const c = cut(len).hiss(0, 0.09 * size, 0.9, 140, 2600, { attack: 0.004 }).hiss(0.03, len * 0.6, 0.5, 500, 5200, { to: 1500, attack: 0.03 }).thump(0, 130, 48, 0.12 * size, 0.5 * size);
  // Bubbles and drops: tiny pitches that rise as they close.
  return c.many(Math.round(20 * size), 0.05, len * 0.75, (t) => c.ring(t, rnd(0.02, 0.09), [[rnd(420, 1500), 0.03, 1], [rnd(900, 2300), 0.018, 0.5]]));
};

const RECIPES = {
  ak: gun({ pitch: 148, len: 1.25, crack: 1, body: 1.15, low: 1.15, bright: 0.86, tail: 1 }),
  m4: gun({ pitch: 192, len: 1.05, crack: 1.15, body: 0.86, low: 0.85, bright: 1.15, tail: 0.85 }),
  mp5: gun({ pitch: 236, len: 0.7, crack: 0.7, body: 0.65, low: 0.65, bright: 1, tail: 0.55 }),
  deagle: gun({ pitch: 126, len: 1.2, crack: 1.1, body: 1.25, low: 1.35, bright: 0.8, tail: 1 }),
  awp: gun({ pitch: 158, len: 2.4, crack: 1.4, body: 1.8, low: 1.9, bright: 0.95, tail: 1.6 }),
  shotgun: () => gun({ pitch: 100, len: 1.9, crack: 0.95, body: 2, low: 2, bright: 0.68, tail: 1.45 })().thump(0.002, 92, 30, 0.24, 0.8),
  // The slide runs back and stops hard, then home and locks.
  pumpBack: () => clack(clack(cut(0.26).hiss(0, 0.11, 0.2, 700, 4200, { attack: 0.02 }), 0.005, 0.3, 0.7), 0.115, 0.75, 0.55).thump(0.115, 190, 90, 0.04, 0.3),
  pumpHome: () => clack(clack(cut(0.3).hiss(0, 0.1, 0.18, 900, 5200, { attack: 0.02 }), 0.11, 0.85, 0.75).thump(0.11, 230, 110, 0.04, 0.34), 0.145, 0.4),
  // Plastic past the gate, a push against the spring, and the latch.
  shellIn: () => clack(clack(cut(0.24).hiss(0, 0.07, 0.2, 500, 2600, { attack: 0.012 }), 0.012, 0.22, 0.5), 0.085, 0.5, 0.9).ring(0.09, 0.05, [[1240, 0.05, 1], [1980, 0.04, 0.6]]),
  quiet: quietGun,
  bolt: () => clack(clack(clack(cut(0.55), 0, 0.5), 0.13, 0.4, 0.7).hiss(0.02, 0.1, 0.08, 1200, 5200), 0.33, 0.65, 0.8),
  magSeat: () => clack(clack(cut(0.22).thump(0, 205, 88, 0.06, 0.48), 0, 0.74, 0.6), 0.035, 0.24),
  reload: () => clack(clack(clack(cut(0.85).hiss(0.05, 0.12, 0.08, 500, 3200, { attack: 0.03 }), 0, 0.34), 0.4, 0.6, 0.5).thump(0.4, 170, 90, 0.05, 0.3), 0.62, 0.42),
  handle: () => clack(cut(0.22).hiss(0, 0.13, 0.22, 350, 2600, { attack: 0.03 }), 0.07, 0.24, 0.8),
  click: () => clack(cut(0.08), 0, 0.4),
  twist: () => clack(cut(0.3).hiss(0, 0.2, 0.2, 1500, 6000, { attack: 0.05 }), 0.19, 0.4),
  thud: () => cut(0.25).thump(0, 120, 45, 0.11, 0.9).hiss(0, 0.05, 0.7, 90, 1100),
  flesh: () => cut(0.2).hiss(0, 0.035, 0.9, 200, 2400).thump(0, 180, 70, 0.06, 0.7).hiss(0.012, 0.05, 0.3, 700, 4200),
  helmet: () => cut(0.55).hiss(0, 0.008, 0.9, 1500, 12000).ring(0, 0.42, [[2140, 0.32, 1], [3390, 0.24, 0.7], [5020, 0.13, 0.5], [7100, 0.07, 0.3]]).thump(0, 210, 100, 0.04, 0.4),
  stepStair: step('stepStair'),
  stepMetal: step('stepMetal'),
  toeBrush: () => cut(0.18).hiss(0, 0.12, 0.5, 550, 3200, { attack: 0.018, to: 1150 }),
  heel: () => cut(0.25).hiss(0, 0.06, 0.8, 120, 1300).thump(0.002, 145, 62, 0.105, 0.46)
    .hiss(0.035, 0.13, 0.34, 100, 660, { attack: 0.01 }),
  overhead: () => cut(0.38).hiss(0, 0.18, 1, 50, 580, { attack: 0.009, to: 210 })
    .ring(0.008, 0.11, [[84, 0.22, 1], [159, 0.14, 0.8], [263, 0.1, 0.5]]),
  stepStone: step('stepStone'),
  stepGrass: step('stepGrass'),
  stepGlass: step('stepGlass'),
  stepWood: step('stepWood'),
  stepGravel: step('stepGravel'),
  stepWet: water(0.42, 0.55),
  plunge: water(1.3, 1.5),
  cloth: () => cut(0.3).hiss(0, 0.2, 0.5, 300, 2600, { attack: 0.05 }),
  slide: () => {
    const c = cut(0.75).hiss(0, 0.6, 0.7, 180, 2400, { to: 900, attack: 0.04 });
    return c.many(40, 0, 0.5, (t) => c.hiss(t, 0.008, rnd(0.05, 0.22), 1200, 7000));
  },
  chip: () => rubble(cut(0.4).hiss(0, 0.014, 1, 900, 9000).ring(0, 0.12, WOOD), 7, 0.03, 0.3, 0.22),
  metal: () => cut(0.45).hiss(0, 0.006, 0.9, 1800, 13000).ring(0, 0.42, STEEL.map(([hz, s, l]) => [hz, s * 3, l] as const)),
  iron: () => cut(1).hiss(0, 0.012, 0.8, 500, 7000).ring(0, 0.4, HEAVY_STEEL).ring(0.36, 0.22, HEAVY_STEEL).ring(0.53, 0.12, HEAVY_STEEL).hiss(0.02, 0.3, 0.25, 90, 900),
  can: () => cut(0.3).hiss(0, 0.007, 0.6, 1200, 9000).ring(0, 0.34, [[870, 0.07, 1], [1630, 0.06, 0.8], [2790, 0.05, 0.6], [4350, 0.03, 0.4]]).thump(0, 200, 110, 0.03, 0.3),
  pin: () => clack(cut(0.2).hiss(0, 0.06, 0.3, 2600, 9000, { attack: 0.02 }), 0.06, 0.4),
  spoon: () => cut(0.4).ring(0, 0.3, [[3080, 0.2, 1], [4660, 0.15, 0.7], [7200, 0.08, 0.4]]).ring(0.16, 0.1, STEEL),
  /** Out of the sheath: a scrape rising along the blade, then the steel left singing. */
  knifeDraw: () => cut(0.7).hiss(0, 0.13, 0.4, 1600, 5200, { attack: 0.05, to: 11000 }).ring(0.11, 0.26, [[2650, 0.42, 1], [4180, 0.34, 0.7], [6720, 0.2, 0.45], [9100, 0.1, 0.25]]).hiss(0.1, 0.01, 0.35, 2000, 12000),
  knifeSwing: () => cut(0.24).hiss(0, 0.13, 0.7, 700, 2600, { attack: 0.06, to: 5200 }).hiss(0.03, 0.08, 0.2, 3000, 9000, { attack: 0.04 }),
  /** Cloth parting, then the weight behind it. */
  knifeHit: () => cut(0.3).hiss(0, 0.03, 0.8, 900, 7000).thump(0.006, 165, 62, 0.07, 0.8).hiss(0.014, 0.09, 0.55, 250, 2600, { to: 700 }).hiss(0.05, 0.08, 0.16, 1200, 4800, { attack: 0.02 }),
  /** The point skating off stone. */
  knifeWall: () => {
    const c = cut(0.5).hiss(0, 0.006, 1, 1800, 13000).ring(0, 0.4, [[2380, 0.2, 1], [3760, 0.16, 0.8], [5910, 0.1, 0.5], [8200, 0.05, 0.3]]).hiss(0.004, 0.06, 0.45, 2200, 9000, { to: 4000 });
    return c.many(5, 0.02, 0.14, (t) => c.hiss(t, 0.006, rnd(0.06, 0.2), 900, 6000));
  },
  whoosh: () => cut(0.32).hiss(0, 0.22, 0.6, 250, 1700, { attack: 0.09, to: 700 }),
  crumble: () => rubble(cut(1.3).hiss(0, 0.05, 1.1, 90, 4000, { to: 900 }).thump(0, 130, 48, 0.12, 0.8), 30, 0.03, 1, 0.42),
  glass: () => shards(cut(1.25).hiss(0, 0.05, 1.1, 1800, 14000), 34, 0.005, 0.95, 0.15),
  /** Stretched rubber letting go: one dry crack, and the slap of the rags. */
  pop: () => cut(0.24).hiss(0, 0.004, 2, 1100, 16000).hiss(0.001, 0.028, 1.2, 320, 6500, { to: 900 }).thump(0, 430, 150, 0.028, 0.8).drive(2).hiss(0.018, 0.05, 0.12, 900, 5200),
  chime: () => shards(cut(1.1), 3, 0, 0.25, 0.22),
  /** A boot on oak: the slap, the panel booming, the lock tearing out, then the leaf hitting the wall. */
  kick: () => {
    const c = cut(1.15).hiss(0, 0.012, 1.4, 900, 7000).thump(0, 142, 44, 0.17, 1.5).hiss(0.002, 0.09, 1.3, 90, 2300, { to: 500 }).ring(0.003, 0.8, WOOD).drive(1.6);
    c.many(18, 0.008, 0.16, (t) => c.hiss(t, rnd(0.004, 0.018), rnd(0.2, 0.6), 700, rnd(2500, 7500)).ring(t, rnd(0.1, 0.3), WOOD));
    c.ring(0.02, 0.3, HEAVY_STEEL).ring(0.05, 0.16, STEEL);
    c.thump(0.2, 105, 40, 0.13, 0.85).hiss(0.2, 0.06, 0.6, 100, 1700).ring(0.205, 0.4, WOOD);
    return c.many(6, 0.3, 0.75, (t) => c.hiss(t, 0.02, rnd(0.04, 0.14), 500, 3200).ring(t, rnd(0.03, 0.09), WOOD));
  },
  /** The handle going down, the bolt drawing back, the door leaving its frame. */
  latch: () => {
    const c = cut(0.75).hiss(0, 0.09, 0.12, 700, 3400, { attack: 0.03 }).ring(0.05, 0.05, STEEL);
    clack(clack(c, 0.1, 0.42, 0.75), 0.15, 0.24, 0.55);
    return c.thump(0.19, 120, 74, 0.05, 0.34).hiss(0.19, 0.07, 0.2, 140, 1100, { attack: 0.01 });
  },
  /** Old hinges: slow slips of wood on iron, each lower than a squeak. */
  hinge: () => {
    const c = cut(0.95).hiss(0, 0.75, 0.05, 160, 900, { attack: 0.2 });
    let t = 0.03;
    const f = rnd(235, 300);
    while (t < 0.57) {
      const k = t / 0.57;
      const hz = f * (1 + 0.35 * Math.sin(k * 3) + rnd(-0.02, 0.02));
      c.ring(t, 0.1 * Math.sin(Math.PI * Math.min(1, k + 0.12)), [[hz, 0.022, 1], [hz * 2.03, 0.016, 0.6], [hz * 3.1, 0.01, 0.35]]);
      c.hiss(t, 0.035, 0.055, 240, 1700);
      t += rnd(0.008, 0.024) + (Math.random() < 0.09 ? 0.026 : 0);
    }
    return c;
  },
  /** Pulled to: the leaf meets the frame and the bolt drops home. */
  shut: () => clack(cut(0.75).hiss(0, 0.05, 0.16, 120, 900, { attack: 0.03 }).thump(0.05, 125, 52, 0.09, 0.95).hiss(0.05, 0.04, 0.55, 110, 1600).ring(0.052, 0.4, WOOD), 0.075, 0.34, 0.7),
  blast: explosion(2.6, 1),
  bigBlast: explosion(3.4, 1.5),
  bang: () => cut(1.1).hiss(0, 0.03, 2.2, 900, 16000).hiss(0, 0.12, 1.2, 150, 6000, { to: 900 }).thump(0, 170, 60, 0.12, 0.8).drive(2.6).hiss(0.05, 0.8, 0.3, 200, 2400, { to: 500, attack: 0.03 }),
  vent: () => cut(2.4).hiss(0, 0.03, 0.9, 300, 4500).thump(0, 210, 80, 0.06, 0.6).hiss(0.03, 2.2, 0.5, 900, 6800, { attack: 0.06, to: 2400 }),
  gas: () => cut(1.15).hiss(0, 0.03, 0.8, 500, 9000).hiss(0.01, 2.4, 0.75, 1300, 11000, { attack: 0.05 }).hiss(0.1, 2, 0.4, 90, 700, { attack: 0.5 }),
  spray: () => cut(0.95).hiss(0, 0.9, 0.4, 1800, 8000, { attack: 0.2 }),
  wings: wings(5),
  birdHit: () => cut(0.5).thump(0, 260, 120, 0.05, 0.5).hiss(0, 0.05, 0.8, 300, 3200).hiss(0.05, 0.05, 0.3, 500, 3000, { attack: 0.01 }).hiss(0.12, 0.05, 0.22, 500, 2600, { attack: 0.01 }),
  birdLands: () => cut(0.2).thump(0, 130, 70, 0.05, 0.6).hiss(0, 0.05, 0.5, 200, 1500),
  rocket: () => cut(0.9).hiss(0, 0.7, 0.7, 700, 3200, { attack: 0.08, to: 6500 }),
  shell: () => {
    const c = cut(2).thump(0, 105, 38, 0.24, 1.1).hiss(0, 0.05, 1.3, 90, 4800).drive(1.8).hiss(0.03, 1.1, 0.3, 80, 1100, { attack: 0.03 });
    return c.many(60, 0.3, 1.6, (t) => c.hiss(t, 0.008, rnd(0.04, 0.2), 1900, 11000));
  },
  crossbow: () => clack(cut(0.35).ring(0, 0.5, [[96, 0.12, 1], [191, 0.09, 0.7], [402, 0.05, 0.4]]).hiss(0.005, 0.12, 0.4, 700, 5200, { attack: 0.01 }), 0, 0.45),
  rope: () => cut(0.4).hiss(0, 0.36, 0.55, 1100, 5400, { attack: 0.06 }).ring(0, 0.05, [[1240, 0.3, 1], [2510, 0.25, 0.6]]),
  /** Thirty square metres of cloth filling at once: the crack, the deep whump, then lines and hem settling. */
  chute: () => {
    const c = cut(1.2).hiss(0, 0.16, 0.3, 700, 3800, { attack: 0.1 }).hiss(0.15, 0.03, 1.5, 300, 6500, { to: 1100 }).thump(0.15, 125, 40, 0.2, 1.2).hiss(0.16, 0.24, 0.8, 80, 1300, { to: 300 }).drive(1.4);
    return c.many(9, 0.28, 0.95, (t) => c.hiss(t, 0.035, rnd(0.06, 0.22) * (1.1 - t), 260, rnd(1300, 2600), { attack: 0.008 }));
  },
  /** A loaded crate meeting the ground: earth, boards, whatever is loose inside. */
  crateThud: () => {
    const c = cut(0.9).thump(0, 118, 38, 0.17, 1.4).hiss(0, 0.07, 1, 80, 1700, { to: 500 }).ring(0.002, 0.6, WOOD).drive(1.3);
    c.ring(0.012, 0.12, HEAVY_STEEL).thump(0.21, 100, 48, 0.08, 0.45).hiss(0.21, 0.04, 0.3, 110, 1300).ring(0.212, 0.25, WOOD);
    return c.many(6, 0.03, 0.4, (t) => c.ring(t, rnd(0.03, 0.08), STEEL));
  },
  /** Two catches knocked back, nails drawing out of the wood, and the lid landing in the grass. */
  crateLid: () => {
    const c = clack(clack(cut(1.5), 0, 0.5, 0.8), 0.13, 0.55, 0.7);
    c.many(14, 0.2, 0.36, (t) => c.ring(t, rnd(0.08, 0.2), [[rnd(420, 760), 0.03, 1], [rnd(980, 1500), 0.02, 0.6]]));
    c.thump(0.35, 180, 80, 0.06, 0.7).hiss(0.35, 0.05, 0.6, 180, 3000).ring(0.352, 0.45, WOOD).hiss(0.4, 0.2, 0.12, 300, 1600, { attack: 0.06 });
    return c.thump(1.08, 120, 58, 0.07, 0.4).hiss(1.08, 0.05, 0.3, 130, 1500).ring(1.082, 0.25, WOOD);
  },
  /** Burst: boards splitting, then coming down one by one. */
  crateBreak: () => {
    const c = cut(1.4).hiss(0, 0.02, 1.4, 500, 7000).thump(0, 135, 40, 0.18, 1.4).hiss(0.002, 0.12, 1.2, 100, 2800, { to: 600 }).ring(0.002, 0.7, WOOD).drive(1.6);
    c.many(22, 0.005, 0.2, (t) => c.hiss(t, rnd(0.005, 0.02), rnd(0.2, 0.55), 600, rnd(2200, 7000)).ring(t, rnd(0.1, 0.3), WOOD));
    return c.many(9, 0.35, 1.15, (t) => c.hiss(t, 0.025, rnd(0.08, 0.2), 200, 2200).ring(t, rnd(0.08, 0.2), WOOD));
  },
  breath: () => cut(0.6).hiss(0, 0.42, 0.55, 500, 2600, { attack: 0.16 }),
  body: () => cut(0.7).hiss(0, 0.08, 0.4, 250, 1800, { attack: 0.02 }).thump(0.26, 95, 42, 0.12, 0.95).hiss(0.26, 0.07, 0.6, 90, 1100).thump(0.4, 80, 45, 0.08, 0.4).hiss(0.4, 0.06, 0.3, 200, 1500),
  ball: () => cut(0.12).ring(0, 0.6, [[1980, 0.022, 1], [3420, 0.015, 0.7], [5600, 0.009, 0.4]]).hiss(0, 0.004, 0.5, 1500, 9000),
  tock: () => cut(0.1).hiss(0, 0.004, 0.7, 1800, 9000).ring(0, 0.4, [[1720, 0.014, 1], [2890, 0.01, 0.7], [640, 0.022, 0.6]]),
  crackle: () => cut(0.12).hiss(0, 0.004, 0.9, 1500, 11000).hiss(rnd(0.02, 0.08), 0.003, 0.5, 2500, 12000),
  /** Handle, seal letting go, a stay clicking open. */
  carOpen: () => clack(clack(cut(0.5), 0, 0.4, 0.7).hiss(0.03, 0.12, 0.2, 200, 1800, { attack: 0.02 }), 0.2, 0.16, 0.6).thump(0.02, 120, 70, 0.05, 0.4),
  /** A heavy door pulled shut: air, thud, latch. */
  carShut: () => clack(cut(0.45).hiss(0, 0.05, 0.3, 120, 900, { attack: 0.02 }).thump(0.045, 105, 46, 0.09, 1).hiss(0.045, 0.05, 0.6, 90, 1500), 0.055, 0.3, 0.6),
  /** The starter turning it over, then it catches. */
  carStart: () => {
    const c = cut(1.3);
    for (let i = 0; i < 9; i++) c.thump(0.05 + i * 0.058, 92, 60, 0.032, 0.35).hiss(0.05 + i * 0.058, 0.03, 0.2, 260, 1500);
    c.thump(0.6, 95, 42, 0.2, 1).hiss(0.6, 0.34, 0.8, 60, 900, { to: 240, attack: 0.02 });
    for (let i = 0; i < 9; i++) c.thump(0.66 + i * 0.046, 80, 48, 0.034, 0.5 * (1 - i / 11));
    return c;
  },
  /** Sheet metal folding, plastic, and bits landing. */
  crunch: () => {
    const c = cut(1.1).thump(0, 130, 42, 0.13, 1.1).hiss(0, 0.06, 1.3, 110, 3600, { to: 900 }).ring(0, 0.3, HEAVY_STEEL).drive(1.7);
    c.many(26, 0.01, 0.3, (t) => c.hiss(t, rnd(0.008, 0.03), rnd(0.15, 0.5), 300, rnd(1800, 6500)));
    return c.many(9, 0.2, 0.9, (t) => c.ring(t, rnd(0.03, 0.1), STEEL));
  },
  /** A shoulder of cloth and bone against a bonnet. */
  bump: () => cut(0.5).thump(0, 150, 48, 0.12, 1.1).hiss(0, 0.05, 0.8, 100, 1500).ring(0.004, 0.12, HEAVY_STEEL).hiss(0.05, 0.12, 0.25, 250, 1600, { attack: 0.02 }),
  /** A bottle thrown down hard: the crack, the pieces, and fuel slapping the ground. */
  smash: () => shards(cut(1).hiss(0, 0.012, 1.5, 1500, 15000).thump(0, 240, 90, 0.04, 0.6).hiss(0.004, 0.07, 0.8, 1300, 11000).hiss(0.03, 0.16, 0.4, 300, 3200, { attack: 0.02 }), 26, 0.004, 0.55, 0.17),
  /** Fuel catching: the air pulled in, then a soft heavy whoomp and the rush after it. */
  whoomp: () => {
    const c = cut(1.7).hiss(0, 0.14, 0.3, 200, 2600, { attack: 0.09 }).thump(0.09, 88, 30, 0.34, 1.3).hiss(0.08, 0.42, 1.2, 45, 1300, { attack: 0.06, to: 260 }).drive(1.5);
    c.hiss(0.2, 1.3, 0.5, 90, 1900, { attack: 0.2, to: 420 });
    return c.many(16, 0.25, 1.4, (t) => c.hiss(t, 0.005, rnd(0.06, 0.28), 1500, 10000));
  },
  /** Fire drowned: one long breath of steam. */
  quench: () => cut(1.8).hiss(0, 0.05, 0.5, 200, 2600).hiss(0.01, 1.6, 0.6, 1700, 9500, { attack: 0.05, to: 2600 }),
} satisfies Record<string, () => Cut>;

export type Sound = keyof typeof RECIPES;

export interface Play {
  rate?: number;
  /** 0 is next to you, 1 is far off: the air takes the top end away. */
  far?: number;
  delay?: number;
  /** How much of it comes back off the walls. */
  room?: number;
}

export class Foley {
  private takes = new Map<Sound, AudioBuffer[]>();
  private last = new Map<Sound, number>();
  private playing = 0;
  private recordings = new Map<Sound, AudioBuffer[]>();
  private disposed = false;
  private room: ConvolverNode;

  constructor(private ctx: AudioContext, private out: AudioNode) {
    this.room = ctx.createConvolver();
    this.room.buffer = this.courtyard();
    const back = ctx.createGain();
    back.gain.value = 0.55;
    this.room.connect(back).connect(out);
    void this.loadLayers('boots', 0.3, 8, ['stepStair', 'stepMetal', 'stepStone', 'stepGrass', 'stepWood', 'stepGlass', 'stepGravel']);
    void this.loadLayers('door', 0.75, 2, ['latch', 'shut']);
  }

  /** Keep synthesized takes usable immediately, including offline or during a slow fetch. */
  private async loadLayers(file: string, seconds: number, count: number, names: Sound[]): Promise<void> {
    try {
      const response = await fetch(`/audio/${file}.wav`);
      if (!response.ok) return;
      const decoded = await this.ctx.decodeAudioData(await response.arrayBuffer());
      if (this.disposed) return;
      const length = Math.round(seconds * decoded.sampleRate);
      const samples = decoded.getChannelData(0);
      const clips = Array.from({ length: count }, (_, i) => {
        const clip = this.ctx.createBuffer(1, length, decoded.sampleRate);
        clip.getChannelData(0).set(samples.subarray(i * length, (i + 1) * length));
        return clip;
      });
      names.forEach((name, i) => this.recordings.set(name, file === 'boots' ? clips : [clips[i]]));
    } catch { /* The procedural layer stands on its own. */ }
  }

  /** Make takes for up to `ms`, ahead of time; anything asked for early is made on the spot. Returns the share of all takes that exist. */
  prepare(ms: number): number {
    const names = Object.keys(RECIPES) as Sound[];
    const until = performance.now() + ms;
    for (const n of names) {
      while ((this.takes.get(n)?.length ?? 0) < TAKES) {
        if (performance.now() > until) return names.reduce((k, q) => k + (this.takes.get(q)?.length ?? 0), 0) / (names.length * TAKES);
        this.make(n);
      }
    }
    return 1;
  }

  private make(name: Sound): AudioBuffer {
    const { data } = RECIPES[name]();
    let peak = 0;
    for (let i = 0; i < data.length; i++) peak = Math.max(peak, Math.abs(data[i]));
    const end = Math.floor(0.02 * RATE);
    for (let i = 0; i < data.length; i++) data[i] *= (0.95 / (peak || 1)) * Math.min(1, (data.length - i) / end);
    const buffer = this.ctx.createBuffer(1, data.length, RATE);
    buffer.getChannelData(0).set(data);
    const list = this.takes.get(name) ?? [];
    list.push(buffer);
    this.takes.set(name, list);
    return buffer;
  }

  /** Stone walls and open sky: a few clear returns, then a short wash. */
  private courtyard(): AudioBuffer {
    const n = Math.floor(1.3 * this.ctx.sampleRate);
    const buffer = this.ctx.createBuffer(2, n, this.ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buffer.getChannelData(ch);
      let low = 0;
      for (let i = 0; i < n; i++) {
        const t = i / this.ctx.sampleRate;
        low += (Math.random() * 2 - 1 - low) * (0.5 * Math.exp(-t * 2.2) + 0.05);
        d[i] = low * Math.exp(-t * 5.2) * 0.32 * Math.min(1, t / 0.012);
      }
      for (const t of [0.021, 0.037, 0.058, 0.083, 0.127]) d[Math.floor((t + ch * 0.003) * rnd(0.96, 1.04) * this.ctx.sampleRate)] += rnd(0.25, 0.5) * (1 - t * 4);
    }
    return buffer;
  }

  play(name: Sound, gain: number, pan = 0, { rate = 1, far = 0, delay = 0, room = 0.22 }: Play = {}): void {
    const { ctx } = this;
    if (ctx.state !== 'running' || gain <= 0.002 || this.playing >= (gain < 0.12 ? VOICES * 0.6 : VOICES)) return;
    const list = this.takes.get(name);
    let pick = 0;
    if (list && list.length > 1) {
      pick = Math.floor(Math.random() * (list.length - 1));
      if (pick >= (this.last.get(name) ?? 0)) pick++;
    }
    this.last.set(name, pick);
    const src = ctx.createBufferSource();
    src.buffer = list?.[pick] ?? this.make(name);
    src.playbackRate.value = rate * rnd(0.965, 1.035);
    const level = ctx.createGain();
    level.gain.value = gain;
    const nodes: AudioNode[] = [src, level];
    let node: AudioNode = src;
    const start = ctx.currentTime + delay;
    const clips = this.recordings.get(name);
    if (clips) {
      const layer = ctx.createBufferSource();
      layer.buffer = clips[clips.length === 1 ? 0 : pick + (Math.random() < 0.5 ? 0 : TAKES)];
      layer.playbackRate.value = src.playbackRate.value;
      const mix = ctx.createGain();
      const dry = ctx.createGain();
      const blend = name === 'stepGrass' ? 0.24 : name === 'stepStone' ? 0.8 : clips.length === 1 ? 0.85 : 0.48;
      dry.gain.value = 1 - blend * 0.65;
      mix.gain.value = blend;
      const sum = ctx.createGain();
      src.connect(dry).connect(sum);
      layer.connect(mix).connect(sum);
      node = sum;
      nodes.push(sum);
      nodes.push(layer, mix, dry);
      layer.start(start);
    }
    if (far > 0.02) {
      const air = ctx.createBiquadFilter();
      air.type = 'lowpass';
      air.frequency.value = 16000 * (0.045 ** Math.min(1, far));
      air.Q.value = 0.3;
      node = node.connect(air);
      nodes.push(air);
    }
    node.connect(level);
    if (room > 0) {
      const send = ctx.createGain();
      send.gain.value = room * (1 + far);
      level.connect(send).connect(this.room);
      nodes.push(send);
    }
    if (Math.abs(pan) > 0.02 && typeof ctx.createStereoPanner === 'function') {
      const p = ctx.createStereoPanner();
      p.pan.value = Math.max(-1, Math.min(1, pan));
      level.connect(p).connect(this.out);
      nodes.push(p);
    } else level.connect(this.out);
    this.playing++;
    src.onended = () => {
      this.playing--;
      for (const n of nodes) n.disconnect();
    };
    src.start(start);
  }

  dispose(): void {
    this.room.disconnect();
    this.disposed = true;
    this.recordings.clear();
    this.takes.clear();
  }
}
