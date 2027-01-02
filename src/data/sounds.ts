/** The sounds of the game: how loud each one is and how often it may be heard. */
export interface SoundDef {
  /** `[0, 1]`. */
  volume: number;
  /** Not again before this long (ms), so that many blows at once do not rattle. */
  gapMs?: number;
  /** Comes often: its pitch varies a little, so that it does not tire. */
  varied?: boolean;
  /** Left out first when too much is to be heard at once. */
  minor?: boolean;
}

export const SOUNDS = {
  horn: { volume: 0.8 },
  volley: { volume: 0.7 },
  rally: { volume: 0.7 },
  hit: { volume: 0.45, gapMs: 90, varied: true, minor: true },
  crit: { volume: 0.6, gapMs: 150, varied: true },
  arrow: { volume: 0.45, gapMs: 120, varied: true, minor: true },
  wallHit: { volume: 0.45, gapMs: 140, varied: true, minor: true },
  wallBreak: { volume: 0.8 },
  raiderFell: { volume: 0.6, gapMs: 110, varied: true },
  heroFell: { volume: 0.9 },
  waveWon: { volume: 0.8 },
  lost: { volume: 0.8 },
  build: { volume: 0.6 },
  tap: { volume: 0.4 },
} satisfies Record<string, SoundDef>;

export type SoundId = keyof typeof SOUNDS;

export const SOUND_IDS = Object.keys(SOUNDS) as SoundId[];

export const SOUND_RULES = {
  /** With so many sounds at once, minor ones are left out. */
  maxAtOnce: 8,
  /** By how much the pitch of a varied sound goes up or down. */
  pitchSpread: 0.06,
};
