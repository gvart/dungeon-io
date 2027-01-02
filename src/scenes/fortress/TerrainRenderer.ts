import Phaser from 'phaser';
import { ROAD_TEX, TERRAIN_HEX, TERRAIN_TEX } from '../../ui/theme';
import { roadMask, type TerrainType } from '../../systems/terrain';

/**
 * Renders the procedurally-generated terrain into a single static
 * {@link Phaser.GameObjects.RenderTexture}. One GPU texture and one display
 * object is far cheaper on mobile than ~400 sprites and needs no per-object
 * camera-ignore bookkeeping (the whole layer lives in the map container).
 *
 * Every cell stamps a grass base first, then its feature on top: roads are
 * autotiled from their connected neighbors (see {@link roadMask}) so they join
 * up correctly; trees/rocks pick a deterministic variant; water replaces the
 * base. Cleared obstacles render as grass. A missing texture falls back to a
 * flat color so the build mode always renders.
 *
 * The texture lives only on the GPU: when a phone takes the WebGL context away and
 * gives it back, it is empty, so every cell is stamped again then.
 */
export class TerrainRenderer {
  private readonly rt?: Phaser.GameObjects.RenderTexture;
  private readonly terrain: readonly TerrainType[];
  private readonly cols: number;
  /** Cells whose tree or rock is gone, also those cleared since loading. */
  private readonly cleared: Set<number>;

  constructor(
    private readonly scene: Phaser.Scene,
    parent: Phaser.GameObjects.Container,
    terrain: readonly TerrainType[],
    cols: number,
    private readonly rows: number,
    private readonly cell: number,
    clearedIndices: readonly number[]
  ) {
    this.terrain = terrain;
    this.cols = cols;
    this.cleared = new Set(clearedIndices);

    // RenderTexture allocates a GPU render target on creation; skip it when
    // there is no renderer (e.g. the HEADLESS test environment) so the scene
    // still builds. Real WebGL/Canvas runs always have a renderer.
    if (!scene.game.renderer) return;

    this.rt = scene.add
      .renderTexture(0, 0, cols * cell, rows * cell)
      .setOrigin(0, 0)
      .setDepth(0);
    parent.add(this.rt);

    this.stampAll();

    const { renderer } = scene.game;
    const restored = Phaser.Renderer.Events.RESTORE_WEBGL;
    renderer.on(restored, this.stampAll, this);
    this.rt.once(Phaser.GameObjects.Events.DESTROY, () =>
      renderer.off(restored, this.stampAll, this)
    );
  }

  /** Re-stamp a single cell as open grass (after clearing an obstacle). */
  eraseCell(col: number, row: number): void {
    this.cleared.add(row * this.cols + col);
    this.stamp(col, row, 'grass');
  }

  private stampAll(): void {
    for (let row = 0; row < this.rows; row++) {
      for (let col = 0; col < this.cols; col++) {
        const i = row * this.cols + col;
        const raw = this.terrain[i] ?? 'grass';
        const isGone = this.cleared.has(i) && (raw === 'tree' || raw === 'rock');
        this.stamp(col, row, isGone ? 'grass' : raw);
      }
    }
  }

  private stamp(col: number, row: number, type: TerrainType): void {
    if (!this.rt) return;
    const x = col * this.cell;
    const y = row * this.cell;

    if (type === 'water') {
      this.put(TERRAIN_TEX.water[0], type, x, y);
      return;
    }

    // Grass base under everything else, so transparent road pieces blend in.
    this.put(TERRAIN_TEX.grass[0], 'grass', x, y);
    if (type === 'road') {
      this.put(ROAD_TEX[roadMask(this.terrain, this.cols, col, row)], 'road', x, y);
    } else if (type === 'tree' || type === 'rock') {
      const variants = TERRAIN_TEX[type];
      this.put(variants[this.variantIndex(col, row, variants.length)], type, x, y);
    }
  }

  /** Draw a tile texture, or a flat fallback color if the texture is missing. */
  private put(key: string, type: TerrainType, x: number, y: number): void {
    if (!this.rt) return;
    if (this.scene.textures.exists(key)) {
      this.rt.draw(key, x, y);
    } else {
      this.rt.fill(TERRAIN_HEX[type], 1, x, y, this.cell, this.cell);
    }
  }

  /** Stable variant choice per cell so the map is identical on every render. */
  private variantIndex(col: number, row: number, count: number): number {
    if (count <= 1) return 0;
    const h = (Math.imul(col, 73856093) ^ Math.imul(row, 19349663)) >>> 0;
    return h % count;
  }
}
