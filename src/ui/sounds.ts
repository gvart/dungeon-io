import type Phaser from 'phaser';
import { SOUND_RULES, type SoundDef, type SoundId, SOUNDS } from '../data/sounds';
import type { RaidEvent } from '../systems/raid';

export const MUTED_KEY = 'fortgion.muted.v1';

/** Key of a sound in the loader and its cache. */
export const soundKey = (id: SoundId): string => `sound-${id}`;

let muted: boolean | null = null;
const lastAt = new Map<SoundId, number>();

export function isMuted(): boolean {
  if (muted === null) {
    try {
      muted = localStorage.getItem(MUTED_KEY) === '1';
    } catch {
      muted = false;
    }
  }
  return muted;
}

/** Silence the game at once, or let it be heard again; remembered after a reload. */
export function setMuted(scene: Phaser.Scene, mute: boolean): void {
  muted = mute;
  if (mute) scene.sound.stopAll();
  try {
    localStorage.setItem(MUTED_KEY, mute ? '1' : '0');
  } catch {
    // Storage full or blocked: it holds until the page is closed.
  }
}

/** Forget the setting and what was heard, so that it is read from the storage again. */
export function resetSounds(): void {
  muted = null;
  lastAt.clear();
}

/**
 * Let a sound be heard, unless the game is muted or hidden, the browser still waits
 * for a first touch, the file is missing, or too much is heard already.
 */
export function playSound(scene: Phaser.Scene, id: SoundId, now = performance.now()): void {
  const manager = scene.sound;
  const key = soundKey(id);
  if (isMuted() || document.hidden || manager.locked || !scene.cache.audio.exists(key)) return;
  const { volume, gapMs = 0, varied, minor }: SoundDef = SOUNDS[id];
  if (now - (lastAt.get(id) ?? -Infinity) < gapMs) return;
  const playing = manager.getAllPlaying();
  if (playing.length >= SOUND_RULES.maxAtOnce) {
    if (minor) return;
    playing.find((s) => isMinor(s.key))?.destroy();
  }
  lastAt.set(id, now);
  const rate = varied ? 1 + (Math.random() * 2 - 1) * SOUND_RULES.pitchSpread : 1;
  manager.play(key, { volume, rate });
}

function isMinor(key: string): boolean {
  return Object.entries(SOUNDS as Record<SoundId, SoundDef>).some(
    ([id, def]) => def.minor && soundKey(id as SoundId) === key
  );
}

/** The sound of something that happens in a fight, or null. */
function soundOf(event: RaidEvent): SoundId | null {
  switch (event.type) {
    case 'raiderHit':
      return event.crit ? 'crit' : 'hit';
    case 'structureHit':
      return 'wallHit';
    case 'structureBroken':
      return 'wallBreak';
    case 'arrowShot':
      return 'arrow';
    case 'raiderFell':
    case 'heroFell':
      return event.type;
    default:
      return null;
  }
}

/** Let the events of a fight be heard. */
export function playFight(scene: Phaser.Scene, events: readonly RaidEvent[]): void {
  for (const event of events) {
    const id = soundOf(event);
    if (id) playSound(scene, id);
  }
}
