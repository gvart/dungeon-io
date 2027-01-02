/**
 * The blocky models of the 2.5D look, as lists of boxes, and the code that turns
 * a list into plain vertex arrays. Pure: no engine and no canvas. Own work.
 *
 * One unit is one map cell. Every model stands on `y = 0` around the middle of
 * its cell and looks toward the camera (`+z`).
 */
import type { Colour } from './palette';
import type { TextureName } from './pixelArt';

type Vec3 = readonly [number, number, number];
export type Skin = TextureName | `#${Colour}`;

/** What the shader may swing about a hinge: the legs while walking, the arm in a blow. */
export type Limb = 'body' | 'legLeft' | 'legRight' | 'arm';
export const LIMBS: readonly Limb[] = ['body', 'legLeft', 'legRight', 'arm'];

export interface Box {
  /** Middle of the underside. */
  at: Vec3;
  size: Vec3;
  /** The sides, and the top unless it has a skin of its own. */
  skin: Skin;
  top?: Skin;
  limb?: Limb;
  /** Height of the hinge, for a limb. */
  hinge?: number;
}

const box = (at: Vec3, size: Vec3, skin: Skin, top?: Skin): Box => ({ at, size, skin, top });
const limb = (name: Limb, hinge: number, at: Vec3, size: Vec3, skin: Skin, top?: Skin): Box => ({
  at,
  size,
  skin,
  top,
  limb: name,
  hinge,
});

/** The same box in all four corners, `d` away from the middle. */
const corners = (d: number, y: number, size: Vec3, skin: Skin, top?: Skin): Box[] =>
  [
    [-d, -d],
    [d, -d],
    [-d, d],
    [d, d],
  ].map(([x, z]) => box([x, y, z], size, skin, top));

/** Heroes are mostly pale blue and steel: lighter than any ground they stand on. */
const HERO: Box[] = [
  limb('legLeft', 0.24, [-0.11, 0, 0], [0.16, 0.24, 0.18], '#oursDark'),
  limb('legRight', 0.24, [0.11, 0, 0], [0.16, 0.24, 0.18], '#oursDark'),
  box([0, 0.22, 0], [0.44, 0.36, 0.28], '#oursPale'),
  box([0, 0.27, 0.145], [0.1, 0.27, 0.02], '#ours'),
  box([0, 0.37, 0.15], [0.26, 0.09, 0.02], '#ours'),
  box([0, 0.58, 0], [0.34, 0.16, 0.32], '#skin'),
  box([-0.08, 0.63, 0.165], [0.06, 0.07, 0.01], '#ink'),
  box([0.08, 0.63, 0.165], [0.06, 0.07, 0.01], '#ink'),
  box([0, 0.72, -0.01], [0.42, 0.17, 0.4], '#stoneShine', '#paper'),
  box([0, 0.58, -0.16], [0.4, 0.16, 0.1], '#stoneShine'),
  box([0, 0.89, -0.04], [0.08, 0.11, 0.3], '#ours', '#oursLight'),
  box([-0.3, 0.2, 0.1], [0.1, 0.36, 0.34], '#oursLight', '#oursPale'),
  box([-0.3, 0.33, 0.275], [0.07, 0.1, 0.01], '#paper'),
  limb('arm', 0.52, [0.29, 0.27, 0.02], [0.14, 0.28, 0.18], '#oursPale'),
];

const held = (at: Vec3, size: Vec3, skin: Skin, top?: Skin): Box =>
  limb('arm', 0.52, at, size, skin, top);
const SHAFT = held([0.29, 0.12, 0.17], [0.07, 0.72, 0.07], '#woodDark', '#woodLight');

