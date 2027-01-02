/**
 * Versioned localStorage persistence for the fortress layout.
 *
 * Serialization is intentionally **compact**: browsers cap localStorage at a few
 * MB shared across all keys, so we never store the full flat cell array (mostly
 * nulls) nor the terrain (it is regenerated from `seed`). Instead we persist a
 * sparse list of placed structures plus the seed, level, cleared obstacles and
 * resources, and rebuild the grid on load.
 *
 * The pure `serialize` / `deserialize` helpers are unit-tested; the
 * `save` / `load` wrappers add localStorage access with try/catch (private mode
 * / quota safety).
 */

import { createInitialFortress, type FortressState, indexOf } from './grid';
import { randomSeed } from './rng';

export const SAVE_KEY = 'fortgion.save.v3';
/**
 * Previous save keys, migrated forward on first load. Version 2 is kept after that,
 * for an older build, or if the new save should ever be unreadable.
 */
const SAVE_KEY_V2 = 'fortgion.save.v2';
const SAVE_KEY_V1 = 'fortgion.save.v1';
export const SAVE_VERSION = 3;

/**
 * One placed structure: `[col, row, structureId]`, then `build` if it is still
 * under construction (in `[0, 1)`) or damaged, then `damage` if it is damaged.
 * Version 2 is the same without `damage`, so it loads as it is.
 */
type PlacedTuple = [col: number, row: number, id: string, build?: number, damage?: number];

/** Compact on-disk shape. Terrain is regenerated from `seed`, never stored. */
export interface SaveData {
  v: number;
  cols: number;
  rows: number;
  resources: number;
  level: number;
  seed: number;
  cleared: number[];
  placed: PlacedTuple[];
}

/** Flatten a fortress into the compact, sparse save shape. */
export function serialize(state: FortressState): SaveData {
  const placed: PlacedTuple[] = [];
  for (let row = 0; row < state.rows; row++) {
    for (let col = 0; col < state.cols; col++) {
      const cell = state.cells[indexOf(state, col, row)];
      if (!cell) continue;
      if (cell.damage) {
        placed.push([col, row, cell.structureId, cell.build ?? 1, cell.damage]);
      } else if (cell.build !== undefined && cell.build < 1) {
        placed.push([col, row, cell.structureId, cell.build]);
      } else {
        placed.push([col, row, cell.structureId]);
      }
    }
  }
  return {
    v: SAVE_VERSION,
    cols: state.cols,
    rows: state.rows,
    resources: state.resources,
    level: state.level,
    seed: state.seed,
    cleared: [...state.cleared],
    placed,
  };
}

function isValidSave(data: unknown): data is SaveData {
  if (typeof data !== 'object' || data === null) return false;
  const d = data as Record<string, unknown>;
  if (d.v !== SAVE_VERSION && d.v !== 2) return false;
  if (typeof d.cols !== 'number' || typeof d.rows !== 'number') return false;
  if (typeof d.resources !== 'number') return false;
  if (typeof d.level !== 'number' || typeof d.seed !== 'number') return false;
  if (!Array.isArray(d.cleared) || !d.cleared.every((c) => typeof c === 'number')) return false;
  if (!Array.isArray(d.placed)) return false;
  return d.placed.every(
    (p) =>
      Array.isArray(p) &&
      p.length >= 3 &&
      p.length <= 5 &&
      typeof p[0] === 'number' &&
      typeof p[1] === 'number' &&
      typeof p[2] === 'string' &&
      p.slice(3).every((n) => typeof n === 'number' && Number.isFinite(n))
  );
}

/**
 * Rebuild a full fortress from compact save data, or `null` if the data is
 * malformed / a different version. Out-of-bounds placed entries are ignored
 * defensively.
 */
export function deserialize(data: unknown): FortressState | null {
  if (!isValidSave(data)) return null;
  const { cols, rows, resources, level, seed, cleared, placed } = data;
  const state: FortressState = {
    cols,
    rows,
    resources,
    level,
    seed,
    cleared: cleared.filter((i) => i >= 0 && i < cols * rows),
    cells: new Array(cols * rows).fill(null),
  };
  for (const tuple of placed) {
    const [col, row, structureId, build, damage] = tuple;
    if (col < 0 || col >= cols || row < 0 || row >= rows) continue;
    const i = indexOf(state, col, row);
    if (state.cells[i] !== null) continue;
    state.cells[i] = {
      structureId,
      ...(build !== undefined && build < 1 && { build: Math.max(0, build) }),
      ...(damage !== undefined && damage > 0 && { damage }),
    };
  }
  return state;
}

/**
 * Migrate a legacy v1 save. The v1 grid was a small 7×9 with an auto-placed
 * center and no terrain; those placements don't map onto the new 16×24
 * procedural map (and the stronghold is now player-built), so we keep only the
 * player's resources and otherwise start fresh with a new seed.
 */
function migrateV1(raw: string): FortressState | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) return null;
  const d = parsed as Record<string, unknown>;
  if (d.v !== 1) return null;
  const fresh = createInitialFortress(randomSeed());
  if (typeof d.resources === 'number') fresh.resources = d.resources;
  return fresh;
}

/** Persist the fortress. Swallows storage errors (private mode / quota). */
export function saveFortress(state: FortressState): void {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(serialize(state)));
  } catch {
    // Storage unavailable (private mode / quota) — fail silently; the in-memory
    // fortress still works for the session.
  }
}

/** Read a stored save, or `null` if it is broken or of an unknown version. */
function parseSave(raw: string): FortressState | null {
  try {
    return deserialize(JSON.parse(raw));
  } catch {
    return null;
  }
}

/**
 * Bring the newest older save forward. The old one goes only once the new one is
 * really written (or if it was broken), so that a full storage loses nothing.
 */
function migrateOlder(): FortressState | null {
  for (const [key, read] of [
    [SAVE_KEY_V2, parseSave],
    [SAVE_KEY_V1, migrateV1],
  ] as const) {
    const raw = localStorage.getItem(key);
    if (raw === null) continue;
    const state = read(raw);
    if (state) saveFortress(state);
    const moved = localStorage.getItem(SAVE_KEY) !== null;
    if (!state || (moved && key !== SAVE_KEY_V2)) localStorage.removeItem(key);
    return state;
  }
  return null;
}

/**
 * Load and rebuild the fortress, or `null` when absent. A corrupt or
 * wrong-version save is cleared so it can't brick future loads, and an older one
 * steps in if there is one. Older saves are migrated forward.
 */
export function loadFortress(): FortressState | null {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (raw === null) return migrateOlder();
    const state = parseSave(raw);
    if (state) return state;
    clearSave();
    return migrateOlder();
  } catch {
    return null; // storage unavailable
  }
}

/** Load the saved fortress, or create a fresh one if none/invalid. */
export function loadOrCreateFortress(): FortressState {
  return loadFortress() ?? createInitialFortress();
}

export function clearSave(): void {
  try {
    localStorage.removeItem(SAVE_KEY);
  } catch {
    // ignore
  }
}
