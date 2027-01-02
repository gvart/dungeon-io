// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type Phaser from 'phaser';
import { existsSync } from 'node:fs';
import { SOUND_IDS, SOUND_RULES, type SoundId } from '../src/data/sounds';
import type { RaidEvent } from '../src/systems/raid';
import { isMuted, playFight, playSound, resetSounds, setMuted, soundKey } from '../src/ui/sounds';

/** Stands in for a scene: remembers the sounds that start, which never end by themselves. */
function make() {
  const started: { key: string; rate: number }[] = [];
  let playing: { key: string; destroy(): void }[] = [];
  const missing = new Set<string>();
  const sound = {
    locked: false,
    getAllPlaying: () => playing,
    stopAll: () => (playing = []),
    play(key: string, { rate }: { rate: number }) {
      started.push({ key, rate });
      const one = { key, destroy: () => (playing = playing.filter((s) => s !== one)) };
      playing.push(one);
    },
  };
  const cache = { audio: { exists: (key: string) => !missing.has(key) } };
  const heard = () => started.map((s) => s.key.replace('sound-', ''));
  const scene = { sound, cache } as unknown as Phaser.Scene;
  return { scene, sound, missing, started, heard, count: () => playing.length };
}

beforeEach(() => {
  // jsdom has no localStorage under this Node version.
  const entries = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => entries.set(key, value),
  });
  resetSounds();
});

describe('the sounds of a fight', () => {
  it('have a file each', () => {
    for (const id of SOUND_IDS) expect(existsSync(`public/assets/sounds/${id}.mp3`)).toBe(true);
  });

  it('start once for each thing that happens', () => {
    const { scene, heard } = make();
    const events: RaidEvent[] = [
      { type: 'arrowShot', heroId: 'a', raiderId: 'r' },
      { type: 'raiderHit', raiderId: 'r', damage: 1, crit: false },
      { type: 'raiderHit', raiderId: 'r', damage: 1, crit: true },
      { type: 'raiderFell', raiderId: 'r' },
      { type: 'structureHit', cell: 1, damage: 1 },
      { type: 'structureBroken', cell: 1 },
      { type: 'heroHit', heroId: 'a', damage: 1 },
      { type: 'heroFell', heroId: 'a' },
    ];
    playFight(scene, events);
    expect(heard()).toEqual([
      'arrow',
      'hit',
      'crit',
      'raiderFell',
      'wallHit',
      'wallBreak',
      'heroFell',
    ]);
  });

  it('do not rattle when many blows land at once', () => {
    const { scene, started } = make();
    for (let i = 0; i < 20; i++) playSound(scene, 'hit', 1000);
    expect(started).toHaveLength(1);
    playSound(scene, 'hit', 1089);
    expect(started).toHaveLength(1);
    playSound(scene, 'hit', 1090);
    expect(started).toHaveLength(2);
    for (const { rate } of started) {
      expect(Math.abs(rate - 1)).toBeLessThanOrEqual(SOUND_RULES.pitchSpread);
    }
  });

  it('leave out minor ones when too much is heard, and never the horn', () => {
    const { scene, heard, count } = make();
    for (let i = 0; i < SOUND_RULES.maxAtOnce; i++) playSound(scene, 'hit', i * 100);
    playSound(scene, 'arrow', 5000);
    expect(heard()).not.toContain('arrow');
    playSound(scene, 'horn', 5000);
    playSound(scene, 'heroFell', 5000);
    expect(heard().slice(-2)).toEqual(['horn', 'heroFell']);
    expect(count()).toBe(SOUND_RULES.maxAtOnce);
  });
});

describe('silence', () => {
  const tryOne = (scene: Phaser.Scene, id: SoundId = 'horn') => playSound(scene, id);

  it('holds until the first touch, and where a file is missing', () => {
    const { scene, sound, missing, heard } = make();
    sound.locked = true;
    tryOne(scene);
    sound.locked = false;
    missing.add(soundKey('horn'));
    tryOne(scene);
    expect(heard()).toEqual([]);
    missing.clear();
    tryOne(scene);
    expect(heard()).toEqual(['horn']);
  });

  it('comes at once with the mute button, and survives a reload', () => {
    const { scene, heard, count } = make();
    tryOne(scene);
    setMuted(scene, true);
    expect(count()).toBe(0);
    tryOne(scene);
    resetSounds(); // as after a reload
    expect(isMuted()).toBe(true);
    tryOne(scene);
    expect(heard()).toEqual(['horn']);
    setMuted(scene, false);
    tryOne(scene);
    expect(heard()).toEqual(['horn', 'horn']);
  });
});
