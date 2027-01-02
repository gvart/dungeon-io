import {
  BufferGeometry,
  Color,
  DataTexture,
  DoubleSide,
  BackSide,
  Float32BufferAttribute,
  FrontSide,
  GLSL3,
  GreaterDepth,
  InstancedBufferAttribute,
  InstancedMesh,
  LessEqualDepth,
  Matrix4,
  Mesh,
  Object3D,
  PerspectiveCamera,
  Plane,
  Raycaster,
  Scene,
  ShaderMaterial,
  Vector2,
  Vector3,
  Vector4,
  WebGLRenderer,
} from 'three';
import { type FortressState, getCell, isCleared } from '../systems/grid';
import { terrainAt, type TerrainType } from '../systems/terrain';
import { type BorderCell, borderCells } from './border';
import { keepInside, LENS, reachOf, TILT } from './camera';
import { type Buildable, damaged, damageStep, site, SITE_STEPS } from './carve';
import { MARK_NAMES, type MarkName, paintMark } from './marks';
import { type Armour, ARMOURS, type Weapon, WEAPONS } from './gear';
import { type Box, buildModel, type ModelArrays, MODELS, type Skin } from './models';
import { type Colour, PALETTE } from './palette';
import { noise, paint, TEXELS, TEXTURE_NAMES } from './pixelArt';

/**
 * The map in pixel 2.5D, drawn by three.js on a canvas of its own. It knows
 * nothing of the rules: it is told in cells what stands where.
 */

/** A hero or raider to draw. Place in cells; `(0.5, 0.5)` is the middle of the first cell. */
export interface Pawn {
  x: number;
  z: number;
  /** Where it looks, in radians; 0 is toward the camera. */
  turn: number;
  /** Cells walked, which moves the legs; `null` while standing. */
  walked: number | null;
  /** Progress of a blow in `[0, 1]`, 0 when there is none. */
  strike: number;
  /** How much it lights up after being hit, in `[0, 1]`. */
  flash: number;
  /** Share of health left, or `null` for no bar. */
  health: number | null;
  /** Progress of falling over, in `[0, 1]`. */
  fallen: number;
  selected: boolean;
  /** Which of the raiders it is; heroes have none. */
  kind?: RaiderKind;
  /** What a hero is working as: then he holds the tool for it instead of his weapon. */
  work?: Work;
  weapon?: Weapon;
  armour?: Armour;
  /** Share of morale left; without it the bar shows health alone. */
  morale?: number;
  /** Keeps the post he stands on. */
  guard?: boolean;
  /** About to run away, or running. */
  alarm?: boolean;
}
/** A structure that is not whole, and the share of its health that is left. */
export interface Hurt {
  col: number;
  row: number;
  health: number;
}
export type Work = 'woodcutter' | 'miner' | 'builder';
type Held = 'blade' | Weapon | Work;
const HELD: readonly Held[] = ['blade', ...WEAPONS, 'woodcutter', 'miner', 'builder'];
const heldBy = (hero: Pawn): Held => hero.work ?? hero.weapon ?? 'blade';
export type RaiderKind = 'raider' | 'runner' | 'brute';
const RAIDER_KINDS: readonly RaiderKind[] = ['raider', 'runner', 'brute'];

/** A sign on the ground of a cell. */
export interface Mark {
  name: MarkName;
  col: number;
  row: number;
  /** In radians; 0 points a `way` toward the camera. */
  turn?: number;
}

export interface Arrow {
  x: number;
  y: number;
  z: number;
  /** Where it flies; without it straight down. */
  way?: { x: number; y: number; z: number };
}

const DOWN = new Vector3(0, -1, 0);

/** Dots per CSS pixel: 1 gives hard pixels on every phone, and little to fill. */
const DOTS = 1;
const OUTLINE = 0.042;
/** Pawns are drawn larger than life, so that a thumb finds them. */
const PAWN_SIZE = 1.2;
const STRONGHOLD_SIZE = 1.25;
const WATER_DEPTH = 0.2;
const MIN_WIDE = 6;
const MAX_WIDE = 11;
/** Room for the biggest wave there is: whoever is beyond it would fight unseen. */
const MOST_RAIDERS = 128;
const MOST_HEROES = 32;
/** A volley sends three for each raider it hits. */
const MOST_ARROWS = MOST_RAIDERS * 3;

/** At most this share of the screen's height counts as covered, above and below. */
const MOST_COVERED = 0.6;

const skinId = (skin: Skin): number =>
  skin.startsWith('#')
    ? TEXTURE_NAMES.length + Object.keys(PALETTE).indexOf(skin.slice(1))
    : (TEXTURE_NAMES as string[]).indexOf(skin);

/** All textures in one strip, and a last tile with one dot per palette colour. */
function createSkins(): DataTexture {
  const tiles = TEXTURE_NAMES.length + 1;
  const width = tiles * TEXELS;
  const data = new Uint8Array(width * TEXELS * 4);
  TEXTURE_NAMES.forEach((name, t) => {
    const pixels = paint(name);
    for (let y = 0; y < TEXELS; y++) {
      const row = pixels.subarray(y * TEXELS * 4, (y + 1) * TEXELS * 4);
      data.set(row, (y * width + t * TEXELS) * 4);
    }
  });
  Object.values(PALETTE).forEach((hex, i) => {
    const rgb = parseInt(hex.slice(1), 16);
    const x = (tiles - 1) * TEXELS + (i % TEXELS);
    const y = Math.floor(i / TEXELS);
    data.set([rgb >> 16, (rgb >> 8) & 255, rgb & 255, 255], (y * width + x) * 4);
  });
  const texture = new DataTexture(data, width, TEXELS);
  texture.needsUpdate = true;
  return texture;
}

