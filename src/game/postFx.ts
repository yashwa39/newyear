import * as THREE from 'three';

/**
 * Generates a procedural evening HDRI-style twilight environment map using PMREMGenerator
 * (deep indigo zenith, warm lilac sunset/twilight horizon band, warm golden moon lobe,
 * and cool teal ground bounce) so ice, crystals, gold trim, and glossy surfaces catch real sky light.
 */
export function buildEveningHdriEnvironment(
  renderer: THREE.WebGLRenderer,
): THREE.Texture {
  const envScene = new THREE.Scene();
  const skyGeo = new THREE.SphereGeometry(24, 24, 16);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec3 vDir;
      void main() {
        float y = clamp(vDir.y, -1.0, 1.0);
        vec3 zenith = vec3(0.06, 0.09, 0.28);
        vec3 horizon = vec3(0.46, 0.30, 0.62);
        vec3 ground = vec3(0.08, 0.22, 0.26);

        vec3 col = y >= 0.0
          ? mix(horizon, zenith, pow(y, 0.55))
          : mix(horizon * 0.55, ground, pow(-y, 0.55));

        // Warm golden twilight moon lobe
        vec3 moonDir = normalize(vec3(-0.45, 0.52, -0.72));
        float moon = pow(max(dot(vDir, moonDir), 0.0), 42.0);
        float moonHalo = pow(max(dot(vDir, moonDir), 0.0), 5.0);
        col += vec3(1.6, 1.32, 0.85) * moon + vec3(0.32, 0.22, 0.35) * moonHalo;

        // Subtle warm sunset glow across opposite horizon edge
        vec3 sunsetDir = normalize(vec3(0.65, 0.14, 0.75));
        float sunset = pow(max(dot(vDir, sunsetDir), 0.0), 4.0);
        col += vec3(0.48, 0.26, 0.22) * sunset;

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  envScene.add(new THREE.Mesh(skyGeo, skyMat));

  // Add subtle bright skybox softboxes so brushed gold & ice pick up crisp highlights
  const moonCard = new THREE.Mesh(
    new THREE.PlaneGeometry(6, 6),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 2.0, 1.35) }),
  );
  moonCard.position.set(-8, 10, -12);
  moonCard.lookAt(0, 0, 0);
  envScene.add(moonCard);

  const lilacCard = new THREE.Mesh(
    new THREE.PlaneGeometry(10, 4),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(1.05, 0.78, 1.45) }),
  );
  lilacCard.position.set(10, 6, -8);
  lilacCard.lookAt(0, 0, 0);
  envScene.add(lilacCard);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const envTex = pmrem.fromScene(envScene, 0.03).texture;

  skyGeo.dispose();
  skyMat.dispose();
  moonCard.geometry.dispose();
  (moonCard.material as THREE.Material).dispose();
  lilacCard.geometry.dispose();
  (lilacCard.material as THREE.Material).dispose();
  pmrem.dispose();

  return envTex;
}

/**
 * Volumetric additive light beam shader (soft edge Fresnel falloff + vertical fade)
 * used for visible moonlight shafts, crystal beams, and mage staff lantern glow.
 */
export function createVolumetricBeamMaterial(
  colorHex: string,
  opacity: number = 0.2,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uColor: { value: new THREE.Color(colorHex) },
      uOpacity: { value: opacity },
      uTime: { value: 0 },
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        vUv = uv;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mvPos.xyz;
        vNormalView = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uTime;
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        vec3 viewDir = normalize(vViewPos);
        float edge = pow(abs(dot(vNormalView, viewDir)), 1.75);
        float vert = smoothstep(0.0, 0.22, vUv.y) * smoothstep(1.0, 0.12, vUv.y);
        float shimmer = 0.88 + 0.12 * sin(uTime * 1.4 + vUv.y * 8.0);
        float alpha = edge * vert * uOpacity * shimmer;
        gl_FragColor = vec4(uColor * (0.9 + edge * 0.4), alpha);
      }
    `,
  });
}

/**
 * Subtle velocity-coupled radial motion blur post-process pass.
 * Creates an exhilarating sense of glide/speed as the mage moves across the meadow.
 */
export const MotionBlurShader = {
  uniforms: {
    tDiffuse: { value: null },
    uIntensity: { value: 0.0 },
    uCenter: { value: new THREE.Vector2(0.5, 0.52) },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform float uIntensity;
    uniform vec2 uCenter;
    varying vec2 vUv;
    void main() {
      if (uIntensity < 0.001) {
        gl_FragColor = texture2D(tDiffuse, vUv);
        return;
      }
      vec2 dir = (vUv - uCenter) * uIntensity * 0.022;
      vec4 sum = texture2D(tDiffuse, vUv) * 0.34;
      sum += texture2D(tDiffuse, vUv - dir * 0.5) * 0.22;
      sum += texture2D(tDiffuse, vUv + dir * 0.5) * 0.22;
      sum += texture2D(tDiffuse, vUv - dir) * 0.11;
      sum += texture2D(tDiffuse, vUv + dir) * 0.11;
      gl_FragColor = sum;
    }
  `,
};

/**
 * Cinematic filmic split-tone color grading ShaderPass:
 * deep cool indigo shadows, warm golden twilight highlights, gentle S-curve contrast,
 * subtle saturation balance, and a soft lens vignette.
 */
export const FilmicColorGradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uShadowTint: { value: new THREE.Color('#13193b') },
    uHighlightTint: { value: new THREE.Color('#ffdfb0') },
    uContrast: { value: 1.08 },
    uSaturation: { value: 1.12 },
    uVignette: { value: 0.36 },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform vec3 uShadowTint;
    uniform vec3 uHighlightTint;
    uniform float uContrast;
    uniform float uSaturation;
    uniform float uVignette;
    varying vec2 vUv;
    void main() {
      vec4 tex = texture2D(tDiffuse, vUv);
      vec3 col = tex.rgb;

      // Gentle filmic S-curve contrast around mid-grey
      col = clamp((col - 0.5) * uContrast + 0.5, 0.0, 1.0);
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));

      // Split-tone grade: cool indigo shadows, warm gold highlights
      float shadowMask = smoothstep(0.46, 0.0, luma);
      float hiMask = smoothstep(0.48, 0.96, luma);
      col = mix(col, col * (0.78 + uShadowTint * 1.45), shadowMask * 0.42);
      col = mix(col, col * (0.94 + uHighlightTint * 0.24), hiMask * 0.35);

      // Subtle saturation boost
      col = mix(vec3(luma), col, uSaturation);

      // Soft cinematic corner vignette
      vec2 uv = vUv - 0.5;
      float vig = 1.0 - smoothstep(0.32, 0.88, length(uv) * 1.15) * uVignette;
      col *= vig;

      gl_FragColor = vec4(clamp(col, 0.0, 1.0), tex.a);
    }
  `,
};
