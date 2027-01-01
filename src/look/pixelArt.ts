import { type Colour, PALETTE } from './palette';

/**
 * The surface textures of the 2.5D look, drawn in code: 16x16 pixels each, one
 * map cell wide, and each made of a few palette colours. Own work, so there is
 * no file to load and no licence to track. Pure: the same name always gives the
 * same pixels, and it needs neither a canvas nor an engine.
 */
export const TEXELS = 16;

/** Repeatable noise in `[0, 1)` for a pixel; `salt` gives another pattern. */
export function noise(x: number, y: number, salt: number): number {
  let h =
    Math.imul(x + 1, 374761393) ^ Math.imul(y + 1, 668265263) ^ Math.imul(salt + 1, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Noise in 2x2 blotches, so that surfaces look painted and not like static. */
const blotch = (x: number, y: number, salt: number): number =>
  noise(x >> 1, y >> 1, salt) * 0.7 + noise(x, y, salt + 50) * 0.3;

type Painter = (x: number, y: number) => Colour;

/** Courses of stones or boards: dark joints, a light upper edge. */
function bricks(
  w: number,
  h: number,
  salt: number,
  tones: [Colour, Colour, Colour, Colour]
): Painter {
  const [joint, body, light, shine] = tones;
  return (x, y) => {
    const course = Math.floor(y / h);
    const shifted = (x + (course % 2) * (w >> 1)) % TEXELS;
    const inX = shifted % w;
    const inY = y % h;
    if (inY === h - 1 || inX === w - 1) return joint;
    const tone = noise(Math.floor(shifted / w), course, salt);
    if (inY === 0) return tone > 0.7 ? shine : light;
    return tone > 0.6 || noise(x, y, salt + 9) > 0.9 ? light : body;
  };
}

const PAINTERS = {
  grass: (x, y) => {
    const n = blotch(x, y, 1);
    return n > 0.78 ? 'grassLight' : n < 0.24 ? 'grassDark' : 'grass';
  },
  grassB: (x, y) => {
    const n = blotch(x, y, 2);
    return n > 0.86 ? 'grassLight' : n < 0.34 ? 'grassDark' : 'grass';
  },
  dirt: (x, y) => {
    const n = blotch(x, y, 3);
    return n > 0.74 ? 'dirtLight' : n < 0.22 ? 'dirtDark' : 'dirt';
  },
  water: (x, y) => {
    const wave = (y + (noise(x >> 2, 0, 4) > 0.5 ? 1 : 0)) % 6;
    if (wave === 0 && noise(x >> 2, Math.floor(y / 6), 5) > 0.45) return 'waterLight';
    return wave > 3 ? 'waterDark' : 'water';
  },
  stone: bricks(8, 4, 6, ['stoneDark', 'stone', 'stoneLight', 'stoneShine']),
  stoneTop: (x, y) => {
    if (x === 0 || y === 0) return 'stoneShine';
    if (x === TEXELS - 1 || y === TEXELS - 1) return 'stone';
    const n = blotch(x, y, 7);
    return n > 0.75 ? 'stoneShine' : n < 0.2 ? 'stone' : 'stoneLight';
  },
  rock: (x, y) => {
    const n = blotch(x, y, 8);
    return n > 0.7 ? 'stoneLight' : n < 0.3 ? 'stoneDark' : 'stone';
  },
  planks: (x, y) => {
    if (x % 4 === 3) return 'woodDark';
    return noise(x >> 2, y >> 2, 9) > 0.55 || x % 4 === 0 ? 'woodLight' : 'wood';
  },
  bark: (x, y) => (noise(x, y >> 2, 10) > 0.5 ? 'wood' : 'woodDark'),
  leaves: (x, y) => {
    const n = blotch(x, y, 11);
    return n > 0.68 ? 'leafLight' : n < 0.32 ? 'leafDark' : 'leaf';
  },
  roof: bricks(4, 4, 12, ['oursDark', 'ours', 'ours', 'oursLight']),
} satisfies Record<string, Painter>;

export type TextureName = keyof typeof PAINTERS;
export const TEXTURE_NAMES = Object.keys(PAINTERS) as TextureName[];

/** The pixels of a texture as RGBA bytes, row by row from the top. */
export function paint(name: TextureName): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(TEXELS * TEXELS * 4);
  const painter: Painter = PAINTERS[name];
  for (let y = 0; y < TEXELS; y++) {
    for (let x = 0; x < TEXELS; x++) {
      const rgb = parseInt(PALETTE[painter(x, y)].slice(1), 16);
      out.set([rgb >> 16, (rgb >> 8) & 255, rgb & 255, 255], (y * TEXELS + x) * 4);
    }
  }
  return out;
}
