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
 * outer rows can always be brought out from under the UI.
 */
export class MapCamera {
  readonly minZoom: number;
  readonly maxZoom = 2;

  constructor(
    private readonly cam: Phaser.Cameras.Scene2D.Camera,
    private readonly mapWidth: number,
    private readonly mapHeight: number,
    private readonly insets: MapInsets
  ) {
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
    const bottom = this.insets.bottom / zoom;
    this.cam.setZoom(zoom);
    this.cam.setBounds(0, -top, this.mapWidth, this.mapHeight + top + bottom);
  }
}