const rgb = (name: Colour): Vector3 => {
  const c = new Color().setHex(parseInt(PALETTE[name].slice(1), 16), '');
  return new Vector3(c.r, c.g, c.b);
};

const VERTEX = /* glsl */ `
in vec2 skinUv;
in float skin;
in vec3 outward;
in vec2 limb;
#ifdef PAWN
in vec4 pose; // leg swing, blow, flash, -
#endif
uniform float outline;
out vec2 vUv;
flat out int vSkin;
flat out float vLight;
out vec3 vWorld;
out float vFlash;

vec3 swing(vec3 p, float hinge, float angle) {
  float c = cos(angle), s = sin(angle);
  vec2 yz = vec2(p.y - hinge, p.z);
  return vec3(p.x, hinge + yz.x * c - yz.y * s, yz.x * s + yz.y * c);
}

void main() {
  vec3 p = position + outward * outline;
  vec3 n = normal;
  vFlash = 0.0;
  #ifdef PAWN
  float angle = limb.x == 1.0 ? pose.x : limb.x == 2.0 ? -pose.x : limb.x == 3.0 ? pose.y : 0.0;
  p = swing(p, limb.y, angle);
  n = swing(n, 0.0, angle);
  vFlash = pose.z;
  #endif
  mat4 place = modelMatrix;
  #ifdef USE_INSTANCING
  place = modelMatrix * instanceMatrix;
  #endif
  vec4 world = place * vec4(p, 1.0);
  n = normalize(mat3(place) * n);
  // One low sun from the upper left, in three flat steps.
  float sun = dot(n, vec3(-0.48, 0.77, 0.42));
  vLight = sun > 0.6 ? 1.0 : sun > 0.15 ? 0.8 : 0.58;
  vUv = skinUv;
  vSkin = int(skin + 0.5);
  vWorld = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}`;

const FRAGMENT = /* glsl */ `
precision highp float;
uniform sampler2D skins;
uniform vec4 flat_; // a flat colour instead of the skin, where a is 1
uniform vec3 dusk;
uniform vec3 haze;
uniform float far; // z where the haze begins
uniform vec2 land; // the map is 0 to here, the forest beyond it lies in haze
uniform bool seeThrough;
in vec2 vUv;
flat in int vSkin;
flat in float vLight;
in vec3 vWorld;
in float vFlash;
out vec4 colour;

void main() {
  // One dot in four stays open, so that the wall in front still counts as in front.
  if (seeThrough && int(gl_FragCoord.x) % 2 == 0 && int(gl_FragCoord.y) % 2 == 0) discard;
  ivec2 dot_ = vSkin < ${TEXTURE_NAMES.length}
    ? ivec2(vSkin * ${TEXELS}, 0) + ivec2(mod(floor(vUv * ${TEXELS}.0 + 0.001), ${TEXELS}.0))
    : ivec2(${TEXTURE_NAMES.length * TEXELS} + (vSkin - ${TEXTURE_NAMES.length}) % ${TEXELS},
            (vSkin - ${TEXTURE_NAMES.length}) / ${TEXELS});
  vec3 c = texelFetch(skins, dot_, 0).rgb * vLight * dusk;
  c = mix(c, vec3(1.0, 0.96, 0.86), vFlash);
  // A hidden shape keeps half of its own colours and its light and dark sides, so that
  // two behind one wall stay two, and the sides differ in brightness too.
  c = mix(c, flat_.rgb * (seeThrough ? vLight : 1.0), flat_.a);
  float edge = max(smoothstep(-0.3, -2.4, vWorld.y), 0.45 * smoothstep(far, far - 7.0, vWorld.z));
  // Slower below, where a tall screen shows much of it.
  vec2 past = max(-vWorld.xz, (vWorld.xz - land) * vec2(1.0, 0.5));
  edge = max(edge, 0.3 + 0.16 * max(past.x, past.y) - step(max(past.x, past.y), 0.0));
  colour = vec4(mix(c, haze, floor(clamp(edge, 0.0, 1.0) * 8.0) / 8.0), 1.0);
}`;

/** Flat dark blots for shadows, in the same hard pixels. */
const BLOT_VERTEX = /* glsl */ `
out vec2 vAt;
void main() {
  vAt = position.xz * 2.0;
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0);
}`;
const BLOT_FRAGMENT = /* glsl */ `
precision highp float;
uniform vec3 ink;
in vec2 vAt;
out vec4 colour;
void main() {
  vec2 a = abs(floor(vAt * 6.0) + 0.5) / 6.0;
  if (a.x + a.y > 1.45) discard;
  colour = vec4(ink, 0.34);
}`;

