/**
 * How many heroes a fortress can house. Pure data; structures add to it with
 * their own `heroPlaces` in the structure catalog.
 *
 * Each hero more is worth about one more wave, so places have to be earned.
 */
export const HERO_PLACES = {
  /** Places that are always there. */
  base: 3,
  /** Added for each fortress level, the first included. */
  perLevel: 1,
  /** Never more than this, however many keeps there are. */
  max: 8,
} as const;
