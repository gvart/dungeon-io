import type Phaser from 'phaser';
import { type Button, makeButton } from './Button';
import { isMuted, setMuted } from './sounds';

/** A small button with a speaker that silences the game, and shows whether it is silent. */
export function makeMuteButton(scene: Phaser.Scene, x: number, y: number): Button {
  const icon = () => (isMuted() ? 'muted' : 'sound');
  const button = makeButton(scene, {
    x,
    y,
    label: 'Sound',
    variant: 'secondary',
    icon: icon(),
    width: 84,
    height: 76,
    onClick: () => {
      setMuted(scene, !isMuted());
      button.setIcon(icon());
    },
  });
  return button;
}
