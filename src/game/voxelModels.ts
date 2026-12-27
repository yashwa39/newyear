import * as THREE from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';
import {
  FLOWER_CONFIGS,
  type FlowerType,
  MEADOW_GRID_RADIUS,
  POND_CENTER,
  POND_RADIUS,
  VOXEL_STEP_HEIGHT,
  groundHeightAt,
  groundStepAt,
  isPointInPond,
} from './wishRules';
import type { ProceduralSurfaceMaps } from './proceduralMaps';
import { createVolumetricBeamMaterial } from './postFx';
import { CRYSTAL_ANCHORS, LANTERN_COORDS } from './interactions';

export function detectSoftwareGl(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function seededRand(seed: number): number {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

/**
 * Generates a subtle radial soft shadow texture procedurally (no external assets).
 */
export function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(
      size / 2,
      size / 2,
      size * 0.06,
      size / 2,
      size / 2,
      size * 0.48,
    );
    grad.addColorStop(0, 'rgba(6, 9, 24, 0.62)');
    grad.addColorStop(0.55, 'rgba(6, 9, 24, 0.28)');
    grad.addColorStop(1, 'rgba(6, 9, 24, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export interface SkyDomeRig {
  group: THREE.Group;
  update: (time: number) => void;
  dispose: () => void;
}

export function buildTwilightSky(): SkyDomeRig {
  const group = new THREE.Group();

  // Gradient twilight dome shader (deep indigo -> twilight violet -> warm lilac horizon)
  const skyGeo = new THREE.SphereGeometry(140, 28, 20);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uTopColor: { value: new THREE.Color('#0c102a') },
      uMidColor: { value: new THREE.Color('#1d204b') },
      uHorizonColor: { value: new THREE.Color('#47356e') },
      uGlowColor: { value: new THREE.Color('#8e6cb8') },
    },
    vertexShader: `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uTopColor;
      uniform vec3 uMidColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uGlowColor;
      varying vec3 vWorldPos;
      void main() {
        vec3 dir = normalize(vWorldPos);
        float h = clamp(dir.y * 0.5 + 0.5, 0.0, 1.0);
        float t1 = smoothstep(0.32, 0.56, h);
        float t2 = smoothstep(0.56, 0.92, h);
        vec3 col = mix(uHorizonColor, uMidColor, t1);
        col = mix(col, uTopColor, t2);
        // Subtle warm-lilac twilight horizon band + gentle aurora shimmer
        float band = exp(-pow((dir.y - 0.06) * 5.2, 2.0));
        float aurora = 0.5 + 0.5 * sin(dir.x * 5.5 + uTime * 0.25 + sin(dir.z * 3.0) * 1.4);
        col += uGlowColor * band * (0.22 + 0.1 * aurora);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const dome = new THREE.Mesh(skyGeo, skyMat);
  group.add(dome);

  // Warm voxel moon perched in upper-back sky (visible in high zoom / title pan)
  const moonGroup = new THREE.Group();
  moonGroup.position.set(-28, 34, -56);
  const moonMat = new THREE.MeshBasicMaterial({ color: '#fff0c4' });
  const moonCore = new THREE.Mesh(new THREE.BoxGeometry(7.2, 7.2, 2.2), moonMat);
  moonGroup.add(moonCore);
  const haloMat = new THREE.MeshBasicMaterial({
    color: '#ffe1a3',
    transparent: true,
    opacity: 0.16,
    depthWrite: false,
  });
  const moonHalo = new THREE.Mesh(new THREE.BoxGeometry(11.6, 11.6, 1.4), haloMat);
  moonGroup.add(moonHalo);
  group.add(moonGroup);

  // Twinkling voxel starfield (InstancedMesh)
  const starCount = 240;
  const starGeo = new THREE.BoxGeometry(0.45, 0.45, 0.45);
  const starMat = new THREE.MeshBasicMaterial({ color: '#ffffff' });
  const stars = new THREE.InstancedMesh(starGeo, starMat, starCount);
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  const starBase: { x: number; y: number; z: number; s: number; p: number }[] = [];

  for (let i = 0; i < starCount; i++) {
    const theta = seededRand(i * 3.1 + 1) * Math.PI * 2;
    const phi = 0.2 + seededRand(i * 5.7 + 2) * 1.15;
    const rad = 82 + seededRand(i * 2.3 + 4) * 32;
    const x = Math.cos(theta) * Math.sin(phi) * rad;
    const y = Math.cos(phi) * rad + 8;
    const z = Math.sin(theta) * Math.sin(phi) * rad;
    const s = 0.55 + seededRand(i * 7.9) * 1.3;
    const p = seededRand(i * 11.3) * Math.PI * 2;
    starBase.push({ x, y, z, s, p });

    dummy.position.set(x, y, z);
    dummy.scale.setScalar(s);
    dummy.rotation.set(0, theta, 0);
    dummy.updateMatrix();
    stars.setMatrixAt(i, dummy.matrix);

    const tintPick = seededRand(i * 13.7);
    if (tintPick < 0.35) color.set('#fff3cf');
    else if (tintPick < 0.7) color.set('#e0d4ff');
    else color.set('#c6f0ff');
    stars.setColorAt(i, color);
  }
  stars.instanceMatrix.needsUpdate = true;
  if (stars.instanceColor) stars.instanceColor.needsUpdate = true;
  stars.computeBoundingSphere();
  group.add(stars);

  // Subtle periodic voxel comet / shooting star gliding across upper horizon
  const cometGroup = new THREE.Group();
  const cometGeo = new THREE.BoxGeometry(0.45, 0.45, 0.45);
  const cometHeadMat = new THREE.MeshBasicMaterial({ color: '#fff6d6' });
  const cometTailMat = new THREE.MeshBasicMaterial({
    color: '#c4b5fd',
    transparent: true,
    opacity: 0.65,
  });
  const cometHead = new THREE.Mesh(cometGeo, cometHeadMat);
  cometGroup.add(cometHead);
  for (let i = 1; i <= 4; i++) {
    const seg = new THREE.Mesh(cometGeo, cometTailMat);
    seg.position.set(-i * 1.15, i * 0.42, 0);
    seg.scale.setScalar(1 - i * 0.19);
    cometGroup.add(seg);
  }
  cometGroup.visible = false;
  group.add(cometGroup);

  const update = (time: number) => {
    skyMat.uniforms.uTime.value = time;
    moonGroup.lookAt(0, 0, 0);
    for (let i = 0; i < starCount; i++) {
      const sb = starBase[i];
      const twinkle = 0.65 + 0.45 * Math.sin(time * (1.2 + (i % 5) * 0.35) + sb.p);
      dummy.position.set(sb.x, sb.y, sb.z);
      dummy.scale.setScalar(sb.s * twinkle);
      dummy.rotation.set(0, time * 0.1 + sb.p, 0);
      dummy.updateMatrix();
      stars.setMatrixAt(i, dummy.matrix);
    }
    stars.instanceMatrix.needsUpdate = true;

    const cycle = time % 11.5;
    if (cycle < 2.2) {
      const p = cycle / 2.2;
      cometGroup.visible = true;
      cometGroup.position.set(-48 + p * 92, 34 - p * 18, -58);
      cometGroup.rotation.z = -0.34;
      cometTailMat.opacity = Math.sin(p * Math.PI) * 0.72;
    } else {
      cometGroup.visible = false;
    }
  };

  const dispose = () => {
    skyGeo.dispose();
    skyMat.dispose();
    moonCore.geometry.dispose();
    moonMat.dispose();
    moonHalo.geometry.dispose();
    haloMat.dispose();
    starGeo.dispose();
    starMat.dispose();
    cometGeo.dispose();
    cometHeadMat.dispose();
    cometTailMat.dispose();
  };

  return { group, update, dispose };
}

export interface MeadowWorldRig {
  group: THREE.Group;
  groundPickMesh: THREE.Mesh;
  grassUniforms: { uTime: { value: number } };
  crystalLights: THREE.PointLight[];
  triggerWellRipple: () => void;
  triggerPondSkip: () => void;
  triggerCrystal: (index: number) => void;
  triggerShrine: () => void;
  triggerLantern: (index: number) => void;
  update: (time: number, mageWorldPos?: THREE.Vector3) => void;
  dispose: () => void;
}

export function buildMeadowWorld(
  maps: ProceduralSurfaceMaps,
  contactShadowTex: THREE.Texture,
  isSoftwareGl: boolean,
): MeadowWorldRig {
  const group = new THREE.Group();
  const disposables: { dispose: () => void }[] = [];
  const beamMaterials: THREE.ShaderMaterial[] = [];

  // Shared voxel unit box
  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  disposables.push(unitBox);

  // 1. Stepped voxel snow-dusted meadow tiles:
  //    Procedural noise albedo + normal map + frost/matte roughness map + subsurface glow
  const capMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    map: maps.snowAlbedo,
    normalMap: maps.snowNormal,
    normalScale: new THREE.Vector2(0.42, 0.42),
    roughnessMap: maps.snowRoughness,
    roughness: 1.0, // roughnessMap drives silky 0.58 frost sheen vs 0.92 matte snow/soil
    metalness: 0.03,
  });
  // Subsurface scattering wrap-glow on snow/frost patches backlit by warm moonlight
  capMat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <dithering_fragment>',
      `
        vec3 sssLightDir = normalize(vec3(-0.55, 0.72, 0.42));
        float sssBack = pow(clamp(dot(normalize(vViewPosition), -sssLightDir), 0.0, 1.0), 3.0);
        float sssWrap = clamp(dot(normal, sssLightDir) * 0.5 + 0.5, 0.0, 1.0);
        gl_FragColor.rgb += vec3(0.14, 0.24, 0.28) * sssWrap * 0.14;
        gl_FragColor.rgb += vec3(0.32, 0.28, 0.44) * sssBack * 0.18;
        #include <dithering_fragment>
      `,
    );
  };

  const baseMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    normalMap: maps.snowNormal,
    normalScale: new THREE.Vector2(0.45, 0.45),
    roughness: 0.95,
    metalness: 0.02,
  });
  disposables.push(capMat, baseMat);

  const tiles: { x: number; z: number; h: number; edgeDist: number; inPond: boolean }[] = [];
  const r = MEADOW_GRID_RADIUS;
  for (let gx = -r; gx <= r; gx++) {
    for (let gz = -r; gz <= r; gz++) {
      // Soft rounded-organic meadow silhouette instead of harsh boxy square
      const nEdge =
        Math.sin(gx * 0.24) * 1.1 + Math.cos(gz * 0.22) * 1.1 + seededRand(gx * 37 + gz * 17) * 0.8;
      const dist = Math.hypot(gx, gz);
      if (dist > r - 0.6 + nEdge) continue;
      const inPond = isPointInPond(gx, gz, -0.15);
      tiles.push({ x: gx, z: gz, h: groundStepAt(gx, gz), edgeDist: dist, inPond });
    }
  }

  const landTiles = tiles.filter((t) => !t.inPond);
  const capMesh = new THREE.InstancedMesh(unitBox, capMat, landTiles.length);
  capMesh.receiveShadow = true;
  capMesh.castShadow = false;
  const baseMesh = new THREE.InstancedMesh(unitBox, baseMat, tiles.length);
  baseMesh.receiveShadow = true;
  baseMesh.castShadow = false;

  const dummy = new THREE.Object3D();
  const col = new THREE.Color();
  // Rich frost-dusted twilight teal & snow palettes (with subtle ambient occlusion on lower steps)
  const grassPalette = ['#1b5059', '#225e66', '#2b6f75', '#3d8286', '#729fb0'];
  const snowPalette = ['#8cb2c7', '#a8cadc', '#c2dce8'];
  const rockPalette = ['#10152a', '#141a33', '#19203d', '#1f2647'];

  for (let i = 0; i < landTiles.length; i++) {
    const t = landTiles[i];
    const topY = t.h * VOXEL_STEP_HEIGHT;
    const capThickness = 0.24;
    dummy.position.set(t.x, topY - capThickness * 0.5, t.z);
    dummy.scale.set(1.0, capThickness, 1.0);
    dummy.rotation.set(0, 0, 0);
    dummy.updateMatrix();
    capMesh.setMatrixAt(i, dummy.matrix);

    const n = seededRand(t.x * 13.7 + t.z * 29.3);
    const isSnowPatch =
      (t.h >= 2 && n > 0.32) ||
      (isPointInPond(t.x, t.z, 1.05) && n > 0.38) ||
      (t.edgeDist > 12.5 && n > 0.58);

    if (isSnowPatch) {
      col.set(snowPalette[Math.floor(n * snowPalette.length)]);
    } else {
      const stepColorIdx = Math.min(grassPalette.length - 1, t.h + (n > 0.6 ? 1 : 0));
      col.set(grassPalette[stepColorIdx]);
      if (t.edgeDist < 4.5) {
        col.lerp(new THREE.Color('#357c7a'), 0.38);
      }
    }

    // Stepped-edge Ambient Occlusion: darken tiles nestled beneath higher neighbors
    let tallerNeighbors = 0;
    if (groundStepAt(t.x + 1, t.z) > t.h) tallerNeighbors++;
    if (groundStepAt(t.x - 1, t.z) > t.h) tallerNeighbors++;
    if (groundStepAt(t.x, t.z + 1) > t.h) tallerNeighbors++;
    if (groundStepAt(t.x, t.z - 1) > t.h) tallerNeighbors++;
    if (tallerNeighbors > 0) {
      col.multiplyScalar(1 - tallerNeighbors * 0.085);
    }
    capMesh.setColorAt(i, col);
  }
  capMesh.instanceMatrix.needsUpdate = true;
  if (capMesh.instanceColor) capMesh.instanceColor.needsUpdate = true;
  capMesh.computeBoundingSphere();

  for (let i = 0; i < tiles.length; i++) {
    const t = tiles[i];
    const n = seededRand(t.x * 13.7 + t.z * 29.3);
    const topY = t.inPond ? -0.42 : t.h * VOXEL_STEP_HEIGHT - 0.24;
    const drop = Math.max(0.7, 3.8 - Math.pow(t.edgeDist / (r + 1), 2.1) * 3.1 + n * 0.9);
    const baseHeight = topY + drop;
    dummy.position.set(t.x, topY - baseHeight * 0.5, t.z);
    dummy.scale.set(1.0, baseHeight, 1.0);
    dummy.rotation.set(0, 0, 0);
    dummy.updateMatrix();
    baseMesh.setMatrixAt(i, dummy.matrix);

    col.set(rockPalette[Math.floor(n * rockPalette.length)]);
    baseMesh.setColorAt(i, col);
  }
  baseMesh.instanceMatrix.needsUpdate = true;
  if (baseMesh.instanceColor) baseMesh.instanceColor.needsUpdate = true;
  baseMesh.computeBoundingSphere();
  group.add(capMesh, baseMesh);

  // Invisible flat raycast plane for silky click-to-walk targeting
  const pickGeo = new THREE.PlaneGeometry(46, 46);
  pickGeo.rotateX(-Math.PI / 2);
  const pickMat = new THREE.MeshBasicMaterial({ visible: false });
  const groundPickMesh = new THREE.Mesh(pickGeo, pickMat);
  groundPickMesh.position.y = 0.02;
  group.add(groundPickMesh);
  disposables.push(pickGeo, pickMat);

  // 2. Serene mirror lake with planar reflection (Reflector on GPU + glossy ice-sheet overlay)
  const pondGeo = new THREE.CircleGeometry(POND_RADIUS * 1.02, 28);
  disposables.push(pondGeo);
  if (!isSoftwareGl) {
    const reflector = new Reflector(pondGeo, {
      clipBias: 0.004,
      textureWidth: 512,
      textureHeight: 512,
      color: 0x8ea9cc,
    });
    reflector.rotation.x = -Math.PI / 2;
    reflector.scale.set(1.0, 0.84, 1);
    reflector.position.set(POND_CENTER.x, -0.055, POND_CENTER.z);
    group.add(reflector);
    disposables.push(reflector);
  } else {
    // Deep twilight mirror lake surface with faux sky/moon/pine reflection shader for software WebGL
    const fallbackMirrorMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime;
        varying vec2 vUv;
        void main() {
          vec2 p = vUv * 2.0 - 1.0;
          float r = length(p);
          float ripple = sin(p.x * 16.0 + uTime * 1.1) * cos(p.y * 14.0 - uTime * 0.9) * 0.015;
          // Deep indigo-to-lilac twilight reflection gradient
          vec3 deepEdge = vec3(0.06, 0.14, 0.28);
          vec3 midSky = vec3(0.14, 0.26, 0.46);
          vec3 zenithGlow = vec3(0.32, 0.26, 0.56);
          vec3 col = mix(midSky, deepEdge, smoothstep(0.2, 0.98, r));
          col = mix(col, zenithGlow, smoothstep(0.4, -0.5, p.y + ripple * 4.0) * 0.42);
          // Reflected warm golden moon disc & shimmering column
          float moonDist = length(vec2(p.x + 0.28 + ripple, p.y + 0.22 - ripple));
          float moonRefl = exp(-moonDist * moonDist * 14.0);
          float moonStreak = exp(-pow((p.x + 0.28 + ripple * 1.8) * 6.0, 2.0)) * smoothstep(0.6, -0.7, p.y) * 0.45;
          col += vec3(1.0, 0.88, 0.62) * (moonRefl * 0.85 + moonStreak * 0.5);
          // Soft icy shoreline Fresnel rim
          float rim = smoothstep(0.76, 1.0, r);
          col = mix(col, vec3(0.58, 0.82, 0.94), rim * 0.5);
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    const fallbackPond = new THREE.Mesh(pondGeo, fallbackMirrorMat);
    fallbackPond.rotation.x = -Math.PI / 2;
    fallbackPond.scale.set(1.0, 0.84, 1);
    fallbackPond.position.set(POND_CENTER.x, -0.055, POND_CENTER.z);
    group.add(fallbackPond);
    beamMaterials.push(fallbackMirrorMat);
    disposables.push(fallbackMirrorMat);
  }

  // Translucent glossy ice/ripple sheen directly over planar mirror (low roughness catches moonlight!)
  const iceSheenMat = new THREE.MeshPhysicalMaterial({
    color: '#88c8ec',
    roughnessMap: maps.iceRoughness,
    roughness: 0.14,
    metalness: 0.18,
    normalMap: maps.iceNormal,
    normalScale: new THREE.Vector2(0.24, 0.24),
    transparent: true,
    opacity: isSoftwareGl ? 0.18 : 0.22,
    clearcoat: 1.0,
    clearcoatRoughness: 0.08,
    depthWrite: false,
  });
  const iceSheen = new THREE.Mesh(pondGeo, iceSheenMat);
  iceSheen.rotation.x = -Math.PI / 2;
  iceSheen.scale.set(1.0, 0.84, 1);
  iceSheen.position.set(POND_CENTER.x, -0.035, POND_CENTER.z);
  group.add(iceSheen);
  disposables.push(iceSheenMat);

  // Natural shoreline frost rocks & low-profile translucent ice shards (organic rim, never uniform flat cards)
  const iceRimMat = new THREE.MeshStandardMaterial({
    color: '#8fd2f0',
    emissive: '#38bdf8',
    emissiveIntensity: 0.14,
    roughness: 0.14,
    metalness: 0.28,
    transparent: true,
    opacity: 0.78,
  });
  const shoreStoneMat = new THREE.MeshStandardMaterial({
    color: '#2d3b54',
    roughness: 0.88,
    metalness: 0.05,
  });
  disposables.push(iceRimMat, shoreStoneMat);
  for (let i = 0; i < 20; i++) {
    const a = (i / 20) * Math.PI * 2 + seededRand(i * 6.3) * 0.14;
    if (seededRand(i * 4.7) > 0.78) continue;
    const isIceShard = seededRand(i * 9.1) > 0.45;
    const radPad = isIceShard ? -0.18 - seededRand(i + 2) * 0.16 : 0.08 + seededRand(i + 3) * 0.14;
    const rx = POND_CENTER.x + Math.cos(a) * (POND_RADIUS + radPad);
    const rz = POND_CENTER.z + Math.sin(a) * (POND_RADIUS * 0.84 + radPad);
    const block = new THREE.Mesh(unitBox, isIceShard ? iceRimMat : shoreStoneMat);
    const bh = isIceShard ? 0.07 + seededRand(i * 3) * 0.08 : 0.18 + seededRand(i * 5) * 0.2;
    block.position.set(rx, bh * 0.35 - 0.05, rz);
    block.scale.set(
      0.38 + seededRand(i) * 0.42,
      bh,
      0.34 + seededRand(i + 5) * 0.36,
    );
    block.rotation.y = a + seededRand(i * 9) * 0.75;
    block.receiveShadow = true;
    group.add(block);
  }

  // Soft volumetric moonbeam shimmering onto the mirror pond
  const pondBeamMat = createVolumetricBeamMaterial('#cfe8ff', 0.12);
  const pondBeamGeo = new THREE.ConeGeometry(2.6, 13.0, 22, 1, true);
  const pondBeam = new THREE.Mesh(pondBeamGeo, pondBeamMat);
  pondBeam.position.set(POND_CENTER.x - 1.1, 6.2, POND_CENTER.z - 0.9);
  pondBeam.rotation.z = -0.24;
  group.add(pondBeam);
  beamMaterials.push(pondBeamMat);
  disposables.push(pondBeamGeo, pondBeamMat);

  // 3. Winding stepping-stone & pressed-in track trail (normal map gives crisp recessed depth!)
  const trackMat = new THREE.MeshStandardMaterial({
    color: '#d8e3f2',
    map: maps.trackAlbedo,
    normalMap: maps.trackNormal,
    normalScale: new THREE.Vector2(1.45, 1.45),
    roughness: 0.78,
    metalness: 0.04,
  });
  disposables.push(trackMat);
  const stoneCoords: [number, number, number][] = [];
  for (let i = -9; i <= 9; i++) {
    const sx = Math.sin(i * 0.35) * 2.2;
    const sz = i * 1.45;
    stoneCoords.push([sx, sz, 0.68 + seededRand(i + 99) * 0.2]);
  }
  const stones = new THREE.InstancedMesh(unitBox, trackMat, stoneCoords.length);
  stones.receiveShadow = true;
  stoneCoords.forEach(([sx, sz, sc], idx) => {
    const sy = groundHeightAt(sx, sz);
    dummy.position.set(sx, sy + 0.032, sz);
    dummy.scale.set(sc * 1.15, 0.065, sc * 0.92);
    dummy.rotation.set(0, Math.cos(idx * 0.35) * 0.32, 0);
    dummy.updateMatrix();
    stones.setMatrixAt(idx, dummy.matrix);
  });
  stones.instanceMatrix.needsUpdate = true;
  stones.computeBoundingSphere();
  group.add(stones);

  // 4. Frosted voxel pine forest flanking the edges (soft shadows + ambient occlusion discs!)
  const pinePositions: { x: number; z: number; scale: number }[] = [
    { x: -13.6, z: -9.8, scale: 1.08 },
    { x: -9.5, z: -12.6, scale: 0.92 },
    { x: -5.4, z: -14.2, scale: 1.15 },
    { x: 4.8, z: -13.5, scale: 1.12 },
    { x: 9.8, z: -11.4, scale: 0.96 },
    { x: 13.8, z: -7.5, scale: 1.18 },
    { x: 14.5, z: -1.8, scale: 0.9 },
    { x: 12.6, z: 5.8, scale: 1.05 },
    { x: -14.8, z: 4.8, scale: 0.98 },
    { x: -11.8, z: 9.6, scale: 1.12 },
    { x: -7.6, z: 12.4, scale: 0.88 },
    { x: 8.2, z: 11.8, scale: 1.04 },
  ];
  const barkMat = new THREE.MeshStandardMaterial({
    color: '#523c34',
    roughness: 0.94, // matte bark contrast vs glossy ice/crystals
    metalness: 0.02,
  });
  const pineMat = new THREE.MeshStandardMaterial({
    color: '#1e5861',
    roughness: 0.86,
    metalness: 0.03,
  });
  const pineSnowMat = new THREE.MeshStandardMaterial({
    color: '#e6f2fc',
    emissive: '#1b3148',
    emissiveIntensity: 0.1,
    map: maps.snowAlbedo,
    normalMap: maps.snowNormal,
    normalScale: new THREE.Vector2(0.32, 0.32),
    roughness: 0.72,
    metalness: 0.03,
  });
  const aoGeo = new THREE.CircleGeometry(1.45, 18);
  aoGeo.rotateX(-Math.PI / 2);
  const aoMat = new THREE.MeshBasicMaterial({
    map: contactShadowTex,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
  });
  disposables.push(barkMat, pineMat, pineSnowMat, aoGeo, aoMat);

  pinePositions.forEach((p, idx) => {
    const pg = new THREE.Group();
    const py = groundHeightAt(p.x, p.z);
    pg.position.set(p.x, py, p.z);
    pg.scale.setScalar(p.scale);

    // Contact ambient occlusion shade beneath every tree
    const ao = new THREE.Mesh(aoGeo, aoMat);
    ao.position.y = 0.03;
    pg.add(ao);

    // Trunk
    const trunk = new THREE.Mesh(unitBox, barkMat);
    trunk.position.y = 0.7;
    trunk.scale.set(0.46, 1.4, 0.46);
    trunk.castShadow = true;
    trunk.receiveShadow = true;
    pg.add(trunk);

    // Multi-tier voxel pine boughs dusted with twilight snow
    const tiers = [
      { y: 1.55, w: 2.0, h: 0.65 },
      { y: 2.25, w: 1.52, h: 0.62 },
      { y: 2.9, w: 1.04, h: 0.58 },
      { y: 3.48, w: 0.58, h: 0.5 },
    ];
    tiers.forEach((t, ti) => {
      const bough = new THREE.Mesh(unitBox, pineMat);
      bough.position.y = t.y;
      bough.scale.set(t.w, t.h, t.w);
      bough.rotation.y = (idx * 0.4 + ti * 0.28) % (Math.PI * 0.5);
      bough.castShadow = true;
      bough.receiveShadow = true;
      pg.add(bough);

      const cap = new THREE.Mesh(unitBox, pineSnowMat);
      cap.position.y = t.y + t.h * 0.48 + 0.05;
      cap.scale.set(t.w * 0.92, 0.14, t.w * 0.92);
      cap.rotation.y = bough.rotation.y;
      cap.receiveShadow = true;
      pg.add(cap);
    });
    group.add(pg);
  });

  // 5. Swaying voxel grass blades (InstancedMesh + onBeforeCompile wind vertex shader)
  const grassUniforms = { uTime: { value: 0 } };
  const bladeGeo = new THREE.BoxGeometry(0.075, 0.28, 0.075);
  bladeGeo.translate(0, 0.14, 0);
  disposables.push(bladeGeo);

  const grassMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    roughness: 0.78,
    metalness: 0.02,
  });
  grassMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = grassUniforms.uTime;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         uniform float uTime;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         vec4 instOrigin = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
         float hFactor = clamp(position.y / 0.28, 0.0, 1.0);
         float sway = sin(uTime * 1.9 + instOrigin.x * 0.55 + instOrigin.z * 0.48) * 0.095;
         float swayZ = cos(uTime * 1.5 + instOrigin.z * 0.62 - instOrigin.x * 0.33) * 0.05;
         transformed.x += sway * hFactor * hFactor;
         transformed.z += swayZ * hFactor * hFactor;`,
      );
  };
  disposables.push(grassMat);

  const bladePositions: { x: number; z: number; h: number; s: number }[] = [];
  for (let i = 0; i < landTiles.length; i++) {
    const t = landTiles[i];
    if (t.edgeDist < 2.2) continue;
    if (isPointInPond(t.x, t.z, 0.6)) continue;
    if (seededRand(t.x * 19.3 + t.z * 41.7) > 0.34) continue;
    const ox = (seededRand(i * 3.7) - 0.5) * 0.58;
    const oz = (seededRand(i * 7.1) - 0.5) * 0.58;
    const tuftCount = 2 + (seededRand(i * 11.9) > 0.52 ? 1 : 0);
    for (let k = 0; k < tuftCount; k++) {
      const ang = (k / tuftCount) * Math.PI * 2 + seededRand(i + k) * 0.8;
      bladePositions.push({
        x: t.x + ox + Math.cos(ang) * 0.11,
        z: t.z + oz + Math.sin(ang) * 0.11,
        h: t.h * VOXEL_STEP_HEIGHT,
        s: 0.62 + seededRand(i * 23 + k * 9) * 0.72,
      });
    }
  }

  const grassBlades = new THREE.InstancedMesh(bladeGeo, grassMat, bladePositions.length);
  grassBlades.receiveShadow = true;
  grassBlades.castShadow = false;
  const bladeTints = ['#1b6b68', '#227c74', '#2c8e82', '#3a9b8e', '#6ea2b8'];
  for (let i = 0; i < bladePositions.length; i++) {
    const b = bladePositions[i];
    dummy.position.set(b.x, b.h, b.z);
    dummy.scale.set(0.92, b.s, 0.92);
    dummy.rotation.set(0, seededRand(i * 17.3) * Math.PI, 0);
    dummy.updateMatrix();
    grassBlades.setMatrixAt(i, dummy.matrix);
    col.set(bladeTints[Math.floor(seededRand(i * 29.1) * bladeTints.length)]);
    grassBlades.setColorAt(i, col);
  }
  grassBlades.instanceMatrix.needsUpdate = true;
  if (grassBlades.instanceColor) grassBlades.instanceColor.needsUpdate = true;
  grassBlades.computeBoundingSphere();
  group.add(grassBlades);

  // 6. Four glowing voxel crystal clusters framing the meadow edges (+ volumetric shafts & AO!)
  const crystalLights: THREE.PointLight[] = [];
  const crystalGroups: THREE.Group[] = [];
  const crystalMats: THREE.MeshStandardMaterial[] = [];
  const crystalBeamMats: THREE.ShaderMaterial[] = [];
  const crystalFlares: number[] = CRYSTAL_ANCHORS.map(() => 0);
  const rockMat = new THREE.MeshStandardMaterial({
    color: '#28304f',
    normalMap: maps.snowNormal,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughness: 0.92,
    metalness: 0.06,
  });
  const crystalBeamGeo = new THREE.ConeGeometry(1.75, 8.5, 18, 1, true);
  disposables.push(rockMat, crystalBeamGeo);

  CRYSTAL_ANCHORS.forEach((ca, idx) => {
    const cg = new THREE.Group();
    const gy = groundHeightAt(ca.x, ca.z);
    cg.position.set(ca.x, gy, ca.z);

    // Contact AO disc beneath crystal rock base
    const ao = new THREE.Mesh(aoGeo, aoMat);
    ao.scale.setScalar(1.25);
    ao.position.y = 0.03;
    cg.add(ao);

    // Rock plinth voxels
    for (let p = 0; p < 5; p++) {
      const rock = new THREE.Mesh(unitBox, rockMat);
      rock.scale.set(0.9 + (p % 2) * 0.4, 0.55 + (p === 0 ? 0.3 : 0), 0.9);
      rock.position.set(
        Math.cos(p * 1.4) * 0.65,
        0.22,
        Math.sin(p * 1.4) * 0.65,
      );
      rock.castShadow = true;
      rock.receiveShadow = true;
      cg.add(rock);
    }

    // Main crystal spire + glossy emissive shards
    const cryMat = new THREE.MeshStandardMaterial({
      color: ca.accent,
      emissive: ca.color,
      emissiveIntensity: 1.55,
      roughness: 0.14,
      metalness: 0.32,
    });
    disposables.push(cryMat);
    crystalMats.push(cryMat);

    const shardDefs = [
      { pos: [0, 1.35, 0], scale: [0.55, 2.7, 0.55], rot: [0.06, 0.25, -0.05] },
      { pos: [0.55, 0.9, 0.28], scale: [0.36, 1.75, 0.36], rot: [0.22, 0.4, -0.28] },
      { pos: [-0.52, 0.78, -0.22], scale: [0.32, 1.45, 0.32], rot: [-0.18, 0.1, 0.3] },
      { pos: [0.08, 0.65, -0.45], scale: [0.28, 1.15, 0.28], rot: [-0.28, 0.3, 0.08] },
    ];
    shardDefs.forEach((sd) => {
      const s = new THREE.Mesh(unitBox, cryMat);
      s.position.set(sd.pos[0], sd.pos[1], sd.pos[2]);
      s.scale.set(sd.scale[0], sd.scale[1], sd.scale[2]);
      s.rotation.set(sd.rot[0], sd.rot[1], sd.rot[2]);
      s.castShadow = true;
      cg.add(s);
    });

    // Soft volumetric light beam rising gently from crystal cluster
    const beamMat = createVolumetricBeamMaterial(ca.color, 0.16);
    const beam = new THREE.Mesh(crystalBeamGeo, beamMat);
    beam.position.y = 4.2;
    beam.rotation.z = idx % 2 === 0 ? -0.1 : 0.1;
    cg.add(beam);
    beamMaterials.push(beamMat);
    crystalBeamMats.push(beamMat);
    disposables.push(beamMat);

    // Tiny floating crystal mote orbiting above spire
    const mote = new THREE.Mesh(unitBox, cryMat);
    mote.scale.setScalar(0.22);
    mote.position.set(0, 3.15, 0);
    mote.name = `mote_${idx}`;
    cg.add(mote);

    const pt = new THREE.PointLight(ca.color, 11, 14, 2);
    pt.position.set(0, 2.2, 0);
    cg.add(pt);
    crystalLights.push(pt);
    crystalGroups.push(cg);
    group.add(cg);
  });

  // 7. Distant sculpted floating voxel islands (softly bobbing over twilight horizon)
  const islandDefs = [
    { x: -34, y: 2.5, z: -26, r: 4.5, phase: 0.4 },
    { x: 35, y: 4.2, z: -24, r: 4.0, phase: 1.7 },
    { x: -32, y: -1.2, z: 18, r: 3.4, phase: 2.8 },
    { x: 34, y: 1.8, z: 14, r: 3.8, phase: 4.1 },
    { x: 2, y: 7.4, z: -40, r: 5.2, phase: 5.0 },
  ];
  const floatingIslands: { group: THREE.Group; baseY: number; phase: number }[] = [];
  const islGrassMat = new THREE.MeshStandardMaterial({
    color: '#2b7877',
    map: maps.snowAlbedo,
    roughness: 0.88,
    metalness: 0.02,
  });
  const islRockMat = new THREE.MeshStandardMaterial({
    color: '#202646',
    roughness: 0.95,
    metalness: 0.02,
  });
  const islCrystalMat = new THREE.MeshStandardMaterial({
    color: '#e9d5ff',
    emissive: '#a78bfa',
    emissiveIntensity: 1.25,
    roughness: 0.16,
  });
  const islPineMat = new THREE.MeshStandardMaterial({
    color: '#1f5a60',
    roughness: 0.88,
  });
  disposables.push(islGrassMat, islRockMat, islCrystalMat, islPineMat);

  islandDefs.forEach((def, idx) => {
    const ig = new THREE.Group();
    ig.position.set(def.x, def.y, def.z);
    const rad = Math.floor(def.r);
    for (let ix = -rad; ix <= rad; ix++) {
      for (let iz = -rad; iz <= rad; iz++) {
        const d = Math.hypot(ix, iz);
        if (d > def.r) continue;
        const depth = Math.max(
          1,
          Math.round((def.r - d) * 1.15 + seededRand(ix * 7 + iz * 13 + idx) * 1.2),
        );
        const top = new THREE.Mesh(unitBox, islGrassMat);
        top.position.set(ix, 0, iz);
        top.scale.set(1, 0.5, 1);
        ig.add(top);

        const under = new THREE.Mesh(unitBox, islRockMat);
        under.position.set(ix, -0.25 - depth * 0.48, iz);
        under.scale.set(1, depth * 0.95, 1);
        ig.add(under);
      }
    }

    const spire = new THREE.Mesh(unitBox, islCrystalMat);
    spire.position.set(-0.6, 1.4, -0.4);
    spire.scale.set(0.45, 2.2, 0.45);
    spire.rotation.set(0.08, 0.4, -0.08);
    ig.add(spire);

    const trunk = new THREE.Mesh(unitBox, rockMat);
    trunk.position.set(1.2, 0.8, 0.8);
    trunk.scale.set(0.35, 1.2, 0.35);
    ig.add(trunk);

    const crown1 = new THREE.Mesh(unitBox, islPineMat);
    crown1.position.set(1.2, 1.7, 0.8);
    crown1.scale.set(1.3, 0.85, 1.3);
    ig.add(crown1);

    const crown2 = new THREE.Mesh(unitBox, islPineMat);
    crown2.position.set(1.2, 2.4, 0.8);
    crown2.scale.set(0.85, 0.75, 0.85);
    ig.add(crown2);

    floatingIslands.push({ group: ig, baseY: def.y, phase: def.phase });
    group.add(ig);
  });

  // 8. Drifting layered voxel clouds around upper sky perimeter
  const cloudMat = new THREE.MeshStandardMaterial({
    color: '#6b5e96',
    emissive: '#352957',
    emissiveIntensity: 0.35,
    roughness: 0.95,
    metalness: 0,
    transparent: true,
    opacity: 0.72,
  });
  disposables.push(cloudMat);
  const clouds: { group: THREE.Group; speed: number; baseX: number }[] = [];
  for (let c = 0; c < 11; c++) {
    const cg = new THREE.Group();
    const baseX = -46 + c * 9.5 + (seededRand(c * 7.3) - 0.5) * 6;
    const baseY = 12 + seededRand(c * 13.1) * 9;
    const baseZ = -26 - seededRand(c * 17.7) * 28;
    cg.position.set(baseX, baseY, baseZ);
    const puffCount = 3 + Math.floor(seededRand(c * 3.9) * 3);
    for (let p = 0; p < puffCount; p++) {
      const puff = new THREE.Mesh(unitBox, cloudMat);
      puff.position.set((p - 1.5) * 2.1, seededRand(c * 19 + p) * 0.7, (p % 2) * 0.9);
      puff.scale.set(2.4 + seededRand(p * 5 + c) * 1.4, 0.95 + (p === 1 ? 0.55 : 0), 2.2);
      cg.add(puff);
    }
    clouds.push({ group: cg, speed: 0.38 + seededRand(c * 2.1) * 0.32, baseX });
    group.add(cg);
  }

  // 9. Ambient golden fireflies drifting over the meadow (InstancedMesh)
  const fireflyCount = 88;
  const flyGeo = new THREE.BoxGeometry(0.11, 0.11, 0.11);
  const flyMat = new THREE.MeshBasicMaterial({ color: '#ffdf85' });
  disposables.push(flyGeo, flyMat);
  const fireflies = new THREE.InstancedMesh(flyGeo, flyMat, fireflyCount);
  const flyData: {
    x: number;
    z: number;
    h: number;
    phase: number;
    speed: number;
    radius: number;
  }[] = [];
  for (let i = 0; i < fireflyCount; i++) {
    const angle = seededRand(i * 4.3) * Math.PI * 2;
    const dist = 2 + seededRand(i * 9.7) * 18;
    const fx = Math.cos(angle) * dist;
    const fz = Math.sin(angle) * dist;
    flyData.push({
      x: fx,
      z: fz,
      h: groundHeightAt(fx, fz) + 0.65 + seededRand(i * 15.1) * 2.3,
      phase: seededRand(i * 21.7) * Math.PI * 2,
      speed: 0.55 + seededRand(i * 27.3) * 0.75,
      radius: 0.5 + seededRand(i * 33.9) * 1.1,
    });
  }
  fireflies.frustumCulled = false;
  group.add(fireflies);

  // 9b. Sanctuary World Building Props (shrine archway, pond pier, stone lanterns, star well, ruins, bushes)
  const shrineStoneMat = new THREE.MeshStandardMaterial({
    color: '#404868',
    normalMap: maps.snowNormal,
    normalScale: new THREE.Vector2(0.4, 0.4),
    roughness: 0.88,
    metalness: 0.06,
  });
  const shrineMossMat = new THREE.MeshStandardMaterial({
    color: '#2e6b6b',
    roughness: 0.9,
    metalness: 0.02,
  });
  const shrineGoldMat = new THREE.MeshStandardMaterial({
    color: '#e8b954',
    roughness: 0.32,
    metalness: 0.78,
  });
  const timberMat = new THREE.MeshStandardMaterial({
    color: '#5b4032',
    normalMap: maps.snowNormal,
    normalScale: new THREE.Vector2(0.3, 0.3),
    roughness: 0.88,
    metalness: 0.04,
  });
  const lanternGlowMat = new THREE.MeshStandardMaterial({
    color: '#fff4d4',
    emissive: '#fbbf24',
    emissiveIntensity: 1.9,
    roughness: 0.25,
  });
  const wellWaterMat = new THREE.MeshStandardMaterial({
    color: '#67e8f9',
    emissive: '#38bdf8',
    emissiveIntensity: 1.05,
    roughness: 0.1,
    metalness: 0.35,
  });
  const bushMat = new THREE.MeshStandardMaterial({
    color: '#1e5b59',
    roughness: 0.86,
  });
  const berryMat = new THREE.MeshStandardMaterial({
    color: '#c4b5fd',
    emissive: '#8b5cf6',
    emissiveIntensity: 0.45,
    roughness: 0.4,
  });
  const lanternBeamGeo = new THREE.ConeGeometry(0.95, 2.2, 12, 1, true);
  disposables.push(
    shrineStoneMat,
    shrineMossMat,
    shrineGoldMat,
    timberMat,
    lanternGlowMat,
    wellWaterMat,
    bushMat,
    berryMat,
    lanternBeamGeo,
  );

  const lanternLights: { light: THREE.PointLight; base: number; phase: number }[] = [];
  const addPropCube = (
    parent: THREE.Object3D,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.Material,
    castShadow = true,
  ) => {
    const m = new THREE.Mesh(unitBox, mat);
    m.scale.set(w, h, d);
    m.position.set(x, y, z);
    m.castShadow = castShadow;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  };

  // (a) Ancient Runic Shrine Archway framing north meadow horizon
  const archGroup = new THREE.Group();
  const archY = groundHeightAt(0, -13.2);
  archGroup.position.set(0, archY, -13.2);
  [-2.5, 2.5].forEach((px, idx) => {
    const pAo = new THREE.Mesh(aoGeo, aoMat);
    pAo.scale.setScalar(0.85);
    pAo.position.set(px, 0.03, 0);
    archGroup.add(pAo);
    addPropCube(archGroup, 1.05, 0.45, 1.05, px, 0.22, 0, shrineStoneMat);
    addPropCube(archGroup, 0.72, 3.6, 0.72, px, 2.1, 0, shrineStoneMat);
    addPropCube(archGroup, 0.88, 0.35, 0.88, px, 3.85, 0, shrineStoneMat);
    addPropCube(archGroup, 0.48, 0.16, 0.48, px + (idx === 0 ? 0.15 : -0.15), 0.52, 0.28, shrineMossMat);
  });
  // Stepped lintel & overhanging snow-dusted crossbeam
  addPropCube(archGroup, 6.8, 0.46, 0.92, 0, 4.18, 0, shrineStoneMat);
  addPropCube(archGroup, 7.6, 0.26, 1.25, 0, 4.55, 0, shrineStoneMat);
  addPropCube(archGroup, 7.2, 0.14, 1.1, 0, 4.74, 0, pineSnowMat);
  addPropCube(archGroup, 0.65, 0.65, 0.65, 0, 4.15, 0.32, shrineGoldMat);
  const archKeystoneMat = wellWaterMat.clone();
  const archKeystone = addPropCube(archGroup, 0.36, 0.52, 0.36, 0, 4.15, 0.52, archKeystoneMat, false);
  archKeystone.rotation.z = Math.PI * 0.25;
  disposables.push(archKeystoneMat);
  const archBeamMats: THREE.ShaderMaterial[] = [];
  const archLanternLightEntries: { light: THREE.PointLight; base: number }[] = [];
  // Expanding blessing ring under shrine arch
  const shrineRingGeo = new THREE.RingGeometry(0.6, 0.85, 32);
  shrineRingGeo.rotateX(-Math.PI / 2);
  const shrineRingMat = new THREE.MeshBasicMaterial({
    color: '#ffe499',
    transparent: true,
    opacity: 0,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const shrineRing = new THREE.Mesh(shrineRingGeo, shrineRingMat);
  shrineRing.position.set(0, 0.14, 0.2);
  shrineRing.visible = false;
  archGroup.add(shrineRing);
  disposables.push(shrineRingGeo, shrineRingMat);
  // Twin hanging golden lanterns under arch
  [-1.65, 1.65].forEach((lx, idx) => {
    addPropCube(archGroup, 0.08, 0.55, 0.08, lx, 3.72, 0.15, shrineGoldMat);
    addPropCube(archGroup, 0.34, 0.42, 0.34, lx, 3.3, 0.15, lanternGlowMat, false);
    addPropCube(archGroup, 0.46, 0.12, 0.46, lx, 3.55, 0.15, shrineStoneMat);
    const lBeamMat = createVolumetricBeamMaterial('#ffd87a', 0.11);
    const lBeam = new THREE.Mesh(lanternBeamGeo, lBeamMat);
    lBeam.position.set(lx, 2.2, 0.15);
    archGroup.add(lBeam);
    beamMaterials.push(lBeamMat);
    archBeamMats.push(lBeamMat);
    disposables.push(lBeamMat);
    const lPt = new THREE.PointLight('#ffd178', 8.5, 9.5, 2);
    lPt.position.set(lx, 3.2, 0.35);
    archGroup.add(lPt);
    lanternLights.push({ light: lPt, base: 8.5, phase: idx * 2.1 });
    archLanternLightEntries.push({ light: lPt, base: 8.5 });
  });
  group.add(archGroup);

  // (b) Cozy Wooden Viewing Pier extending over the east rim of the mirror pond
  const pierGroup = new THREE.Group();
  pierGroup.position.set(-7.3, 0.04, -2.0);
  for (let i = 0; i < 6; i++) {
    addPropCube(pierGroup, 0.32, 0.1, 1.85, -i * 0.36 + 0.65, 0.12, 0, timberMat);
  }
  [-0.9, 0.9].forEach((pz, idx) => {
    addPropCube(pierGroup, 2.2, 0.14, 0.14, -0.25, 0.02, pz * 0.78, timberMat);
    // Support posts dipping gently into water
    addPropCube(pierGroup, 0.2, 0.95, 0.2, -1.15, -0.1, pz * 0.85, timberMat);
    addPropCube(pierGroup, 0.2, 0.95, 0.2, 0.65, -0.1, pz * 0.85, timberMat);
    addPropCube(pierGroup, 0.26, 0.08, 0.26, -1.15, 0.42, pz * 0.85, shrineGoldMat);
    addPropCube(pierGroup, 0.24, 0.28, 0.24, -1.15, 0.58, pz * 0.85, lanternGlowMat, false);
    addPropCube(pierGroup, 0.36, 0.1, 0.36, -1.15, 0.75, pz * 0.85, timberMat);
    const pPt = new THREE.PointLight('#ffd27d', 6.0, 7.0, 2);
    pPt.position.set(-1.15, 0.65, pz * 0.85);
    pierGroup.add(pPt);
    lanternLights.push({ light: pPt, base: 6.0, phase: 1.4 + idx * 1.9 });
  });
  group.add(pierGroup);

  // (c) Six Ancient Stone Lanterns (Toro) lining path & pond banks
  const lanternFlameMats: THREE.MeshStandardMaterial[] = [];
  const lanternFlameMeshes: THREE.Mesh[] = [];
  const lanternEntryByIndex: ({ light: THREE.PointLight; base: number; phase: number } | null)[] = [];
  const lanternFlares: number[] = LANTERN_COORDS.map(() => 0);

  LANTERN_COORDS.forEach(([lx, lz], idx) => {
    const lg = new THREE.Group();
    lg.position.set(lx, groundHeightAt(lx, lz), lz);
    const ao = new THREE.Mesh(aoGeo, aoMat);
    ao.scale.setScalar(0.5);
    ao.position.y = 0.025;
    lg.add(ao);
    addPropCube(lg, 0.58, 0.18, 0.58, 0, 0.09, 0, shrineStoneMat);
    addPropCube(lg, 0.28, 0.72, 0.28, 0, 0.52, 0, shrineStoneMat);
    addPropCube(lg, 0.46, 0.14, 0.46, 0, 0.92, 0, shrineStoneMat);
    const flameMat = lanternGlowMat.clone();
    const flameMesh = addPropCube(lg, 0.28, 0.3, 0.28, 0, 1.12, 0, flameMat, false);
    lanternFlameMats.push(flameMat);
    lanternFlameMeshes.push(flameMesh);
    disposables.push(flameMat);
    addPropCube(lg, 0.66, 0.16, 0.66, 0, 1.32, 0, shrineStoneMat);
    addPropCube(lg, 0.46, 0.1, 0.46, 0, 1.44, 0, pineSnowMat);
    if (idx % 2 === 0) {
      const lPt = new THREE.PointLight('#ffd27d', 5.2, 6.8, 2);
      lPt.position.set(0, 1.18, 0);
      lg.add(lPt);
      const entry = { light: lPt, base: 5.2, phase: idx * 1.1 };
      lanternLights.push(entry);
      lanternEntryByIndex.push(entry);
    } else {
      lanternEntryByIndex.push(null);
    }
    group.add(lg);
  });

  // (d) Mossy Wishing Well / Star Well on the east terrace
  const wellGroup = new THREE.Group();
  const wellY = groundHeightAt(10.2, -3.4);
  wellGroup.position.set(10.2, wellY, -3.4);
  const wellAo = new THREE.Mesh(aoGeo, aoMat);
  wellAo.scale.setScalar(1.1);
  wellAo.position.y = 0.03;
  wellGroup.add(wellAo);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const bx = Math.cos(a) * 0.92;
    const bz = Math.sin(a) * 0.92;
    const seg = addPropCube(wellGroup, 0.72, 0.72, 0.44, bx, 0.36, bz, shrineStoneMat);
    seg.rotation.y = -a + Math.PI * 0.5;
  }
  const wellWater = new THREE.Mesh(new THREE.CircleGeometry(0.76, 16), wellWaterMat);
  wellWater.rotation.x = -Math.PI * 0.5;
  wellWater.position.y = 0.56;
  wellGroup.add(wellWater);
  disposables.push(wellWater.geometry);
  [-1.05, 1.05].forEach((px) => {
    addPropCube(wellGroup, 0.18, 2.15, 0.18, px, 1.25, 0, timberMat);
  });
  addPropCube(wellGroup, 2.65, 0.22, 1.55, 0, 2.38, 0, timberMat);
  addPropCube(wellGroup, 2.2, 0.18, 1.15, 0, 2.58, 0, pineSnowMat);
  const wellMote = addPropCube(wellGroup, 0.2, 0.2, 0.2, 0, 1.15, 0, wellWaterMat, false);
  wellMote.name = 'well_mote';
  const wellLight = new THREE.PointLight('#7dd3fc', 7.0, 7.5, 2);
  wellLight.position.set(0, 1.15, 0);
  wellGroup.add(wellLight);
  // Star coin & expanding ripple ring for interactive toss
  const wellCoinMat = new THREE.MeshBasicMaterial({ color: '#ffe499' });
  const wellCoin = new THREE.Mesh(unitBox, wellCoinMat);
  wellCoin.scale.set(0.16, 0.06, 0.16);
  wellCoin.visible = false;
  wellGroup.add(wellCoin);
  const wellRippleGeo = new THREE.RingGeometry(0.16, 0.25, 24);
  wellRippleGeo.rotateX(-Math.PI / 2);
  const wellRippleMat = new THREE.MeshBasicMaterial({
    color: '#bae6fd',
    transparent: true,
    opacity: 0,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const wellRipple = new THREE.Mesh(wellRippleGeo, wellRippleMat);
  wellRipple.position.y = 0.6;
  wellRipple.visible = false;
  wellGroup.add(wellRipple);
  disposables.push(wellCoinMat, wellRippleGeo, wellRippleMat);
  group.add(wellGroup);

  // (e) Low mossy ruins / carved stone bench
  const ruinBench = new THREE.Group();
  ruinBench.position.set(9.4, groundHeightAt(9.4, 2.4), 2.4);
  ruinBench.rotation.y = -0.52;
  addPropCube(ruinBench, 0.42, 0.42, 0.52, -0.78, 0.21, 0, shrineStoneMat);
  addPropCube(ruinBench, 0.42, 0.42, 0.52, 0.78, 0.21, 0, shrineStoneMat);
  addPropCube(ruinBench, 2.1, 0.16, 0.62, 0, 0.48, 0, shrineStoneMat);
  addPropCube(ruinBench, 0.6, 0.08, 0.45, -0.55, 0.58, -0.05, shrineMossMat);
  group.add(ruinBench);

  const ruinPillar = new THREE.Group();
  ruinPillar.position.set(-10.8, groundHeightAt(-10.8, 6.4), 6.4);
  addPropCube(ruinPillar, 0.9, 0.38, 0.9, 0, 0.19, 0, shrineStoneMat);
  addPropCube(ruinPillar, 0.62, 1.85, 0.62, 0, 1.12, 0, shrineStoneMat);
  addPropCube(ruinPillar, 0.52, 0.12, 0.52, 0.08, 2.08, -0.04, pineSnowMat);
  addPropCube(ruinPillar, 0.5, 0.48, 0.48, 0.85, 0.24, 0.35, shrineStoneMat);
  group.add(ruinPillar);

  // (f) Scattered moonberry bushes & snow-dusted boulders around clearings
  const bushCoords: [number, number, number][] = [
    [-8.8, -8.2, 1.05],
    [-12.2, -7.8, 0.85],
    [7.4, -8.8, 1.1],
    [11.8, -7.2, 0.92],
    [12.2, 1.8, 0.95],
    [-9.2, 7.6, 1.05],
    [-13.4, 2.8, 0.88],
    [6.4, 9.2, 0.92],
    [-5.8, 10.6, 1.0],
    [3.8, -11.4, 0.82],
    [-4.2, -11.8, 0.85],
  ];
  bushCoords.forEach(([bx, bz, sc], idx) => {
    const bg = new THREE.Group();
    bg.position.set(bx, groundHeightAt(bx, bz), bz);
    bg.scale.setScalar(sc);
    addPropCube(bg, 0.86, 0.52, 0.82, 0, 0.26, 0, bushMat);
    addPropCube(bg, 0.58, 0.38, 0.58, 0.18, 0.52, -0.08, bushMat);
    addPropCube(bg, 0.52, 0.12, 0.52, 0.16, 0.72, -0.08, pineSnowMat);
    if (idx % 2 === 0) {
      addPropCube(bg, 0.13, 0.13, 0.13, -0.25, 0.42, 0.38, berryMat, false);
      addPropCube(bg, 0.11, 0.11, 0.11, 0.24, 0.35, 0.4, berryMat, false);
      addPropCube(bg, 0.12, 0.12, 0.12, 0.02, 0.55, 0.28, berryMat, false);
    }
    group.add(bg);
  });

  // Interactive mirror-pond skipping stone & 3 pooled ripple rings
  const skipStoneMat = new THREE.MeshBasicMaterial({ color: '#e0f2fe' });
  const skipStone = new THREE.Mesh(unitBox, skipStoneMat);
  skipStone.scale.set(0.18, 0.08, 0.18);
  skipStone.visible = false;
  group.add(skipStone);
  const pondRippleGeo = new THREE.RingGeometry(0.2, 0.3, 28);
  pondRippleGeo.rotateX(-Math.PI / 2);
  const pondRipples: {
    mesh: THREE.Mesh;
    mat: THREE.MeshBasicMaterial;
    timer: number;
    duration: number;
    active: boolean;
  }[] = [];
  const skipPoints: [number, number][] = [
    [-9.35, -2.05],
    [-11.05, -2.35],
    [-12.65, -2.7],
  ];
  for (let i = 0; i < 3; i++) {
    const rMat = new THREE.MeshBasicMaterial({
      color: '#bae6fd',
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const rMesh = new THREE.Mesh(pondRippleGeo, rMat);
    rMesh.position.set(skipPoints[i][0], 0.055, skipPoints[i][1]);
    rMesh.visible = false;
    group.add(rMesh);
    pondRipples.push({ mesh: rMesh, mat: rMat, timer: 0, duration: 1.45, active: false });
    disposables.push(rMat);
  }
  disposables.push(skipStoneMat, pondRippleGeo);

  // Interactive animation timers
  let wellAnim = -1;
  let pondSkipAnim = -1;
  let pondSkipStage = 0;
  let shrineFlare = 0;
  let lastUpdateTime = -1;

  const triggerWellRipple = () => {
    wellAnim = 0;
    wellCoin.visible = true;
    wellRipple.visible = false;
  };
  const triggerPondSkip = () => {
    pondSkipAnim = 0;
    pondSkipStage = 0;
    skipStone.visible = true;
    for (const r of pondRipples) {
      r.active = false;
      r.mesh.visible = false;
    }
  };
  const triggerCrystal = (index: number) => {
    if (index >= 0 && index < crystalFlares.length) {
      crystalFlares[index] = 2.4;
    }
  };
  const triggerShrine = () => {
    shrineFlare = 2.8;
    shrineRing.visible = true;
  };
  const triggerLantern = (index: number) => {
    if (index >= 0 && index < lanternFlares.length) {
      lanternFlares[index] = 2.6;
    }
  };

  // Update ambient animations each frame without GC allocations
  const update = (time: number, mageWorldPos?: THREE.Vector3) => {
    const dt = lastUpdateTime < 0 ? 0.016 : Math.min(0.08, Math.max(0, time - lastUpdateTime));
    lastUpdateTime = time;

    grassUniforms.uTime.value = time;
    maps.iceNormal.offset.x = (time * 0.015) % 1;
    maps.iceNormal.offset.y = (time * 0.011) % 1;

    for (let i = 0; i < beamMaterials.length; i++) {
      beamMaterials[i].uniforms.uTime.value = time + i;
    }

    // Shrine blessing flare
    if (shrineFlare > 0) {
      shrineFlare = Math.max(0, shrineFlare - dt);
      const p = 1 - shrineFlare / 2.8;
      const env = Math.sin(p * Math.PI);
      archKeystoneMat.emissiveIntensity = 1.05 + env * 2.4;
      for (const bm of archBeamMats) {
        bm.uniforms.uOpacity.value = 0.11 + env * 0.24;
      }
      const rScale = 0.65 + p * 7.8;
      shrineRing.scale.set(rScale, rScale, 1);
      shrineRingMat.opacity = (1 - p) * 0.72;
      if (shrineFlare === 0) {
        shrineRing.visible = false;
        archKeystoneMat.emissiveIntensity = 1.05;
        for (const bm of archBeamMats) bm.uniforms.uOpacity.value = 0.11;
      }
    }

    for (let i = 0; i < lanternLights.length; i++) {
      const ll = lanternLights[i];
      ll.light.intensity = ll.base + Math.sin(time * 3.8 + ll.phase) * 0.85;
    }
    if (shrineFlare > 0) {
      const env = Math.sin((1 - shrineFlare / 2.8) * Math.PI);
      for (const entry of archLanternLightEntries) {
        entry.light.intensity += env * 12;
      }
    }
    for (let i = 0; i < lanternFlares.length; i++) {
      if (lanternFlares[i] > 0) {
        lanternFlares[i] = Math.max(0, lanternFlares[i] - dt);
        const env = Math.sin((1 - lanternFlares[i] / 2.6) * Math.PI);
        lanternFlameMats[i].emissiveIntensity = 1.9 + env * 2.6;
        const sc = 1 + env * 0.42;
        lanternFlameMeshes[i].scale.set(0.28 * sc, 0.3 * sc, 0.28 * sc);
        const entry = lanternEntryByIndex[i];
        if (entry) entry.light.intensity += env * 8.5;
        if (lanternFlares[i] === 0) {
          lanternFlameMats[i].emissiveIntensity = 1.9;
          lanternFlameMeshes[i].scale.set(0.28, 0.3, 0.28);
        }
      }
    }

    // Star Well floating mote + tossed star coin & ripple
    let wellBoost = 0;
    if (wellAnim >= 0) {
      wellAnim += dt;
      if (wellAnim < 0.58) {
        const t = wellAnim / 0.58;
        wellCoin.visible = true;
        wellCoin.position.set(
          THREE.MathUtils.lerp(-1.1, 0, t),
          1.25 + Math.sin(t * Math.PI) * 1.15 - t * 0.68,
          THREE.MathUtils.lerp(0.65, 0, t),
        );
        wellCoin.rotation.y = time * 14;
        wellCoin.rotation.x = time * 9;
      } else {
        wellCoin.visible = false;
        const rt = (wellAnim - 0.58) / 1.55;
        if (rt < 1) {
          wellRipple.visible = true;
          const rScale = 0.5 + rt * 2.85;
          wellRipple.scale.set(rScale, rScale, 1);
          wellRippleMat.opacity = (1 - rt) * 0.85;
          wellBoost = Math.sin(rt * Math.PI) * 1.1;
        } else {
          wellRipple.visible = false;
          wellAnim = -1;
        }
      }
    }
    wellMote.position.y = 1.15 + Math.sin(time * 2.1) * 0.18 + wellBoost * 0.55;
    wellMote.rotation.y = time * (1.4 + wellBoost * 4.5);
    wellMote.rotation.x = time * (0.7 + wellBoost * 2.5);
    wellLight.intensity = 7.0 + Math.sin(time * 2.4) * 0.7 + wellBoost * 10;

    // Mirror Pond skipping frost stone + 3 concentric ripples
    if (pondSkipAnim >= 0) {
      pondSkipAnim += dt;
      const flyDur = 1.15;
      if (pondSkipAnim < flyDur) {
        const u = pondSkipAnim / flyDur;
        const startX = -8.15;
        const startZ = -1.9;
        const endX = -13.1;
        const endZ = -2.85;
        const hopPhase = (u * 3) % 1;
        const hopHeight = Math.sin(hopPhase * Math.PI) * (0.58 * (1 - u * 0.45));
        skipStone.position.set(
          THREE.MathUtils.lerp(startX, endX, u),
          0.12 + hopHeight,
          THREE.MathUtils.lerp(startZ, endZ, u),
        );
        skipStone.rotation.y = time * 18;
        if (u >= 0.25 && pondSkipStage === 0) {
          pondSkipStage = 1;
          pondRipples[0].active = true;
          pondRipples[0].timer = 0;
          pondRipples[0].mesh.visible = true;
        } else if (u >= 0.58 && pondSkipStage === 1) {
          pondSkipStage = 2;
          pondRipples[1].active = true;
          pondRipples[1].timer = 0;
          pondRipples[1].mesh.visible = true;
        } else if (u >= 0.88 && pondSkipStage === 2) {
          pondSkipStage = 3;
          pondRipples[2].active = true;
          pondRipples[2].timer = 0;
          pondRipples[2].mesh.visible = true;
        }
      } else {
        skipStone.visible = false;
        if (pondSkipStage < 3) {
          pondSkipStage = 3;
          pondRipples[2].active = true;
          pondRipples[2].timer = 0;
          pondRipples[2].mesh.visible = true;
        }
        if (pondRipples.every((r) => !r.active)) {
          pondSkipAnim = -1;
        }
      }
    }
    for (let i = 0; i < pondRipples.length; i++) {
      const r = pondRipples[i];
      if (!r.active) continue;
      r.timer += dt;
      const p = r.timer / r.duration;
      if (p >= 1) {
        r.active = false;
        r.mesh.visible = false;
      } else {
        const sc = 0.6 + p * 6.4;
        r.mesh.scale.set(sc, sc, 1);
        r.mat.opacity = (1 - p) * 0.82;
      }
    }

    for (let i = 0; i < floatingIslands.length; i++) {
      const fi = floatingIslands[i];
      fi.group.position.y = fi.baseY + Math.sin(time * 0.55 + fi.phase) * 0.55;
    }

    for (let i = 0; i < crystalGroups.length; i++) {
      let flareEnv = 0;
      if (crystalFlares[i] > 0) {
        crystalFlares[i] = Math.max(0, crystalFlares[i] - dt);
        flareEnv = Math.sin((1 - crystalFlares[i] / 2.4) * Math.PI);
        crystalMats[i].emissiveIntensity = 1.55 + flareEnv * 2.5;
        crystalBeamMats[i].uniforms.uOpacity.value = 0.16 + flareEnv * 0.28;
        if (crystalFlares[i] === 0) {
          crystalMats[i].emissiveIntensity = 1.55;
          crystalBeamMats[i].uniforms.uOpacity.value = 0.16;
        }
      }
      const cg = crystalGroups[i];
      const mote = cg.getObjectByName(`mote_${i}`);
      if (mote) {
        mote.position.y = 3.15 + Math.sin(time * 1.8 + i * 1.4) * 0.22 + flareEnv * 0.85;
        mote.rotation.y = time * (1.1 + flareEnv * 5.0) + i;
      }
      crystalLights[i].intensity =
        10.5 + Math.sin(time * 2.1 + i * 1.7) * 2.2 + flareEnv * 18;
    }

    for (let i = 0; i < clouds.length; i++) {
      const c = clouds[i];
      const wrapped = ((c.baseX + time * c.speed + 55) % 110) - 55;
      c.group.position.x = wrapped;
    }

    for (let i = 0; i < fireflyCount; i++) {
      const fd = flyData[i];
      let px = fd.x + Math.sin(time * fd.speed + fd.phase) * fd.radius;
      let py = fd.h + Math.sin(time * (fd.speed * 1.4) + fd.phase * 1.7) * 0.35;
      let pz = fd.z + Math.cos(time * fd.speed * 0.9 + fd.phase) * fd.radius;
      let extraGlow = 0;
      if (mageWorldPos) {
        const dx = px - mageWorldPos.x;
        const dz = pz - mageWorldPos.z;
        const dSq = dx * dx + dz * dz;
        if (dSq < 13.0) {
          const dist = Math.sqrt(dSq) || 0.01;
          const push = (1 - dist / 3.6);
          const nx = dx / dist;
          const nz = dz / dist;
          // Gentle swirling scatter upward around the mage
          px += (nx * 0.95 - nz * 0.85) * push * 1.4;
          pz += (nz * 0.95 + nx * 0.85) * push * 1.4;
          py += push * 1.25;
          extraGlow = push * 0.45;
        }
      }
      const pulse =
        0.5 +
        0.6 * (0.5 + 0.5 * Math.sin(time * 3.1 + fd.phase * 2.3)) +
        extraGlow;
      dummy.position.set(px, py, pz);
      dummy.scale.setScalar(pulse);
      dummy.rotation.set(0, time + fd.phase, 0);
      dummy.updateMatrix();
      fireflies.setMatrixAt(i, dummy.matrix);
    }
    fireflies.instanceMatrix.needsUpdate = true;
  };

  const dispose = () => {
    disposables.forEach((d) => d.dispose());
  };

  return {
    group,
    groundPickMesh,
    grassUniforms,
    crystalLights,
    triggerWellRipple,
    triggerPondSkip,
    triggerCrystal,
    triggerShrine,
    triggerLantern,
    update,
    dispose,
  };
}

export interface MageRig {
  root: THREE.Group;
  body: THREE.Group;
  skirt: THREE.Group;
  hairBack: THREE.Group;
  hairLeft: THREE.Group;
  hairRight: THREE.Group;
  staffArm: THREE.Group;
  staffCrystal: THREE.Mesh;
  staffLight: THREE.PointLight;
  spellRing: THREE.Mesh;
  hat: THREE.Group;
  update: (
    dt: number,
    time: number,
    moveSpeed: number,
    walkDist: number,
    spellProgress: number,
  ) => void;
  dispose: () => void;
}

/**
 * Original Wishfield twilight mage subtly inspired by classic silver-haired elf mages:
 * ivory & gold-trimmed shoulder capelet, indigo-striped vest, pearl-lilac twin-tails,
 * delicate pointed ears, navy tights, cuffed brown boots, and a mahogany crescent staff
 * cradling a glowing ruby orb with a fluttering crimson ribbon.
 */
export function buildVoxelMage(contactShadowTex: THREE.Texture): MageRig {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);

  const disposables: { dispose: () => void }[] = [];
  const box = new THREE.BoxGeometry(1, 1, 1);
  disposables.push(box);

  const addCube = (
    parent: THREE.Object3D,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.Material,
    castShadow = true,
  ) => {
    const m = new THREE.Mesh(box, mat);
    m.scale.set(w, h, d);
    m.position.set(x, y, z);
    m.castShadow = castShadow;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  };

  // Subtle twilight-inspired palette: ivory coat + antique gold trim + deep indigo vest + silver-lilac twin-tails
  const coatIvory = new THREE.MeshStandardMaterial({
    color: '#ede7f5',
    roughness: 0.72,
    metalness: 0.04,
  });
  const coatShade = new THREE.MeshStandardMaterial({
    color: '#d6cee3',
    roughness: 0.76,
    metalness: 0.04,
  });
  const indigoVest = new THREE.MeshStandardMaterial({
    color: '#2c274a',
    roughness: 0.78,
    metalness: 0.06,
  });
  const goldMat = new THREE.MeshStandardMaterial({
    color: '#eab954',
    roughness: 0.28,
    metalness: 0.85,
  });
  const beltMat = new THREE.MeshStandardMaterial({
    color: '#2d3345',
    roughness: 0.65,
    metalness: 0.2,
  });
  const silverMat = new THREE.MeshStandardMaterial({
    color: '#cbd5e1',
    roughness: 0.25,
    metalness: 0.85,
  });
  const tightsMat = new THREE.MeshStandardMaterial({
    color: '#252a42',
    roughness: 0.82,
    metalness: 0.04,
  });
  const bootMat = new THREE.MeshStandardMaterial({
    color: '#6e4e3d',
    roughness: 0.78,
    metalness: 0.06,
  });
  const skinMat = new THREE.MeshStandardMaterial({
    color: '#f7dfd0',
    roughness: 0.68,
    metalness: 0.02,
  });
  const hairMat = new THREE.MeshStandardMaterial({
    color: '#e5e0f2',
    roughness: 0.52,
    metalness: 0.14,
  });
  const hairHighlight = new THREE.MeshStandardMaterial({
    color: '#c9bfdf',
    roughness: 0.46,
    metalness: 0.18,
  });
  const eyeMat = new THREE.MeshBasicMaterial({ color: '#2b8a88' });
  const rubyMat = new THREE.MeshStandardMaterial({
    color: '#fda4af',
    emissive: '#e11d48',
    emissiveIntensity: 1.85,
    roughness: 0.14,
    metalness: 0.3,
  });
  const woodMat = new THREE.MeshStandardMaterial({
    color: '#6b2532',
    roughness: 0.7,
    metalness: 0.08,
  });
  const ribbonMat = new THREE.MeshStandardMaterial({
    color: '#be2646',
    roughness: 0.6,
    metalness: 0.06,
  });
  disposables.push(
    coatIvory,
    coatShade,
    indigoVest,
    goldMat,
    beltMat,
    silverMat,
    tightsMat,
    bootMat,
    skinMat,
    hairMat,
    hairHighlight,
    eyeMat,
    rubyMat,
    woodMat,
    ribbonMat,
  );

  // Soft radial contact shadow beneath boots
  const shadowGeo = new THREE.CircleGeometry(0.76, 20);
  shadowGeo.rotateX(-Math.PI / 2);
  const shadowMat = new THREE.MeshBasicMaterial({
    map: contactShadowTex,
    transparent: true,
    depthWrite: false,
    opacity: 0.72,
  });
  const contactShadow = new THREE.Mesh(shadowGeo, shadowMat);
  contactShadow.position.y = 0.025;
  root.add(contactShadow);
  disposables.push(shadowGeo, shadowMat);

  // Grounded magic casting ring (hidden until spell cast)
  const ringGeo = new THREE.RingGeometry(0.55, 0.74, 28);
  ringGeo.rotateX(-Math.PI / 2);
  const ringMat = new THREE.MeshBasicMaterial({
    color: '#ffd97a',
    transparent: true,
    opacity: 0,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const spellRing = new THREE.Mesh(ringGeo, ringMat);
  spellRing.position.y = 0.06;
  root.add(spellRing);
  disposables.push(ringGeo, ringMat);

  // Legs: dark navy tights + cuffed leather boots (articulated lightly for stride)
  const leftLeg = new THREE.Group();
  leftLeg.position.set(-0.13, 0.56, 0);
  body.add(leftLeg);
  addCube(leftLeg, 0.14, 0.34, 0.15, 0, -0.14, 0, tightsMat);
  addCube(leftLeg, 0.17, 0.24, 0.21, 0, -0.4, 0.02, bootMat);
  addCube(leftLeg, 0.19, 0.06, 0.22, 0, -0.27, 0.02, bootMat); // boot cuff

  const rightLeg = new THREE.Group();
  rightLeg.position.set(0.13, 0.56, 0);
  body.add(rightLeg);
  addCube(rightLeg, 0.14, 0.34, 0.15, 0, -0.14, 0, tightsMat);
  addCube(rightLeg, 0.17, 0.24, 0.21, 0, -0.4, 0.02, bootMat);
  addCube(rightLeg, 0.19, 0.06, 0.22, 0, -0.27, 0.02, bootMat);

  // Flared ivory pleated coat-skirt with warm antique gold hem trim
  const skirt = new THREE.Group();
  skirt.position.set(0, 1.0, 0);
  body.add(skirt);
  addCube(skirt, 0.72, 0.34, 0.62, 0, -0.42, 0, coatIvory);
  addCube(skirt, 0.78, 0.08, 0.68, 0, -0.56, 0, goldMat); // gold lower hem trim
  addCube(skirt, 0.58, 0.34, 0.5, 0, -0.18, 0, coatShade);
  addCube(skirt, 0.46, 0.16, 0.38, 0, 0.0, 0, coatIvory);

  // Torso bodice: subtle indigo-and-pearl striped inner vest + waist belt + ivory capelet
  addCube(body, 0.44, 0.52, 0.32, 0, 1.24, 0, coatIvory);
  // Subtle indigo stripes on front vest
  addCube(body, 0.18, 0.06, 0.04, 0, 1.38, 0.16, indigoVest);
  addCube(body, 0.18, 0.06, 0.04, 0, 1.25, 0.16, indigoVest);
  addCube(body, 0.18, 0.06, 0.04, 0, 1.12, 0.16, indigoVest);
  // Waist belt + silver buckle
  addCube(body, 0.49, 0.09, 0.36, 0, 1.0, 0, beltMat);
  addCube(body, 0.12, 0.11, 0.06, 0, 1.0, 0.18, silverMat);
  // Layered ivory shoulder capelet with gold trim & tiny ruby collar clasp
  addCube(body, 0.68, 0.16, 0.44, 0, 1.44, 0, coatIvory);
  addCube(body, 0.71, 0.055, 0.46, 0, 1.37, 0, goldMat);
  addCube(body, 0.28, 0.11, 0.26, 0, 1.54, 0, coatIvory);
  addCube(body, 0.3, 0.04, 0.28, 0, 1.58, 0, goldMat);
  addCube(body, 0.075, 0.075, 0.05, 0, 1.52, 0.15, rubyMat, false);

  // Left arm (flared gold-trimmed cuff sleeve)
  const leftArm = new THREE.Group();
  leftArm.position.set(-0.34, 1.42, 0);
  body.add(leftArm);
  addCube(leftArm, 0.2, 0.4, 0.2, 0, -0.18, 0, coatIvory);
  addCube(leftArm, 0.23, 0.08, 0.23, 0, -0.34, 0, goldMat);
  addCube(leftArm, 0.13, 0.13, 0.13, 0, -0.44, 0, skinMat);

  // Right arm holding mahogany crescent staff
  const staffArm = new THREE.Group();
  staffArm.position.set(0.35, 1.42, 0.04);
  body.add(staffArm);
  addCube(staffArm, 0.2, 0.4, 0.2, 0, -0.16, 0.08, coatIvory);
  addCube(staffArm, 0.23, 0.08, 0.23, 0, -0.31, 0.14, goldMat);
  addCube(staffArm, 0.13, 0.13, 0.13, 0, -0.39, 0.18, skinMat);

  // Burgundy-mahogany staff + gold crescent moon cradle + glowing ruby orb + fluttering crimson ribbon
  const staffGroup = new THREE.Group();
  staffGroup.position.set(0.08, -0.36, 0.22);
  staffArm.add(staffGroup);
  addCube(staffGroup, 0.08, 2.08, 0.08, 0, 0.26, 0, woodMat);
  addCube(staffGroup, 0.13, 0.1, 0.13, 0, -0.78, 0, goldMat); // butt cap
  addCube(staffGroup, 0.15, 0.11, 0.15, 0, 1.28, 0, goldMat); // collar
  // Sculpted voxel crescent moon cradle
  addCube(staffGroup, 0.42, 0.08, 0.09, 0, 1.38, 0, goldMat);
  addCube(staffGroup, 0.08, 0.34, 0.09, -0.22, 1.54, 0, goldMat);
  addCube(staffGroup, 0.08, 0.34, 0.09, 0.22, 1.54, 0, goldMat);
  addCube(staffGroup, 0.11, 0.08, 0.09, -0.18, 1.72, 0, goldMat);
  addCube(staffGroup, 0.11, 0.08, 0.09, 0.18, 1.72, 0, goldMat);

  const staffCrystal = addCube(staffGroup, 0.24, 0.24, 0.24, 0, 1.56, 0, rubyMat, false);
  staffCrystal.rotation.set(0.2, 0.78, 0.2);

  // Small fluttering crimson ribbon tied below the crescent
  const staffRibbon = new THREE.Group();
  staffRibbon.position.set(0.14, 1.3, 0);
  staffGroup.add(staffRibbon);
  addCube(staffRibbon, 0.06, 0.28, 0.04, 0.03, -0.14, 0, ribbonMat, false);
  addCube(staffRibbon, 0.05, 0.24, 0.04, 0.06, -0.36, 0, ribbonMat, false);

  const staffLight = new THREE.PointLight('#ff8da3', 9.2, 10.5, 2);
  staffLight.position.set(0, 1.58, 0);
  staffGroup.add(staffLight);

  // Subtle volumetric light beam fanning softly down from the crescent orb
  const staffBeamGeo = new THREE.ConeGeometry(1.15, 2.45, 16, 1, true);
  const staffBeamMat = createVolumetricBeamMaterial('#ffd0dc', 0.13);
  const staffBeam = new THREE.Mesh(staffBeamGeo, staffBeamMat);
  staffBeam.position.set(0, 0.44, 0.08);
  staffGroup.add(staffBeam);
  disposables.push(staffBeamGeo, staffBeamMat);

  // Head: calm teal eyes, subtle pointed elf ears, tiny ruby earrings, silver-lilac twin-tails
  const head = new THREE.Group();
  head.position.set(0, 1.78, 0);
  body.add(head);
  addCube(head, 0.42, 0.39, 0.38, 0, 0, 0, skinMat);
  addCube(head, 0.065, 0.07, 0.04, -0.1, -0.02, 0.19, eyeMat, false);
  addCube(head, 0.065, 0.07, 0.04, 0.1, -0.02, 0.19, eyeMat, false);
  // Subtle pointed ears + tiny dangling ruby earrings
  const earL = addCube(head, 0.2, 0.07, 0.06, -0.29, -0.01, 0.0, skinMat);
  earL.rotation.z = -0.18;
  const earR = addCube(head, 0.2, 0.07, 0.06, 0.29, -0.01, 0.0, skinMat);
  earR.rotation.z = 0.18;
  addCube(head, 0.045, 0.11, 0.045, -0.25, -0.12, 0.01, rubyMat, false);
  addCube(head, 0.045, 0.11, 0.045, 0.25, -0.12, 0.01, rubyMat, false);

  // Crown hair cap & parted side-swept bangs
  addCube(head, 0.46, 0.16, 0.44, 0, 0.16, -0.01, hairMat);
  addCube(head, 0.48, 0.24, 0.12, 0, 0.06, -0.18, hairMat);
  addCube(head, 0.18, 0.14, 0.07, -0.12, 0.1, 0.19, hairMat);
  addCube(head, 0.18, 0.14, 0.07, 0.12, 0.1, 0.19, hairMat);
  // Soft cheek-framing side locks
  addCube(head, 0.09, 0.34, 0.11, -0.21, -0.06, 0.12, hairHighlight);
  addCube(head, 0.09, 0.34, 0.11, 0.21, -0.06, 0.12, hairHighlight);

  // Flowing back hair + articulated silver-lilac twin-tails bound with gold-indigo clasps
  const hairBack = new THREE.Group();
  hairBack.position.set(0, 0.08, -0.18);
  head.add(hairBack);
  addCube(hairBack, 0.44, 0.36, 0.12, 0, -0.12, 0, hairHighlight);

  const hairLeft = new THREE.Group();
  hairLeft.position.set(-0.26, 0.14, -0.1);
  head.add(hairLeft);
  addCube(hairLeft, 0.11, 0.11, 0.11, 0, 0, 0, goldMat); // gold tie clasp
  addCube(hairLeft, 0.17, 0.44, 0.16, -0.1, -0.18, -0.04, hairMat);
  addCube(hairLeft, 0.15, 0.44, 0.14, -0.18, -0.52, -0.08, hairHighlight);
  addCube(hairLeft, 0.11, 0.36, 0.11, -0.24, -0.82, -0.12, hairMat);

  const hairRight = new THREE.Group();
  hairRight.position.set(0.26, 0.14, -0.1);
  head.add(hairRight);
  addCube(hairRight, 0.11, 0.11, 0.11, 0, 0, 0, goldMat);
  addCube(hairRight, 0.17, 0.44, 0.16, 0.1, -0.18, -0.04, hairMat);
  addCube(hairRight, 0.15, 0.44, 0.14, 0.18, -0.52, -0.08, hairHighlight);
  addCube(hairRight, 0.11, 0.36, 0.11, 0.24, -0.82, -0.12, hairMat);

  // Delicate floating twilight star-gold hair circlet (original Wishfield accent, no giant witch hat)
  const hat = new THREE.Group();
  hat.position.set(0, 0.24, 0.08);
  head.add(hat);
  addCube(hat, 0.48, 0.04, 0.38, 0, 0.0, -0.08, goldMat);
  const starAccent = addCube(hat, 0.08, 0.08, 0.05, 0, 0.04, 0.12, rubyMat, false);
  starAccent.rotation.z = Math.PI * 0.25;

  const update = (
    _dt: number,
    time: number,
    moveSpeed: number,
    walkDist: number,
    spellProgress: number,
  ) => {
    const moving = Math.min(1, moveSpeed / 4.2);
    const breath = Math.sin(time * 2.2) * 0.028;
    const stride = Math.sin(walkDist * 4.4) * moving;
    const bob = Math.abs(Math.sin(walkDist * 4.4)) * 0.075 * moving;

    // 5-beat anime spell casting envelope:
    // 0.00..0.22 mana aura surge, 0.22..0.44 prism seal focus, 0.44..0.62 sky-beam strike, 0.62..1.0 serene settle
    let castLift = 0;
    let castStrike = 0;
    let castEnergy = 0;
    let manaWind = 0;
    if (spellProgress > 0) {
      if (spellProgress < 0.22) {
        const p = spellProgress / 0.22;
        castLift = p * p * (3 - 2 * p) * 0.65;
        castEnergy = Math.min(1, p * 1.25);
        manaWind = Math.sin(p * Math.PI * 0.5);
      } else if (spellProgress < 0.44) {
        const p = (spellProgress - 0.22) / 0.22;
        castLift = 0.65 + p * 0.35;
        castEnergy = 1;
        manaWind = 1 + Math.sin(p * Math.PI * 4) * 0.15;
      } else if (spellProgress < 0.62) {
        const p = (spellProgress - 0.44) / 0.18;
        castLift = 1 - p * 0.58;
        castStrike = Math.sin(p * Math.PI);
        castEnergy = 1;
        manaWind = 1.35 * (1 - p * 0.35);
      } else {
        const p = (spellProgress - 0.62) / 0.38;
        const ease = 1 - p * p;
        castLift = 0.42 * ease;
        castEnergy = ease;
        manaWind = ease * 0.65;
      }
    }

    // Gentle breathing + distance-synced walk bob + arcane levitation during spell peak
    body.position.y = breath + bob + castEnergy * 0.26;
    body.rotation.x = moving * 0.09 + castStrike * 0.16 - castLift * 0.09;
    body.rotation.z = stride * 0.04;

    leftLeg.rotation.x = stride * 0.38 - castEnergy * 0.12;
    rightLeg.rotation.x = -stride * 0.38 + castEnergy * 0.08;

    // Flared coat & silver-lilac twin-tails violently billowing upward in surging mana wind
    const windFlutter = manaWind > 0 ? Math.sin(time * 16) * 0.1 * manaWind : 0;
    skirt.rotation.x =
      moving * 0.12 + manaWind * 0.22 + Math.sin(time * 1.9) * 0.02 + windFlutter * 0.4;
    skirt.rotation.z = -stride * 0.06 + windFlutter * 0.25;

    hairBack.rotation.x =
      0.08 + moving * 0.32 + manaWind * 0.78 + Math.sin(time * 2.5) * 0.05 + windFlutter;
    hairLeft.rotation.z =
      -0.12 - moving * 0.14 - manaWind * 0.76 - Math.sin(time * 2.3) * 0.06 - windFlutter;
    hairLeft.rotation.x = moving * 0.25 + manaWind * 0.44 + windFlutter * 0.6;
    hairRight.rotation.z =
      0.12 + moving * 0.14 + manaWind * 0.76 + Math.sin(time * 2.3 + 0.7) * 0.06 + windFlutter;
    hairRight.rotation.x = moving * 0.25 + manaWind * 0.44 + windFlutter * 0.6;

    // Ribbon whipping wildly beneath crescent staff
    staffRibbon.rotation.z =
      Math.sin(time * (3.8 + manaWind * 11) + walkDist) *
      (0.12 + moving * 0.22 + manaWind * 0.68);
    staffRibbon.rotation.x = Math.cos(time * (2.9 + manaWind * 8)) * 0.08 + manaWind * 0.42;

    // Arms & crescent staff majestic casting arc
    leftArm.rotation.x = -castLift * 1.5 + castStrike * 0.72 + stride * 0.22;
    leftArm.rotation.z = -0.06 - castEnergy * 0.46;

    staffArm.rotation.x =
      -0.2 +
      Math.sin(time * 1.6) * 0.03 -
      stride * 0.12 -
      castLift * 1.62 +
      castStrike * 0.96;
    staffArm.rotation.z = -0.04 - castLift * 0.24;

    staffCrystal.rotation.y = time * (1.8 + castEnergy * 9.5);
    staffCrystal.rotation.x = 0.2 + Math.sin(time * 2.2) * 0.15;
    const orbScale = 0.24 * (1 + castEnergy * 0.68 + castStrike * 0.45);
    staffCrystal.scale.setScalar(orbScale);

    staffLight.intensity = 9.0 + Math.sin(time * 3.0) * 1.3 + castEnergy * 24 + castStrike * 18;
    staffLight.color.set(castEnergy > 0.35 ? '#9be8ff' : '#ff8da3');
    staffBeamMat.uniforms.uTime.value = time;
    staffBeamMat.uniforms.uOpacity.value = 0.12 + castEnergy * 0.3;

    // Expanding magic casting ring beneath the mage's boots
    if (spellProgress > 0) {
      ringMat.opacity = (1 - spellProgress) * 0.85;
      const s = 0.85 + spellProgress * 3.2;
      spellRing.scale.set(s, s, 1);
    } else {
      ringMat.opacity = 0;
    }
  };

  const dispose = () => {
    disposables.forEach((d) => d.dispose());
  };

  return {
    root,
    body,
    skirt,
    hairBack,
    hairLeft,
    hairRight,
    staffArm,
    staffCrystal,
    staffLight,
    spellRing,
    hat,
    update,
    dispose,
  };
}

export interface SpellCutsceneRig {
  group: THREE.Group;
  start: (
    ox: number,
    oy: number,
    oz: number,
    tx: number,
    ty: number,
    tz: number,
    colorHex: string,
  ) => void;
  update: (
    dt: number,
    time: number,
    mageWorldPos: THREE.Vector3,
    cameraPos?: THREE.Vector3,
  ) => void;
  isActive: () => boolean;
  getProgress: () => number;
  getFlashIntensity: () => number;
  stop: () => void;
  dispose: () => void;
}

/**
 * 5-Beat Anime Spell-Casting Cutscene Rig (inspired by sweeping twilight mage cinema):
 * 1) Overflowing cyan-indigo mana flame aura column around the mage + 4-point star glint
 * 2) Rotating hollow prismatic geometric barrier seals aligning toward the wish spot
 * 3) Blazing dual-core vertical sky pillar + 3 giant iridescent aurora sky ripples
 * 4) 42 stained-glass prism shards blooming overhead and shattering across the meadow
 * 5) Colossal multi-layered sapphire-and-gold sacred magic circle beneath mage & bloom
 */
export function buildSpellCutsceneRig(): SpellCutsceneRig {
  const group = new THREE.Group();
  group.visible = false;
  const disposables: { dispose: () => void }[] = [];

  const duration = 4.9;
  let timer = 0;
  let active = false;
  let flashIntensity = 0;
  const origin = new THREE.Vector3();
  const target = new THREE.Vector3();
  const midpoint = new THREE.Vector3();
  const activeColor = new THREE.Color('#7dd3fc');
  const gold = new THREE.Color('#ffe596');
  const cyanCore = new THREE.Color('#a5f3fc');

  // Helper to build glowing additive mana flame-ribbon shader material
  const createManaAuraMaterial = (colorHex: string, secondaryHex: string) =>
    new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 0 },
        uColorA: { value: new THREE.Color(colorHex) },
        uColorB: { value: new THREE.Color(secondaryHex) },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uOpacity;
        uniform vec3 uColorA;
        uniform vec3 uColorB;
        varying vec2 vUv;
        void main() {
          float angle = vUv.x * 6.2831853;
          float wave1 = sin(angle * 6.0 + uTime * 8.0 - vUv.y * 10.0) * 0.5 + 0.5;
          float wave2 = sin(angle * 11.0 - uTime * 12.5 - vUv.y * 16.0) * 0.5 + 0.5;
          float wave3 = sin(angle * 17.0 + uTime * 15.0 - vUv.y * 6.0) * 0.5 + 0.5;
          float flame = smoothstep(0.18, 0.88, wave1 * 0.48 + wave2 * 0.34 + wave3 * 0.18);
          float vFade = smoothstep(0.0, 0.08, vUv.y) * smoothstep(1.0, 0.16, vUv.y);
          float baseGlow = smoothstep(0.32, 0.0, vUv.y) * 0.42;
          float alpha = clamp((flame * vFade + baseGlow) * uOpacity, 0.0, 0.95);
          vec3 col = mix(uColorA, uColorB, pow(vUv.y, 0.65) * 0.65 + wave2 * 0.35);
          gl_FragColor = vec4(col * (1.1 + flame * 0.45), alpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });

  // 1. Overflowing Mana Aura Columns wrapping the mage (Beat 1-3)
  const auraGroup = new THREE.Group();
  group.add(auraGroup);

  const auraInnerGeo = new THREE.CylinderGeometry(1.35, 0.92, 7.6, 28, 1, true);
  const auraInnerMat = createManaAuraMaterial('#0ea5e9', '#e0f9ff');
  const auraInner = new THREE.Mesh(auraInnerGeo, auraInnerMat);
  auraInner.position.y = 3.5;
  auraGroup.add(auraInner);

  const auraOuterGeo = new THREE.CylinderGeometry(2.65, 1.55, 9.6, 28, 1, true);
  const auraOuterMat = createManaAuraMaterial('#2563eb', '#67e8f9');
  const auraOuter = new THREE.Mesh(auraOuterGeo, auraOuterMat);
  auraOuter.position.y = 4.4;
  auraGroup.add(auraOuter);

  const auraLight = new THREE.PointLight('#67e8f9', 0, 18, 2);
  auraLight.position.y = 2.4;
  auraGroup.add(auraLight);
  disposables.push(auraInnerGeo, auraInnerMat, auraOuterGeo, auraOuterMat);

  // 2. 4-Point Cross-Flare Star Glint (Beat 1 spark & Beat 3 ignition flash!)
  const glintGroup = new THREE.Group();
  glintGroup.visible = false;
  const glintGeo = new THREE.PlaneGeometry(3.4, 0.22);
  const glintMat = new THREE.MeshBasicMaterial({
    color: '#e0f9ff',
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const glintH = new THREE.Mesh(glintGeo, glintMat);
  const glintV = new THREE.Mesh(glintGeo, glintMat);
  glintV.rotation.z = Math.PI * 0.5;
  const glintD1 = new THREE.Mesh(glintGeo, glintMat);
  glintD1.rotation.z = Math.PI * 0.25;
  glintD1.scale.set(0.52, 0.7, 1);
  const glintD2 = new THREE.Mesh(glintGeo, glintMat);
  glintD2.rotation.z = -Math.PI * 0.25;
  glintD2.scale.set(0.52, 0.7, 1);
  glintGroup.add(glintH, glintV, glintD1, glintD2);
  group.add(glintGroup);
  disposables.push(glintGeo, glintMat);

  // 3. Rotating Hollow Prismatic Geometric Seals floating in front of the mage (Beat 2)
  const prismSealGroup = new THREE.Group();
  prismSealGroup.visible = false;
  group.add(prismSealGroup);

  const sealBarGeo = new THREE.BoxGeometry(2.1, 0.065, 0.065);
  const sealCyanMat = new THREE.MeshBasicMaterial({
    color: '#67e8f9',
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const sealGoldMat = new THREE.MeshBasicMaterial({
    color: '#fde68a',
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const makePolygonRing = (sides: number, radius: number, mat: THREE.MeshBasicMaterial) => {
    const pg = new THREE.Group();
    const edgeLen = 2 * radius * Math.sin(Math.PI / sides);
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      const bar = new THREE.Mesh(sealBarGeo, mat);
      bar.scale.x = edgeLen / 2.1;
      bar.position.set(Math.cos(a) * radius * Math.cos(Math.PI / sides), Math.sin(a) * radius * Math.cos(Math.PI / sides), 0);
      bar.rotation.z = a + Math.PI * 0.5;
      pg.add(bar);
    }
    return pg;
  };
  const triA = makePolygonRing(3, 1.35, sealCyanMat);
  const triB = makePolygonRing(3, 1.35, sealGoldMat);
  triB.rotation.z = Math.PI;
  const sqA = makePolygonRing(4, 1.05, sealCyanMat);
  const sqB = makePolygonRing(4, 1.05, sealCyanMat);
  sqB.rotation.z = Math.PI * 0.25;
  prismSealGroup.add(triA, triB, sqA, sqB);
  disposables.push(sealBarGeo, sealCyanMat, sealGoldMat);

  // 4. Giant Sacred Ground Magic Circle encompassing BOTH mage & blooming flower (Beat 2-5)
  const runeGroup = new THREE.Group();
  group.add(runeGroup);

  const outerRingGeo = new THREE.RingGeometry(4.1, 4.35, 64);
  outerRingGeo.rotateX(-Math.PI * 0.5);
  const outerRingMat = new THREE.MeshBasicMaterial({
    color: '#67e8f9',
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const outerRing = new THREE.Mesh(outerRingGeo, outerRingMat);
  runeGroup.add(outerRing);

  const midRingGeo = new THREE.RingGeometry(2.75, 2.94, 48);
  midRingGeo.rotateX(-Math.PI * 0.5);
  const midRingMat = new THREE.MeshBasicMaterial({
    color: '#ffe499',
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const midRing = new THREE.Mesh(midRingGeo, midRingMat);
  midRing.position.y = 0.015;
  runeGroup.add(midRing);

  const innerRingGeo = new THREE.RingGeometry(1.38, 1.56, 36);
  innerRingGeo.rotateX(-Math.PI * 0.5);
  const innerRingMat = new THREE.MeshBasicMaterial({
    color: '#93c5fd',
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const innerRing = new THREE.Mesh(innerRingGeo, innerRingMat);
  innerRing.position.y = 0.03;
  runeGroup.add(innerRing);

  // Hexagram + 12 radial rune spokes inside the colossal circle
  const starBarGeo = new THREE.BoxGeometry(7.9, 0.04, 0.09);
  const starGroup = new THREE.Group();
  runeGroup.add(starGroup);
  for (let i = 0; i < 6; i++) {
    const bar = new THREE.Mesh(starBarGeo, i % 2 === 0 ? outerRingMat : midRingMat);
    bar.rotation.y = (i / 6) * Math.PI;
    bar.position.y = 0.025;
    bar.scale.x = i % 2 === 0 ? 1 : 0.72;
    starGroup.add(bar);
  }
  const spokeTickGeo = new THREE.BoxGeometry(0.14, 0.05, 0.65);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const tick = new THREE.Mesh(spokeTickGeo, i % 2 === 0 ? midRingMat : outerRingMat);
    tick.position.set(Math.sin(a) * 3.55, 0.03, Math.cos(a) * 3.55);
    tick.rotation.y = a;
    starGroup.add(tick);
  }
  disposables.push(
    outerRingGeo,
    outerRingMat,
    midRingGeo,
    midRingMat,
    innerRingGeo,
    innerRingMat,
    starBarGeo,
    spokeTickGeo,
  );

  // 5. Target Blossom Pillar Beam (blazing razor-white core + prismatic flower cone)
  const targetBeamGroup = new THREE.Group();
  group.add(targetBeamGroup);

  const pillarOuterGeo = new THREE.ConeGeometry(3.1, 34, 24, 1, true);
  const pillarOuterMat = createVolumetricBeamMaterial('#38bdf8', 0.0);
  const pillarOuter = new THREE.Mesh(pillarOuterGeo, pillarOuterMat);
  pillarOuter.position.y = 17;
  pillarOuter.rotation.x = Math.PI;
  targetBeamGroup.add(pillarOuter);

  const pillarCoreGeo = new THREE.CylinderGeometry(0.45, 0.85, 34, 18, 1, true);
  const pillarCoreMat = createVolumetricBeamMaterial('#f0fbff', 0.0);
  const pillarCore = new THREE.Mesh(pillarCoreGeo, pillarCoreMat);
  pillarCore.position.y = 17;
  targetBeamGroup.add(pillarCore);

  const beamLight = new THREE.PointLight('#d6f6ff', 0, 22, 2);
  beamLight.position.y = 2.6;
  targetBeamGroup.add(beamLight);
  disposables.push(pillarOuterGeo, pillarOuterMat, pillarCoreGeo, pillarCoreMat);

  // 6. Three Giant Horizontal Aurora Sky Ripples soaring high above the meadow (Beat 3)
  const auroraColors = ['#67e8f9', '#c084fc', '#fde68a'];
  const auroraGeo = new THREE.RingGeometry(2.6, 3.85, 48);
  auroraGeo.rotateX(-Math.PI * 0.5);
  const auroraRings: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial }[] = auroraColors.map(
    (hex) => {
      const mat = new THREE.MeshBasicMaterial({
        color: hex,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(auroraGeo, mat);
      mesh.visible = false;
      targetBeamGroup.add(mesh);
      disposables.push(mat);
      return { mesh, mat };
    },
  );
  disposables.push(auroraGeo);

  // 7. Double Expanding Ground Shockwave Rings
  const shockGeo = new THREE.RingGeometry(0.95, 1.45, 40);
  shockGeo.rotateX(-Math.PI * 0.5);
  const shockMatA = new THREE.MeshBasicMaterial({
    color: '#bae6fd',
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const shockMatB = new THREE.MeshBasicMaterial({
    color: '#ffe9b0',
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const shockRingA = new THREE.Mesh(shockGeo, shockMatA);
  shockRingA.position.y = 0.08;
  const shockRingB = new THREE.Mesh(shockGeo, shockMatB);
  shockRingB.position.y = 0.12;
  targetBeamGroup.add(shockRingA, shockRingB);
  disposables.push(shockGeo, shockMatA, shockMatB);

  // 8. 42 Translucent Stained-Glass Prism Shards shattering across the sky dome (Beat 4)
  const shardCount = 42;
  const shardGeo = new THREE.OctahedronGeometry(0.32, 0);
  const shardMat = new THREE.MeshBasicMaterial({
    color: '#ffffff',
    transparent: true,
    opacity: 0.85,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const shards = new THREE.InstancedMesh(shardGeo, shardMat, shardCount);
  shards.frustumCulled = false;
  const shardPalette = [
    new THREE.Color('#67e8f9'),
    new THREE.Color('#a78bfa'),
    new THREE.Color('#f472b6'),
    new THREE.Color('#fde68a'),
    new THREE.Color('#93c5fd'),
    new THREE.Color('#6ee7b7'),
  ];
  const shardMeta = Array.from({ length: shardCount }, (_, i) => {
    const phi = Math.acos(1 - (2 * (i + 0.5)) / shardCount) * 0.62; // upper dome hemisphere
    const theta = i * 2.399963; // golden-angle distribution
    return {
      dx: Math.sin(phi) * Math.cos(theta),
      dy: Math.cos(phi),
      dz: Math.sin(phi) * Math.sin(theta),
      speed: 1.8 + (i % 5) * 0.65,
      spin: 2.2 + (i % 7) * 0.7,
      scale: 0.65 + (i % 4) * 0.28,
    };
  });
  for (let i = 0; i < shardCount; i++) {
    shards.setColorAt(i, shardPalette[i % shardPalette.length]);
  }
  if (shards.instanceColor) shards.instanceColor.needsUpdate = true;
  group.add(shards);
  disposables.push(shardGeo, shardMat);

  // 9. Arcing energy bolt launching from crescent staff to planting spot
  const orbGeo = new THREE.OctahedronGeometry(0.28, 0);
  const orbMat = new THREE.MeshBasicMaterial({
    color: '#e0f9ff',
    blending: THREE.AdditiveBlending,
  });
  const arcOrb = new THREE.Mesh(orbGeo, orbMat);
  arcOrb.visible = false;
  group.add(arcOrb);
  disposables.push(orbGeo, orbMat);

  // 10. 36 Orbiting Updraft Mana Motes spiraling around mage & pillar
  const moteCount = 36;
  const moteGeo = new THREE.BoxGeometry(0.14, 0.26, 0.14);
  const moteMat = new THREE.MeshBasicMaterial({
    color: '#ffffff',
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const motes = new THREE.InstancedMesh(moteGeo, moteMat, moteCount);
  motes.frustumCulled = false;
  const dummy = new THREE.Object3D();
  for (let i = 0; i < moteCount; i++) {
    motes.setColorAt(i, i % 3 === 0 ? gold : cyanCore);
  }
  if (motes.instanceColor) motes.instanceColor.needsUpdate = true;
  group.add(motes);
  disposables.push(moteGeo, moteMat);

  const start = (
    ox: number,
    oy: number,
    oz: number,
    tx: number,
    ty: number,
    tz: number,
    colorHex: string,
  ) => {
    origin.set(ox, oy, oz);
    target.set(tx, ty, tz);
    midpoint.set((ox + tx) * 0.5, Math.max(oy, ty) + 0.14, (oz + tz) * 0.5);
    activeColor.set(colorHex);
    pillarOuterMat.uniforms.uColor.value.copy(activeColor).lerp(cyanCore, 0.45);
    auraOuterMat.uniforms.uColorB.value.copy(activeColor);
    shockMatA.color.copy(activeColor).lerp(cyanCore, 0.55);
    for (let i = 0; i < moteCount; i++) {
      motes.setColorAt(i, i % 3 === 0 ? gold : i % 2 === 0 ? cyanCore : activeColor);
    }
    if (motes.instanceColor) motes.instanceColor.needsUpdate = true;
    runeGroup.position.copy(midpoint);
    targetBeamGroup.position.set(tx, ty + 0.12, tz);
    timer = 0;
    flashIntensity = 0;
    active = true;
    group.visible = true;
  };

  const stop = () => {
    active = false;
    flashIntensity = 0;
    group.visible = false;
    beamLight.intensity = 0;
    auraLight.intensity = 0;
    glintGroup.visible = false;
    prismSealGroup.visible = false;
    shards.visible = false;
  };

  const update = (
    dt: number,
    time: number,
    mageWorldPos: THREE.Vector3,
    cameraPos?: THREE.Vector3,
  ) => {
    if (!active) return;
    timer += dt;
    const p = Math.min(1, timer / duration);
    if (p >= 1) {
      stop();
      return;
    }

    // Track aura column seamlessly around the mage
    auraGroup.position.set(mageWorldPos.x, mageWorldPos.y, mageWorldPos.z);

    // Beat 1-2: Overflowing cyan-indigo mana flame aura surges fiercely around the mage
    const auraIn = Math.min(1, p / 0.1);
    const auraOut = p > 0.56 ? Math.max(0, 1 - (p - 0.56) / 0.24) : 1;
    const auraEnv = auraIn * auraOut;
    auraInnerMat.uniforms.uTime.value = time;
    auraOuterMat.uniforms.uTime.value = time * 1.15;
    auraInnerMat.uniforms.uOpacity.value = auraEnv * (p > 0.42 && p < 0.54 ? 0.96 : 0.82);
    auraOuterMat.uniforms.uOpacity.value = auraEnv * 0.62;
    const auraPulse = 1 + Math.sin(time * 12) * 0.08;
    auraInner.scale.set(auraPulse, 0.7 + auraIn * 0.5, auraPulse);
    auraOuter.scale.set(auraPulse * (0.9 + auraEnv * 0.3), 0.75 + auraEnv * 0.45, auraPulse);
    auraLight.intensity = auraEnv * 22;

    // 4-point cross-flare star glint (first gather glint at 0.12..0.24, huge release flare at 0.43..0.55)
    let glintAlpha = 0;
    let glintSize = 1;
    let glintPosX = mageWorldPos.x;
    let glintPosY = mageWorldPos.y + 1.85;
    let glintPosZ = mageWorldPos.z + 0.3;
    if (p >= 0.09 && p <= 0.24) {
      const gp = (p - 0.09) / 0.15;
      glintAlpha = Math.sin(gp * Math.PI) * 0.95;
      glintSize = 0.6 + Math.sin(gp * Math.PI) * 1.15;
    } else if (p >= 0.42 && p <= 0.58) {
      const gp = (p - 0.42) / 0.16;
      glintAlpha = Math.sin(gp * Math.PI);
      glintSize = 1.6 + Math.sin(gp * Math.PI) * 2.8;
      glintPosX = target.x;
      glintPosY = target.y + 1.9;
      glintPosZ = target.z;
    }
    glintGroup.visible = glintAlpha > 0.02;
    if (glintGroup.visible) {
      glintGroup.position.set(glintPosX, glintPosY, glintPosZ);
      if (cameraPos) glintGroup.lookAt(cameraPos);
      glintGroup.scale.setScalar(glintSize);
      glintMat.opacity = glintAlpha;
    }

    // Impact white-cyan screen flash pulse at Beat 3 sky-pillar release (0.43..0.52)
    if (p >= 0.43 && p <= 0.52) {
      const fp = (p - 0.43) / 0.09;
      flashIntensity = Math.sin(fp * Math.PI) * 0.72;
    } else if (p >= 0.57 && p <= 0.64) {
      // Secondary softer prismatic shimmer flash as dome shatters
      const fp = (p - 0.57) / 0.07;
      flashIntensity = Math.sin(fp * Math.PI) * 0.32;
    } else {
      flashIntensity = 0;
    }

    // Beat 2: Spinning hollow geometric prismatic barrier seals floating in front of mage
    if (p >= 0.18 && p <= 0.56) {
      prismSealGroup.visible = true;
      const spIn = Math.min(1, (p - 0.18) / 0.12);
      const spOut = p > 0.45 ? Math.max(0, 1 - (p - 0.45) / 0.11) : 1;
      const sa = spIn * spOut;
      const dirX = target.x - mageWorldPos.x;
      const dirZ = target.z - mageWorldPos.z;
      const dLen = Math.hypot(dirX, dirZ) || 1;
      prismSealGroup.position.set(
        mageWorldPos.x + (dirX / dLen) * 1.15,
        mageWorldPos.y + 1.55,
        mageWorldPos.z + (dirZ / dLen) * 1.15,
      );
      prismSealGroup.rotation.y = Math.atan2(dirX, dirZ);
      const sScale = 0.2 + (1 - Math.pow(1 - spIn, 3)) * 0.92;
      prismSealGroup.scale.setScalar(sScale);
      triA.rotation.z = time * 2.6;
      triB.rotation.z = -time * 2.2;
      sqA.rotation.z = time * 1.9;
      sqB.rotation.z = -time * 2.8;
      sealCyanMat.opacity = sa * 0.92;
      sealGoldMat.opacity = sa * 0.88;
    } else {
      prismSealGroup.visible = false;
    }

    // Giant Sacred Ground Magic Circle (unfolds right from Beat 1, blazes through Beat 5 high-angle reveal)
    const runeIn = p >= 0.04 ? Math.min(1, (p - 0.04) / 0.2) : 0;
    const runeOut = p > 0.86 ? Math.max(0, 1 - (p - 0.86) / 0.14) : 1;
    const runeAlpha = runeIn * runeOut;
    const runeScale = 0.18 + (1 - Math.pow(1 - runeIn, 3)) * 0.92;
    runeGroup.scale.set(runeScale, 1, runeScale);
    outerRingMat.opacity = runeAlpha * 0.9;
    midRingMat.opacity = runeAlpha * 0.88;
    innerRingMat.opacity = runeAlpha * 0.85;
    outerRing.rotation.y = time * 0.55;
    midRing.rotation.y = -time * 0.85;
    innerRing.rotation.y = time * 1.25;
    starGroup.rotation.y = -time * 0.38;

    // Arcing energy bolt launching from crescent staff to planting spot (0.37 -> 0.45)
    if (p >= 0.37 && p <= 0.45) {
      const bp = (p - 0.37) / 0.08;
      arcOrb.visible = true;
      arcOrb.position.set(
        THREE.MathUtils.lerp(mageWorldPos.x, target.x, bp),
        THREE.MathUtils.lerp(mageWorldPos.y + 2.55, target.y + 0.5, bp) +
          Math.sin(bp * Math.PI) * 1.35,
        THREE.MathUtils.lerp(mageWorldPos.z, target.z, bp),
      );
      arcOrb.rotation.set(time * 12, time * 9, 0);
      arcOrb.scale.setScalar(1.0 + Math.sin(bp * Math.PI) * 0.85);
    } else {
      arcOrb.visible = false;
    }

    // Beat 3-4: Blazing dual-core Sky Pillar Beam (0.43 -> 0.92)
    let beamEnv = 0;
    if (p >= 0.43) {
      const bp = (p - 0.43) / 0.49;
      if (bp < 1) {
        beamEnv =
          bp < 0.09
            ? bp / 0.09
            : Math.max(0, 1 - Math.pow((bp - 0.09) / 0.91, 1.3));
      }
    }
    pillarOuterMat.uniforms.uTime.value = time * 1.2;
    pillarCoreMat.uniforms.uTime.value = time * 1.8;
    pillarOuterMat.uniforms.uOpacity.value = beamEnv * 0.5;
    pillarCoreMat.uniforms.uOpacity.value = beamEnv * 0.86;
    const beamPulse = 1 + Math.sin(time * 16) * 0.09;
    pillarCore.scale.set(beamPulse * (0.7 + beamEnv * 0.5), 1, beamPulse * (0.7 + beamEnv * 0.5));
    beamLight.intensity = beamEnv * 34;

    // 3 Giant Horizontal Aurora Sky Ripples soaring high into the heavens
    auroraRings.forEach((ar, idx) => {
      const startP = 0.44 + idx * 0.045;
      const durP = 0.34;
      if (p >= startP && p <= startP + durP) {
        const rp = (p - startP) / durP;
        ar.mesh.visible = true;
        ar.mesh.position.y = 5.5 + idx * 2.8 + rp * 6.5;
        const rs = 0.6 + rp * (3.8 + idx * 1.1);
        ar.mesh.scale.set(rs, rs, 1);
        ar.mat.opacity = Math.sin(rp * Math.PI) * 0.72;
      } else {
        ar.mesh.visible = false;
      }
    });

    // Double Expanding Ground Shockwave Rings
    if (p >= 0.44 && p <= 0.8) {
      const sp = (p - 0.44) / 0.36;
      shockRingA.visible = true;
      const ss = 0.6 + sp * 8.2;
      shockRingA.scale.set(ss, ss, 1);
      shockMatA.opacity = (1 - sp) * 0.85;
    } else {
      shockRingA.visible = false;
    }
    if (p >= 0.52 && p <= 0.88) {
      const sp = (p - 0.52) / 0.36;
      shockRingB.visible = true;
      const ss = 0.5 + sp * 7.2;
      shockRingB.scale.set(ss, ss, 1);
      shockMatB.opacity = (1 - sp) * 0.78;
    } else {
      shockRingB.visible = false;
    }

    // Beat 4: 42 Stained-Glass Prism Shards forming a glittering overhead dome & shattering down!
    if (p >= 0.5 && p <= 0.96) {
      shards.visible = true;
      const sp = (p - 0.5) / 0.46;
      shardMat.opacity = sp < 0.16 ? sp / 0.16 : Math.max(0, 1 - (sp - 0.16) / 0.84) * 0.92;
      for (let i = 0; i < shardCount; i++) {
        const m = shardMeta[i];
        const domeRad = sp < 0.22 ? 2.6 + (sp / 0.22) * 3.4 : 6.0 + (sp - 0.22) * m.speed * 5.2;
        const fall = sp > 0.2 ? Math.pow(sp - 0.2, 1.5) * (4.8 + (i % 3) * 1.4) : 0;
        dummy.position.set(
          target.x + m.dx * domeRad,
          Math.max(target.y + 0.18, target.y + 3.4 + m.dy * domeRad * 0.62 - fall),
          target.z + m.dz * domeRad,
        );
        const s = m.scale * (sp < 0.15 ? sp / 0.15 : 1 - sp * 0.45);
        dummy.scale.set(s * 0.65, s * 1.75, s * 0.32); // sharp diamond crystal shard
        dummy.rotation.set(time * m.spin + i, time * m.spin * 0.7, i * 0.8);
        dummy.updateMatrix();
        shards.setMatrixAt(i, dummy.matrix);
      }
      shards.instanceMatrix.needsUpdate = true;
    } else {
      shards.visible = false;
    }

    // Updraft mana motes surging wildly straight skyward around mage (Beat 1-2) -> sky pillar (Beat 3-5)
    for (let i = 0; i < moteCount; i++) {
      const seedA = seededRand(i * 19.3 + 1.7);
      const seedB = seededRand(i * 31.7 + 4.1);
      const seedC = seededRand(i * 47.1 + 8.9);
      const ang = seedA * Math.PI * 2 + time * (p < 0.44 ? 2.6 + seedB * 2.2 : 1.8 + seedB * 1.4);
      if (p < 0.44) {
        const rad = 0.85 + seedB * 1.55 + Math.sin(time * 4 + i) * 0.18;
        const yOff = ((seedC * 6.4 + time * (3.2 + seedB * 2.6)) % 6.2) + 0.15;
        dummy.position.set(
          mageWorldPos.x + Math.cos(ang) * rad,
          mageWorldPos.y + yOff,
          mageWorldPos.z + Math.sin(ang) * rad,
        );
        const s = 0.48 + seedB * 0.55;
        dummy.scale.set(s * 0.72, s * 1.85, s * 0.72); // stretched upward energy sparks
      } else {
        const bp = (p - 0.44) / 0.56;
        const rad = 0.75 + seedB * (1.8 + bp * 2.8);
        const yOff = ((seedC * 8.6 + time * (4.1 + seedA * 2.8)) % 9.0) + 0.2;
        dummy.position.set(
          target.x + Math.cos(ang) * rad,
          target.y + yOff,
          target.z + Math.sin(ang) * rad,
        );
        const s = Math.max(0.01, (1 - bp) * (0.65 + seedB * 0.65));
        dummy.scale.set(s * 0.68, s * 2.0, s * 0.68);
      }
      dummy.rotation.set(0, ang, 0);
      dummy.updateMatrix();
      motes.setMatrixAt(i, dummy.matrix);
    }
    motes.instanceMatrix.needsUpdate = true;
  };

  const dispose = () => {
    disposables.forEach((d) => d.dispose());
  };

  return {
    group,
    start,
    update,
    isActive: () => active,
    getProgress: () => (active ? Math.min(1, timer / duration) : 0),
    getFlashIntensity: () => flashIntensity,
    stop,
    dispose,
  };
}

export interface VoxelFlowerUnit {
  mesh: THREE.Mesh;
  mat: THREE.MeshStandardMaterial;
  baseScale: THREE.Vector3;
  basePos: THREE.Vector3;
  tier: number;
  baseY: number;
  isHead: boolean;
  isLeaf: boolean;
  baseEmissive: number;
  unitIndex: number;
  petalAngle: number;
}

export interface VoxelFlowerRig {
  group: THREE.Group;
  headGroup: THREE.Group;
  type: FlowerType;
  voxels: VoxelFlowerUnit[];
  maxTier: number;
  growth: number;
  phase: number;
  accentParticles: {
    group: THREE.Group;
    items: { mesh: THREE.Mesh; seed: number; base: THREE.Vector3 }[];
  };
  update: (dt: number, time: number, mageWorldPos?: THREE.Vector3) => void;
  dispose: () => void;
}

interface VoxelSpec {
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  sz: number;
  color: string;
  emissive?: string;
  emissiveIntensity?: number;
  roughness?: number;
  head?: boolean;
  tier: number;
}

export function getFlowerVoxelBlueprint(type: FlowerType): VoxelSpec[] {
  const cfg = FLOWER_CONFIGS[type];
  const specs: VoxelSpec[] = [];

  if (type === 'moon_lily') {
    // Graceful slender stem + pale glowing cupped lily petals
    specs.push({ x: 0, y: 0.14, z: 0, sx: 0.12, sy: 0.28, sz: 0.12, color: cfg.stemHex, tier: 0 });
    specs.push({ x: -0.2, y: 0.2, z: 0.08, sx: 0.3, sy: 0.08, sz: 0.14, color: '#39a395', tier: 0 });
    specs.push({ x: 0.18, y: 0.28, z: -0.1, sx: 0.28, sy: 0.08, sz: 0.14, color: '#39a395', tier: 1 });
    specs.push({ x: 0, y: 0.44, z: 0, sx: 0.1, sy: 0.36, sz: 0.1, color: cfg.stemHex, tier: 1 });
    specs.push({ x: 0, y: 0.72, z: 0, sx: 0.1, sy: 0.26, sz: 0.1, color: '#58bba6', tier: 2 });
    // Cupped white & pale-blue petals
    const petals = [
      [0.24, 0.96, 0, 0.26, 0.22, 0.18],
      [-0.24, 0.96, 0, 0.26, 0.22, 0.18],
      [0, 0.96, 0.24, 0.18, 0.22, 0.26],
      [0, 0.96, -0.24, 0.18, 0.22, 0.26],
      [0.19, 1.12, 0.19, 0.16, 0.2, 0.16],
      [-0.19, 1.12, 0.19, 0.16, 0.2, 0.16],
      [0.19, 1.12, -0.19, 0.16, 0.2, 0.16],
      [-0.19, 1.12, -0.19, 0.16, 0.2, 0.16],
    ];
    petals.forEach(([x, y, z, sx, sy, sz], i) => {
      specs.push({
        x,
        y,
        z,
        sx,
        sy,
        sz,
        color: i < 4 ? '#f2f9ff' : '#bfdbfe',
        emissive: '#93c5fd',
        emissiveIntensity: i < 4 ? 0.55 : 0.7,
        roughness: 0.35,
        head: true,
        tier: 3,
      });
    });
    specs.push({
      x: 0,
      y: 0.98,
      z: 0,
      sx: 0.22,
      sy: 0.26,
      sz: 0.22,
      color: '#ffffff',
      emissive: '#7dd3fc',
      emissiveIntensity: 1.85,
      roughness: 0.2,
      head: true,
      tier: 4,
    });
  } else if (type === 'ember_rose') {
    specs.push({ x: 0, y: 0.16, z: 0, sx: 0.13, sy: 0.32, sz: 0.13, color: cfg.stemHex, tier: 0 });
    specs.push({ x: 0.16, y: 0.22, z: 0.06, sx: 0.24, sy: 0.07, sz: 0.16, color: '#397b62', tier: 0 });
    specs.push({ x: -0.16, y: 0.38, z: -0.04, sx: 0.24, sy: 0.07, sz: 0.16, color: '#397b62', tier: 1 });
    specs.push({ x: 0, y: 0.52, z: 0, sx: 0.11, sy: 0.42, sz: 0.11, color: cfg.stemHex, tier: 1 });
    // Layered crimson spiral petals
    const ring1 = [
      [0.24, 0.84, 0],
      [-0.24, 0.84, 0],
      [0, 0.84, 0.24],
      [0, 0.84, -0.24],
    ];
    ring1.forEach(([x, y, z]) => {
      specs.push({
        x,
        y,
        z,
        sx: 0.24,
        sy: 0.24,
        sz: 0.24,
        color: '#b91c3c',
        emissive: '#7f1d1d',
        emissiveIntensity: 0.35,
        roughness: 0.48,
        head: true,
        tier: 2,
      });
    });
    const ring2 = [
      [0.14, 0.98, 0.14],
      [-0.14, 0.98, 0.14],
      [0.14, 0.98, -0.14],
      [-0.14, 0.98, -0.14],
    ];
    ring2.forEach(([x, y, z]) => {
      specs.push({
        x,
        y,
        z,
        sx: 0.2,
        sy: 0.26,
        sz: 0.2,
        color: '#f43f5e',
        emissive: '#ea580c',
        emissiveIntensity: 0.8,
        roughness: 0.36,
        head: true,
        tier: 3,
      });
    });
    specs.push({
      x: 0,
      y: 1.06,
      z: 0,
      sx: 0.2,
      sy: 0.22,
      sz: 0.2,
      color: '#fde68a',
      emissive: '#ff7b3b',
      emissiveIntensity: 1.9,
      roughness: 0.2,
      head: true,
      tier: 4,
    });
  } else if (type === 'sunbloom') {
    // Tall golden sunflower whose head faces toward the mage
    specs.push({ x: 0, y: 0.2, z: 0, sx: 0.16, sy: 0.4, sz: 0.16, color: cfg.stemHex, tier: 0 });
    specs.push({ x: -0.24, y: 0.34, z: 0, sx: 0.34, sy: 0.09, sz: 0.22, color: '#4da876', tier: 1 });
    specs.push({ x: 0.24, y: 0.56, z: 0, sx: 0.34, sy: 0.09, sz: 0.22, color: '#4da876', tier: 1 });
    specs.push({ x: 0, y: 0.68, z: 0, sx: 0.14, sy: 0.58, sz: 0.14, color: cfg.stemHex, tier: 2 });
    // Sunflower face oriented along +Z inside headGroup
    specs.push({
      x: 0,
      y: 0,
      z: 0.04,
      sx: 0.34,
      sy: 0.34,
      sz: 0.2,
      color: '#6b3a1b',
      emissive: '#92400e',
      emissiveIntensity: 0.35,
      roughness: 0.85,
      head: true,
      tier: 3,
    });
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      specs.push({
        x: Math.cos(a) * 0.29,
        y: Math.sin(a) * 0.29,
        z: 0.0,
        sx: 0.2,
        sy: 0.2,
        sz: 0.12,
        color: i % 2 === 0 ? '#facc15' : '#f59e0b',
        emissive: '#f59e0b',
        emissiveIntensity: 0.9,
        roughness: 0.35,
        head: true,
        tier: 4,
      });
    }
  } else if (type === 'sakura_sprite') {
    // Curved blossom branch with fluffy pink voxel canopy
    specs.push({ x: 0, y: 0.16, z: 0, sx: 0.15, sy: 0.32, sz: 0.15, color: cfg.stemHex, tier: 0 });
    specs.push({ x: 0.05, y: 0.44, z: 0.02, sx: 0.13, sy: 0.32, sz: 0.13, color: '#7c5260', tier: 1 });
    specs.push({ x: -0.06, y: 0.72, z: -0.02, sx: 0.11, sy: 0.3, sz: 0.11, color: '#7c5260', tier: 2 });
    const puffs = [
      [0, 1.04, 0, 0.44, 0.3, 0.44, '#f9a8d4'],
      [0.26, 0.96, 0.12, 0.32, 0.24, 0.32, '#fbcfe8'],
      [-0.28, 0.94, -0.08, 0.3, 0.22, 0.3, '#f472b6'],
      [0.06, 1.24, -0.06, 0.3, 0.22, 0.3, '#ffe4f1'],
      [-0.12, 1.0, 0.24, 0.24, 0.2, 0.24, '#fce7f3'],
    ] as const;
    puffs.forEach(([x, y, z, sx, sy, sz, color], idx) => {
      specs.push({
        x,
        y,
        z,
        sx,
        sy,
        sz,
        color,
        emissive: '#f9a8d4',
        emissiveIntensity: idx === 3 ? 0.85 : 0.42,
        roughness: 0.55,
        head: true,
        tier: idx < 2 ? 3 : 4,
      });
    });
  } else {
    // Starbell: arched stem with 3 hanging twinkling violet bell chimes
    specs.push({ x: 0, y: 0.2, z: 0, sx: 0.12, sy: 0.4, sz: 0.12, color: cfg.stemHex, tier: 0 });
    specs.push({ x: 0.04, y: 0.56, z: 0, sx: 0.1, sy: 0.36, sz: 0.1, color: '#4c9c92', tier: 1 });
    specs.push({ x: 0.14, y: 0.84, z: 0, sx: 0.1, sy: 0.28, sz: 0.1, color: '#58b4a6', tier: 2 });
    specs.push({ x: 0.32, y: 0.98, z: 0, sx: 0.32, sy: 0.09, sz: 0.09, color: '#58b4a6', tier: 2 });
    const bells = [
      { bx: 0.42, by: 0.82, bz: 0, s: 1.0 },
      { bx: 0.14, by: 0.94, bz: 0.18, s: 0.8 },
      { bx: -0.14, by: 0.72, bz: -0.1, s: 0.85 },
    ];
    bells.forEach((b, i) => {
      specs.push({
        x: b.bx,
        y: b.by,
        z: b.bz,
        sx: 0.26 * b.s,
        sy: 0.22 * b.s,
        sz: 0.26 * b.s,
        color: i % 2 === 0 ? '#a78bfa' : '#c084fc',
        emissive: '#9333ea',
        emissiveIntensity: 0.85,
        roughness: 0.3,
        head: true,
        tier: 3,
      });
      specs.push({
        x: b.bx,
        y: b.by - 0.14 * b.s,
        z: b.bz,
        sx: 0.13 * b.s,
        sy: 0.13 * b.s,
        sz: 0.13 * b.s,
        color: '#fef08a',
        emissive: '#fde047',
        emissiveIntensity: 1.9,
        roughness: 0.2,
        head: true,
        tier: 4,
      });
    });
  }

  return specs;
}

const sharedUnitBox = new THREE.BoxGeometry(1, 1, 1);

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

function easeOutBackSoft(t: number): number {
  const c1 = 1.25;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

function smoothRange(val: number, start: number, end: number): number {
  if (val <= start) return 0;
  if (val >= end) return 1;
  return (val - start) / (end - start);
}

export function buildVoxelFlower(
  type: FlowerType,
  startGrown: boolean = false,
  startDelay: number = 0,
): VoxelFlowerRig {
  const cfg = FLOWER_CONFIGS[type];
  const group = new THREE.Group();
  const headGroup = new THREE.Group();
  const headAnchorY = type === 'sunbloom' ? 1.06 : 0;
  if (type === 'sunbloom') {
    headGroup.position.set(0, headAnchorY, 0);
  }
  group.add(headGroup);

  const specs = getFlowerVoxelBlueprint(type);
  const disposables: { dispose: () => void }[] = [];
  const voxels: VoxelFlowerUnit[] = [];
  let maxTier = 0;

  specs.forEach((s, idx) => {
    const baseEmissive = s.emissiveIntensity ?? 0;
    const mat = new THREE.MeshStandardMaterial({
      color: s.color,
      emissive: s.emissive ?? '#000000',
      emissiveIntensity: baseEmissive,
      roughness: s.roughness ?? 0.72,
      metalness: 0.08,
    });
    disposables.push(mat);

    const mesh = new THREE.Mesh(sharedUnitBox, mat);
    const basePos = new THREE.Vector3(s.x, s.y, s.z);
    mesh.position.copy(basePos);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const baseScale = new THREE.Vector3(s.sx, s.sy, s.sz);
    mesh.scale.copy(startGrown ? baseScale : new THREE.Vector3(0.001, 0.001, 0.001));
    const isHead = Boolean(s.head);
    const isLeaf = !isHead && Math.hypot(s.x, s.z) > 0.1;
    if (isHead) {
      headGroup.add(mesh);
    } else {
      group.add(mesh);
    }
    voxels.push({
      mesh,
      mat,
      baseScale,
      basePos,
      tier: s.tier,
      baseY: s.y,
      isHead,
      isLeaf,
      baseEmissive,
      unitIndex: idx,
      petalAngle: Math.atan2(s.x, s.z),
    });
    if (s.tier > maxTier) maxTier = s.tier;
  });

  // Subtle luminous sprout orb shown right on the snow while waiting to unfurl
  const seedGeo = new THREE.BoxGeometry(0.18, 0.18, 0.18);
  const seedMat = new THREE.MeshBasicMaterial({
    color: cfg.glowHex,
    transparent: true,
    opacity: startGrown ? 0 : 0.9,
  });
  const seedOrb = new THREE.Mesh(seedGeo, seedMat);
  seedOrb.position.set(0, 0.12, 0);
  seedOrb.visible = !startGrown;
  group.add(seedOrb);
  disposables.push(seedGeo, seedMat);

  // Subtle ambient flower-specific particle cubes
  const pGroup = new THREE.Group();
  group.add(pGroup);
  const pColor =
    cfg.particleType === 'spark'
      ? '#ff8c42'
      : cfg.particleType === 'petal'
        ? '#fbcfe8'
        : cfg.particleType === 'twinkle'
          ? '#fef08a'
          : cfg.glowHex;
  const pMat = new THREE.MeshBasicMaterial({ color: pColor });
  disposables.push(pMat);
  const pCount = cfg.particleType === 'petal' || cfg.particleType === 'spark' ? 5 : 3;
  const items: { mesh: THREE.Mesh; seed: number; base: THREE.Vector3 }[] = [];
  for (let i = 0; i < pCount; i++) {
    const m = new THREE.Mesh(sharedUnitBox, pMat);
    const sz = cfg.particleType === 'petal' ? 0.095 : 0.068;
    m.scale.set(sz, cfg.particleType === 'petal' ? 0.04 : sz, sz);
    const base = new THREE.Vector3(
      (seededRand(i * 7.1 + type.length) - 0.5) * 0.72,
      0.85 + seededRand(i * 11.3) * 0.55,
      (seededRand(i * 5.7) - 0.5) * 0.72,
    );
    m.position.copy(base);
    m.visible = startGrown;
    pGroup.add(m);
    items.push({ mesh: m, seed: i * 1.9 + seededRand(i * 23), base });
  }

  let delayRemaining = startGrown ? 0 : startDelay;
  let growth = startGrown ? 1 : 0;
  let bloomFinished = startGrown;
  const phase = Math.random() * Math.PI * 2;
  const _lookVec = new THREE.Vector3();

  const update = (dt: number, time: number, mageWorldPos?: THREE.Vector3) => {
    // Organic multi-stage blooming animation (seed pulse -> stem rise -> leaf unfold -> radial bud bloom)
    if (!bloomFinished) {
      if (delayRemaining > 0) {
        delayRemaining = Math.max(0, delayRemaining - dt);
        seedOrb.visible = true;
        const pulse = 0.75 + Math.sin(time * 9.0) * 0.35;
        seedOrb.position.y = 0.14 + Math.sin(time * 6.0) * 0.06;
        seedOrb.rotation.set(time * 3.5, time * 4.2, 0);
        seedOrb.scale.setScalar(pulse);
        seedMat.opacity = 0.9;
      } else {
        // ~2.45s lush smooth growth curve
        growth = Math.min(1, growth + dt * 0.41);
        const seedFade = Math.max(0, 1 - smoothRange(growth, 0.05, 0.32));
        seedOrb.visible = seedFade > 0.01;
        seedMat.opacity = seedFade * 0.95;
        seedOrb.scale.setScalar(0.8 + (1 - seedFade) * 1.4);
        seedOrb.position.y = 0.14 + (1 - seedFade) * 0.35;

        // Gentle vertical bloom glow envelope that settles gracefully
        const bloomRadiance = Math.sin(smoothRange(growth, 0.38, 1.0) * Math.PI);

        for (let i = 0; i < voxels.length; i++) {
          const v = voxels[i];

          if (!v.isHead && !v.isLeaf) {
            // Stem segments smoothly rise upward from base soil & thicken subtly
            const tStart = v.tier * 0.11;
            const local = smoothRange(growth, tStart, tStart + 0.32);
            const hEase = easeOutCubic(local);
            const wEase = easeOutCubic(smoothRange(local, 0, 0.75));
            v.mesh.scale.set(
              Math.max(0.001, v.baseScale.x * wEase),
              Math.max(0.001, v.baseScale.y * hEase),
              Math.max(0.001, v.baseScale.z * wEase),
            );
            v.mesh.position.set(
              v.basePos.x,
              v.basePos.y - v.baseScale.y * 0.5 * (1 - hEase),
              v.basePos.z,
            );
            v.mesh.rotation.set(0, 0, 0);
          } else if (v.isLeaf) {
            // Leaves emerge tucked tight along stem then gracefully unfurl outward
            const tStart = 0.16 + v.tier * 0.1;
            const local = smoothRange(growth, tStart, tStart + 0.34);
            const sEase = easeOutBackSoft(local);
            const unfold = easeOutCubic(local);
            v.mesh.scale.set(
              Math.max(0.001, v.baseScale.x * sEase),
              Math.max(0.001, v.baseScale.y * Math.max(0.2, unfold)),
              Math.max(0.001, v.baseScale.z * sEase),
            );
            v.mesh.position.set(
              v.basePos.x * (0.28 + unfold * 0.72),
              v.basePos.y - 0.1 * (1 - unfold),
              v.basePos.z * (0.28 + unfold * 0.72),
            );
            const droop = (1 - unfold) * 0.65;
            v.mesh.rotation.z = v.basePos.x >= 0 ? -droop : droop;
          } else {
            // Flower head petals gather as a tight bud, then ripple outward radially!
            const stagger = (v.unitIndex % 6) * 0.032;
            const budIn = smoothRange(growth, 0.32 + stagger, 0.56 + stagger);
            const openOut = smoothRange(growth, 0.48 + stagger, 0.92 + stagger);
            const budEase = easeOutCubic(budIn);
            const openEase = easeOutBackSoft(openOut);
            const radialLerp = 0.34 + 0.66 * easeOutCubic(openOut);

            const sx = Math.max(0.001, v.baseScale.x * (0.42 + 0.58 * openEase) * budEase);
            const sy = Math.max(0.001, v.baseScale.y * (0.72 + 0.28 * openEase) * budEase);
            const sz = Math.max(0.001, v.baseScale.z * (0.42 + 0.58 * openEase) * budEase);
            v.mesh.scale.set(sx, sy, sz);

            if (type === 'sunbloom') {
              v.mesh.position.set(
                v.basePos.x * radialLerp,
                v.basePos.y * radialLerp,
                v.basePos.z - (1 - easeOutCubic(openOut)) * 0.08,
              );
              v.mesh.rotation.set(0, 0, (1 - easeOutCubic(openOut)) * 0.45);
            } else {
              v.mesh.position.set(
                v.basePos.x * radialLerp,
                v.basePos.y - (1 - easeOutCubic(openOut)) * 0.14,
                v.basePos.z * radialLerp,
              );
              // Gentle outward unfurl tilt from closed bud -> open blossom
              const curl = (1 - easeOutCubic(openOut)) * 0.52;
              v.mesh.rotation.x = Math.cos(v.petalAngle) * -curl;
              v.mesh.rotation.z = Math.sin(v.petalAngle) * curl;
            }

            // Radiant glowing pulse while unfurling
            v.mat.emissiveIntensity =
              v.baseEmissive + bloomRadiance * (v.baseEmissive > 0.2 ? 0.95 : 0.35);
          }
        }

        // Gentle celebratory rotation settle as the flower opens into the sky beam
        const spinSettle = Math.pow(1 - easeOutCubic(smoothRange(growth, 0.2, 1.0)), 1.6);
        headGroup.rotation.y =
          type === 'sunbloom' ? 0 : spinSettle * 0.95;

        if (growth >= 1) {
          bloomFinished = true;
          seedOrb.visible = false;
          headGroup.rotation.y = 0;
          for (let i = 0; i < voxels.length; i++) {
            const v = voxels[i];
            v.mesh.position.copy(v.basePos);
            v.mesh.scale.copy(v.baseScale);
            v.mesh.rotation.set(0, 0, 0);
            v.mat.emissiveIntensity = v.baseEmissive;
          }
        }
      }
    }

    // Gentle living breeze sway on whole bloom
    const breezeScale = 0.25 + 0.75 * growth;
    group.rotation.z = Math.sin(time * 1.65 + phase) * 0.045 * breezeScale;
    group.rotation.x = Math.cos(time * 1.3 + phase) * 0.025 * breezeScale;

    // Sunbloom gently turns its face toward the mage once open
    if (type === 'sunbloom' && mageWorldPos && growth >= 0.75) {
      _lookVec.set(mageWorldPos.x, group.position.y + 1.06, mageWorldPos.z);
      const dx = _lookVec.x - group.position.x;
      const dz = _lookVec.z - group.position.z;
      const targetYaw = Math.atan2(dx, dz);
      let diff = targetYaw - headGroup.rotation.y;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      headGroup.rotation.y += diff * Math.min(1, dt * 4.0);
    }

    // Smooth fade-in scale for flower-specific floating motes / sparks / falling sakura petals
    const pFade = smoothRange(growth, 0.58, 0.98);
    const showParticles = pFade > 0.02;
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      it.mesh.visible = showParticles;
      if (!showParticles) continue;

      if (cfg.particleType === 'spark') {
        const cycle = (time * 0.85 + it.seed) % 1.0;
        it.mesh.position.set(
          it.base.x + Math.sin(time * 4 + it.seed) * 0.14,
          0.95 + cycle * 1.15,
          it.base.z + Math.cos(time * 3.5 + it.seed) * 0.14,
        );
        it.mesh.scale.setScalar((1 - cycle) * 0.085 * pFade);
      } else if (cfg.particleType === 'petal') {
        const cycle = (time * 0.34 + it.seed * 0.4) % 1.0;
        it.mesh.position.set(
          it.base.x + Math.sin(time * 1.8 + it.seed) * 0.35,
          1.25 - cycle * 1.18,
          it.base.z + Math.cos(time * 1.4 + it.seed) * 0.3,
        );
        it.mesh.rotation.set(time * 1.6 + it.seed, time * 2.1, 0);
        it.mesh.scale.set(0.095 * pFade, 0.04 * pFade, 0.095 * pFade);
      } else if (cfg.particleType === 'twinkle') {
        const tw = 0.25 + 0.85 * Math.max(0, Math.sin(time * 3.4 + it.seed * 2));
        it.mesh.position.set(
          it.base.x + Math.sin(time * 0.8 + it.seed) * 0.12,
          it.base.y + Math.sin(time * 1.4 + it.seed) * 0.12,
          it.base.z,
        );
        it.mesh.scale.setScalar(0.08 * tw * pFade);
      } else {
        it.mesh.position.set(
          it.base.x + Math.sin(time * 1.1 + it.seed) * 0.18,
          it.base.y + Math.sin(time * 1.5 + it.seed) * 0.16,
          it.base.z + Math.cos(time * 1.0 + it.seed) * 0.18,
        );
        it.mesh.scale.setScalar(0.068 * pFade);
      }
    }
  };

  const dispose = () => {
    disposables.forEach((d) => d.dispose());
  };

  return {
    group,
    headGroup,
    type,
    voxels,
    maxTier,
    growth,
    phase,
    accentParticles: { group: pGroup, items },
    update,
    dispose,
  };
}