/** What a hero holds, drawn with his body in the same place: nothing better, or his weapon. */
const BLADE: Box[] = [
  held([0.29, 0.3, 0.16], [0.2, 0.05, 0.08], '#woodDark'),
  held([0.29, 0.34, 0.16], [0.08, 0.5, 0.05], '#paper'),
];
const SWORD: Box[] = [
  held([0.29, 0.2, 0.17], [0.08, 0.12, 0.08], '#woodDark'),
  held([0.29, 0.31, 0.17], [0.32, 0.07, 0.11], '#goldDark', '#gold'),
  held([0.29, 0.38, 0.17], [0.13, 0.62, 0.06], '#stoneShine', '#paper'),
  held([0.29, 1, 0.17], [0.07, 0.1, 0.05], '#paper'),
];
const WAR_AXE: Box[] = [
  held([0.29, 0.06, 0.17], [0.08, 0.96, 0.08], '#woodDark', '#woodLight'),
  held([0.29, 0.72, 0.17], [0.26, 0.16, 0.12], '#stoneDark', '#stoneLight'),
  held([0.47, 0.62, 0.17], [0.13, 0.38, 0.1], '#stoneShine', '#paper'),
  held([0.11, 0.62, 0.17], [0.13, 0.38, 0.1], '#stoneShine', '#paper'),
  held([0.29, 1.02, 0.17], [0.09, 0.1, 0.09], '#gold', '#goldLight'),
];

/**
 * At work a hero holds a tool, whose head tells the task: a blade, two tips, a block.
 * The heads lie across the arm, or nobody would see their shape from the front.
 */
const HATCHET: Box[] = [
  SHAFT,
  held([0.41, 0.62, 0.2], [0.2, 0.2, 0.12], '#stoneShine', '#paper'),
  held([0.53, 0.55, 0.2], [0.09, 0.34, 0.14], '#paper'),
];
const PICK: Box[] = [
  SHAFT,
  held([0.4, 0.76, 0.18], [0.3, 0.12, 0.13], '#stoneDark', '#stoneLight'),
  held([0.59, 0.64, 0.18], [0.12, 0.17, 0.11], '#stoneDark', '#stoneLight'),
  held([0.21, 0.64, 0.24], [0.12, 0.17, 0.11], '#stoneDark', '#stoneLight'),
];
const HAMMER: Box[] = [SHAFT, held([0.29, 0.68, 0.17], [0.22, 0.22, 0.4], '#gold', '#goldLight')];

/**
 * What a hero wears over his body. It stands out further than the outline is wide,
 * or the outline of the body would show through it in dark slits. The blue badge stays.
 */
const LEATHER: Box[] = [
  box([0, 0.3, 0], [0.54, 0.27, 0.4], '#wood', '#woodLight'),
  box([0, 0.21, 0], [0.56, 0.1, 0.42], '#woodDark', '#woodLight'),
  box([0, 0.2, 0.22], [0.15, 0.12, 0.03], '#gold'),
  box([0, 0.35, 0.205], [0.14, 0.16, 0.02], '#ours'),
];
const PLATE: Box[] = [
  box([0, 0.28, 0], [0.54, 0.3, 0.4], '#stoneShine', '#paper'),
  box([0, 0.2, 0], [0.57, 0.09, 0.43], '#goldDark', '#gold'),
  box([0, 0.34, 0.205], [0.14, 0.18, 0.02], '#ours'),
  box([-0.37, 0.47, 0], [0.24, 0.17, 0.36], '#stoneShine', '#paper'),
  box([0.37, 0.47, 0], [0.24, 0.17, 0.36], '#stoneShine', '#paper'),
  box([-0.43, 0.64, 0], [0.1, 0.07, 0.3], '#gold', '#goldLight'),
  box([0.43, 0.64, 0], [0.1, 0.07, 0.3], '#gold', '#goldLight'),
];

/** Floats beside a hero who is about to run away. */
const ALARM: Box[] = [
  box([0, 0, 0], [0.2, 0.17, 0.1], '#theirs', '#theirsLight'),
  box([0, 0.36, 0], [0.16, 0.2, 0.1], '#theirs', '#theirsLight'),
  box([0, 0.56, 0], [0.24, 0.34, 0.1], '#theirs', '#theirsLight'),
];

/** A golden frame around the feet of the chosen hero, wide enough to show on every side. */
const CHOSEN: Box[] = [
  box([0, 0, -0.62], [1.34, 0.06, 0.1], '#gold', '#goldLight'),
  box([0, 0, 0.62], [1.34, 0.06, 0.1], '#gold', '#goldLight'),
  box([-0.62, 0, 0], [0.1, 0.06, 1.14], '#gold', '#goldLight'),
  box([0.62, 0, 0], [0.1, 0.06, 1.14], '#gold', '#goldLight'),
];

