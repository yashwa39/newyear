import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
} from 'react';
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import {
  buildMeadowWorld,
  buildSpellCutsceneRig,
  buildTwilightSky,
  buildVoxelFlower,
  buildVoxelMage,
  createContactShadowTexture,
  detectSoftwareGl,
  type VoxelFlowerRig,
} from '../game/voxelModels';
import { createProceduralSurfaceMaps } from '../game/proceduralMaps';
import {
  FilmicColorGradeShader,
  MotionBlurShader,
  buildEveningHdriEnvironment,
} from '../game/postFx';
import {
  FLOWER_CONFIGS,
  POND_CENTER,
  POND_RADIUS,
  WORLD_HALF_EXTENT,
  type WishRecord,
  clamp,
  findNearestFlower,
  groundHeightAt,
  isPointInPond,
} from '../game/wishRules';
import { soundEngine } from '../game/soundEngine';
import {
  CRYSTAL_ANCHORS,
  type MeadowInteractable,
  findNearestInteractable,
} from '../game/interactions';

export interface NearbyWishProjection {
  wish: WishRecord;
  screenX: number;
  screenY: number;
}

export interface WishfieldCanvasHandle {
  getMagePose: () => { x: number; z: number; facing: number };
  triggerSpellCast: (x: number, z: number, colorHex: string) => void;
  triggerInteract: () => MeadowInteractable | null;
  exitRest: () => void;
  skipCutscene: () => void;
  resetCameraView: () => void;
  setJoystickVector: (vx: number, vz: number) => void;
}

interface WishfieldCanvasProps {
  mode: 'title' | 'playing' | 'modal';
  wishes: WishRecord[];
  newlyPlantedIds: Set<string>;
  onNearbyWishChange: (proj: NearbyWishProjection | null) => void;
  onNearbyInteractableChange?: (item: MeadowInteractable | null) => void;
  onRestChange?: (resting: boolean) => void;
  onCutsceneComplete?: () => void;
  onWebglError?: () => void;
}

interface BurstParticle {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  scale: number;
  color: THREE.Color;
}

const BURST_POOL_SIZE = 72;
const SNOW_POOL_SIZE = 48;

