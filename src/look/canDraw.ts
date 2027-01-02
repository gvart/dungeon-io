import { PALETTE } from './palette';

/**
 * Whether this browser can draw the map: three.js needs WebGL 2. If not, the
 * page says so and leads back to the game, which runs without it.
 */
export function canDraw(host: HTMLElement): boolean {
  const gl = document.createElement('canvas').getContext('webgl2');
  if (gl) {
    // Browsers allow few contexts at a time: give this one back at once.
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return true;
  }
  const text = document.createElement('p');
  text.textContent = 'This browser cannot show the new look: it has no WebGL 2.';
  const link = document.createElement('a');
  link.href = window.location.pathname;
  link.textContent = 'Back to the game';
  link.style.color = PALETTE.gold;
  const box = document.createElement('div');
  box.style.cssText = `padding:80px 24px;font:20px/1.5 "Fortgion Pixel",sans-serif;text-align:center;color:${PALETTE.paper}`;
  box.append(text, link);
  host.append(box);
  return false;
}