/** Stands in the ground behind a hero who keeps a post. */
const BANNER: Box[] = [
  box([0, 0, 0], [0.07, 1.5, 0.07], '#woodDark', '#woodLight'),
  box([0, 1.5, 0], [0.12, 0.1, 0.12], '#gold', '#goldLight'),
  box([0.24, 1.04, 0], [0.42, 0.4, 0.06], '#ours', '#oursLight'),
  box([0.24, 1.12, 0.035], [0.14, 0.24, 0.01], '#paper'),
];

/** Raiders are deep red, horn and iron: darker than any ground they stand on. */
const RAIDER: Box[] = [
  limb('legLeft', 0.22, [-0.13, 0, 0], [0.18, 0.22, 0.2], '#ink'),
  limb('legRight', 0.22, [0.13, 0, 0], [0.18, 0.22, 0.2], '#ink'),
  box([0, 0.2, 0], [0.5, 0.36, 0.32], '#theirsDeep'),
  box([0, 0.2, 0.165], [0.5, 0.07, 0.02], '#woodDark'),
  // The camera looks down on them: their bright red lies on top, the dark one on the sides.
  box([0, 0.48, -0.02], [0.6, 0.13, 0.38], '#theirsDark', '#theirs'),
  box([0, 0.58, 0.02], [0.38, 0.3, 0.34], '#theirsDeep', '#theirs'),
  box([-0.09, 0.7, 0.195], [0.09, 0.06, 0.01], '#theirsLight'),
  box([0.09, 0.7, 0.195], [0.09, 0.06, 0.01], '#theirsLight'),
  box([-0.25, 0.76, 0.02], [0.14, 0.09, 0.1], '#stoneShine'),
  box([0.25, 0.76, 0.02], [0.14, 0.09, 0.1], '#stoneShine'),
  box([-0.3, 0.84, 0.02], [0.08, 0.17, 0.08], '#stoneShine'),
  box([0.3, 0.84, 0.02], [0.08, 0.17, 0.08], '#stoneShine'),
  box([-0.31, 0.22, 0], [0.13, 0.28, 0.18], '#theirsDeep'),
  limb('arm', 0.5, [0.33, 0.24, 0.02], [0.14, 0.28, 0.18], '#theirsDeep'),
  limb('arm', 0.5, [0.33, 0.14, 0.17], [0.06, 0.66, 0.06], '#woodDark'),
  limb('arm', 0.5, [0.37, 0.6, 0.17], [0.3, 0.2, 0.08], '#stoneDark', '#stoneLight'),
];

/** Runners are thin and lean forward: a hood, a scarf behind, a blade in the hand. */
const RUNNER: Box[] = [
  limb('legLeft', 0.3, [-0.08, 0, -0.04], [0.12, 0.3, 0.14], '#ink'),
  limb('legRight', 0.3, [0.08, 0, -0.04], [0.12, 0.3, 0.14], '#ink'),
  box([0, 0.27, 0], [0.28, 0.16, 0.22], '#theirsDeep'),
  box([0, 0.43, 0.06], [0.34, 0.14, 0.24], '#theirsDark', '#theirs'),
  box([0, 0.55, 0.14], [0.27, 0.22, 0.25], '#theirsDeep', '#theirs'),
  box([0, 0.6, 0.27], [0.2, 0.1, 0.02], '#ink'),
  box([-0.05, 0.63, 0.285], [0.06, 0.05, 0.01], '#theirsLight'),
  box([0.05, 0.63, 0.285], [0.06, 0.05, 0.01], '#theirsLight'),
  box([0, 0.74, 0.04], [0.15, 0.1, 0.22], '#theirsDark', '#theirs'),
  box([0, 0.5, -0.17], [0.2, 0.08, 0.24], '#theirs', '#theirsLight'),
  box([0.03, 0.44, -0.37], [0.14, 0.08, 0.2], '#theirs', '#theirsLight'),
  box([-0.22, 0.3, -0.06], [0.09, 0.22, 0.12], '#theirsDeep'),
  limb('arm', 0.5, [0.22, 0.28, 0.06], [0.09, 0.22, 0.12], '#theirsDeep'),
  limb('arm', 0.5, [0.22, 0.32, 0.3], [0.06, 0.06, 0.36], '#stoneShine', '#paper'),
];

