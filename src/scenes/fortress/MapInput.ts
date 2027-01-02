import Phaser from 'phaser';
import type { MapCamera } from './MapCamera';

/** Movement past this (design px) turns a press into a pan, not a tap. */
const DRAG_THRESHOLD = 12;
/** A press longer than this isn't a tap. */
const TAP_MAX_MS = 350;

type Gesture = 'none' | 'pending' | 'pan' | 'pinch';

/** What the scene decides about a touch. */
export interface MapInputHost {
  /** Whether a press lands on the HUD, a panel or a button instead of the map. */
  isOverUi(p: Phaser.Input.Pointer): boolean;
  /** The player pans or zooms the map. */
  onMapMoved(): void;
  /** A tap on the map. */
  onTap(p: Phaser.Input.Pointer): void;
}

/**
 * Turns touches, mouse and wheel into pans, zooms and taps on the map. Created
 * anew with each visit to the scene.
 */
export class MapInput {
  private gesture: Gesture = 'none';
  /** Pointers that were pressed on the UI: they never move or tap the map. */
  private readonly uiPointers = new Set<number>();
  private downX = 0;
  private downY = 0;
  private pinchPrevDist = 0;

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly mapCam: MapCamera,
    private readonly host: MapInputHost
  ) {
    const { input } = scene;
    input.addPointer(2);
    input.on('pointerdown', (p: Phaser.Input.Pointer) => this.onPointerDown(p));
    input.on('pointermove', (p: Phaser.Input.Pointer) => this.onPointerMove(p));
    input.on('pointerup', (p: Phaser.Input.Pointer) => this.onPointerUp(p));
    input.on('wheel', (p: Phaser.Input.Pointer, _o: unknown, _dx: number, dy: number) => {
      this.host.onMapMoved();
      this.mapCam.zoomBy(dy > 0 ? 0.9 : 1.1, p.x, p.y);
    });
  }

  /** Whether a finger is down that was not pressed on the UI. */
  private isOnMap(p: Phaser.Input.Pointer): boolean {
    return p.isDown && !this.uiPointers.has(p.id);
  }

  private twoDown(): boolean {
    return this.isOnMap(this.scene.input.pointer1) && this.isOnMap(this.scene.input.pointer2);
  }

  private onPointerDown(p: Phaser.Input.Pointer): void {
    // A thumb on a button must not turn into half of a pinch.
    this.uiPointers.delete(p.id);
    if (this.host.isOverUi(p)) {
      this.uiPointers.add(p.id);
      return;
    }
    if (this.twoDown()) {
      this.gesture = 'pinch';
      this.pinchPrevDist = this.pointerDistance();
      return;
    }
    this.gesture = 'pending';
    this.downX = p.x;
    this.downY = p.y;
  }

  private onPointerMove(p: Phaser.Input.Pointer): void {
    if (this.uiPointers.has(p.id)) return;
    if (this.twoDown()) {
      this.gesture = 'pinch';
      this.host.onMapMoved();
      const d = this.pointerDistance();
      if (this.pinchPrevDist > 0) {
        const midX = (this.scene.input.pointer1.x + this.scene.input.pointer2.x) / 2;
        const midY = (this.scene.input.pointer1.y + this.scene.input.pointer2.y) / 2;
        this.mapCam.zoomBy(d / this.pinchPrevDist, midX, midY);
      }
      this.pinchPrevDist = d;
      return;
    }
    if (this.gesture === 'pinch') return;
    if (this.gesture === 'pending') {
      if (Phaser.Math.Distance.Between(p.x, p.y, this.downX, this.downY) > DRAG_THRESHOLD) {
        this.gesture = 'pan';
        this.host.onMapMoved();
      }
    }
    if (this.gesture === 'pan') {
      this.mapCam.panBy(p.x - p.prevPosition.x, p.y - p.prevPosition.y);
    }
  }

  private onPointerUp(p: Phaser.Input.Pointer): void {
    if (this.uiPointers.delete(p.id)) return;
    const stillDown =
      this.isOnMap(this.scene.input.pointer1) || this.isOnMap(this.scene.input.pointer2);
    if (this.gesture === 'pinch') {
      this.pinchPrevDist = 0;
      if (!stillDown) this.gesture = 'none';
      return;
    }
    if (this.gesture === 'pan') {
      if (!stillDown) this.gesture = 'none';
      return;
    }
    if (this.gesture === 'pending') {
      const moved = Phaser.Math.Distance.Between(p.x, p.y, this.downX, this.downY);
      // The touch's own times: the scene's clock moves once per frame, so one
      // slow frame would turn a short tap into a long press.
      if (p.upTime - p.downTime < TAP_MAX_MS && moved < DRAG_THRESHOLD) {
        this.host.onTap(p);
      }
      this.gesture = 'none';
    }
  }

  private pointerDistance(): number {
    return Phaser.Math.Distance.Between(
      this.scene.input.pointer1.x,
      this.scene.input.pointer1.y,
      this.scene.input.pointer2.x,
      this.scene.input.pointer2.y
    );
  }
}