/** Health bars: always the same size on the map, always in front. */
const BAR_VERTEX = /* glsl */ `
in vec4 bar; // health, whose (0 ours, 1 theirs, 2 a structure's), selected, morale or -1
out vec2 vAt;
flat out vec4 vBar;
void main() {
  vAt = position.xy + 0.5;
  vBar = bar;
  vec4 at = viewMatrix * modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  at.xy += position.xy * (bar.y > 0.5 ? vec2(0.6, 0.13) : vec2(0.96, 0.2));
  // Morale is a second line below the first.
  if (bar.w >= 0.0 && position.y < 0.0) at.y -= 0.11;
  gl_Position = projectionMatrix * at;
}`;
const BAR_FRAGMENT = /* glsl */ `
precision highp float;
uniform vec3 ink;
uniform vec3 gold;
uniform vec3 paper;
uniform vec3 ours;
uniform vec3 theirs;
uniform vec3 empty;
uniform vec3 courage;
in vec2 vAt;
flat in vec4 vBar;
out vec4 colour;
void main() {
  // Counted from the upper edge, in heights of a bar without morale.
  float down = (1.0 - vAt.y) * (vBar.w < 0.0 ? 1.0 : 1.55);
  bool second = vBar.w >= 0.0 && down > 1.0;
  bool rim = vAt.x < 0.05 || vAt.x > 0.95 || down < 0.24 ||
    (vBar.w < 0.0 ? down > 0.76 : (down > 0.76 && down < 1.0) || down > 1.31);
  bool trouble = vBar.y < 0.5 && vBar.x < 0.35;
  vec3 full = vBar.y > 1.5 ? gold : vBar.y > 0.5 || trouble ? theirs : ours;
  if (second) full = courage;
  vec3 c = (vAt.x - 0.05) / 0.9 < (second ? vBar.w : vBar.x) ? full : empty;
  colour = vec4(rim ? (vBar.z > 0.5 ? gold : trouble ? paper : ink) : c, 1.0);
}`;

/** Signs on the ground. Their dots lie in the grid of the ground's own. */
const MARK_VERTEX = /* glsl */ `
in float mark;
out vec2 vAt;
flat out int vMark;
void main() {
  vAt = position.xz + 0.5;
  vMark = int(mark + 0.5);
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0);
}`;
const MARK_FRAGMENT = /* glsl */ `
precision highp float;
uniform sampler2D signs;
uniform bool seeThrough;
in vec2 vAt;
flat in int vMark;
out vec4 colour;
void main() {
  ivec2 dot_ = clamp(ivec2(floor(vAt * ${TEXELS}.0)), 0, ${TEXELS - 1});
  colour = texelFetch(signs, dot_ + ivec2(vMark * ${TEXELS}, 0), 0);
  if (colour.a < 0.5) discard;
  if (!seeThrough) return;
  // Behind something: as hidden figures, one dot in four open. Free cells are too many.
  if (vMark == ${MARK_NAMES.indexOf('free')}) discard;
  if (int(gl_FragCoord.x) % 2 == 0 && int(gl_FragCoord.y) % 2 == 0) discard;
}`;

function flatSquare(): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute(
    'position',
    new Float32BufferAttribute([-0.5, 0, -0.5, -0.5, 0, 0.5, 0.5, 0, 0.5, 0.5, 0, -0.5], 3)
  );
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
}

function toGeometry(m: ModelArrays): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(m.position, 3));
  g.setAttribute('normal', new Float32BufferAttribute(m.normal, 3));
  g.setAttribute('skinUv', new Float32BufferAttribute(m.uv, 2));
  g.setAttribute('outward', new Float32BufferAttribute(m.out, 3));
  g.setAttribute('limb', new Float32BufferAttribute(m.limb, 2));
  g.setAttribute('skin', new Float32BufferAttribute(m.skins.map(skinId), 1));
  g.setIndex(m.index);
  return g;
}

/** Many of one model, drawn in one call, with its outline in a second one. */
class Crowd {
  readonly meshes: InstancedMesh[] = [];
  private readonly pose: InstancedBufferAttribute | null;

  constructor(
    scene: Scene,
    model: readonly Box[],
    private readonly room: number,
    materials: ShaderMaterial[],
    order: number,
    moving = false
  ) {
    const geometry = toGeometry(buildModel(model));
    this.pose = moving ? new InstancedBufferAttribute(new Float32Array(room * 4), 4) : null;
    if (this.pose) geometry.setAttribute('pose', this.pose);
    materials.forEach((material, i) => {
      const mesh = new InstancedMesh(geometry, material, room);
      // All layers stand in the same places.
      if (i > 0) mesh.instanceMatrix = this.meshes[0].instanceMatrix;
      mesh.frustumCulled = false;
      mesh.renderOrder = order + i;
      mesh.count = 0;
      this.meshes.push(mesh);
      scene.add(mesh);
    });
  }

  set<T>(items: readonly T[], place: (item: T, at: Object3D, pose: Vector4) => void): void {
    const count = Math.min(items.length, this.room);
    for (let i = 0; i < count; i++) {
      HELPER.position.set(0, 0, 0);
      HELPER.rotation.set(0, 0, 0);
      HELPER.scale.set(1, 1, 1);
      POSE.set(0, 0, 0, 0);
      place(items[i], HELPER, POSE);
      HELPER.updateMatrix();
      this.meshes[0].setMatrixAt(i, HELPER.matrix);
      this.pose?.setXYZW(i, POSE.x, POSE.y, POSE.z, POSE.w);
    }
    for (const mesh of this.meshes) {
      mesh.count = count;
      // An empty crowd costs a phone nothing then.
      mesh.visible = count > 0;
    }
    this.meshes[0].instanceMatrix.needsUpdate = true;
    if (this.pose) this.pose.needsUpdate = true;
  }
}
const HELPER = new Object3D();
HELPER.rotation.order = 'YXZ';
const POSE = new Vector4();