/** Brutes are as wide as their cell: no neck, an iron belly, a tree trunk for a club. */
const BRUTE: Box[] = [
  limb('legLeft', 0.24, [-0.2, 0, 0], [0.26, 0.24, 0.28], '#ink'),
  limb('legRight', 0.24, [0.2, 0, 0], [0.26, 0.24, 0.28], '#ink'),
  box([0, 0.2, 0], [0.74, 0.46, 0.48], '#theirsDeep'),
  box([0, 0.24, 0.25], [0.44, 0.34, 0.03], '#stoneDark', '#stoneLight'),
  box([0, 0.38, 0.27], [0.12, 0.08, 0.02], '#stoneShine'),
  box([0, 0.62, -0.04], [0.94, 0.26, 0.54], '#theirsDark', '#theirs'),
  box([-0.38, 0.88, -0.04], [0.18, 0.08, 0.2], '#stoneDark', '#stoneLight'),
  box([0.38, 0.88, -0.04], [0.18, 0.08, 0.2], '#stoneDark', '#stoneLight'),
  box([-0.4, 0.96, -0.04], [0.08, 0.16, 0.08], '#stoneShine'),
  box([0.4, 0.96, -0.04], [0.08, 0.16, 0.08], '#stoneShine'),
  box([0, 0.72, 0.16], [0.34, 0.28, 0.3], '#theirsDeep', '#theirs'),
  box([-0.08, 0.84, 0.315], [0.08, 0.06, 0.01], '#theirsLight'),
  box([0.08, 0.84, 0.315], [0.08, 0.06, 0.01], '#theirsLight'),
  box([0, 0.72, 0.32], [0.24, 0.07, 0.03], '#stoneShine'),
  box([-0.5, 0.2, 0.02], [0.2, 0.44, 0.26], '#theirsDeep'),
  limb('arm', 0.62, [0.5, 0.2, 0.02], [0.2, 0.44, 0.26], '#theirsDeep'),
  limb('arm', 0.62, [0.52, 0.16, 0.22], [0.1, 0.5, 0.1], '#woodDark'),
  limb('arm', 0.62, [0.52, 0.62, 0.22], [0.26, 0.5, 0.26], 'bark', '#woodLight'),
  limb('arm', 0.62, [0.52, 0.78, 0.22], [0.32, 0.08, 0.32], '#stoneDark', '#stoneLight'),
];

/** Stands around a site until the structure in it is done. */
const SCAFFOLD: Box[] = [
  ...corners(0.47, 0, [0.08, 0.95, 0.08], '#woodLight', '#dirtLight'),
  box([0, 0.72, 0.47], [1.02, 0.06, 0.06], '#woodLight', '#dirtLight'),
  box([0, 0.72, -0.47], [1.02, 0.06, 0.06], '#woodLight', '#dirtLight'),
  box([-0.47, 0.6, 0], [0.06, 0.06, 1.02], '#woodLight', '#dirtLight'),
  box([0.47, 0.6, 0], [0.06, 0.06, 1.02], '#woodLight', '#dirtLight'),
];

/** Lies at the foot of what is badly hurt. */
const RUBBLE: Box[] = [
  box([-0.34, 0, 0.56], [0.2, 0.13, 0.16], 'rock', '#stoneLight'),
  box([-0.12, 0, 0.6], [0.12, 0.08, 0.12], 'rock', '#stoneLight'),
  box([0.28, 0, 0.58], [0.16, 0.11, 0.14], 'rock', '#stoneLight'),
  box([0.58, 0, 0.2], [0.14, 0.1, 0.18], 'rock', '#stoneLight'),
];

const WALL: Box[] = [
  box([0, 0, 0], [1, 0.72, 1], 'stone', 'stoneTop'),
  ...corners(0.36, 0.72, [0.28, 0.18, 0.28], 'stone', '#stoneShine'),
];

const GATE: Box[] = [
  box([-0.4, 0, 0], [0.22, 1.06, 0.8], 'stone', '#stoneShine'),
  box([0.4, 0, 0], [0.22, 1.06, 0.8], 'stone', '#stoneShine'),
  box([0, 0.86, 0], [0.6, 0.2, 0.6], 'planks', '#woodLight'),
  box([0, 0.02, 0], [0.58, 0.76, 0.1], 'planks'),
  box([0, 0.2, 0.06], [0.58, 0.07, 0.02], '#stoneDark'),
  box([0, 0.56, 0.06], [0.58, 0.07, 0.02], '#stoneDark'),
  box([0, 1.06, 0], [0.24, 0.14, 0.24], '#ours', '#oursLight'),
];

