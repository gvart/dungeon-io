// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { canDraw } from './canDraw';

describe('canDraw', () => {
  afterEach(() => vi.restoreAllMocks());

  it('says so and leads back to the game where WebGL 2 is missing', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const host = document.createElement('div');
    expect(canDraw(host)).toBe(false);
    expect(host.textContent).toContain('no WebGL 2');
    expect(host.querySelector('a')?.getAttribute('href')).toBe(window.location.pathname);
  });

  it('leaves the page alone and gives the context back where it is there', () => {
    const loseContext = vi.fn();
    const gl = { getExtension: () => ({ loseContext }) } as unknown as WebGL2RenderingContext;
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(gl as never);
    const host = document.createElement('div');
    expect(canDraw(host)).toBe(true);
    expect(host.childNodes.length).toBe(0);
    expect(loseContext).toHaveBeenCalledOnce();
  });
});
