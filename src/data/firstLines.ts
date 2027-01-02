/**
 * What the game says to somebody who plays for the first time, one line at a time.
 * Pure data; `src/systems/firstLines.ts` decides which is due. Each has at most two
 * lines, which have to fit the strip above the footer.
 */
export const FIRST_LINES = {
  /** No stronghold yet. */
  place: 'Tap Build, then Stronghold,\nthen a free spot on the map',
  /** It is rising, and nobody helps. */
  rising: 'Your stronghold is rising.\nTap a hero, then Assist, to help',
  /** Assist is chosen, but not yet where. */
  aim: 'Now tap the stronghold',
  /** It is rising, and a hero helps. */
  helped: 'Your stronghold is rising.\nYour hero is helping',
  /** It stands, and nobody has raided it. */
  raid: 'Ready. Tap Raid when you dare',
  /** The first break between two waves. */
  mend: "Mend and build now. Walls belong\non the raiders' way",
  /** Towers can be built, and there is none. */
  tower: 'A hero on guard\nbeside a tower shoots far',
  /** For somebody who knows all that. */
  noStronghold: 'Build a stronghold first',
  risingAgain: 'Your stronghold is rising',
  /** No raid is possible, whoever plays. */
  noWayIn: 'No way in for raiders:\nclear some trees',
} as const;

export type FirstLine = keyof typeof FIRST_LINES;
