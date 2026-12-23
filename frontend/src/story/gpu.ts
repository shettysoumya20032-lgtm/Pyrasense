// Handing big things to the graphics card without holding the page up. Everything here goes in steps (see lazy.ts).
import * as THREE from 'three';
import type { Steps } from './lazy';

/**
 * A big picture, sent in strips of about 1.5 MB. Sent whole, a 2560-pixel one keeps the page waiting for 45 to 180 ms.
 * `t` is made from `bmp` and has not been used yet. It is complete after the last step; `bmp` stays open.
 */
export function* inStrips(r: THREE.WebGLRenderer, t: THREE.Texture, bmp: ImageBitmap): Steps {
  const { width, height } = bmp, rows = Math.max(16, Math.floor(400_000 / width)), mips = t.generateMipmaps, at = new THREE.Vector2();
  // three.js reads these settings back before the first strip, and an answer from the graphics card has to wait until it has
  // done everything else. They are nought unless somebody set them; saying so makes three.js remember them.
  const gl = r.getContext() as WebGL2RenderingContext, state = r.state as unknown as { pixelStorei(name: number, value: number): void };
  for (const k of [gl.UNPACK_ROW_LENGTH, gl.UNPACK_IMAGE_HEIGHT, gl.UNPACK_SKIP_PIXELS, gl.UNPACK_SKIP_ROWS, gl.UNPACK_SKIP_IMAGES]) state.pixelStorei(k, 0);
  t.source.dataReady = false; // make room for it only
  t.needsUpdate = true;
  r.initTexture(t);
  for (let y = 0; y < height; y += rows) {
    yield;
    const cut: { bmp?: ImageBitmap; failed?: boolean } = {};
    createImageBitmap(bmp, 0, y, width, Math.min(rows, height - y), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }).then((b) => { cut.bmp = b; }, () => { cut.failed = true; });
    while (!cut.bmp && !cut.failed) yield 'wait';
    if (!cut.bmp) throw new Error('a strip of a picture could not be cut');
    t.generateMipmaps = mips && y + rows >= height; // the smaller sizes are made once, after the last strip
    r.copyTextureToTexture(new THREE.Texture(cut.bmp), t, null, at.set(0, y));
    cut.bmp.close();
  }
  t.generateMipmaps = mips;
  t.source.dataReady = true;
}

/**
 * Get the shaders of `what` ready: the driver compiles them in the background, then their inputs are looked up, one shader
 * to a step. `target` is the picture they will draw into, if it is not the page.
 */
export function* shadersReady(r: THREE.WebGLRenderer, what: THREE.Object3D, cam: THREE.Camera, target: THREE.WebGLRenderTarget | null = null): Steps {
  let done = false;
  const before = r.getRenderTarget();
  r.setRenderTarget(target);
  r.compileAsync(what, cam).then(() => { done = true; }, () => { done = true; });
  r.setRenderTarget(before);
  yield;
  for (const until = performance.now() + 8000; !done && performance.now() < until;) yield 'wait';
  for (const p of [...(r.info.programs ?? [])]) { p.getUniforms(); p.getAttributes(); yield; }
}
