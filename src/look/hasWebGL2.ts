/** Whether this browser can draw the map: three.js needs WebGL 2. */
export function hasWebGL2(): boolean {
  const gl = document.createElement('canvas').getContext('webgl2');
  // Browsers allow few contexts at a time: give this one back at once.
  gl?.getExtension('WEBGL_lose_context')?.loseContext();
  return !!gl;
}