export const WishfieldCanvas = forwardRef<WishfieldCanvasHandle, WishfieldCanvasProps>(
  function WishfieldCanvas(
    {
      mode,
      wishes,
      newlyPlantedIds,
      onNearbyWishChange,
      onNearbyInteractableChange,
      onRestChange,
      onCutsceneComplete,
      onWebglError,
    },
    ref,
  ) {
    const mountRef = useRef<HTMLDivElement | null>(null);
    const flashRef = useRef<HTMLDivElement | null>(null);
    const modeRef = useRef(mode);
    const wishesRef = useRef(wishes);
    const newlyPlantedRef = useRef(newlyPlantedIds);
    const onNearbyRef = useRef(onNearbyWishChange);
    const onNearbyInteractableRef = useRef(onNearbyInteractableChange);
    const onRestChangeRef = useRef(onRestChange);
    const onCutsceneCompleteRef = useRef(onCutsceneComplete);
    const onWebglErrorRef = useRef(onWebglError);

    modeRef.current = mode;
    wishesRef.current = wishes;
    newlyPlantedRef.current = newlyPlantedIds;
    onNearbyRef.current = onNearbyWishChange;
    onNearbyInteractableRef.current = onNearbyInteractableChange;
    onRestChangeRef.current = onRestChange;
    onCutsceneCompleteRef.current = onCutsceneComplete;
    onWebglErrorRef.current = onWebglError;

    // Mutable bridge for imperative commands without tearing down Three.js
    const stateRef = useRef({
      mageX: 0,
      mageZ: 2.2,
      mageY: 0,
      facing: 0.42, // graceful 3/4 angle showing ivory capelet, twin-tails, and crescent staff
      walkTarget: null as { x: number; z: number } | null,
      joystickX: 0,
      joystickZ: 0,
      zoomDist: 16.5,
      targetZoomDist: 16.5,
      spellTimer: 0,
      spellDuration: 4.9,
      pendingCutscene: null as { x: number; z: number; color: string } | null,
      cutsceneTarget: null as { x: number; z: number; color: string } | null,
      cutsceneBurstStage: 0,
      cutsceneSkipFlag: false,
      pendingInteract: null as MeadowInteractable | null,
      isResting: false,
      resetCamFlag: false,
    });

    useImperativeHandle(ref, () => ({
      getMagePose: () => ({
        x: stateRef.current.mageX,
        z: stateRef.current.mageZ,
        facing: stateRef.current.facing,
      }),
      triggerSpellCast: (x: number, z: number, colorHex: string) => {
        stateRef.current.isResting = false;
        onRestChangeRef.current?.(false);
        stateRef.current.spellTimer = stateRef.current.spellDuration;
        stateRef.current.pendingCutscene = { x, z, color: colorHex };
        stateRef.current.walkTarget = null;
        stateRef.current.joystickX = 0;
        stateRef.current.joystickZ = 0;
        stateRef.current.cutsceneSkipFlag = false;
      },
      triggerInteract: () => {
        const st = stateRef.current;
        if (st.isResting) {
          st.isResting = false;
          onRestChangeRef.current?.(false);
          soundEngine.playSelectBlip();
          return null;
        }
        const item = findNearestInteractable(st.mageX, st.mageZ);
        if (!item) return null;
        if (item.kind === 'bench') {
          st.isResting = true;
          st.walkTarget = null;
          st.joystickX = 0;
          st.joystickZ = 0;
          st.facing = -2.35; // face toward shrine arch & floating twilight islands
          onRestChangeRef.current?.(true);
          soundEngine.playSelectBlip();
          return item;
        }
        st.pendingInteract = item;
        return item;
      },
      exitRest: () => {
        if (stateRef.current.isResting) {
          stateRef.current.isResting = false;
          onRestChangeRef.current?.(false);
          soundEngine.playSelectBlip();
        }
      },
      skipCutscene: () => {
        stateRef.current.cutsceneSkipFlag = true;
      },
      resetCameraView: () => {
        stateRef.current.targetZoomDist = 16.5;
        stateRef.current.resetCamFlag = true;
      },
      setJoystickVector: (vx: number, vz: number) => {
        stateRef.current.joystickX = vx;
        stateRef.current.joystickZ = vz;
        if (Math.hypot(vx, vz) > 0.1) {
          stateRef.current.walkTarget = null;
          if (stateRef.current.isResting) {
            stateRef.current.isResting = false;
            onRestChangeRef.current?.(false);
          }
        }
      },
    }));

    useEffect(() => {
      const container = mountRef.current;
      if (!container) return;

      const isSoftwareGl = detectSoftwareGl();

      let renderer: THREE.WebGLRenderer;
      try {
        renderer = new THREE.WebGLRenderer({
          antialias: !isSoftwareGl,
          powerPreference: 'high-performance',
        });
      } catch {
        onWebglErrorRef.current?.();
        return;
      }

      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 0.98;
      renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
      renderer.shadowMap.enabled = !isSoftwareGl;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;

      const width = container.clientWidth || window.innerWidth;
      const height = container.clientHeight || window.innerHeight;
      renderer.setSize(width, height);
      container.innerHTML = '';
      container.appendChild(renderer.domElement);
      renderer.domElement.style.display = 'block';
      renderer.domElement.style.width = '100%';
      renderer.domElement.style.height = '100%';
      renderer.domElement.setAttribute('data-testid', 'wishfield-canvas');

      const handleContextLost = (e: Event) => {
        e.preventDefault();
      };
      renderer.domElement.addEventListener('webglcontextlost', handleContextLost);

      const scene = new THREE.Scene();
      scene.background = new THREE.Color('#131636');
      scene.fog = new THREE.FogExp2('#171a3c', 0.0155);

      // Procedural evening HDRI twilight sky reflections so ice, crystals & gold gleam naturally
      const envTex = buildEveningHdriEnvironment(renderer);
      scene.environment = envTex;

      // Top-down 3/4 perspective camera (scenic low vista on title, ~49° in play)
      const baseFov = 44;
      const camera = new THREE.PerspectiveCamera(baseFov, width / height, 0.2, 220);
      camera.position.set(-2.0, 6.2, 16.4);
      camera.lookAt(-2.0, 1.8, -5.2);

      // Balanced warm/cool twilight lighting rig (1 shadow caster for crisp soft forest shadows)
      const hemi = new THREE.HemisphereLight('#7e8fe0', '#163540', 0.68);
      scene.add(hemi);

      const moonKey = new THREE.DirectionalLight('#ffd89b', 1.85);
      moonKey.position.set(-14, 22, 12);
      moonKey.castShadow = !isSoftwareGl;
      moonKey.shadow.mapSize.width = 1024;
      moonKey.shadow.mapSize.height = 1024;
      const d = 24;
      moonKey.shadow.camera.left = -d;
      moonKey.shadow.camera.right = d;
      moonKey.shadow.camera.top = d;
      moonKey.shadow.camera.bottom = -d;
      moonKey.shadow.camera.near = 2;
      moonKey.shadow.camera.far = 68;
      moonKey.shadow.bias = -0.0005;
      moonKey.shadow.normalBias = 0.035;
      scene.add(moonKey);
      scene.add(moonKey.target);

      const rimLight = new THREE.DirectionalLight('#c084fc', 0.96);
      rimLight.position.set(16, 11, -18);
      scene.add(rimLight);

      // Post-processing pipeline on real GPUs:
      // Render -> Soft Bloom -> ACES Output (sRGB) -> Radial Motion Blur -> Filmic Split-Tone Grade
      let composer: EffectComposer | null = null;
      let bloomPass: UnrealBloomPass | null = null;
      let motionBlurPass: ShaderPass | null = null;
      let colorGradePass: ShaderPass | null = null;
      if (!isSoftwareGl) {
        composer = new EffectComposer(renderer);
        composer.addPass(new RenderPass(scene, camera));
        bloomPass = new UnrealBloomPass(
          new THREE.Vector2(width, height),
          0.32, // gentle dreamy bloom
          0.45,
          0.85,
        );
        composer.addPass(bloomPass);
        composer.addPass(new OutputPass());
        motionBlurPass = new ShaderPass(MotionBlurShader);
        composer.addPass(motionBlurPass);
        colorGradePass = new ShaderPass(FilmicColorGradeShader);
        composer.addPass(colorGradePass);
      }

      // Procedural PBR maps (fBM snow noise, pressed-in track normal map, ice roughness)
      const proceduralMaps = createProceduralSurfaceMaps(
        renderer.capabilities.getMaxAnisotropy(),
      );
      const contactShadowTex = createContactShadowTexture();

      // Build sky, frosted voxel meadow with mirror pond & pine forest, and mage
      const sky = buildTwilightSky();
      scene.add(sky.group);

      const meadow = buildMeadowWorld(proceduralMaps, contactShadowTex, isSoftwareGl);
      scene.add(meadow.group);

      const mage = buildVoxelMage(contactShadowTex);
      const startY = groundHeightAt(stateRef.current.mageX, stateRef.current.mageZ);
      stateRef.current.mageY = startY;
      mage.root.position.set(stateRef.current.mageX, startY, stateRef.current.mageZ);
      mage.root.rotation.y = stateRef.current.facing;
      scene.add(mage.root);

      const cutsceneRig = buildSpellCutsceneRig();
      scene.add(cutsceneRig.group);

      // Subtle click-to-walk target ring
      const markerGeo = new THREE.RingGeometry(0.28, 0.42, 20);
      markerGeo.rotateX(-Math.PI / 2);
      const markerMat = new THREE.MeshBasicMaterial({
        color: '#fde68a',
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const walkMarker = new THREE.Mesh(markerGeo, markerMat);
      walkMarker.position.y = 0.05;
      scene.add(walkMarker);

      // Pooled voxel sparkle burst particles (zero GC allocations during animation)
      const burstGeo = new THREE.BoxGeometry(0.14, 0.14, 0.14);
      const burstMat = new THREE.MeshBasicMaterial({ color: '#ffffff' });
      const burstMesh = new THREE.InstancedMesh(burstGeo, burstMat, BURST_POOL_SIZE);
      burstMesh.frustumCulled = false;
      const burstPool: BurstParticle[] = Array.from({ length: BURST_POOL_SIZE }, () => ({
        active: false,
        x: 0,
        y: -50,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        life: 0,
        maxLife: 1,
        scale: 0,
        color: new THREE.Color('#ffe58f'),
      }));
      const dummy = new THREE.Object3D();
      for (let i = 0; i < BURST_POOL_SIZE; i++) {
        dummy.position.set(0, -50, 0);
        dummy.scale.setScalar(0.001);
        dummy.updateMatrix();
        burstMesh.setMatrixAt(i, dummy.matrix);
        burstMesh.setColorAt(i, burstPool[i].color);
      }
      burstMesh.instanceMatrix.needsUpdate = true;
      if (burstMesh.instanceColor) burstMesh.instanceColor.needsUpdate = true;
      scene.add(burstMesh);

      const spawnBurst = (cx: number, cz: number, colorHex: string) => {
        const cy = groundHeightAt(cx, cz) + 0.5;
        let spawned = 0;
        const baseColor = new THREE.Color(colorHex);
        const goldColor = new THREE.Color('#ffe499');
        for (let i = 0; i < BURST_POOL_SIZE && spawned < 28; i++) {
          const p = burstPool[i];
          if (p.active) continue;
          const angle = (spawned / 28) * Math.PI * 2 + Math.random() * 0.3;
          const speed = 1.4 + Math.random() * 2.6;
          p.active = true;
          p.x = cx;
          p.y = cy;
          p.z = cz;
          p.vx = Math.cos(angle) * speed;
          p.vy = 2.4 + Math.random() * 2.8;
          p.vz = Math.sin(angle) * speed;
          p.life = 0;
          p.maxLife = 0.75 + Math.random() * 0.55;
          p.scale = 0.7 + Math.random() * 0.85;
          p.color.copy(spawned % 3 === 0 ? goldColor : baseColor);
          burstMesh.setColorAt(i, p.color);
          spawned++;
        }
        if (burstMesh.instanceColor) burstMesh.instanceColor.needsUpdate = true;
      };

      // Pooled footstep snow / frost puff particles kicked up behind the mage's boots
      const snowGeo = new THREE.BoxGeometry(0.16, 0.14, 0.16);
      const snowMat = new THREE.MeshStandardMaterial({
        color: '#d9effa',
        roughness: 0.9,
        metalness: 0.02,
      });
      const snowMesh = new THREE.InstancedMesh(snowGeo, snowMat, SNOW_POOL_SIZE);
      snowMesh.frustumCulled = false;
      const snowPool: BurstParticle[] = Array.from({ length: SNOW_POOL_SIZE }, () => ({
        active: false,
        x: 0,
        y: -50,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        life: 0,
        maxLife: 0.65,
        scale: 0,
        color: new THREE.Color('#d9effa'),
      }));
      for (let i = 0; i < SNOW_POOL_SIZE; i++) {
        dummy.position.set(0, -50, 0);
        dummy.scale.setScalar(0.001);
        dummy.updateMatrix();
        snowMesh.setMatrixAt(i, dummy.matrix);
      }
      snowMesh.instanceMatrix.needsUpdate = true;
      scene.add(snowMesh);

      const spawnSnowPuff = (
        px: number,
        py: number,
        pz: number,
        dirX: number,
        dirZ: number,
        count: number,
      ) => {
        let spawned = 0;
        for (let i = 0; i < SNOW_POOL_SIZE && spawned < count; i++) {
          const p = snowPool[i];
          if (p.active) continue;
          const side = (spawned % 2 === 0 ? -1 : 1) * (0.14 + Math.random() * 0.18);
          p.active = true;
          p.x = px - dirX * 0.25 + -dirZ * side;
          p.y = py + 0.08 + Math.random() * 0.08;
          p.z = pz - dirZ * 0.25 + dirX * side;
          p.vx = -dirX * (0.6 + Math.random() * 0.9) + (Math.random() - 0.5) * 0.7;
          p.vy = 0.75 + Math.random() * 0.95;
          p.vz = -dirZ * (0.6 + Math.random() * 0.9) + (Math.random() - 0.5) * 0.7;
          p.life = 0;
          p.maxLife = 0.42 + Math.random() * 0.34;
          p.scale = 0.6 + Math.random() * 0.75;
          spawned++;
        }
      };

      // Map of active 3D flower rigs synced to wishes array
      const flowerRigs = new Map<string, VoxelFlowerRig>();
      const flowersGroup = new THREE.Group();
      scene.add(flowersGroup);

      const syncFlowers = () => {
        const currentList = wishesRef.current;
        const keepIds = new Set<string>();
        for (const w of currentList) {
          keepIds.add(w.id);
          if (!flowerRigs.has(w.id)) {
            const shouldGrow = newlyPlantedRef.current.has(w.id);
            const rig = buildVoxelFlower(w.flowerType, !shouldGrow, shouldGrow ? 1.95 : 0);
            const fy = groundHeightAt(w.x, w.z);
            rig.group.position.set(w.x, fy, w.z);
            flowersGroup.add(rig.group);
            flowerRigs.set(w.id, rig);
          }
        }
        for (const [id, rig] of flowerRigs.entries()) {
          if (!keepIds.has(id)) {
            flowersGroup.remove(rig.group);
            rig.dispose();
            flowerRigs.delete(id);
          }
        }
      };

      // Input state (keys, click-to-walk, wheel zoom, pinch zoom)
      const keys = new Set<string>();
      const clearKeys = () => {
        keys.clear();
        stateRef.current.joystickX = 0;
        stateRef.current.joystickZ = 0;
      };

      const onKeyDown = (e: KeyboardEvent) => {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA') return;
        const code = e.code;
        if (
          code === 'ArrowUp' ||
          code === 'ArrowDown' ||
          code === 'ArrowLeft' ||
          code === 'ArrowRight'
        ) {
          e.preventDefault();
        }
        keys.add(code);
        if (modeRef.current === 'playing') {
          if (
            code === 'KeyW' ||
            code === 'KeyA' ||
            code === 'KeyS' ||
            code === 'KeyD' ||
            code.startsWith('Arrow')
          ) {
            stateRef.current.walkTarget = null;
          }
        }
      };

      const onKeyUp = (e: KeyboardEvent) => {
        keys.delete(e.code);
      };

      const raycaster = new THREE.Raycaster();
      const pointerNdc = new THREE.Vector2();
      let markerFade = 0;

      const onPointerDown = (e: PointerEvent) => {
        if (modeRef.current !== 'playing') return;
        if (e.button !== 0) return;
        soundEngine.unlock();
        const rect = renderer.domElement.getBoundingClientRect();
        pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(pointerNdc, camera);
        const hits = raycaster.intersectObject(meadow.groundPickMesh, false);
        if (hits.length > 0) {
          const p = hits[0].point;
          const tx = clamp(p.x, -WORLD_HALF_EXTENT, WORLD_HALF_EXTENT);
          const tz = clamp(p.z, -WORLD_HALF_EXTENT, WORLD_HALF_EXTENT);
          if (stateRef.current.isResting) {
            stateRef.current.isResting = false;
            onRestChangeRef.current?.(false);
          }
          stateRef.current.walkTarget = { x: tx, z: tz };
          walkMarker.position.set(tx, groundHeightAt(tx, tz) + 0.06, tz);
          markerFade = 1;
        }
      };

      const onWheel = (e: WheelEvent) => {
        if (modeRef.current === 'modal') return;
        e.preventDefault();
        const next = stateRef.current.targetZoomDist + e.deltaY * 0.012;
        stateRef.current.targetZoomDist = clamp(next, 10.5, 25);
      };

      // Touch pinch-to-zoom
      let lastPinchDist: number | null = null;
      const onTouchMove = (e: TouchEvent) => {
        if (e.touches.length === 2 && modeRef.current !== 'modal') {
          const dx = e.touches[0].clientX - e.touches[1].clientX;
          const dy = e.touches[0].clientY - e.touches[1].clientY;
          const dist = Math.hypot(dx, dy);
          if (lastPinchDist !== null) {
            const delta = (lastPinchDist - dist) * 0.045;
            stateRef.current.targetZoomDist = clamp(
              stateRef.current.targetZoomDist + delta,
              10.5,
              25,
            );
          }
          lastPinchDist = dist;
        }
      };
      const onTouchEnd = () => {
        lastPinchDist = null;
      };

      const onVisibilityChange = () => {
        if (document.hidden) clearKeys();
      };

      window.addEventListener('keydown', onKeyDown);
      window.addEventListener('keyup', onKeyUp);
      window.addEventListener('blur', clearKeys);
      document.addEventListener('visibilitychange', onVisibilityChange);
      renderer.domElement.addEventListener('pointerdown', onPointerDown);
      renderer.domElement.addEventListener('wheel', onWheel, { passive: false });
      renderer.domElement.addEventListener('touchmove', onTouchMove, { passive: true });
      renderer.domElement.addEventListener('touchend', onTouchEnd);

      const resizeObserver = new ResizeObserver(() => {
        const w = container.clientWidth || window.innerWidth;
        const h = container.clientHeight || window.innerHeight;
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
        if (composer) composer.setSize(w, h);
        if (bloomPass) bloomPass.resolution.set(w, h);
      });
      resizeObserver.observe(container);

      if (!isSoftwareGl) {
        renderer.compile(scene, camera);
      }

      // Reusable scratch vectors (zero GC in loop)
      const _magePos = new THREE.Vector3();
      const _desiredCamPos = new THREE.Vector3();
      const _desiredLook = new THREE.Vector3();
      const _currentLook = new THREE.Vector3(0, 0.7, 0);
      const _projVec = new THREE.Vector3();

      let walkDist = 0;
      let stepSoundAccum = 0;
      let snowPuffAccum = 0;
      let smoothSpeed = 0;
      let lastTime = performance.now();
      let elapsed = 0;
      let lastBubbleEmit = 0;
      let lastNearbyId: string | null = null;
      let lastNearbyInteractableId: string | null = null;
      let disposed = false;
      let frameId = 0;

      const afterDraw = (cb: () => void) => {
        const gl = renderer.getContext() as WebGL2RenderingContext;
        if (gl && typeof gl.fenceSync === 'function') {
          const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
          gl.flush();
          const poll = () => {
            if (disposed) {
              if (sync) gl.deleteSync(sync);
              return;
            }
            const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
            if (state === gl.UNSIGNALED) {
              frameId = window.setTimeout(poll, 5);
            } else {
              if (sync) gl.deleteSync(sync);
              frameId = window.setTimeout(cb, 80);
            }
          };
          frameId = window.setTimeout(poll, 5);
        } else {
          frameId = window.setTimeout(cb, 80);
        }
      };

      // Pre-populate starter & initial remote flowers immediately before first frame
      syncFlowers();

      const tick = () => {
        if (disposed) return;

        const now = performance.now();
        const dt = Math.min((now - lastTime) / 1000, 0.05);
        lastTime = now;
        elapsed += dt;

        // Sync added/removed wishes cleanly
        syncFlowers();

        const st = stateRef.current;

        // Start pending majestic spell-casting cutscene
        if (st.pendingCutscene) {
          const pc = st.pendingCutscene;
          st.pendingCutscene = null;
          st.cutsceneTarget = pc;
          st.cutsceneBurstStage = 0;
          st.spellTimer = st.spellDuration;
          cutsceneRig.start(
            st.mageX,
            st.mageY,
            st.mageZ,
            pc.x,
            groundHeightAt(pc.x, pc.z),
            pc.z,
            pc.color,
          );
          document.body.dataset.cutscene = 'active';
        }

        // Allow graceful skip of active cutscene
        if (st.cutsceneSkipFlag && cutsceneRig.isActive()) {
          st.cutsceneSkipFlag = false;
          cutsceneRig.stop();
          st.spellTimer = 0;
          st.cutsceneTarget = null;
          document.body.dataset.cutscene = 'idle';
          onCutsceneCompleteRef.current?.();
        }

        // Spell animation & cutscene progression
        const wasCutsceneActive = cutsceneRig.isActive();
        let spellProgress = 0;
        if (wasCutsceneActive && st.cutsceneTarget) {
          spellProgress = cutsceneRig.getProgress();
          st.spellTimer = Math.max(0, (1 - spellProgress) * st.spellDuration);
          // Turn mage smoothly toward the blooming flower
          const targetYaw = Math.atan2(
            st.cutsceneTarget.x - st.mageX,
            st.cutsceneTarget.z - st.mageZ,
          );
          let diff = targetYaw - st.facing;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          st.facing += diff * Math.min(1, dt * 8);

          // Impact sparkle eruption right when the sky pillar strikes (p >= 0.44)
          if (spellProgress >= 0.44 && st.cutsceneBurstStage === 0) {
            st.cutsceneBurstStage = 1;
            spawnBurst(st.cutsceneTarget.x, st.cutsceneTarget.z, '#9be8ff');
            spawnBurst(st.cutsceneTarget.x, st.cutsceneTarget.z, st.cutsceneTarget.color);
          }
          // Second celebratory prism shatter burst (p >= 0.60)
          if (spellProgress >= 0.6 && st.cutsceneBurstStage === 1) {
            st.cutsceneBurstStage = 2;
            spawnBurst(st.cutsceneTarget.x, st.cutsceneTarget.z, '#ffe596');
          }
        } else if (st.spellTimer > 0) {
          st.spellTimer = Math.max(0, st.spellTimer - dt);
          spellProgress = 1 - st.spellTimer / st.spellDuration;
        }

        // Process queued sanctuary landmark interactions
        if (st.pendingInteract) {
          const item = st.pendingInteract;
          st.pendingInteract = null;
          if (item.kind === 'well') {
            meadow.triggerWellRipple();
            spawnBurst(item.x, item.z, '#7dd3fc');
            soundEngine.playWaterRipple(1);
          } else if (item.kind === 'pier') {
            meadow.triggerPondSkip();
            spawnBurst(-8.3, -2.0, '#bae6fd');
            soundEngine.playWaterRipple(3);
          } else if (item.kind === 'shrine') {
            meadow.triggerShrine();
            spawnBurst(item.x, item.z, '#ffe499');
            soundEngine.playShrineBell();
          } else if (item.kind === 'crystal') {
            meadow.triggerCrystal(item.index);
            spawnBurst(item.x, item.z, CRYSTAL_ANCHORS[item.index]?.color ?? '#d8b4fe');
            soundEngine.playCrystalChime(item.index);
          } else if (item.kind === 'lantern') {
            meadow.triggerLantern(item.index);
            spawnBurst(item.x, item.z, '#fde68a');
            soundEngine.playLanternSpark();
          }
          // Face softly toward the landmark when interacting
          const targetYaw = Math.atan2(item.x - st.mageX, item.z - st.mageZ);
          let diff = targetYaw - st.facing;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          st.facing += diff * 0.65;
        }

        // Compute movement input (paused gracefully during spell cutscene)
        let moveX = 0;
        let moveZ = 0;
        if (modeRef.current === 'playing' && !cutsceneRig.isActive()) {
          if (keys.has('KeyW') || keys.has('ArrowUp')) moveZ -= 1;
          if (keys.has('KeyS') || keys.has('ArrowDown')) moveZ += 1;
          if (keys.has('KeyA') || keys.has('ArrowLeft')) moveX -= 1;
          if (keys.has('KeyD') || keys.has('ArrowRight')) moveX += 1;

          if (Math.hypot(st.joystickX, st.joystickZ) > 0.08) {
            moveX = st.joystickX;
            moveZ = st.joystickZ;
          }

          if (st.isResting && Math.hypot(moveX, moveZ) > 0.05) {
            st.isResting = false;
            onRestChangeRef.current?.(false);
          }

          if (moveX === 0 && moveZ === 0 && st.walkTarget) {
            const dx = st.walkTarget.x - st.mageX;
            const dz = st.walkTarget.z - st.mageZ;
            const dist = Math.hypot(dx, dz);
            if (dist < 0.25) {
              st.walkTarget = null;
            } else {
              moveX = dx / dist;
              moveZ = dz / dist;
            }
          }
        }

        const inputLen = Math.hypot(moveX, moveZ);
        const isGliding =
          modeRef.current === 'playing' &&
          (keys.has('ShiftLeft') || keys.has('ShiftRight')) &&
          inputLen > 0.05;
        let speed = 0;
        let moveDirX = 0;
        let moveDirZ = 0;
        if (inputLen > 0.01) {
          const norm = Math.min(1, inputLen);
          const nx = moveX / inputLen;
          const nz = moveZ / inputLen;
          moveDirX = nx;
          moveDirZ = nz;
          const maxSpeed = isGliding ? 6.9 : 4.6;
          speed = maxSpeed * norm;
          let nextX = clamp(st.mageX + nx * speed * dt, -WORLD_HALF_EXTENT, WORLD_HALF_EXTENT);
          let nextZ = clamp(st.mageZ + nz * speed * dt, -WORLD_HALF_EXTENT, WORLD_HALF_EXTENT);

          // Gently keep mage along the frozen pond rim rather than sinking into deep center
          if (isPointInPond(nextX, nextZ, -0.35)) {
            const rx = POND_RADIUS - 0.35;
            const rz = POND_RADIUS * 0.84 - 0.35;
            const px = (nextX - POND_CENTER.x) / rx;
            const pz = (nextZ - POND_CENTER.z) / rz;
            const len = Math.hypot(px, pz) || 1;
            nextX = POND_CENTER.x + (px / len) * rx;
            nextZ = POND_CENTER.z + (pz / len) * rz;
          }

          st.mageX = nextX;
          st.mageZ = nextZ;
          walkDist += speed * dt;
          stepSoundAccum += speed * dt;
          snowPuffAccum += speed * dt;
          if (stepSoundAccum >= (isGliding ? 1.15 : 1.55)) {
            stepSoundAccum = 0;
            soundEngine.playSoftStep();
          }
          if (snowPuffAccum >= (isGliding ? 0.24 : 0.42)) {
            snowPuffAccum = 0;
            spawnSnowPuff(
              st.mageX,
              st.mageY,
              st.mageZ,
              moveDirX,
              moveDirZ,
              isGliding ? 3 : 2,
            );
          }

          const targetYaw = Math.atan2(nx, nz);
          let diff = targetYaw - st.facing;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          st.facing += diff * Math.min(1, dt * 11);
        } else {
          stepSoundAccum = 0.8;
          snowPuffAccum = 0.2;
        }
        smoothSpeed = THREE.MathUtils.damp(smoothSpeed, speed, 8, dt);

        // Smooth ground height transition across stepped voxel layers
        const targetGroundY = groundHeightAt(st.mageX, st.mageZ);
        st.mageY = THREE.MathUtils.damp(st.mageY, targetGroundY, 12, dt);
        mage.root.position.set(st.mageX, st.mageY, st.mageZ);
        mage.root.rotation.y = st.facing;
        mage.update(dt, elapsed, speed, walkDist, spellProgress);

        // Keep shadow frustum centered near mage so voxel shadows stay crisp anywhere
        moonKey.position.set(st.mageX - 14, st.mageY + 24, st.mageZ + 12);
        moonKey.target.position.set(st.mageX, st.mageY, st.mageZ);

        // Update click-to-walk ground marker
        if (markerFade > 0) {
          markerFade = Math.max(0, markerFade - dt * 1.6);
          markerMat.opacity = markerFade * 0.75;
          const s = 1 + (1 - markerFade) * 0.55;
          walkMarker.scale.set(s, s, 1);
        } else {
          markerMat.opacity = 0;
        }

        // Update sky, meadow, flowers, cutscene rig, and sparkle particles
        sky.update(elapsed);
        meadow.update(elapsed, mage.root.position);

        _magePos.set(st.mageX, st.mageY + 1.0, st.mageZ);
        cutsceneRig.update(dt, elapsed, mage.root.position, camera.position);
        if (flashRef.current) {
          const fi = cutsceneRig.isActive() ? cutsceneRig.getFlashIntensity() : 0;
          flashRef.current.style.opacity = fi > 0.005 ? fi.toFixed(3) : '0';
        }
        if (wasCutsceneActive && !cutsceneRig.isActive()) {
          st.cutsceneTarget = null;
          st.spellTimer = 0;
          if (flashRef.current) flashRef.current.style.opacity = '0';
          document.body.dataset.cutscene = 'idle';
          onCutsceneCompleteRef.current?.();
        }
        if (bloomPass) {
          const bp = cutsceneRig.isActive() ? cutsceneRig.getProgress() : 0;
          const bloomKick =
            bp >= 0.4 && bp <= 0.78
              ? Math.sin(((bp - 0.4) / 0.38) * Math.PI) * 0.42
              : bp > 0 && bp < 0.4
                ? (bp / 0.4) * 0.14
                : 0;
          bloomPass.strength = 0.32 + bloomKick;
        }

        for (const rig of flowerRigs.values()) {
          rig.update(dt, elapsed, _magePos);
        }

        let anyActiveBurst = false;
        for (let i = 0; i < BURST_POOL_SIZE; i++) {
          const p = burstPool[i];
          if (!p.active) continue;
          p.life += dt;
          if (p.life >= p.maxLife) {
            p.active = false;
            dummy.position.set(0, -50, 0);
            dummy.scale.setScalar(0.001);
            dummy.updateMatrix();
            burstMesh.setMatrixAt(i, dummy.matrix);
            continue;
          }
          anyActiveBurst = true;
          p.vy -= 5.2 * dt;
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          p.z += p.vz * dt;
          const s = p.scale * (1 - p.life / p.maxLife);
          dummy.position.set(p.x, p.y, p.z);
          dummy.scale.setScalar(Math.max(0.01, s));
          dummy.rotation.set(elapsed * 4 + i, elapsed * 3, 0);
          dummy.updateMatrix();
          burstMesh.setMatrixAt(i, dummy.matrix);
        }
        if (anyActiveBurst) {
          burstMesh.instanceMatrix.needsUpdate = true;
        }

        // Update pooled footstep snow puffs
        let anyActiveSnow = false;
        for (let i = 0; i < SNOW_POOL_SIZE; i++) {
          const p = snowPool[i];
          if (!p.active) continue;
          p.life += dt;
          if (p.life >= p.maxLife) {
            p.active = false;
            dummy.position.set(0, -50, 0);
            dummy.scale.setScalar(0.001);
            dummy.updateMatrix();
            snowMesh.setMatrixAt(i, dummy.matrix);
            continue;
          }
          anyActiveSnow = true;
          p.vy -= 2.6 * dt;
          p.vx *= 0.96;
          p.vz *= 0.96;
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          p.z += p.vz * dt;
          const t = p.life / p.maxLife;
          const s = p.scale * (t < 0.25 ? 0.6 + t * 2.4 : 1.2 * (1 - (t - 0.25) / 0.75));
          dummy.position.set(p.x, p.y, p.z);
          dummy.scale.setScalar(Math.max(0.01, s));
          dummy.rotation.set(elapsed * 2.5 + i, elapsed * 1.9, i * 0.5);
          dummy.updateMatrix();
          snowMesh.setMatrixAt(i, dummy.matrix);
        }
        if (anyActiveSnow) {
          snowMesh.instanceMatrix.needsUpdate = true;
        }

        // Velocity-coupled radial motion blur + subtle dynamic FOV kick on glide
        const speedRatio = clamp((smoothSpeed - 1.2) / 5.7, 0, 1);
        if (motionBlurPass) {
          motionBlurPass.uniforms.uIntensity.value =
            modeRef.current === 'playing' ? speedRatio * 0.85 : 0;
        }
        const targetFov =
          modeRef.current === 'playing'
            ? baseFov + speedRatio * (isGliding ? 2.6 : 0.7)
            : baseFov;
        const nextFov = THREE.MathUtils.damp(camera.fov, targetFov, 7, dt);
        if (Math.abs(nextFov - camera.fov) > 0.02) {
          camera.fov = nextFov;
          camera.updateProjectionMatrix();
        }

        // Camera choreography:
        // - Title: scenic twilight vista framing shrine arch, mirror pond pier, lanterns & redesigned mage
        // - Spell Cutscene: 5-beat anime multi-cut cinematography
        //   (1) heroic close-up mana surge -> (2) side prism barrier -> (3) sky-pillar pullback + shake
        //   (4) dome shatter orbit -> (5) high-angle sacred magic circle reveal
        // - Play: cozy ~49° top-down 3/4 follow camera
        st.zoomDist = THREE.MathUtils.damp(st.zoomDist, st.targetZoomDist, 7.5, dt);
        const tiltRad = THREE.MathUtils.degToRad(49);
        const inCutscene = cutsceneRig.isActive() && st.cutsceneTarget !== null;
        let snapCut = false;
        if (inCutscene && st.cutsceneTarget) {
          const cp = cutsceneRig.getProgress();
          const midX = (st.mageX + st.cutsceneTarget.x) * 0.5;
          const midZ = (st.mageZ + st.cutsceneTarget.z) * 0.5;
          const midY = (st.mageY + groundHeightAt(st.cutsceneTarget.x, st.cutsceneTarget.z)) * 0.5;
          const castYaw = Math.atan2(
            st.cutsceneTarget.x - st.mageX,
            st.cutsceneTarget.z - st.mageZ,
          );
          if (cp < 0.22) {
            // Beat 1: Heroic low front 3/4 framing full mage, crescent staff, mana aura & ground seal
            const bp = cp / 0.22;
            const ang = castYaw + 0.48 - bp * 0.26;
            const rad = 5.65 - bp * 0.55;
            _desiredCamPos.set(
              st.mageX + Math.sin(ang) * rad,
              st.mageY + 1.38 + bp * 0.28,
              st.mageZ + Math.cos(ang) * rad,
            );
            _desiredLook.set(st.mageX, st.mageY + 1.48, st.mageZ);
          } else if (cp < 0.44) {
            // Beat 2: Sweeping side-hero shot framing mage + spinning prismatic barrier triangles + wish spot
            const bp = (cp - 0.22) / 0.22;
            const ang = castYaw + Math.PI * 0.58 + bp * 0.38;
            const rad = 5.9 + bp * 0.45;
            _desiredCamPos.set(
              midX + Math.sin(ang) * rad,
              midY + 2.35 + bp * 0.55,
              midZ + Math.cos(ang) * rad,
            );
            _desiredLook.set(midX, midY + 1.45, midZ);
            if (cp < 0.24) snapCut = true;
          } else if (cp < 0.6) {
            // Beat 3: Dramatic sky-pillar ignition pullback + shake + upward tilt toward aurora sky ripples
            const bp = (cp - 0.44) / 0.16;
            const ang = castYaw + Math.PI * 0.85 + bp * 0.25;
            const rad = 8.4 + bp * 2.2;
            const shake =
              cp <= 0.53 ? Math.sin(elapsed * 68) * 0.16 * (1 - (cp - 0.44) / 0.09) : 0;
            _desiredCamPos.set(
              midX + Math.sin(ang) * rad + shake,
              midY + 2.85 + shake * 0.7,
              midZ + Math.cos(ang) * rad,
            );
            _desiredLook.set(st.cutsceneTarget.x, midY + 4.1 + bp * 1.4, st.cutsceneTarget.z);
          } else if (cp < 0.78) {
            // Beat 4: Wide shimmering orbit capturing the stained-glass dome shattering down across the meadow
            const bp = (cp - 0.6) / 0.18;
            const ang = castYaw + Math.PI * 1.1 + bp * 0.75;
            const rad = 10.6 - bp * 0.8;
            _desiredCamPos.set(
              midX + Math.sin(ang) * rad,
              midY + 4.8 + bp * 3.8,
              midZ + Math.cos(ang) * rad,
            );
            _desiredLook.set(midX, midY + 2.1 - bp * 0.8, midZ);
          } else {
            // Beat 5: High-angle sacred magic circle reveal framing mage & newly bloomed flower
            const bp = (cp - 0.78) / 0.22;
            const ang = castYaw + Math.PI * 1.85 + bp * 0.25;
            const rad = THREE.MathUtils.lerp(9.6, Math.cos(tiltRad) * st.zoomDist, bp * bp);
            const h = THREE.MathUtils.lerp(11.6, Math.sin(tiltRad) * st.zoomDist, bp * bp);
            _desiredCamPos.set(
              midX + Math.sin(ang) * rad,
              midY + h,
              midZ + Math.cos(ang) * rad,
            );
            _desiredLook.set(midX, midY + 0.65, midZ);
          }
        } else if (modeRef.current === 'title') {
          const orbit = elapsed * 0.1;
          _desiredCamPos.set(
            -1.2 + Math.sin(orbit) * 5.4,
            6.1 + Math.sin(elapsed * 0.25) * 0.3,
            16.8 + Math.cos(orbit) * 1.2,
          );
          _desiredLook.set(-1.4, 2.1, -6.2);
        } else if (st.isResting) {
          const benchY = groundHeightAt(9.4, 2.4);
          _desiredCamPos.set(
            12.2 + Math.sin(elapsed * 0.14) * 0.55,
            benchY + 2.25 + Math.sin(elapsed * 0.22) * 0.15,
            5.6,
          );
          _desiredLook.set(-2.4, 4.2, -13.5);
        } else {
          const camHeight = Math.sin(tiltRad) * st.zoomDist;
          const camBack = Math.cos(tiltRad) * st.zoomDist;
          _desiredCamPos.set(st.mageX, st.mageY + camHeight, st.mageZ + camBack);
          _desiredLook.set(st.mageX, st.mageY + 1.0, st.mageZ - 1.1);
        }

        const dampRate = snapCut
          ? 28
          : inCutscene
            ? 7.2
            : st.isResting
              ? 3.2
              : st.resetCamFlag
                ? 14
                : 6.5;
        camera.position.x = THREE.MathUtils.damp(camera.position.x, _desiredCamPos.x, dampRate, dt);
        camera.position.y = THREE.MathUtils.damp(camera.position.y, _desiredCamPos.y, dampRate, dt);
        camera.position.z = THREE.MathUtils.damp(camera.position.z, _desiredCamPos.z, dampRate, dt);
        _currentLook.x = THREE.MathUtils.damp(_currentLook.x, _desiredLook.x, dampRate, dt);
        _currentLook.y = THREE.MathUtils.damp(_currentLook.y, _desiredLook.y, dampRate, dt);
        _currentLook.z = THREE.MathUtils.damp(_currentLook.z, _desiredLook.z, dampRate, dt);
        camera.lookAt(_currentLook);
        if (st.resetCamFlag && camera.position.distanceTo(_desiredCamPos) < 0.15) {
          st.resetCamFlag = false;
        }

        if (composer) {
          composer.render();
        } else {
          renderer.render(scene, camera);
        }

        // Throttled floating wish bubble projection (~15Hz max)
        if (now - lastBubbleEmit > 66) {
          lastBubbleEmit = now;
          if (modeRef.current === 'playing') {
            const nearest = findNearestFlower(st.mageX, st.mageZ, wishesRef.current, 3.25);
            if (nearest) {
              if (nearest.id !== lastNearbyId) {
                lastNearbyId = nearest.id;
                soundEngine.playWishHover();
              }
              _projVec.set(nearest.x, groundHeightAt(nearest.x, nearest.z) + 1.85, nearest.z);
              _projVec.project(camera);
              if (_projVec.z >= -1 && _projVec.z <= 1) {
                const vw = container.clientWidth || window.innerWidth;
                const vh = container.clientHeight || window.innerHeight;
                const sx = (_projVec.x * 0.5 + 0.5) * vw;
                const sy = (-_projVec.y * 0.5 + 0.5) * vh;
                onNearbyRef.current({ wish: nearest, screenX: sx, screenY: sy });
              } else {
                onNearbyRef.current(null);
              }
            } else {
              lastNearbyId = null;
              onNearbyRef.current(null);
            }

            const nearItem = st.isResting ? null : findNearestInteractable(st.mageX, st.mageZ);
            const nearItemId = nearItem?.id ?? null;
            if (nearItemId !== lastNearbyInteractableId) {
              lastNearbyInteractableId = nearItemId;
              onNearbyInteractableRef.current?.(nearItem);
            }
          } else {
            lastNearbyId = null;
            onNearbyRef.current(null);
            if (lastNearbyInteractableId !== null) {
              lastNearbyInteractableId = null;
              onNearbyInteractableRef.current?.(null);
            }
          }
        }

        if (isSoftwareGl) {
          afterDraw(tick);
        } else {
          frameId = requestAnimationFrame(tick);
        }
      };

      // Expose gentle readable coords for verification without cluttering UI
      const syncAttr = window.setInterval(() => {
        document.body.dataset.mageX = stateRef.current.mageX.toFixed(1);
        document.body.dataset.mageZ = stateRef.current.mageZ.toFixed(1);
        document.body.dataset.flowerCount = String(wishesRef.current.length);
        document.body.dataset.flowerTypes = FLOWER_CONFIGS.moon_lily.id ? String(flowerRigs.size) : '0';
        document.body.dataset.nearbyInteractable = lastNearbyInteractableId ?? '';
        document.body.dataset.resting = stateRef.current.isResting ? 'true' : 'false';
      }, 250);

      tick();

      return () => {
        disposed = true;
        window.clearInterval(syncAttr);
        cancelAnimationFrame(frameId);
        window.clearTimeout(frameId);
        resizeObserver.disconnect();
        window.removeEventListener('keydown', onKeyDown);
        window.removeEventListener('keyup', onKeyUp);
        window.removeEventListener('blur', clearKeys);
        document.removeEventListener('visibilitychange', onVisibilityChange);
        renderer.domElement.removeEventListener('pointerdown', onPointerDown);
        renderer.domElement.removeEventListener('wheel', onWheel);
        renderer.domElement.removeEventListener('touchmove', onTouchMove);
        renderer.domElement.removeEventListener('touchend', onTouchEnd);
        renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);

        for (const rig of flowerRigs.values()) {
          rig.dispose();
        }
        flowerRigs.clear();
        sky.dispose();
        meadow.dispose();
        mage.dispose();
        cutsceneRig.dispose();
        proceduralMaps.dispose();
        contactShadowTex.dispose();
        markerGeo.dispose();
        markerMat.dispose();
        burstGeo.dispose();
        burstMat.dispose();
        snowGeo.dispose();
        snowMat.dispose();
        envTex.dispose();
        composer?.dispose();
        renderer.dispose();
        void colorGradePass;
      };
    }, []);

    return (
      <>
        <div
          ref={mountRef}
          className="absolute inset-0 w-full h-full cursor-pointer"
          aria-label="Wishfield 3D voxel meadow"
        />
        <div
          ref={flashRef}
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-30"
          style={{
            background:
              'radial-gradient(circle at 50% 48%, rgba(235, 252, 255, 0.96) 0%, rgba(125, 211, 252, 0.65) 42%, rgba(99, 102, 241, 0.18) 100%)',
            opacity: 0,
            transition: 'opacity 45ms linear',
          }}
        />
      </>
    );
  },
);