type StructureModel = 'wall' | 'gate' | 'tower' | 'keep' | 'stronghold';
const STRUCTURE_MODELS: readonly StructureModel[] = ['wall', 'gate', 'tower', 'keep', 'stronghold'];

const BUILDABLE: readonly Buildable[] = ['wall', 'gate', 'tower', 'keep'];
type Crowds = Record<
  | StructureModel
  | RaiderKind
  | 'hero'
  | Held
  | Armour
  | 'tree'
  | 'rock'
  | 'arrow'
  | 'alarm'
  | 'chosen'
  | 'banner',
  Crowd
>;

interface Placed {
  col: number;
  row: number;
}

export class MapView {
  readonly canvas: HTMLCanvasElement;
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(LENS, 1, 1, 200);
  private readonly skins = createSkins();
  private readonly crowds: Crowds;
  /** For each structure one crowd per step of its building site. */
  private readonly sites: Record<Buildable, Crowd[]>;
  /** For each structure one crowd per step of damage. */
  private readonly hurt: Record<StructureModel, Crowd[]>;
  private readonly marks: InstancedMesh[];
  private readonly markNumbers: InstancedBufferAttribute;
  private readonly blots: InstancedMesh;
  private readonly bars: InstancedMesh;
  private readonly barValues: InstancedBufferAttribute;
  private scarred: readonly Hurt[] = [];
  private readonly border: BorderCell[];
  private readonly fixedBlots: Matrix4[] = [];
  private readonly dusk = new Vector3(1, 1, 1);
  /** Point on the ground in the middle of the screen, and how many cells fit across. */
  private readonly target = new Vector3();
  private wide = 8;
  /** Shares of the screen's height that bars and panels cover. */
  private readonly covered = { top: 0, bottom: 0 };
  private width = 1;
  private height = 1;

  constructor(
    private readonly state: FortressState,
    private readonly terrain: readonly TerrainType[]
  ) {
    this.border = borderCells(terrain, state.cols, state.rows);
    this.renderer = new WebGLRenderer({ antialias: false, powerPreference: 'low-power' });
    // Palette colours go to the screen as they are.
    this.renderer.outputColorSpace = 'srgb-linear';
    this.renderer.setPixelRatio(DOTS);
    // Not setClearColor: three.js forgets that one when it gets a lost context back.
    this.scene.background = new Color().setHex(parseInt(PALETTE.haze.slice(1), 16), '');
    this.canvas = this.renderer.domElement;
    this.canvas.style.imageRendering = 'pixelated';

    const solid = this.material({});
    const outline = this.material({ side: BackSide, outline: OUTLINE, flat: 'ink' });
    const pawn = this.material({ pawn: true });
    const pawnOutline = this.material({
      pawn: true,
      side: BackSide,
      outline: OUTLINE,
      flat: 'ink',
    });
    // What something hides of a pawn shows through it, as a shape tinted in the colour of its side.
    const hidden = (flat: Colour) => this.material({ pawn: true, flat, hidden: true, holes: true });
    const hiddenOutline = this.material({
      pawn: true,
      side: BackSide,
      outline: OUTLINE,
      flat: 'ink',
      hidden: true,
    });
    const cells = state.cols * state.rows;
    const fixed = (model: keyof typeof MODELS, room = cells) =>
      new Crowd(this.scene, MODELS[model], room, [solid, outline], 1);
    const raiderLayers = [hiddenOutline, hidden('theirs'), pawn, pawnOutline];
    const raiders = (kind: RaiderKind) =>
      new Crowd(this.scene, MODELS[kind], MOST_RAIDERS, raiderLayers, 5, true);
    const heroLayers = [hiddenOutline, hidden('oursLight'), pawn, pawnOutline];
    // A body and what it holds and wears: one crowd for each, in the same places.
    const heroes = (kind: 'hero' | Held | Armour) =>
      new Crowd(this.scene, MODELS[kind], MOST_HEROES, heroLayers, 5.5, true);
    // The "!" must be read at once, so nothing hides any of it.
    const alarmLayers = [
      this.material({ side: BackSide, outline: OUTLINE, flat: 'ink', hidden: true }),
      this.material({ flat: 'theirs', hidden: true }),
      solid,
      outline,
    ];
    this.crowds = {
      wall: fixed('wall'),
      gate: fixed('gate'),
      tower: fixed('tower'),
      keep: fixed('keep'),
      stronghold: fixed('stronghold', 1),
      tree: fixed('tree', cells + this.border.length),
      rock: fixed('rock'),
      arrow: new Crowd(this.scene, MODELS.arrow, MOST_ARROWS, [solid, outline], 9),
      // Each layer of the heroes comes right after the same one of the raiders.
      raider: raiders('raider'),
      runner: raiders('runner'),
      brute: raiders('brute'),
      hero: heroes('hero'),
      blade: heroes('blade'),
      'iron-sword': heroes('iron-sword'),
      'war-axe': heroes('war-axe'),
      woodcutter: heroes('woodcutter'),
      miner: heroes('miner'),
      builder: heroes('builder'),
      'leather-armor': heroes('leather-armor'),
      'plate-armor': heroes('plate-armor'),
      alarm: new Crowd(this.scene, MODELS.alarm, MOST_HEROES, alarmLayers, 10),
      chosen: new Crowd(this.scene, MODELS.chosen, 4, [solid, outline], 1),
      banner: new Crowd(this.scene, MODELS.banner, MOST_HEROES, [solid, outline], 1),
    };
    const steps = (name: Buildable): Crowd[] =>
      Array.from(
        { length: SITE_STEPS },
        (_, step) => new Crowd(this.scene, site(name, step), cells, [solid, outline], 1)
      );
    this.sites = {
      wall: steps('wall'),
      gate: steps('gate'),
      tower: steps('tower'),
      keep: steps('keep'),
    };
    const wounds = (name: StructureModel, room = cells): Crowd[] =>
      ([1, 2] as const).map(
        (step) => new Crowd(this.scene, damaged(name, step), room, [solid, outline], 1)
      );
    this.hurt = {
      wall: wounds('wall'),
      gate: wounds('gate'),
      tower: wounds('tower'),
      keep: wounds('keep'),
      stronghold: wounds('stronghold', 1),
    };
    this.markNumbers = new InstancedBufferAttribute(new Float32Array(cells), 1);
    this.marks = this.createMarks(cells);
    this.scene.add(new Mesh(this.buildGround(), this.material({ side: DoubleSide })));
    this.blots = this.createBlots(cells + this.border.length + MOST_RAIDERS + MOST_HEROES);
    this.barValues = new InstancedBufferAttribute(
      new Float32Array((cells + MOST_RAIDERS + MOST_HEROES) * 4),
      4
    );
    this.bars = this.createBars();
    this.target.set(state.cols / 2, 0, state.rows / 2);
    this.syncStructures();
  }

