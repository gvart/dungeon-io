import Phaser from 'phaser';
import { GAME_HEIGHT, GAME_WIDTH } from './dimensions';
import { BootScene } from './scenes/Boot';
import { PreloadScene } from './scenes/Preload';
import { MainMenuScene } from './scenes/MainMenu';
import { FortressScene } from './scenes/Fortress';
import { ResultsScene } from './scenes/Results';

const config: Phaser.Types.Core.GameConfig = {
  type: Phaser.AUTO,
  parent: 'game',
  backgroundColor: '#0b0e14',
  scale: {
    parent: 'game',
    mode: Phaser.Scale.FIT,
    autoCenter: Phaser.Scale.CENTER_BOTH,
    width: GAME_WIDTH,
    height: GAME_HEIGHT,
    expandParent: true,
  },
  // Pixel-art friendly defaults; flip to false later if using smooth art.
  pixelArt: false,
  scene: [BootScene, PreloadScene, MainMenuScene, FortressScene, ResultsScene],
};

// Boot only when the real mount point exists. This keeps unit tests safe: they
// import scenes for their GAME_WIDTH/HEIGHT constants (which evaluates this
// module) and boot their own headless game, without a stray game booting here.
const mount = typeof document !== 'undefined' ? document.getElementById('game') : null;
const look = mount && new URLSearchParams(window.location.search).get('look');
if (mount && look === 'map') {
  // The real game with its map in the new look, also loaded only here.
  void import('./look/mapPage').then(({ startWithNewMap }) => startWithNewMap(boot));
} else if (mount && look !== null) {
  // The style test of the 2.5D look: its code is loaded only on this page.
  void import('./look/page').then(({ startStyleTest }) => startStyleTest(mount));
} else if (mount) {
  boot();
}

function boot(more: Phaser.Types.Core.GameConfig = {}): Phaser.Game {
  const game = new Phaser.Game({ ...config, ...more });
  // Mobile browsers settle their viewport (address bar) after load; refresh the
  // Scale Manager so the canvas bounds used for input mapping aren't stale.
  game.events.once(Phaser.Core.Events.READY, () => {
    const refresh = () => game.scale.refresh();
    setTimeout(refresh, 250);
    window.addEventListener('orientationchange', () => setTimeout(refresh, 100));
    window.addEventListener('pageshow', refresh);
  });
  return game;
}
