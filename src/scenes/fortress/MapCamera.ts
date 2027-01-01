import Phaser from 'phaser';
import { GAME_HEIGHT, GAME_WIDTH } from '../../dimensions';

/** Time scale of a camera glide: most of the way is covered in twice this. */
const GLIDE_MS = 350;

/** Height (design px) of the UI that always covers the top and bottom of the map. */
export interface MapInsets {
  top: number;
  bottom: number;
}

/**
 * Pan/zoom controller for the map camera. Owns bounds and zoom clamping; the
 * scene drives it from its pointer/gesture state machine via the primitive
 * `panBy` / `zoomBy` ops (keeping the gesture bookkeeping in one place).
 *
 * `MIN_ZOOM` is derived from the map/viewport ratio so the map always covers the
 * screen — otherwise `setBounds` clamping fights an over-zoomed-out camera.
 *
 * The map can be panned past its top and bottom edge by the insets, so that its
 * outer rows can always be brought out from under the UI. An open panel covers
 * more of the bottom; `update` makes room for it.
 */
export class MapCamera {
  readonly minZoom: number;
  readonly maxZoom = 2;
  /** Room left at the bottom right now; more than the inset while a panel is open. */
  private bottom: number;

  constructor(
    private readonly cam: Phaser.Cameras.Scene2D.Camera,
    private readonly mapWidth: number,
    private readonly mapHeight: number,
    private readonly insets: MapInsets
  ) {
    this.bottom = insets.bottom;
    this.minZoom = Math.max(GAME_WIDTH / mapWidth, GAME_HEIGHT / mapHeight);
    this.setZoom(Phaser.Math.Clamp(1, this.minZoom, this.maxZoom));
    cam.centerOn(mapWidth / 2, mapHeight / 2);
  }

  /** Pan by a screen-space delta (kept 1:1 with the finger at any zoom). */
  panBy(dxScreen: number, dyScreen: number): void {
    this.cam.scrollX -= dxScreen / this.cam.zoom;
    this.cam.scrollY -= dyScreen / this.cam.zoom;
  }

  /** Glide toward centering a world point; call it every frame. */
  glideTo(x: number, y: number, dtMs: number): void {
    const target = this.cam.getScroll(x, y);
    const share = 1 - Math.exp(-dtMs / GLIDE_MS);
    this.cam.scrollX += (target.x - this.cam.scrollX) * share;
    this.cam.scrollY += (target.y - this.cam.scrollY) * share;
  }

  /**
   * Leave room for what covers the bottom of the screen; call it every frame.
   * `covered` is the height of an open panel, or 0. There is room for a panel at
   * once; when it closes, a map that was dragged up further glides back.
   */
  update(dtMs: number, covered: number): void {
    const target = Math.max(this.insets.bottom, covered);
    if (target === this.bottom) return;
    if (target < this.bottom) {
      // Start from where the map is, not from how far it could have been dragged.
      const { scrollY, height, zoom } = this.cam;
      const lowest = scrollY + (height / 2) * (1 + 1 / zoom);
      const used = Math.min(this.bottom, (lowest - this.mapHeight) * zoom);
      const left = (used - target) * Math.exp(-dtMs / GLIDE_MS);
      this.bottom = left < 1 ? target : target + left;
    } else {
      this.bottom = target;
    }
    this.setZoom(this.cam.zoom);
  }

  /** Multiply zoom by `factor`, keeping the world point under (sx,sy) fixed. */
  zoomBy(factor: number, sx: number, sy: number): void {
    const target = Phaser.Math.Clamp(this.cam.zoom * factor, this.minZoom, this.maxZoom);
    if (target === this.cam.zoom) return;
    // Not by `getWorldPoint`: until the next frame it mixes the old zoom with the new.
    const shift = 1 / this.cam.zoom - 1 / target;
    this.cam.scrollX += (sx - this.cam.width / 2) * shift;
    this.cam.scrollY += (sy - this.cam.height / 2) * shift;
    this.setZoom(target);
  }

  /** The insets are fixed on the screen, so the bounds in the world follow the zoom. */
  private setZoom(zoom: number): void {
    const top = this.insets.top / zoom;
    const bottom = this.bottom / zoom;
    this.cam.setZoom(zoom);
    this.cam.setBounds(0, -top, this.mapWidth, this.mapHeight + top + bottom);
  }
}
