/** How fast fights are played: a setting of the player's, kept between visits. */

const SPEED_KEY = 'fortgion.speed.v1';

/** How many steps of the simulation pass in the time of one. */
export type FightSpeed = 1 | 2;

export function loadFightSpeed(): FightSpeed {
  try {
    return localStorage.getItem(SPEED_KEY) === '2' ? 2 : 1;
  } catch {
    return 1;
  }
}

export function saveFightSpeed(speed: FightSpeed): void {
  try {
    localStorage.setItem(SPEED_KEY, String(speed));
  } catch {
    // Storage full or blocked: it holds until the page is closed.
  }
}
