import * as THREE from 'three';

function hash2(ix: number, iy: number, seed: number): number {
  const n = Math.sin(ix * 127.1 + iy * 311.7 + seed * 74.7) * 43758.5453123;
  return n - Math.floor(n);
}

function smoothNoise(x: number, y: number, period: number, seed: number): number {
  const fx = ((x % period) + period) % period;
  const fy = ((y % period) + period) % period;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = (x0 + 1) % period;
  const y1 = (y0 + 1) % period;
  const tx = fx - x0;
  const ty = fy - y0;
  const sx = tx * tx * (3 - 2 * tx);
  const sy = ty * ty * (3 - 2 * ty);

  const a = hash2(x0, y0, seed);
  const b = hash2(x1, y0, seed);
  const c = hash2(x0, y1, seed);
  const d = hash2(x1, y1, seed);

  return (a * (1 - sx) + b * sx) * (1 - sy) + (c * (1 - sx) + d * sx) * sy;
}

/**
 * Tileable multi-octave fBM procedural noise (0..1)
 */
export function tileableFbm(u: number, v: number, seed: number = 11): number {
  let sum = 0;
  let amp = 0.52;
  let freq = 4;
  let norm = 0;
  for (let o = 0; o < 4; o++) {
    sum += smoothNoise(u * freq, v * freq, freq, seed + o * 17) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / norm;
}

export interface ProceduralSurfaceMaps {
  snowAlbedo: THREE.CanvasTexture;
  snowNormal: THREE.CanvasTexture;
  snowRoughness: THREE.CanvasTexture;
  trackAlbedo: THREE.CanvasTexture;
  trackNormal: THREE.CanvasTexture;
  iceNormal: THREE.CanvasTexture;
  iceRoughness: THREE.CanvasTexture;
  dispose: () => void;
}

function buildNormalFromHeights(
  heights: Float32Array,
  size: number,
  strength: number,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const data = img.data;

  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const hL = heights[y * size + xm];
      const hR = heights[y * size + xp];
      const hD = heights[yp * size + x];
      const hU = heights[ym * size + x];

      const dx = (hL - hR) * strength;
      const dy = (hU - hD) * strength;
      const dz = 1.0;
      const invLen = 1 / Math.hypot(dx, dy, dz);

      const idx = (y * size + x) * 4;
      data[idx] = Math.round((dx * invLen * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round((dy * invLen * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round((dz * invLen * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates all procedural PBR maps (noise albedo, pressed-in track normal map,
 * ice vs matte roughness maps) with zero external file dependencies.
 */
export function createProceduralSurfaceMaps(
  maxAnisotropy: number,
): ProceduralSurfaceMaps {
  const size = 128;
  const snowHeights = new Float32Array(size * size);
  const trackHeights = new Float32Array(size * size);
  const iceHeights = new Float32Array(size * size);

  const snowCanvas = document.createElement('canvas');
  snowCanvas.width = size;
  snowCanvas.height = size;
  const snowCtx = snowCanvas.getContext('2d')!;
  const snowImg = snowCtx.createImageData(size, size);

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const roughCtx = roughCanvas.getContext('2d')!;
  const roughImg = roughCtx.createImageData(size, size);

  const trackCanvas = document.createElement('canvas');
  trackCanvas.width = size;
  trackCanvas.height = size;
  const trackCtx = trackCanvas.getContext('2d')!;
  const trackImg = trackCtx.createImageData(size, size);

  const iceRoughCanvas = document.createElement('canvas');
  iceRoughCanvas.width = size;
  iceRoughCanvas.height = size;
  const iceRoughCtx = iceRoughCanvas.getContext('2d')!;
  const iceRoughImg = iceRoughCtx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = (y * size + x) * 4;

      // 1. Textured snow-frosted meadow noise height & albedo
      const n = tileableFbm(u, v, 7);
      const micro = tileableFbm(u * 2.0, v * 2.0, 29);
      const sparkle = hash2(x, y, 53) > 0.995 ? 0.12 : 0;
      const h = n * 0.78 + micro * 0.22;
      snowHeights[y * size + x] = h;

      // Albedo stays near white so instanceColor tints cleanly without muddying
      const lum = Math.round(218 + h * 34 + sparkle * 32);
      snowImg.data[idx] = Math.min(255, lum - 2);
      snowImg.data[idx + 1] = Math.min(255, lum + 3);
      snowImg.data[idx + 2] = Math.min(255, lum + 8);
      snowImg.data[idx + 3] = 255;

      // Smooth silky snow/soil roughness (0.58 frosty sheen .. 0.92 matte snow/soil)
      const frostMask = Math.max(0, Math.min(1, (n - 0.50) * 2.1));
      const roughVal = Math.round(
        (0.92 * (1 - frostMask) + 0.58 * frostMask - sparkle * 0.35) * 255,
      );
      roughImg.data[idx] = roughVal;
      roughImg.data[idx + 1] = roughVal;
      roughImg.data[idx + 2] = roughVal;
      roughImg.data[idx + 3] = 255;

      // 2. Pressed-in track / stepping groove heightfield for strong normal-map depth
      const grooveLeft = Math.exp(-Math.pow((u - 0.28) * 14, 2));
      const grooveRight = Math.exp(-Math.pow((u - 0.72) * 14, 2));
      const tread = 0.5 + 0.5 * Math.sin(v * Math.PI * 16);
      const ridge =
        (Math.exp(-Math.pow((u - 0.19) * 22, 2)) +
          Math.exp(-Math.pow((u - 0.37) * 22, 2)) +
          Math.exp(-Math.pow((u - 0.63) * 22, 2)) +
          Math.exp(-Math.pow((u - 0.81) * 22, 2))) *
        0.24;
      const trackH =
        0.65 + n * 0.2 + ridge - (grooveLeft + grooveRight) * (0.48 + tread * 0.12);
      trackHeights[y * size + x] = trackH;

      const tShade = Math.round(170 + trackH * 72);
      trackImg.data[idx] = Math.min(255, tShade - 6);
      trackImg.data[idx + 1] = Math.min(255, tShade - 2);
      trackImg.data[idx + 2] = Math.min(255, tShade + 10);
      trackImg.data[idx + 3] = 255;

      // 3. Lake ice ripples (very glossy low roughness 0.06..0.24 with frosted edge noise)
      const ripple =
        Math.sin(u * Math.PI * 8 + n * 3.0) * 0.5 +
        Math.cos(v * Math.PI * 10 - micro * 2.5) * 0.5;
      iceHeights[y * size + x] = 0.5 + ripple * 0.18 + micro * 0.12;
      const iceR = Math.round((0.08 + Math.max(0, micro - 0.45) * 0.32) * 255);
      iceRoughImg.data[idx] = iceR;
      iceRoughImg.data[idx + 1] = iceR;
      iceRoughImg.data[idx + 2] = iceR;
      iceRoughImg.data[idx + 3] = 255;
    }
  }

  snowCtx.putImageData(snowImg, 0, 0);
  roughCtx.putImageData(roughImg, 0, 0);
  trackCtx.putImageData(trackImg, 0, 0);
  iceRoughCtx.putImageData(iceRoughImg, 0, 0);

  const setup = (tex: THREE.CanvasTexture, isColor: boolean) => {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = Math.min(8, Math.max(1, maxAnisotropy));
    tex.needsUpdate = true;
    return tex;
  };

  const snowAlbedo = setup(new THREE.CanvasTexture(snowCanvas), true);
  const snowRoughness = setup(new THREE.CanvasTexture(roughCanvas), false);
  const snowNormal = setup(buildNormalFromHeights(snowHeights, size, 2.1), false);

  const trackAlbedo = setup(new THREE.CanvasTexture(trackCanvas), true);
  const trackNormal = setup(buildNormalFromHeights(trackHeights, size, 4.8), false);

  const iceNormal = setup(buildNormalFromHeights(iceHeights, size, 1.5), false);
  const iceRoughness = setup(new THREE.CanvasTexture(iceRoughCanvas), false);

  const dispose = () => {
    snowAlbedo.dispose();
    snowNormal.dispose();
    snowRoughness.dispose();
    trackAlbedo.dispose();
    trackNormal.dispose();
    iceNormal.dispose();
    iceRoughness.dispose();
  };

  return {
    snowAlbedo,
    snowNormal,
    snowRoughness,
    trackAlbedo,
    trackNormal,
    iceNormal,
    iceRoughness,
    dispose,
  };
}