  private material(o: {
    side?: typeof FrontSide | typeof BackSide | typeof DoubleSide;
    outline?: number;
    flat?: Colour;
    pawn?: boolean;
    /** Only where something stands in front of it. */
    hidden?: boolean;
    holes?: boolean;
  }): ShaderMaterial {
    const flat = o.flat ? rgb(o.flat) : new Vector3();
    return new ShaderMaterial({
      glslVersion: GLSL3,
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      side: o.side ?? FrontSide,
      defines: o.pawn ? { PAWN: '' } : {},
      depthFunc: o.hidden ? GreaterDepth : LessEqualDepth,
      depthWrite: !o.hidden,
      uniforms: {
        skins: { value: this.skins },
        outline: { value: o.outline ?? 0 },
        flat_: { value: new Vector4(flat.x, flat.y, flat.z, o.flat ? (o.holes ? 0.5 : 1) : 0) },
        dusk: { value: this.dusk },
        haze: { value: rgb('haze') },
        far: { value: 3 },
        land: { value: new Vector2(this.state.cols, this.state.rows) },
        seeThrough: { value: o.holes ?? false },
      },
    });
  }

  /** The land as one mesh: a top for each cell, water lower down, a cliff at the edge. */
  private buildGround(): BufferGeometry {
    const { cols, rows } = this.state;
    const m: ModelArrays = {
      position: [],
      normal: [],
      uv: [],
      out: [],
      limb: [],
      skins: [],
      index: [],
    };
    const quad = (p: number[][], normal: number[], uv: number[][], skin: Skin): void => {
      const first = m.position.length / 3;
      p.forEach((corner, i) => {
        m.position.push(...corner);
        m.normal.push(...normal);
        m.uv.push(...uv[i]);
        m.out.push(0, 0, 0);
        m.limb.push(0, 0);
        m.skins.push(skin);
      });
      m.index.push(first, first + 1, first + 2, first, first + 2, first + 3);
    };
    const land = new Map<string, string>();
    for (const { col, row, type } of this.border) land.set(`${col},${row}`, type);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) land.set(`${c},${r}`, terrainAt(this.terrain, cols, c, r));
    }
    for (const [cell, type] of land) {
      const [c, r] = cell.split(',').map(Number);
      const y = type === 'water' ? -WATER_DEPTH : 0;
      const skin: Skin =
        type === 'water'
          ? 'water'
          : type === 'road'
            ? 'dirt'
            : Math.abs(c + r) % 2 === 0
              ? 'grass'
              : 'grassB';
      quad(
        [
          [c, y, r],
          [c, y, r + 1],
          [c + 1, y, r + 1],
          [c + 1, y, r],
        ],
        [0, 1, 0],
        [
          [0, 0],
          [0, 1],
          [1, 1],
          [1, 0],
        ],
        skin
      );
      // Banks: where this cell is higher than its neighbour, or the map ends.
      for (const [dc, dr] of [
        [0, 1],
        [1, 0],
        [-1, 0],
        [0, -1],
      ]) {
        const next = land.get(`${c + dc},${r + dr}`);
        const low = !next ? -3 : next === 'water' ? -WATER_DEPTH : 0;
        if (low >= y) continue;
        const [x0, z0] = [c + Math.max(0, dc), r + Math.max(0, dr)];
        const [x1, z1] = [x0 + Math.abs(dr), z0 + Math.abs(dc)];
        quad(
          [
            [x0, y, z0],
            [x0, low, z0],
            [x1, low, z1],
            [x1, y, z1],
          ],
          [dc, 0, dr],
          [
            [0, 0],
            [0, y - low],
            [1, y - low],
            [1, 0],
          ],
          'dirt'
        );
      }
    }
    return toGeometry(m);
  }

  private createBlots(room: number): InstancedMesh {
    const g = flatSquare();
    const mesh = new InstancedMesh(
      g,
      new ShaderMaterial({
        glslVersion: GLSL3,
        vertexShader: BLOT_VERTEX,
        fragmentShader: BLOT_FRAGMENT,
        transparent: true,
        depthWrite: false,
        uniforms: { ink: { value: rgb('ink') } },
      }),
      room
    );
    mesh.frustumCulled = false;
    mesh.renderOrder = 3;
    this.scene.add(mesh);
    return mesh;
  }

  /** The signs in plain sight, and the same ones where something stands in front of them. */
  private createMarks(room: number): InstancedMesh[] {
    const width = MARK_NAMES.length * TEXELS;
    const data = new Uint8Array(width * TEXELS * 4);
    MARK_NAMES.forEach((name, m) => {
      const pixels = paintMark(name);
      for (let y = 0; y < TEXELS; y++) {
        const row = pixels.subarray(y * TEXELS * 4, (y + 1) * TEXELS * 4);
        data.set(row, (y * width + m * TEXELS) * 4);
      }
    });
    const signs = new DataTexture(data, width, TEXELS);
    signs.needsUpdate = true;
    const g = flatSquare();
    g.setAttribute('mark', this.markNumbers);
    const material = (hidden: boolean) =>
      new ShaderMaterial({
        glslVersion: GLSL3,
        vertexShader: MARK_VERTEX,
        fragmentShader: MARK_FRAGMENT,
        depthFunc: hidden ? GreaterDepth : LessEqualDepth,
        depthWrite: false,
        transparent: true,
        uniforms: { signs: { value: signs }, seeThrough: { value: hidden } },
      });
    const meshes = [false, true].map((hidden) => new InstancedMesh(g, material(hidden), room));
    for (const mesh of meshes) {
      mesh.instanceMatrix = meshes[0].instanceMatrix;
      mesh.frustumCulled = false;
      // Over the shadows, which are see-through, and under everything that moves.
      mesh.renderOrder = 3.5;
      mesh.count = 0;
      this.scene.add(mesh);
    }
    return meshes;
  }

  /** Show these signs on the ground, and no others. */
  setMarks(marks: readonly Mark[]): void {
    const count = Math.min(marks.length, this.markNumbers.count);
    for (let i = 0; i < count; i++) {
      const { name, col, row, turn = 0 } = marks[i];
      HELPER.matrix.makeRotationY(turn).setPosition(col + 0.5, 0.016, row + 0.5);
      this.marks[0].setMatrixAt(i, HELPER.matrix);
      this.markNumbers.setX(i, MARK_NAMES.indexOf(name));
    }
    for (const mesh of this.marks) mesh.count = count;
    this.marks[0].instanceMatrix.needsUpdate = true;
    this.markNumbers.needsUpdate = true;
  }

  private createBars(): InstancedMesh {
    const g = new BufferGeometry();
    g.setAttribute(
      'position',
      new Float32BufferAttribute([-0.5, 0.5, 0, -0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0], 3)
    );
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.setAttribute('bar', this.barValues);
    const mesh = new InstancedMesh(
      g,
      new ShaderMaterial({
        glslVersion: GLSL3,
        vertexShader: BAR_VERTEX,
        fragmentShader: BAR_FRAGMENT,
        transparent: true,
        depthTest: false,
        uniforms: {
          ink: { value: rgb('ink') },
          gold: { value: rgb('gold') },
          paper: { value: rgb('paper') },
          ours: { value: rgb('heal') },
          theirs: { value: rgb('theirsLight') },
          empty: { value: rgb('panelLight') },
          courage: { value: rgb('oursLight') },
        },
      }),
      this.barValues.count
    );
    mesh.frustumCulled = false;
    mesh.renderOrder = 20;
    this.scene.add(mesh);
    return mesh;
  }

  /**
   * Put up what stands on the map now; call it when a building or obstacle changes.
   * `healthAt` gives the share of health left in a cell; without it all is unhurt.
   */
  syncStructures(healthAt: (col: number, row: number) => number = () => 1): void {
    const { cols, rows } = this.state;
    const standing: Record<StructureModel, Placed[]> = {
      wall: [],
      gate: [],
      tower: [],
      keep: [],
      stronghold: [],
    };
    const broken: Record<StructureModel, [Placed[], Placed[]]> = {
      wall: [[], []],
      gate: [[], []],
      tower: [[], []],
      keep: [[], []],
      stronghold: [[], []],
    };
    const perStep = (): Placed[][] => Array.from({ length: SITE_STEPS }, () => []);
    const rising: Record<Buildable, Placed[][]> = {
      wall: perStep(),
      gate: perStep(),
      tower: perStep(),
      keep: perStep(),
    };
    const trees: Placed[] = [];
    const rocks: Placed[] = [];
    this.fixedBlots.length = 0;
    const blot = (x: number, z: number, size: number): void => {
      this.fixedBlots.push(
        new Matrix4().makeScale(size, 1, size).setPosition(x + 0.5, 0.012, z + 0.5)
      );
    };
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const id = getCell(this.state, col, row)?.structureId as StructureModel | undefined;
        if (id && STRUCTURE_MODELS.includes(id)) {
          const build = getCell(this.state, col, row)?.build;
          const hurt = damageStep(healthAt(col, row));
          if (build !== undefined && id !== 'stronghold') {
            const step = Math.min(SITE_STEPS - 1, Math.floor(build * SITE_STEPS));
            rising[id][step].push({ col, row });
          } else if (hurt > 0) broken[id][hurt - 1].push({ col, row });
          else standing[id].push({ col, row });
          // The sun stands on the left, so the blot sticks out on the right.
          blot(col + 0.16, row + 0.06, id === 'stronghold' ? 1.8 : 1.16);
          continue;
        }
        if (isCleared(this.state, col, row)) continue;
        const type = terrainAt(this.terrain, cols, col, row);
        if (type === 'tree') trees.push({ col, row });
        else if (type === 'rock') rocks.push({ col, row });
        else continue;
        blot(col + 0.1, row + 0.06, 0.96);
      }
    }
    for (const { col, row, type } of this.border) {
      if (type !== 'tree') continue;
      trees.push({ col, row });
      blot(col + 0.1, row + 0.06, 0.96);
    }
    const put =
      (id: StructureModel) =>
      ({ col, row }: Placed, at: Object3D): void => {
        at.position.set(col + 0.5, 0, row + 0.5);
        if (id === 'stronghold') at.scale.multiplyScalar(STRONGHOLD_SIZE);
        // A gate between walls above and below it opens to the side.
        const across = getCell(this.state, col, row - 1) && getCell(this.state, col, row + 1);
        if (id === 'gate' && across) at.rotation.y = Math.PI / 2;
      };
    for (const id of STRUCTURE_MODELS) {
      this.crowds[id].set(standing[id], put(id));
      this.hurt[id].forEach((crowd, i) => crowd.set(broken[id][i], put(id)));
    }
    for (const id of BUILDABLE) {
      this.sites[id].forEach((crowd, step) => crowd.set(rising[id][step], put(id)));
    }
    const grow = ({ col, row }: Placed, at: Object3D): void => {
      at.position.set(
        col + 0.5 + (noise(col, row, 21) - 0.5) * 0.16,
        0,
        row + 0.5 + (noise(col, row, 22) - 0.5) * 0.16
      );
      at.rotation.y = (Math.floor(noise(col, row, 23) * 4) * Math.PI) / 2;
      at.scale.setScalar(0.86 + noise(col, row, 24) * 0.28);
    };
    this.crowds.tree.set(trees, grow);
    this.crowds.rock.set(rocks, grow);
  }

  /** Draw a frame with these pawns and arrows. */
  render(heroes: readonly Pawn[], raiders: readonly Pawn[], arrows: readonly Arrow[]): void {
    const stand = (pawn: Pawn, at: Object3D, pose: Vector4): void => {
      const swing = pawn.walked === null ? 0 : Math.sin(pawn.walked * Math.PI * 2);
      const hop = Math.abs(swing) * 0.06;
      at.position.set(pawn.x, hop - pawn.fallen * 0.1, pawn.z);
      at.rotation.y = pawn.turn;
      at.scale.setScalar(PAWN_SIZE);
      at.rotation.x = (-pawn.fallen * Math.PI) / 2;
      // Back over the shoulder first, then down in front.
      const blow = pawn.strike;
      const arm =
        blow < 0.35 ? -blow * 2.4 : blow < 0.6 ? -0.84 + (blow - 0.35) * 10 : 4.15 * (1 - blow);
      pose.set(swing * 0.75, blow > 0 ? arm : -swing * 0.3, pawn.flash, 0);
    };
    this.crowds.hero.set(heroes, stand);
    for (const held of HELD) {
      this.crowds[held].set(
        heroes.filter((p) => heldBy(p) === held),
        stand
      );
    }
    for (const armour of ARMOURS) {
      this.crowds[armour].set(
        heroes.filter((p) => p.armour === armour),
        stand
      );
    }
    const up = heroes.filter((p) => p.fallen === 0);
    this.crowds.chosen.set(
      up.filter((p) => p.selected),
      (p, at) => at.position.set(p.x, 0.02, p.z)
    );
    this.crowds.banner.set(
      up.filter((p) => p.guard && p.walked === null),
      (p, at) => at.position.set(p.x - 0.4, 0, p.z - 0.34)
    );
    this.crowds.alarm.set(
      up.filter((p) => p.alarm),
      (p, at) => at.position.set(p.x + 0.66, 1.2, p.z)
    );
    for (const kind of RAIDER_KINDS) {
      this.crowds[kind].set(
        raiders.filter((p) => (p.kind ?? 'raider') === kind),
        stand
      );
    }
    this.crowds.arrow.set(arrows, (a, at) => {
      at.position.set(a.x, a.y, a.z);
      if (!a.way) return;
      const way = new Vector3(a.way.x, a.way.y, a.way.z).normalize();
      at.quaternion.setFromUnitVectors(DOWN, way);
    });

    const pawns = [...heroes, ...raiders];
    let n = 0;
    for (const m of this.fixedBlots) this.blots.setMatrixAt(n++, m);
    for (const p of pawns) {
      const size = (p.kind === 'brute' ? 1.3 : 0.96) * (1 - p.fallen * 0.5);
      HELPER.matrix.makeScale(size, 1, size * 0.8).setPosition(p.x + 0.06, 0.02, p.z + 0.04);
      this.blots.setMatrixAt(n++, HELPER.matrix);
    }
    this.blots.count = n;
    this.blots.instanceMatrix.needsUpdate = true;

    n = 0;
    const bar = (p: Pawn, side: 0 | 1): void => {
      if (p.health === null || p.fallen > 0) return;
      this.bars.setMatrixAt(
        n,
        HELPER.matrix.identity().setPosition(p.x, p.kind === 'brute' ? 1.75 : 1.5, p.z)
      );
      this.barValues.setXYZW(n++, p.health, side, p.selected ? 1 : 0, p.morale ?? -1);
    };
    for (const { col, row, health } of this.scarred) {
      this.bars.setMatrixAt(n, HELPER.matrix.identity().setPosition(col + 0.5, 1.2, row + 0.5));
      this.barValues.setXYZW(n++, health, 2, 0, -1);
    }
    // The heroes last, so that no raider's bar ever covers theirs.
    for (const p of raiders) bar(p, 1);
    for (const p of heroes) bar(p, 0);
    this.bars.count = n;
    this.bars.instanceMatrix.needsUpdate = true;
    this.barValues.needsUpdate = true;
    this.renderer.render(this.scene, this.camera);
  }

  /** Give these structures a bar, so that it shows at a glance what to mend. */
  setHurt(hurt: readonly Hurt[]): void {
    this.scarred = hurt;
  }

  /** The light of a raid: 0 is day, 1 is dusk. */
  setDusk(share: number): void {
    this.dusk.set(1, 1 - 0.05 * share, 1 - 0.07 * share);
  }

  // --- Camera and touch -----------------------------------------------------

  resize(width: number, height: number): void {
    this.width = width;
    this.height = height;
    this.renderer.setSize(width, height);
    this.camera.aspect = width / height;
    this.placeCamera();
  }

  private placeCamera(): void {
    const view = { wide: this.wide, aspect: this.camera.aspect, ...this.covered };
    const { x, z } = keepInside(this.target, view, this.state.cols, this.state.rows);
    this.target.set(x, 0, z);
    const reach = reachOf(view);
    this.camera.position.set(
      this.target.x,
      Math.sin(TILT) * reach,
      this.target.z + Math.cos(TILT) * reach
    );
    this.camera.lookAt(this.target);
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
  }

  /** The point on the ground under a screen point (CSS pixels), in cells. */
  groundAt(x: number, y: number): { x: number; z: number } | null {
    RAY.setFromCamera(
      new Vector2((x / this.width) * 2 - 1, 1 - (y / this.height) * 2),
      this.camera
    );
    const hit = RAY.ray.intersectPlane(GROUND, new Vector3());
    return hit && { x: hit.x, z: hit.z };
  }

  /** Where a place on the map is on the screen, in CSS pixels. */
  screenAt(x: number, y: number, z: number): { x: number; y: number } {
    const p = new Vector3(x, y, z).project(this.camera);
    return { x: ((p.x + 1) / 2) * this.width, y: ((1 - p.y) / 2) * this.height };
  }

  /** Move the ground that was under one screen point to another one. */
  pan(fromX: number, fromY: number, toX: number, toY: number): void {
    const from = this.groundAt(fromX, fromY);
    const to = this.groundAt(toX, toY);
    if (!from || !to) return;
    this.target.x += from.x - to.x;
    this.target.z += from.z - to.z;
    this.placeCamera();
  }

  /** Zoom in (`factor` above 1) or out around a screen point. */
  zoomBy(factor: number, x: number, y: number): void {
    const before = this.groundAt(x, y);
    this.wide = Math.min(MAX_WIDE, Math.max(MIN_WIDE, this.wide / factor));
    this.placeCamera();
    const after = this.groundAt(x, y);
    if (!before || !after) return;
    this.target.x += before.x - after.x;
    this.target.z += before.z - after.z;
    this.placeCamera();
  }

  /**
   * Go a share of the way toward leaving room for what covers the screen at the top
   * and at the bottom (CSS pixels), such as an open panel; call it every frame. The
   * view itself only moves if it would otherwise show too much beyond the map.
   */
  leaveRoom(top: number, bottom: number, share = 1): void {
    const { covered, height } = this;
    // Before the page knows its size, the screen is a single dot high.
    const part = (px: number): number => Math.min(MOST_COVERED, px / height);
    covered.top += (part(top) - covered.top) * share;
    covered.bottom += (part(bottom) - covered.bottom) * share;
    this.placeCamera();
  }

  lookAt(x: number, z: number): void {
    this.target.set(x, 0, z);
    this.placeCamera();
  }

  /** Go a share of the way toward a place; call it every frame. */
  glideTo(x: number, z: number, share: number): void {
    this.target.x += (x - this.target.x) * share;
    this.target.z += (z - this.target.z) * share;
    this.placeCamera();
  }

  /** Give the memory on the graphics side back. */
  dispose(): void {
    this.scene.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      o.geometry.dispose();
      (o.material as ShaderMaterial).dispose();
    });
    this.skins.dispose();
    this.renderer.dispose();
    // Browsers allow few contexts at a time: do not wait for the garbage collector.
    this.renderer.forceContextLoss();
  }

  /** Numbers for the measurement: draw calls and triangles of the last frame. */
  stats(): { calls: number; triangles: number } {
    const { calls, triangles } = this.renderer.info.render;
    return { calls, triangles };
  }
}

const RAY = new Raycaster();
const GROUND = new Plane(new Vector3(0, 1, 0), 0);
