/**
 * The colours of Fortgion's pixel 2.5D look. Every texture, model and menu takes
 * its colours from here. Pure data, no engine code.
 *
 * Blue is ours, red is theirs, gold is what can be tapped or won. On the map the
 * sides also differ in brightness, for greyscale and colour-blind eyes: heroes
 * are mostly `oursPale` (lighter than any ground), raiders `theirsDeep` (darker).
 */
export const PALETTE = {
  ink: '#1a1423',
  panel: '#2b2438',
  panelLight: '#4b4066',
  paper: '#fff4dc',
  mist: '#b9aecb',

  grassDark: '#3f7a35',
  grass: '#5b9e3e',
  grassLight: '#7fbf4a',
  leafDark: '#1f5a3c',
  leaf: '#2f8048',
  leafLight: '#55a84f',
  dirtDark: '#8a5c35',
  dirt: '#b58048',
  dirtLight: '#d6a765',
  waterDark: '#1f5f86',
  water: '#2f8fb0',
  waterLight: '#6fd0d8',

  stoneDark: '#55526a',
  stone: '#858396',
  stoneLight: '#b3b0bb',
  stoneShine: '#d8d4d2',
  woodDark: '#4a2c1e',
  wood: '#7b4a2a',
  woodLight: '#b0713a',

  oursDark: '#23479a',
  ours: '#3b7de0',
  oursLight: '#7db8ff',
  oursPale: '#c4e4ff',
  theirsDeep: '#6e1526',
  theirsDark: '#8c2331',
  theirs: '#d8432f',
  theirsLight: '#ff8a5c',
  goldDark: '#b5701f',
  gold: '#f2b632',
  goldLight: '#ffe07a',
  heal: '#8be04e',
  skin: '#e0a878',
  haze: '#2b6f80',
} as const;

export type Colour = keyof typeof PALETTE;