const TOWER: Box[] = [
  box([0, 0, 0], [0.96, 0.24, 0.96], 'rock', 'stoneTop'),
  box([0, 0.24, 0], [0.78, 0.86, 0.78], 'stone'),
  box([0, 0.5, 0.395], [0.12, 0.32, 0.02], '#ink'),
  box([0, 1.1, 0], [1, 0.14, 1], 'planks', 'planks'),
  ...corners(0.38, 1.24, [0.14, 0.24, 0.14], '#wood'),
  box([0, 1.48, 0], [0.98, 0.14, 0.98], 'roof', '#oursDark'),
  box([0, 1.62, 0], [0.7, 0.18, 0.7], 'roof', '#ours'),
  box([0, 1.8, 0], [0.4, 0.2, 0.4], 'roof', '#oursLight'),
  box([0, 2, 0], [0.1, 0.16, 0.1], '#paper'),
];

const KEEP: Box[] = [
  box([0, 0, 0], [0.96, 0.2, 0.9], 'rock', 'stoneTop'),
  box([0, 0.2, 0], [0.86, 0.6, 0.76], 'planks'),
  box([0, 0.06, 0.4], [0.26, 0.5, 0.08], '#woodDark'),
  box([-0.28, 0.42, 0.385], [0.14, 0.16, 0.02], '#goldLight'),
  box([0.28, 0.42, 0.385], [0.14, 0.16, 0.02], '#goldLight'),
  box([0, 0.8, 0], [1.04, 0.16, 1], 'roof', '#oursDark'),
  box([0, 0.96, 0], [0.94, 0.18, 0.66], 'roof', '#ours'),
  box([0, 1.14, 0], [0.84, 0.16, 0.3], 'roof', '#oursLight'),
  box([0.28, 0.96, -0.3], [0.2, 0.5, 0.2], 'rock', '#ink'),
];

const STRONGHOLD: Box[] = [
  box([0, 0, 0], [1.16, 0.16, 1.16], 'rock', 'stoneTop'),
  box([0, 0.16, 0], [0.98, 0.72, 0.98], 'stone', 'stoneTop'),
  box([0, 0.16, 0.5], [0.32, 0.46, 0.04], '#woodDark'),
  box([0, 0.62, 0.5], [0.4, 0.08, 0.06], '#stoneShine'),
  ...corners(0.46, 0.1, [0.3, 1.04, 0.3], 'stone', '#stoneShine'),
  ...corners(0.46, 1.14, [0.36, 0.12, 0.36], 'roof', '#ours'),
  ...corners(0.46, 1.26, [0.2, 0.16, 0.2], 'roof', '#oursLight'),
  box([0, 0.88, -0.1], [0.54, 0.62, 0.54], 'stone', 'stoneTop'),
  box([0, 0.96, 0.18], [0.3, 0.42, 0.03], '#ours'),
  box([0, 1.02, 0.2], [0.07, 0.28, 0.01], '#paper'),
  box([0, 1.14, 0.2], [0.2, 0.08, 0.01], '#paper'),
  ...corners(0.22, 1.5, [0.14, 0.12, 0.14], 'stone', '#stoneShine').map((b) => ({
    ...b,
    at: [b.at[0], b.at[1], b.at[2] - 0.1] as Vec3,
  })),
  box([0, 1.5, -0.1], [0.06, 0.8, 0.06], '#woodDark'),
  box([0.25, 1.96, -0.1], [0.44, 0.3, 0.05], '#ours', '#oursLight'),
  box([0.2, 2.07, -0.07], [0.22, 0.07, 0.02], '#paper'),
  box([0.2, 2, -0.07], [0.07, 0.21, 0.02], '#paper'),
];

const TREE: Box[] = [
  box([0, 0, 0], [0.2, 0.36, 0.2], 'bark'),
  box([0, 0.3, 0], [0.92, 0.34, 0.92], 'leaves', '#leafDark'),
  box([0, 0.64, 0], [0.66, 0.36, 0.66], 'leaves', '#leaf'),
  box([0, 1, 0], [0.4, 0.34, 0.4], 'leaves', '#leafLight'),
  box([0, 1.34, 0], [0.16, 0.16, 0.16], '#leafLight'),
];

