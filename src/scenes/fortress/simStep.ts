/** Fixed simulation step (ms) — the deterministic world tick runs at 10 Hz. */
export const STEP_MS = 100;
/** Max catch-up steps per frame; excess backlog is dropped (no spiral of death). */
export const MAX_STEPS_PER_FRAME = 5;
