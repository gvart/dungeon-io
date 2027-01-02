/**
 * Building sites and damage, cut out of the finished models, so that no state of
 * a structure needs a model drawn by hand. Pure: boxes in, boxes out.
 */
import { type Box, MODELS, type Skin } from './models';

type Vec3 = readonly [number, number, number];
/** A block of space, from its lowest to its highest corner. */
export interface Block {
  from: Vec3;
  to: Vec3;
}

/** What is left of a slab thinner than this is dropped: nobody would see it. */
const CRUMB = 0.02;

const blockOf = ({ at, size }: Box): Block => ({
  from: [at[0] - size[0] / 2, at[1], at[2] - size[2] / 2],
  to: [at[0] + size[0] / 2, at[1] + size[1], at[2] + size[2] / 2],
});

/** What shows where a blow has broken something off. */
const wound = ({ skin }: Box): Skin =>
  skin === 'stone' || skin === 'rock' || skin.startsWith('#stone') ? 'rock' : '#woodDark';

/**
 * Takes a block out of a model. Boxes it cuts into fall into up to six smaller ones.
 * `inside` gives the skin of a fresh upper side; without it, it looks like the sides.
 */
export function carve(
  boxes: readonly Box[],
  hole: Block,
  inside: (box: Box) => Skin | undefined = () => undefined
): Box[] {
  return boxes.flatMap((box) => {
    const from = [...blockOf(box).from];
    const to = [...blockOf(box).to];
    if ([0, 1, 2].some((i) => hole.from[i] >= to[i] || hole.to[i] <= from[i])) return [box];
    const left: Box[] = [];
    const keep = (a: number[], b: number[]): void => {
      const size = b.map((v, i) => v - a[i]);
      if (Math.min(...size) < CRUMB) return;
      const [x, y, z] = size;
      const top = b[1] === blockOf(box).to[1] ? box.top : inside(box);
      left.push({ ...box, at: [a[0] + x / 2, a[1], a[2] + z / 2], size: [x, y, z], top });
    };
    // Height first: the cuts between layers hide best.
    for (const i of [1, 0, 2]) {
      if (hole.from[i] > from[i]) {
        keep(
          from,
          to.map((v, j) => (j === i ? hole.from[i] : v))
        );
        from[i] = hole.from[i];
      }
      if (hole.to[i] < to[i]) {
        keep(
          from.map((v, j) => (j === i ? hole.to[i] : v)),
          to
        );
        to[i] = hole.to[i];
      }
    }
    return left;
  });
}

const FAR = 9;
/** Everything of a model below a height. */
export const below = (boxes: readonly Box[], height: number): Box[] =>
  carve(boxes, { from: [-FAR, height, -FAR], to: [FAR, FAR, FAR] });

export type Buildable = 'wall' | 'gate' | 'tower' | 'keep' | 'stronghold';

const heightOf = (boxes: readonly Box[]): number =>
  Math.max(...boxes.map((b) => b.at[1] + b.size[1]));

/** How many steps a site shows before the structure is done. */
export const SITE_STEPS = 3;

/** The stronghold is wider than its cell, and its scaffold has to stand around it. */
const WIDE_SCAFFOLD = 1.42;
const scaffoldOf = (name: Buildable): readonly Box[] => {
  if (name !== 'stronghold') return MODELS.scaffold;
  const wider = ([x, y, z]: Vec3): [number, number, number] => [
    x * WIDE_SCAFFOLD,
    y * WIDE_SCAFFOLD,
    z * WIDE_SCAFFOLD,
  ];
  return MODELS.scaffold.map((b) => ({ ...b, at: wider(b.at), size: wider(b.size) }));
};

/** A site: as much of the structure as is built, from the ground up, in its scaffold. */
export function site(name: Buildable, step: number): Box[] {
  const whole = MODELS[name];
  const built = below(whole, (heightOf(whole) * (step + 0.5)) / SITE_STEPS);
  return [...built, ...scaffoldOf(name)];
}

/** What blows have taken out of a structure: first at a third of the health lost, then at two. */
const HOLES: Record<Buildable, readonly [Block[], Block[]]> = {
  wall: [
    [
      { from: [-0.16, 0.5, 0.12], to: [0.2, FAR, FAR] },
      { from: [0.2, 0.62, -0.1], to: [FAR, FAR, FAR] },
    ],
    [
      { from: [-0.2, 0.26, -FAR], to: [0.16, FAR, FAR] },
      { from: [0.16, 0.46, -0.14], to: [FAR, FAR, FAR] },
      { from: [-0.36, 0.56, -0.3], to: [-0.2, FAR, FAR] },
    ],
  ],
  gate: [
    [
      { from: [0.28, 0.84, 0.1], to: [FAR, FAR, FAR] },
      { from: [-0.16, 0.28, -FAR], to: [0.06, 0.54, FAR] },
    ],
    [
      { from: [0.1, 0.62, -FAR], to: [FAR, FAR, FAR] },
      { from: [-0.14, 0.12, -FAR], to: [0.14, 0.56, FAR] },
    ],
  ],
  tower: [
    [
      { from: [0.1, 1.44, 0.1], to: [FAR, FAR, FAR] },
      { from: [0.14, 0.7, 0.2], to: [FAR, 0.94, FAR] },
    ],
    [
      { from: [-0.14, 1.22, -0.2], to: [FAR, FAR, FAR] },
      { from: [0.1, 0.5, 0.16], to: [FAR, 0.94, FAR] },
    ],
  ],
  keep: [
    [{ from: [0.16, 0.78, 0.06], to: [FAR, FAR, FAR] }],
    [
      { from: [-0.1, 0.62, -0.1], to: [FAR, FAR, FAR] },
      { from: [-FAR, 0.94, 0.1], to: [-0.3, FAR, FAR] },
    ],
  ],
  stronghold: [
    [{ from: [0.24, 0.9, 0.24], to: [FAR, FAR, FAR] }],
    [
      { from: [0.2, 0.62, 0.2], to: [FAR, FAR, FAR] },
      { from: [-FAR, 0.98, 0.24], to: [-0.3, FAR, FAR] },
    ],
  ],
};

/** Step of damage to show for the share of health left; 0 is unhurt. */
export const damageStep = (health: number): 0 | 1 | 2 =>
  health > 2 / 3 ? 0 : health > 1 / 3 ? 1 : 2;

/** A structure after `hurt` of 2 steps of damage, with rubble at its foot after the second. */
export function damaged(name: Buildable, hurt: 1 | 2): Box[] {
  const left = HOLES[name][hurt - 1].reduce<readonly Box[]>(
    (boxes, hole) => carve(boxes, hole, wound),
    MODELS[name]
  );
  return [...left, ...(hurt === 2 ? MODELS.rubble : [])];
}