/** Nearly fills its cell, as nobody can walk there: rocks side by side look shut. */
const ROCK: Box[] = [
  box([-0.04, 0, 0.02], [0.88, 0.34, 0.82], 'rock', 'rock'),
  box([-0.14, 0.34, -0.1], [0.56, 0.26, 0.48], 'rock', '#stoneLight'),
  box([0.3, 0, 0.3], [0.36, 0.22, 0.36], 'rock', '#stoneLight'),
  box([-0.34, 0, 0.36], [0.24, 0.14, 0.26], 'rock', '#stoneLight'),
];

const ARROW: Box[] = [
  box([0, 0, 0], [0.07, 0.16, 0.07], '#stoneShine'),
  box([0, 0.16, 0], [0.045, 0.5, 0.045], '#woodLight'),
  box([0, 0.6, 0], [0.15, 0.16, 0.15], '#paper'),
];

export const MODELS = {
  hero: HERO,
  blade: BLADE,
  'iron-sword': SWORD,
  'war-axe': WAR_AXE,
  woodcutter: HATCHET,
  miner: PICK,
  builder: HAMMER,
  'leather-armor': LEATHER,
  'plate-armor': PLATE,
  raider: RAIDER,
  runner: RUNNER,
  brute: BRUTE,
  scaffold: SCAFFOLD,
  rubble: RUBBLE,
  wall: WALL,
  gate: GATE,
  tower: TOWER,
  keep: KEEP,
  stronghold: STRONGHOLD,
  tree: TREE,
  rock: ROCK,
  arrow: ARROW,
  alarm: ALARM,
  chosen: CHOSEN,
  banner: BANNER,
} as const;
export type ModelName = keyof typeof MODELS;

/** Vertex arrays of a model; `skins` names the skin of each vertex. */
export interface ModelArrays {
  position: number[];
  normal: number[];
  /** Place on the skin in cells, counted from the upper left corner of the face. */
  uv: number[];
  /** Way out of the box at this corner, for the outline: -1 or 1 on each axis. */
  out: number[];
  /** Number of the limb in {@link LIMBS} and the height of its hinge. */
  limb: number[];
  skins: Skin[];
  index: number[];
}

/** Normal, then the directions in which the face runs right and down. */
const FACES: readonly (readonly [Vec3, Vec3, Vec3])[] = [
  [
    [0, 0, 1],
    [1, 0, 0],
    [0, -1, 0],
  ],
  [
    [1, 0, 0],
    [0, 0, -1],
    [0, -1, 0],
  ],
  [
    [0, 0, -1],
    [-1, 0, 0],
    [0, -1, 0],
  ],
  [
    [-1, 0, 0],
    [0, 0, 1],
    [0, -1, 0],
  ],
  [
    [0, 1, 0],
    [1, 0, 0],
    [0, 0, 1],
  ],
];

/**
 * Boxes to triangles. Undersides are left out: the camera never looks up, and it
 * saves a sixth of the triangles.
 */
export function buildModel(boxes: readonly Box[]): ModelArrays {
  const m: ModelArrays = {
    position: [],
    normal: [],
    uv: [],
    out: [],
    limb: [],
    skins: [],
    index: [],
  };
  for (const b of boxes) {
    const middle = [b.at[0], b.at[1] + b.size[1] / 2, b.at[2]];
    for (const [normal, right, down] of FACES) {
      const first = m.position.length / 3;
      const along = (dir: Vec3): number =>
        Math.abs(dir[0] * b.size[0] + dir[1] * b.size[1] + dir[2] * b.size[2]);
      for (const [u, v] of [
        [0, 0],
        [0, 1],
        [1, 1],
        [1, 0],
      ]) {
        const out = [0, 1, 2].map(
          (i) => normal[i] + right[i] * (u * 2 - 1) + down[i] * (v * 2 - 1)
        );
        m.position.push(...out.map((o, i) => middle[i] + (o * b.size[i]) / 2));
        m.out.push(...out);
        m.normal.push(...normal);
        m.uv.push(u * along(right), v * along(down));
        m.limb.push(LIMBS.indexOf(b.limb ?? 'body'), b.hinge ?? 0);
        m.skins.push(normal[1] === 1 ? (b.top ?? b.skin) : b.skin);
      }
      m.index.push(first, first + 1, first + 2, first, first + 2, first + 3);
    }
  }
  return m;
}
