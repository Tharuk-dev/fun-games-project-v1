import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import { AfterimagePass } from 'three/examples/jsm/postprocessing/AfterimagePass.js';
import { createClient } from '@supabase/supabase-js';

const canvas = document.querySelector('#game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.55));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.18;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x667864);
scene.fog = new THREE.FogExp2(0x9caea9, 0.0055);
const skyDome = new THREE.Mesh(
  new THREE.SphereGeometry(150, 48, 24),
  new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    toneMapped: false,
    vertexShader: 'varying vec3 vDirection; void main() { vDirection = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `
      varying vec3 vDirection;
      void main() {
        vec3 direction = normalize(vDirection);
        float height = clamp(direction.y * 0.5 + 0.5, 0.0, 1.0);
        vec3 horizon = vec3(0.62, 0.74, 0.74);
        vec3 zenith = vec3(0.24, 0.46, 0.67);
        vec3 sky = mix(horizon, zenith, smoothstep(0.47, 0.96, height));
        float cloudNoise = sin(direction.x * 21.0 + sin(direction.z * 13.0)) * sin(direction.z * 17.0 + direction.x * 4.0);
        float clouds = smoothstep(0.76, 0.96, cloudNoise) * smoothstep(0.05, 0.35, direction.y) * 0.1;
        sky = mix(sky, vec3(0.84, 0.88, 0.88), clouds);
        gl_FragColor = vec4(sky, 1.0);
      }
    `
  })
);
skyDome.frustumCulled = false;
skyDome.renderOrder = -100;
scene.add(skyDome);

// Procedural HDRI-style environment: an equirectangular sky texture is
// generated in-browser and convolved for physically based environment lighting.
const hdriCanvas = document.createElement('canvas');
hdriCanvas.width = 1024;
hdriCanvas.height = 512;
const hdriContext = hdriCanvas.getContext('2d');
if (hdriContext) {
  const hdriGradient = hdriContext.createLinearGradient(0, 0, 0, 512);
  hdriGradient.addColorStop(0, '#315b83');
  hdriGradient.addColorStop(0.48, '#91aeb2');
  hdriGradient.addColorStop(0.72, '#d8c18d');
  hdriGradient.addColorStop(1, '#59684f');
  hdriContext.fillStyle = hdriGradient;
  hdriContext.fillRect(0, 0, 1024, 512);
  for (let i = 0; i < 38; i++) {
    const y = 170 + (i * 67 % 170);
    const x = (i * 197) % 1024;
    const cloud = hdriContext.createRadialGradient(x, y, 2, x, y, 45 + (i % 5) * 12);
    cloud.addColorStop(0, 'rgba(238,235,212,0.34)');
    cloud.addColorStop(1, 'rgba(238,235,212,0)');
    hdriContext.fillStyle = cloud;
    hdriContext.fillRect(x - 120, y - 80, 240, 160);
  }
  const hdriTexture = new THREE.CanvasTexture(hdriCanvas);
  hdriTexture.mapping = THREE.EquirectangularReflectionMapping;
  hdriTexture.colorSpace = THREE.SRGBColorSpace;
  const pmremGenerator = new THREE.PMREMGenerator(renderer);
  pmremGenerator.compileEquirectangularShader();
  const hdriEnvironment = pmremGenerator.fromEquirectangular(hdriTexture);
  scene.environment = hdriEnvironment.texture;
  hdriTexture.dispose();
  pmremGenerator.dispose();
}

const camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.1, 180);
camera.position.set(0, 4.9, 9.8);
camera.lookAt(0, 1.7, -18);
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const afterimagePass = new AfterimagePass(0.82);
composer.addPass(afterimagePass);
const ambientOcclusionPass = new GTAOPass(scene, camera, window.innerWidth, window.innerHeight);
ambientOcclusionPass.blendIntensity = 0.36;
composer.addPass(ambientOcclusionPass);
const bloomPass = new UnrealBloomPass(
  new THREE.Vector2(window.innerWidth, window.innerHeight),
  window.innerWidth < 680 ? 0.28 : 0.38,
  0.34,
  0.8
);
const bloomBaseStrength = window.innerWidth < 680 ? 0.28 : 0.38;
composer.addPass(bloomPass);
composer.addPass(new ShaderPass({
  uniforms: { tDiffuse: { value: null } },
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `
    uniform sampler2D tDiffuse;
    varying vec2 vUv;
    void main() {
      vec3 color = texture2D(tDiffuse, vUv).rgb;
      float luminance = dot(color, vec3(0.2126, 0.7152, 0.0722));
      color = mix(vec3(luminance), color, 1.08);
      color = (color - 0.5) * 1.05 + 0.5;
      color *= vec3(1.02, 1.02, 1.03);
      float vignette = 1.0 - smoothstep(0.36, 0.78, distance(vUv, vec2(0.5)));
      gl_FragColor = vec4(color * mix(0.78, 1.0, vignette), 1.0);
    }
  `
}));
composer.addPass(new OutputPass());

scene.add(new THREE.HemisphereLight(0xe3e3c6, 0x3b402e, 3.15));
const sunlight = new THREE.DirectionalLight(0xffd49b, 3.7);
sunlight.position.set(-9, 16, 8);
sunlight.castShadow = true;
sunlight.shadow.mapSize.set(2048, 2048);
sunlight.shadow.camera.left = -28;
sunlight.shadow.camera.right = 28;
sunlight.shadow.camera.top = 20;
sunlight.shadow.camera.bottom = -8;
sunlight.shadow.bias = -0.00018;
sunlight.shadow.normalBias = 0.025;
scene.add(sunlight);
const lanternGlow = new THREE.PointLight(0xffc879, 2.8, 25, 2);
lanternGlow.position.set(-5, 5, -18);
scene.add(lanternGlow);
const canopyGlow = new THREE.PointLight(0xa2c996, 2.4, 28, 2);
canopyGlow.position.set(6, 7, -31);
scene.add(canopyGlow);

const mat = (color, emissive = 0x000000, intensity = 0) => new THREE.MeshStandardMaterial({
  color, emissive, emissiveIntensity: intensity, roughness: 0.42, metalness: 0.42
});
function createSurfaceMaterial(kind, roughness, metalness, seed) {
  const size = 256;
  const surface = document.createElement('canvas');
  surface.width = size;
  surface.height = size;
  const context = surface.getContext('2d');
  let state = seed >>> 0;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  const palettes = {
    asphalt: ['#393a35', '#666558', '#98927a'],
    wood: ['#30251a', '#6a5034', '#a17e55'],
    stone: ['#303329', '#686b55', '#a49d7d'],
    paint: ['#344331', '#66764a', '#aaa77a'],
    steel: ['#292d29', '#6b6c5e', '#b5a98c'],
    grass: ['#41523c', '#64764d', '#91a06c']
  };
  const palette = palettes[kind];
  context.fillStyle = palette[0];
  context.fillRect(0, 0, size, size);
  if (kind === 'wood') {
    for (let row = 0; row < 8; row++) {
      const y = row * 32;
      context.fillStyle = row % 2 ? '#35251a' : '#493122';
      context.fillRect(0, y, size, 31);
      context.strokeStyle = row % 2 ? '#8b6541' : '#765238';
      context.lineWidth = 1;
      for (let grain = 0; grain < 7; grain++) {
        context.beginPath();
        context.moveTo(0, y + 3 + grain * 4);
        for (let x = 0; x <= size; x += 32) {
          context.lineTo(x, y + 3 + grain * 4 + Math.sin(x * 0.026 + row + grain) * 2);
        }
        context.stroke();
      }
      for (let nail = 0; nail < 2; nail++) {
        context.fillStyle = '#101624';
        context.beginPath();
        context.arc(18 + nail * 220 + (row % 2) * 38, y + 16, 2, 0, Math.PI * 2);
        context.fill();
      }
    }
  } else if (kind === 'stone') {
    for (let row = -1; row < 7; row++) {
      for (let column = -1; column < 5; column++) {
        const x = column * 68 + (row % 2) * 25;
        const y = row * 42;
        const inset = 4 + random() * 5;
        const light = Math.floor(random() * 38);
        context.fillStyle = `rgb(${43 + light},${46 + light},${38 + light})`;
        context.beginPath();
        context.moveTo(x + inset, y + 3);
        context.lineTo(x + 63, y + inset);
        context.lineTo(x + 66, y + 34);
        context.lineTo(x + inset, y + 39);
        context.closePath();
        context.fill();
        context.strokeStyle = 'rgba(12,15,11,.86)';
        context.lineWidth = 3;
        context.stroke();
        context.strokeStyle = 'rgba(196,185,146,.24)';
        context.lineWidth = 1;
        context.beginPath();
        context.moveTo(x + inset + 4, y + 8);
        context.lineTo(x + 36, y + 11 + random() * 4);
        context.stroke();
      }
    }
  } else if (kind === 'paint') {
    context.fillStyle = '#405a3b';
    context.fillRect(0, 0, size, size);
    for (let chip = 0; chip < 280; chip++) {
      const x = random() * size;
      const y = random() * size;
      const radius = 1 + random() * 8;
      context.fillStyle = random() > 0.45 ? 'rgba(18,24,17,.84)' : 'rgba(157,113,72,.82)';
      context.beginPath();
      context.ellipse(x, y, radius * (0.7 + random()), radius * 0.45, random() * 3, 0, Math.PI * 2);
      context.fill();
    }
    context.fillStyle = 'rgba(131,153,91,.78)';
    for (let fleck = 0; fleck < 190; fleck++) {
      context.fillRect(random() * size, random() * size, 2 + random() * 12, 1 + random() * 3);
    }
  } else if (kind === 'steel') {
    const gradient = context.createLinearGradient(0, 0, size, size);
    gradient.addColorStop(0, '#1b2535');
    gradient.addColorStop(0.48, '#607082');
    gradient.addColorStop(1, '#263342');
    context.fillStyle = gradient;
    context.fillRect(0, 0, size, size);
    context.strokeStyle = 'rgba(220,208,171,.22)';
    for (let line = 0; line < 180; line++) {
      const y = random() * size;
      context.beginPath();
      context.moveTo(0, y);
      context.lineTo(size, y + (random() - 0.5) * 5);
      context.stroke();
    }
    for (let rust = 0; rust < 110; rust++) {
      context.fillStyle = `rgba(177,${84 + Math.floor(random() * 45)},46,${0.12 + random() * 0.3})`;
      context.beginPath();
      context.arc(random() * size, random() * size, 1 + random() * 3, 0, Math.PI * 2);
      context.fill();
    }
  } else if (kind === 'grass') {
    for (let fleck = 0; fleck < 5400; fleck++) {
      const shade = 35 + Math.floor(random() * 55);
      context.fillStyle = `rgba(${shade - 7},${shade},${shade - 16},${0.18 + random() * 0.38})`;
      context.fillRect(random() * size, random() * size, 1 + random() * 2, 1 + random() * 4);
    }
    for (let blade = 0; blade < 350; blade++) {
      const x = random() * size;
      const y = random() * size;
      context.strokeStyle = `rgba(${67 + Math.floor(random() * 40)},${91 + Math.floor(random() * 50)},${43 + Math.floor(random() * 28)},.58)`;
      context.beginPath();
      context.moveTo(x, y + 5);
      context.quadraticCurveTo(x + (random() - 0.5) * 5, y + 1, x + (random() - 0.5) * 8, y - 5);
      context.stroke();
    }
  } else {
    for (let fleck = 0; fleck < 7800; fleck++) {
      const shade = 40 + Math.floor(random() * 52);
      context.fillStyle = `rgba(${shade + 5},${shade},${shade - 8},${0.15 + random() * 0.42})`;
      context.fillRect(random() * size, random() * size, 1 + random() * 2, 1 + random() * 2);
    }
    for (let crack = 0; crack < 34; crack++) {
      let x = random() * size;
      let y = random() * size;
      context.strokeStyle = 'rgba(18,15,11,.72)';
      context.lineWidth = 1 + random() * 2;
      context.beginPath();
      context.moveTo(x, y);
      for (let step = 0; step < 6; step++) {
        x += (random() - 0.5) * 22;
        y += (random() - 0.5) * 22;
        context.lineTo(x, y);
      }
      context.stroke();
    }
  }
  const roughnessCanvas = document.createElement('canvas');
  roughnessCanvas.width = size;
  roughnessCanvas.height = size;
  const sourcePixels = context.getImageData(0, 0, size, size).data;
  const normalCanvas = document.createElement('canvas');
  normalCanvas.width = size;
  normalCanvas.height = size;
  const normalContext = normalCanvas.getContext('2d');
  const normalImage = normalContext.createImageData(size, size);
  const heightAt = (x, y) => {
    const index = ((y + size) % size) * size * 4 + ((x + size) % size) * 4;
    return sourcePixels[index] * 0.299 + sourcePixels[index + 1] * 0.587 + sourcePixels[index + 2] * 0.114;
  };
  const normalStrength = kind === 'asphalt' ? 1.05 : 2.2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const index = (y * size + x) * 4;
      let nx = (heightAt(x - 1, y) - heightAt(x + 1, y)) * normalStrength / 255;
      let ny = (heightAt(x, y - 1) - heightAt(x, y + 1)) * normalStrength / 255;
      const length = Math.sqrt(nx * nx + ny * ny + 1);
      normalImage.data[index] = (nx / length * 0.5 + 0.5) * 255;
      normalImage.data[index + 1] = (ny / length * 0.5 + 0.5) * 255;
      normalImage.data[index + 2] = (1 / length * 0.5 + 0.5) * 255;
      normalImage.data[index + 3] = 255;
    }
  }
  normalContext.putImageData(normalImage, 0, 0);
  const roughnessContext = roughnessCanvas.getContext('2d');
  const roughnessImage = roughnessContext.createImageData(size, size);
  for (let index = 0; index < roughnessImage.data.length; index += 4) {
    const value = Math.max(0, Math.min(255, (roughness + (random() - 0.5) * 0.24) * 255));
    roughnessImage.data[index] = value;
    roughnessImage.data[index + 1] = value;
    roughnessImage.data[index + 2] = value;
    roughnessImage.data[index + 3] = 255;
  }
  roughnessContext.putImageData(roughnessImage, 0, 0);
  const texture = new THREE.CanvasTexture(surface);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  const repeat = kind === 'asphalt' ? [6, 52] : kind === 'wood' ? [1.5, 2] : kind === 'grass' ? [28, 24] : [2.5, 2.5];
  texture.repeat.set(repeat[0], repeat[1]);
  texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
  const roughnessMap = new THREE.CanvasTexture(roughnessCanvas);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.copy(texture.repeat);
  const normalMap = new THREE.CanvasTexture(normalCanvas);
  normalMap.wrapS = THREE.RepeatWrapping;
  normalMap.wrapT = THREE.RepeatWrapping;
  normalMap.repeat.copy(texture.repeat);
  const bumpMap = new THREE.CanvasTexture(surface);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.copy(texture.repeat);
  return new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: texture,
    roughnessMap,
    normalMap,
    normalScale: new THREE.Vector2(0.46, 0.46),
    bumpMap,
    bumpScale: kind === 'asphalt' ? 0.07 : kind === 'paint' ? 0.035 : 0.055,
    roughness,
    metalness
  });
}
const materials = {
  road: createSurfaceMaterial('asphalt', 0.84, 0.04, 11),
  grass: createSurfaceMaterial('grass', 0.98, 0, 17),
  rail: createSurfaceMaterial('wood', 0.78, 0.03, 19),
  cyan: mat(0xe6d09b, 0x4f452c, 0.36),
  pink: mat(0xa7482e, 0x4b1e14, 0.42),
  gold: mat(0xe8bb69, 0x68501d, 0.42),
  white: mat(0xe4ddc8, 0x353225, 0.24),
  dark: mat(0x20251b, 0x11150e, 0.12),
  playerCyan: createSurfaceMaterial('paint', 0.52, 0.2, 41),
  playerPink: mat(0x74503a, 0x291106, 0.42),
  playerGlass: mat(0x233533, 0x09110e, 0.18),
  playerGlow: mat(0xffd587, 0xe8a23f, 0.72),
  tire: mat(0x171a17, 0x060706, 0.12),
  rubber: mat(0x35362d, 0x0b0a08, 0.18),
  canopy: mat(0x526a3f, 0x0a1309, 0.03),
  canopyLight: mat(0x72864f, 0x0a1309, 0.03),
  canopyDark: mat(0x3b5434, 0x091008, 0.03),
  crate: createSurfaceMaterial('wood', 0.68, 0.08, 23),
  stone: createSurfaceMaterial('stone', 0.82, 0.04, 29),
  chippedPaint: createSurfaceMaterial('paint', 0.54, 0.3, 31),
  oxidizedSteel: createSurfaceMaterial('steel', 0.44, 0.72, 37),
  beam: mat(0xb35431, 0x692515, 0.55)
};
const box = (w, h, d, material, x, y, z, parent = scene) => {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
};

const terrainHeight = (x, z) => {
  const edge = THREE.MathUtils.smoothstep(Math.abs(x), 5.2, 13.5);
  const broadRise = Math.sin(x * 0.09 + z * 0.022) * 0.85 + Math.cos(x * 0.06 - z * 0.038) * 1.15;
  const surfaceNoise = Math.sin(x * 0.2 + z * 0.12) * 0.16;
  return edge * (broadRise + surfaceNoise);
};
const groundGeometry = new THREE.PlaneGeometry(260, 230, 130, 115);
const groundPositions = groundGeometry.attributes.position;
for (let vertex = 0; vertex < groundPositions.count; vertex++) {
  const x = groundPositions.getX(vertex);
  const z = -groundPositions.getY(vertex) - 41;
  groundPositions.setZ(vertex, terrainHeight(x, z));
}
groundGeometry.computeVertexNormals();
const ground = new THREE.Mesh(groundGeometry, materials.grass);
ground.rotation.x = -Math.PI / 2;
ground.position.set(0, -0.16, -41);
ground.receiveShadow = true;
scene.add(ground);
function createHorizonRidge(z, phase, baseHeight, amplitude, color) {
  const segments = 160;
  const vertices = new Float32Array((segments + 1) * 2 * 3);
  const indices = [];
  const summits = [-140, -112, -83, -53, -18, 17, 48, 79, 111, 141];
  for (let i = 0; i <= segments; i++) {
    const x = -150 + (i / segments) * 300;
    let peaks = 0.12 + 0.035 * Math.sin(x * 0.045 + phase);
    for (let summit = 0; summit < summits.length; summit++) {
      const width = 8 + ((summit * 7) % 11);
      const prominence = 0.44 + ((summit * 13) % 9) * 0.055;
      const distance = (x - summits[summit]) / width;
      peaks = Math.max(peaks, prominence * Math.exp(-distance * distance));
    }
    const topY = baseHeight + peaks * amplitude;
    const offset = i * 6;
    vertices[offset] = x;
    vertices[offset + 1] = topY;
    vertices[offset + 2] = 0;
    vertices[offset + 3] = x;
    vertices[offset + 4] = -8;
    vertices[offset + 5] = 0;
    if (i < segments) {
      const top = i * 2;
      indices.push(top, top + 1, top + 2, top + 1, top + 3, top + 2);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(vertices, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const ridge = new THREE.Mesh(
    geometry,
    new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, fog: true })
  );
  ridge.position.z = z;
  ridge.frustumCulled = false;
  scene.add(ridge);
}
createHorizonRidge(-126, 1.7, 2, 18, 0x607b66);
createHorizonRidge(-151, 4.1, 5, 23, 0x899eaa);

const track = new THREE.Group();
scene.add(track);
const road = new THREE.Mesh(new THREE.PlaneGeometry(9, 115), materials.road);
road.rotation.x = -Math.PI / 2;
road.position.set(0, -0.05, -42);
road.receiveShadow = true;
track.add(road);
for (const x of [-4.53, 4.53]) {
  const rail = box(0.16, 0.18, 115, materials.rail, x, 0.58, -42, track);
  rail.castShadow = false;
  const railCap = box(0.06, 0.09, 115, materials.crate, x, 0.72, -42, track);
  railCap.castShadow = false;
  for (let post = 0; post < 24; post++) {
    box(0.14, 0.85, 0.16, materials.crate, x, 0.32, -100 + post * 5, track);
  }
  const line = box(0.028, 0.018, 115, materials.gold, x * 0.985, 0.12, -42, track);
  line.castShadow = false;
}
const wetRoadReflection = new Reflector(new THREE.PlaneGeometry(8.96, 115), {
  clipBias: 0.003,
  textureWidth: 768,
  textureHeight: 768,
  color: 0x706c5a,
  multisample: 0
});
wetRoadReflection.rotation.x = -Math.PI / 2;
wetRoadReflection.position.set(0, -0.044, -42);
const reflectionShader = wetRoadReflection.material.fragmentShader.replace(
  'gl_FragColor = vec4( blendOverlay( base.rgb, color ), 1.0 );',
  'gl_FragColor = vec4( blendOverlay( base.rgb, color ), 0.18 );'
);
if (reflectionShader === wetRoadReflection.material.fragmentShader) {
  throw new Error('Could not configure the wet-road reflection blend.');
}
wetRoadReflection.material.fragmentShader = reflectionShader;
wetRoadReflection.material.transparent = true;
wetRoadReflection.material.depthWrite = false;
wetRoadReflection.material.needsUpdate = true;
scene.add(wetRoadReflection);

const laneMarks = [];
for (const x of [-1.5, 1.5]) {
  for (let i = 0; i < 18; i++) {
    const dash = box(0.045, 0.014, 2.6, materials.white, x, 0.027, -106 + i * 6.5);
    dash.castShadow = false;
    laneMarks.push(dash);
  }
}

const instanceDummy = new THREE.Object3D();
const forest = new THREE.Group();
scene.add(forest);
const treeCount = 52;
const createPineGeometry = (seed) => {
  const geometry = new THREE.ConeGeometry(1, 2, 11, 5);
  const positions = geometry.attributes.position;
  for (let vertex = 0; vertex < positions.count; vertex++) {
    const x = positions.getX(vertex);
    const z = positions.getZ(vertex);
    const y = positions.getY(vertex);
    const angle = Math.atan2(z, x);
    const irregularity = 1 + 0.07 * Math.sin(angle * 5 + seed) + 0.035 * Math.sin(angle * 11 - y * 8 + seed * 2);
    positions.setX(vertex, x * irregularity);
    positions.setZ(vertex, z * irregularity);
  }
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
};
const createLeafGeometry = () => {
  const geometry = new THREE.IcosahedronGeometry(1, 2);
  const positions = geometry.attributes.position;
  for (let vertex = 0; vertex < positions.count; vertex++) {
    const x = positions.getX(vertex);
    const y = positions.getY(vertex);
    const z = positions.getZ(vertex);
    const angle = Math.atan2(z, x);
    const roughness = 1 + 0.1 * Math.sin(angle * 4 + y * 5) + 0.055 * Math.sin(angle * 9 - y * 11);
    positions.setXYZ(vertex, x * roughness, y * (1 + 0.08 * Math.sin(angle * 6)), z * roughness);
  }
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
};
const treeTrunks = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.16, 0.3, 1, 7), materials.rail, treeCount);
const foliageBase = new THREE.MeshPhysicalMaterial({
  color: 0xffffff,
  roughness: 0.78,
  metalness: 0,
  sheen: 0.75,
  sheenColor: new THREE.Color(0xcbdca2),
  sheenRoughness: 0.82,
  thickness: 0.28,
  attenuationDistance: 1.8,
  attenuationColor: new THREE.Color(0x91b65a),
});
const pineCanopies = [
  new THREE.InstancedMesh(createPineGeometry(0.6), foliageBase, treeCount),
  new THREE.InstancedMesh(createPineGeometry(1.8), foliageBase, treeCount),
  new THREE.InstancedMesh(createPineGeometry(3.1), foliageBase, treeCount)
];
const leafClusters = new THREE.InstancedMesh(
  createLeafGeometry(),
  foliageBase,
  treeCount * 7
);
const snagBranches = new THREE.InstancedMesh(
  new THREE.CylinderGeometry(0.04, 0.1, 1, 6),
  materials.rail,
  treeCount * 2
);
const treeMeshes = [treeTrunks, ...pineCanopies, leafClusters, snagBranches];
for (const mesh of treeMeshes) {
  mesh.castShadow = true;
  mesh.receiveShadow = false;
}
const forestTrees = [];
function setTreeInstance(tree, mesh, index, x, y, z) {
  instanceDummy.position.set(x, y, z);
  instanceDummy.updateMatrix();
  mesh.setMatrixAt(index, instanceDummy.matrix);
  tree.instances.push({
    mesh,
    index,
    matrix: instanceDummy.matrix.clone(),
    x,
    yOffset: y - tree.baseY,
    zOffset: z - tree.z
  });
}
for (let i = 0; i < treeCount; i++) {
  const side = i % 2 === 0 ? -1 : 1;
  const height = 5.5 + Math.random() * 7.5;
  const x = side * (10 + Math.random() * 14 + (i % 4 === 0 ? 4 : 0));
  const z = -128 + Math.random() * 128;
  const baseY = terrainHeight(x, z) - 0.16;
  const species = Math.random();
  const isConifer = species < 0.64;
  const isSnag = species > 0.92;
  const isFir = species >= 0.4 && species < 0.64;
  const tree = { x, z, baseY, instances: [] };
  instanceDummy.rotation.set(0, (Math.random() - 0.5) * 0.3, (Math.random() - 0.5) * 0.08);
  instanceDummy.scale.set(0.72 + Math.random() * 0.7, height, 0.72 + Math.random() * 0.7);
  setTreeInstance(tree, treeTrunks, i, x, baseY + height / 2, z);
  treeTrunks.setColorAt(i, new THREE.Color().setHSL(isSnag ? 0.12 : 0.095, 0.16, 0.42 + Math.random() * 0.12));
  const pineTiers = [
    { radius: height * 0.115, tierHeight: height * 0.34, y: height * 0.76 },
    { radius: height * 0.175, tierHeight: height * 0.38, y: height * 0.56 },
    { radius: height * 0.24, tierHeight: height * 0.42, y: height * 0.35 }
  ];
  for (let tierIndex = 0; tierIndex < pineCanopies.length; tierIndex++) {
    const tier = pineTiers[tierIndex];
    const active = isConifer;
    const shapeScale = isFir ? 0.7 : 0.9 + Math.random() * 0.22;
    instanceDummy.rotation.set(0, Math.random() * Math.PI, (Math.random() - 0.5) * 0.07);
    instanceDummy.scale.set(
      active ? tier.radius * shapeScale : 0.001,
      active ? tier.tierHeight / 2 * (isFir ? 1.12 : 1) : 0.001,
      active ? tier.radius * (0.82 + Math.random() * 0.34) * shapeScale : 0.001
    );
    setTreeInstance(tree, pineCanopies[tierIndex], i, x, baseY + tier.y, z);
    pineCanopies[tierIndex].setColorAt(i, new THREE.Color().setHSL(0.23 + Math.random() * 0.07, 0.42 + Math.random() * 0.2, 0.34 + Math.random() * 0.13));
  }
  for (let cluster = 0; cluster < 7; cluster++) {
    const crownRadius = height * (0.085 + Math.random() * 0.045);
    const angle = cluster * Math.PI / 3 + Math.random() * 0.6;
    const active = !isConifer && !isSnag;
    const centerCluster = cluster === 6;
    const clusterX = x + (centerCluster ? 0 : Math.cos(angle) * crownRadius * 0.42);
    const clusterY = baseY + height * (centerCluster ? 0.76 : 0.59 + Math.random() * 0.18);
    const clusterZ = z + (centerCluster ? 0 : Math.sin(angle) * crownRadius * 0.42);
    instanceDummy.rotation.set(Math.random() * 0.25, Math.random() * Math.PI, Math.random() * 0.2);
    instanceDummy.scale.set(
      active ? crownRadius * (0.7 + Math.random() * 0.55) : 0.001,
      active ? crownRadius * (0.54 + Math.random() * 0.55) : 0.001,
      active ? crownRadius * (0.72 + Math.random() * 0.5) : 0.001
    );
    const leafIndex = i * 7 + cluster;
    setTreeInstance(tree, leafClusters, leafIndex, clusterX, clusterY, clusterZ);
    leafClusters.setColorAt(leafIndex, new THREE.Color().setHSL(0.22 + Math.random() * 0.08, 0.4 + Math.random() * 0.2, 0.38 + Math.random() * 0.12));
  }
  for (let branch = 0; branch < 2; branch++) {
    const active = isSnag;
    const branchX = x + (branch ? 0.1 : -0.1);
    const branchY = baseY + height * (0.54 + branch * 0.2);
    const branchZ = z + (Math.random() - 0.5) * 0.35;
    instanceDummy.rotation.set(0, Math.random() * Math.PI * 2, (branch ? -1 : 1) * (0.82 + Math.random() * 0.35));
    instanceDummy.scale.set(active ? 0.7 : 0.001, active ? height * 0.16 : 0.001, active ? 0.7 : 0.001);
    setTreeInstance(tree, snagBranches, i * 2 + branch, branchX, branchY, branchZ);
  }
  forestTrees.push(tree);
}
for (const mesh of treeMeshes) {
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
}
forest.add(...treeMeshes);
function updateForest(distance) {
  for (const tree of forestTrees) {
    tree.z += distance;
    if (tree.z > 12) tree.z -= 128;
    const baseY = terrainHeight(tree.x, tree.z) - 0.16;
    for (const instance of tree.instances) {
      const elements = instance.matrix.elements;
      elements[12] = instance.x;
      elements[13] = baseY + instance.yOffset;
      elements[14] = tree.z + instance.zOffset;
      instance.mesh.setMatrixAt(instance.index, instance.matrix);
    }
  }
  for (const mesh of treeMeshes) mesh.instanceMatrix.needsUpdate = true;
}

const volumetricMaterial = new THREE.ShaderMaterial({
  uniforms: { beamColor: { value: new THREE.Color(0xdac78c) }, beamTime: { value: 0 }, beamOpacity: { value: 0.075 } },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform vec3 beamColor;
    uniform float beamTime;
    uniform float beamOpacity;
    varying vec2 vUv;
    void main() {
      float edge = abs(vUv.x - 0.5) * 2.0;
      float shaft = exp(-edge * edge * 10.0);
      float heightFade = smoothstep(0.0, 0.18, vUv.y) * (1.0 - smoothstep(0.72, 1.0, vUv.y));
      float shimmer = 0.82 + 0.18 * sin(beamTime * 0.55 + vUv.y * 12.0 + vUv.x * 4.0);
      float foliageBreakup = 0.75 + 0.25 * sin(vUv.y * 39.0 + vUv.x * 11.0);
      float alpha = shaft * heightFade * beamOpacity * shimmer * foliageBreakup;
      gl_FragColor = vec4(beamColor, alpha);
    }
  `,
  transparent: true,
  depthWrite: false,
  side: THREE.DoubleSide,
  blending: THREE.AdditiveBlending
});
const volumetricBeams = [];
const beamGeometry = new THREE.PlaneGeometry(2.8, 22);
for (let i = 0; i < 7; i++) {
  const side = i % 2 === 0 ? -1 : 1;
  const beamGroup = new THREE.Group();
  beamGroup.position.set(side * (6.7 + (i % 3) * 0.8), 8.2, -18 - i * 14);
  beamGroup.rotation.z = side * (0.24 + (i % 2) * 0.08);
  for (let cross = 0; cross < 2; cross++) {
    const beam = new THREE.Mesh(beamGeometry, volumetricMaterial.clone());
    beam.material.uniforms.beamColor.value.setHex(i % 3 === 0 ? 0xf0d39a : 0xc7d0a6);
    beam.material.uniforms.beamOpacity.value = 0.062 + (i % 3) * 0.012;
    beam.rotation.y = cross * Math.PI / 2;
    beam.renderOrder = 1;
    beamGroup.add(beam);
  }
  scene.add(beamGroup);
  volumetricBeams.push(beamGroup);
}
const streetProps = new THREE.Group();
scene.add(streetProps);
const shrubCount = 64;
const shrubs = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.42, 2), foliageBase, shrubCount);
const rubble = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(0.5, 0), materials.stone, 72);
const fallenLogs = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.12, 0.2, 1, 7), materials.rail, 18);
shrubs.castShadow = false;
rubble.castShadow = false;
fallenLogs.castShadow = false;
shrubs.receiveShadow = false;
rubble.receiveShadow = false;
fallenLogs.receiveShadow = false;
for (let i = 0; i < shrubCount; i++) {
  const side = i % 2 === 0 ? -1 : 1;
  const scale = 0.35 + Math.random() * 0.75;
  const x = side * (5.1 + Math.random() * 3.6);
  const z = -112 + Math.random() * 120;
  instanceDummy.position.set(x, terrainHeight(x, z) - 0.16 + scale * 0.38, z);
  instanceDummy.rotation.set(Math.random() * 0.35, Math.random() * Math.PI, Math.random() * 0.2);
  instanceDummy.scale.set(scale * 1.4, scale, scale);
  instanceDummy.updateMatrix();
  shrubs.setMatrixAt(i, instanceDummy.matrix);
  shrubs.setColorAt(i, new THREE.Color().setHSL(0.22 + Math.random() * 0.08, 0.36 + Math.random() * 0.18, 0.52 + Math.random() * 0.14));
}
for (let i = 0; i < 72; i++) {
  const side = i % 2 === 0 ? -1 : 1;
  const x = side * (4.95 + Math.random() * 2.2);
  const z = -112 + Math.random() * 120;
  instanceDummy.rotation.set(Math.random() * 0.35, Math.random() * Math.PI, Math.random() * 0.3);
  const scale = 0.18 + Math.random() * 0.48;
  instanceDummy.position.set(x, terrainHeight(x, z) - 0.16 + scale * 0.35, z);
  instanceDummy.scale.set(scale * 1.5, scale * 0.55, scale);
  instanceDummy.updateMatrix();
  rubble.setMatrixAt(i, instanceDummy.matrix);
  rubble.setColorAt(i, new THREE.Color().setHSL(0.12 + Math.random() * 0.08, 0.12 + Math.random() * 0.14, 0.26 + Math.random() * 0.2));
}
for (let i = 0; i < 18; i++) {
  const side = i % 2 === 0 ? -1 : 1;
  const length = 1.2 + Math.random() * 2.4;
  const x = side * (5.4 + Math.random() * 2.6);
  const z = -112 + Math.random() * 120;
  instanceDummy.position.set(x, terrainHeight(x, z) - 0.16 + 0.18, z);
  instanceDummy.rotation.set(Math.PI / 2 + (Math.random() - 0.5) * 0.16, 0, Math.random() * 0.12);
  instanceDummy.scale.set(1, length, 1);
  instanceDummy.updateMatrix();
  fallenLogs.setMatrixAt(i, instanceDummy.matrix);
}
shrubs.instanceMatrix.needsUpdate = true;
shrubs.instanceColor.needsUpdate = true;
rubble.instanceMatrix.needsUpdate = true;
rubble.instanceColor.needsUpdate = true;
fallenLogs.instanceMatrix.needsUpdate = true;
streetProps.add(shrubs, rubble, fallenLogs);

const starPositions = new Float32Array(240 * 3);
for (let i = 0; i < 240; i++) {
  starPositions[i * 3] = (Math.random() - 0.5) * 42;
  starPositions[i * 3 + 1] = 0.5 + Math.random() * 7;
  starPositions[i * 3 + 2] = -120 + Math.random() * 160;
}
const starGeometry = new THREE.BufferGeometry();
starGeometry.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
const stars = new THREE.Points(starGeometry, new THREE.PointsMaterial({ color: 0xf0d697, size: 0.07, transparent: true, opacity: 0.5 }));
scene.add(stars);

// Procedural dust particles add motion and depth without external texture assets.
const dustCount = window.innerWidth < 680 ? 180 : 420;
const dustPositions = new Float32Array(dustCount * 3);
const dustSeeds = new Float32Array(dustCount);
for (let i = 0; i < dustCount; i++) {
  dustPositions[i * 3] = (Math.random() - 0.5) * 18;
  dustPositions[i * 3 + 1] = 0.35 + Math.random() * 5.8;
  dustPositions[i * 3 + 2] = -118 + Math.random() * 128;
  dustSeeds[i] = Math.random() * Math.PI * 2;
}
const dustGeometry = new THREE.BufferGeometry();
dustGeometry.setAttribute('position', new THREE.BufferAttribute(dustPositions, 3));
const dustMaterial = new THREE.PointsMaterial({
  color: 0xe4d7a5,
  size: window.innerWidth < 680 ? 0.055 : 0.072,
  transparent: true,
  opacity: 0.46,
  depthWrite: false,
  blending: THREE.AdditiveBlending,
  sizeAttenuation: true,
});
const dustParticles = new THREE.Points(dustGeometry, dustMaterial);
dustParticles.frustumCulled = false;
scene.add(dustParticles);

const player = new THREE.Group();
scene.add(player);
const chassis = new THREE.Group();
player.add(chassis);
const jeepWheels = [];
box(1.48, 0.36, 2.46, materials.playerCyan, 0, 0.77, 0, chassis);
box(1.36, 0.16, 0.9, materials.playerCyan, 0, 1.02, -0.73, chassis);
box(1.52, 0.12, 0.22, materials.playerPink, 0, 0.55, -1.3, chassis);
box(1.52, 0.12, 0.22, materials.playerPink, 0, 0.55, 1.27, chassis);
box(0.72, 0.4, 0.08, materials.dark, 0, 0.87, -1.25, chassis);
for (let grille = 0; grille < 5; grille++) {
  box(0.045, 0.3, 0.035, materials.playerGlow, (grille - 2) * 0.12, 0.87, -1.3, chassis);
}
for (const side of [-1, 1]) {
  for (const z of [-0.78, 0.78]) {
    const wheel = new THREE.Group();
    wheel.position.set(side * 0.79, 0.47, z);
    const tire = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.24, 16), materials.tire);
    tire.rotation.z = Math.PI / 2;
    tire.castShadow = true;
    wheel.add(tire);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.19, 0.255, 12), materials.playerPink);
    hub.rotation.z = Math.PI / 2;
    wheel.add(hub);
    const hubCap = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.27, 10), materials.playerGlow);
    hubCap.rotation.z = Math.PI / 2;
    wheel.add(hubCap);
    chassis.add(wheel);
    jeepWheels.push(wheel);
  }
  box(0.08, 0.52, 0.92, materials.playerPink, side * 0.76, 0.89, 0.03, chassis);
  box(0.08, 0.78, 0.1, materials.playerPink, side * 0.64, 1.48, -0.53, chassis);
  box(0.08, 0.78, 0.1, materials.playerPink, side * 0.64, 1.48, 0.52, chassis);
  box(0.11, 0.12, 0.22, materials.playerPink, side * 0.87, 1.55, -0.51, chassis);
  const headlight = new THREE.Mesh(new THREE.SphereGeometry(0.15, 14, 10), materials.playerGlow);
  headlight.position.set(side * 0.51, 1.01, -1.19);
  chassis.add(headlight);
  const beam = new THREE.PointLight(0xffd996, 1.1, 7, 2);
  beam.position.set(side * 0.51, 1.02, -1.28);
  player.add(beam);
  const tailLamp = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.2, 0.055), materials.playerPink);
  tailLamp.position.set(side * 0.57, 0.91, 1.25);
  chassis.add(tailLamp);
}
box(1.38, 0.14, 1.4, materials.playerPink, 0, 1.98, 0.02, chassis);
box(1.18, 0.54, 0.045, materials.playerGlass, 0, 1.5, -0.57, chassis);
box(1.18, 0.53, 0.045, materials.playerGlass, 0, 1.5, 0.58, chassis);
box(1.26, 0.055, 1.14, materials.playerPink, 0, 1.28, 0, chassis);
box(0.56, 0.52, 0.12, materials.playerPink, 0, 1.18, 1.15, chassis);
const spareTire = new THREE.Mesh(new THREE.CylinderGeometry(0.31, 0.31, 0.17, 16), materials.tire);
spareTire.rotation.x = Math.PI / 2;
spareTire.position.set(0, 1.22, 1.33);
spareTire.castShadow = true;
chassis.add(spareTire);
const spareHub = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.19, 12), materials.playerPink);
spareHub.rotation.x = Math.PI / 2;
spareHub.position.set(0, 1.22, 1.34);
chassis.add(spareHub);
for (const x of [-0.52, 0.52]) {
  box(0.08, 0.09, 1.56, materials.playerGlow, x, 2.1, 0.02, chassis);
  box(0.08, 0.12, 0.1, materials.playerGlow, x, 2.12, -0.66, chassis);
}
player.position.set(0, 0, 0.5);
player.scale.setScalar(1.18);

const lanes = [-2.7, 0, 2.7];
const entities = [];
const collectibleGeometry = new THREE.TorusGeometry(0.36, 0.095, 10, 24);
const coinCoreGeometry = new THREE.SphereGeometry(0.16, 12, 10);
function addEntity(kind, lane, z) {
  const group = new THREE.Group();
  group.position.set(lanes[lane], 0, z);
  group.userData = { kind, lane, hit: false, phase: Math.random() * Math.PI * 2 };
  if (kind === 'fragment') {
    const ring = new THREE.Mesh(collectibleGeometry, materials.gold);
    group.add(ring);
    const core = new THREE.Mesh(coinCoreGeometry, materials.white);
    group.add(core);
    const glow = new THREE.PointLight(0xffbd48, 2.5, 4, 2);
    group.add(glow);
    group.position.y = 1.3;
  } else if (kind === 'gate') {
    const variant = Math.floor(Math.random() * 4);
    group.userData.variant = variant;
    if (variant === 0) {
      for (const x of [-0.78, 0.78]) {
        box(0.2, 1.92, 0.24, materials.crate, x, 0.96, 0, group);
      }
      box(1.85, 0.23, 0.26, materials.crate, 0, 1.83, 0, group);
      box(1.62, 0.055, 0.03, materials.playerGlow, 0, 1.66, 0.15, group);
    } else if (variant === 1) {
      for (const x of [-0.8, 0.8]) {
        box(0.18, 1.94, 0.22, materials.stone, x, 0.97, 0, group);
      }
      box(1.9, 0.17, 0.3, materials.oxidizedSteel, 0, 1.85, 0, group);
      box(1.58, 0.045, 0.035, materials.playerGlow, 0, 1.72, 0.18, group);
      for (const x of [-0.52, 0, 0.52]) box(0.065, 0.22, 0.035, materials.crate, x, 1.84, 0.2, group);
    } else if (variant === 2) {
      for (const x of [-0.78, 0.78]) {
        const post = box(0.25, 1.92, 0.28, materials.crate, x, 0.96, 0, group);
        post.rotation.z = x < 0 ? -0.07 : 0.07;
        box(0.33, 0.12, 0.32, materials.stone, x, 1.85, 0, group);
      }
      const bough = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.22, 1.9, 8), materials.rail);
      bough.rotation.z = Math.PI / 2;
      bough.position.set(0, 1.8, 0);
      group.add(bough);
      box(0.7, 0.045, 0.025, materials.playerGlow, 0, 1.63, 0.16, group);
    } else {
      for (const x of [-0.84, 0.84]) {
        box(0.17, 2, 0.24, materials.chippedPaint, x, 1, 0, group);
        box(0.24, 0.22, 0.28, materials.stone, x, 0.28, 0, group);
      }
      box(1.96, 0.17, 0.3, materials.crate, 0, 1.87, 0, group);
      box(1.7, 0.055, 0.035, materials.playerGlow, 0, 1.72, 0.19, group);
    }
    group.userData.hint = 'SLIDE';
  } else if (kind === 'beam') {
    const log = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.22, 1.9, 9), materials.crate);
    log.rotation.z = Math.PI / 2;
    log.position.y = 0.36;
    log.castShadow = true;
    group.add(log);
    for (const x of [-0.58, 0.24]) {
      const branch = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.075, 0.42, 6), materials.rail);
      branch.position.set(x, 0.53, 0);
      branch.rotation.z = x < 0 ? -0.65 : 0.7;
      group.add(branch);
    }
    group.userData.hint = 'JUMP';
  } else {
    const boulder = new THREE.Mesh(new THREE.DodecahedronGeometry(0.74, 1), materials.stone);
    boulder.position.set(0, 0.65, 0);
    boulder.scale.set(1.05, 0.94, 0.88);
    boulder.rotation.set(0.13, Math.random() * Math.PI, -0.1);
    boulder.castShadow = true;
    group.add(boulder);
    const chip = new THREE.Mesh(new THREE.DodecahedronGeometry(0.29, 0), materials.rail);
    chip.position.set(0.43, 0.27, 0.34);
    chip.scale.set(1.1, 0.8, 0.9);
    group.add(chip);
    group.userData.hint = 'DODGE';
  }
  scene.add(group);
  entities.push(group);
}

const clock = new THREE.Clock();
const overlay = document.querySelector('#overlay');
const title = document.querySelector('#title');
const eyebrow = document.querySelector('#eyebrow');
const copy = document.querySelector('#copy');
const action = document.querySelector('#action');
const finePrint = document.querySelector('#fine-print');
const scoreLabel = document.querySelector('#score');
const fragmentLabel = document.querySelector('#fragments');
const bestLabel = document.querySelector('#best');
const livesLabel = document.querySelector('#lives');
const speedLabel = document.querySelector('#speed');
const toast = document.querySelector('#toast');
const menuCard = document.querySelector('#menu-card');
const lobbyCard = document.querySelector('#lobby-card');
const onlineAction = document.querySelector('#online-action');
const pilotNameInput = document.querySelector('#pilot-name');
const roomCodeInput = document.querySelector('#room-code');
const roomCodeLine = document.querySelector('#room-code-line');
const roomCodeValue = document.querySelector('#room-code-value');
const lobbyStatus = document.querySelector('#lobby-status');
const startRaceButton = document.querySelector('#start-race');
const raceHud = document.querySelector('#race-hud');
const roomTitle = document.querySelector('#race-room-title');
const localPilotName = document.querySelector('#local-pilot-name');
const localPilotDistance = document.querySelector('#local-pilot-distance');
const rivalPilotRow = document.querySelector('#rival-pilot-row');
const rivalPilotName = document.querySelector('#rival-pilot-name');
const rivalPilotDistance = document.querySelector('#rival-pilot-distance');
const raceConnection = document.querySelector('#race-connection');
const SUPABASE_URL = 'https://swybnjtnztttvhddincc.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_rDEo6oyacjL-SOJ2fahY5A_qOyjh0X-';
const playerId = crypto.randomUUID
  ? crypto.randomUUID()
  : Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');
const remotePlayers = new Map();
const rivalRacers = new Map();
const lanesIndex = { current: 1, target: 1 };
let state = 'menu';
let raceMode = 'solo';
let raceRoomCode = '';
let playerName = 'Racer';
let isRoomHost = false;
let raceConnected = false;
let roomPeerCount = 1;
let roomSlotAllowed = true;
let supabaseClient = null;
let raceChannel = null;
let broadcastClock = 0;
let raceStartTimer = null;
let finishBroadcastSent = false;
let signalErrorShown = false;
let elapsed = 0;
let distance = 0;
let fragments = 0;
let lives = 3;
let speed = 0;
let spawnClock = 0;
let jumpTime = 0;
let slideTime = 0;
let invulnerable = 0;
let best = 0;
let toastTimeout;
try {
  best = Number(localStorage.getItem('neon-run-best') || 0);
} catch (error) {
  console.warn('Could not read the saved Neon Run score.', error);
}
bestLabel.textContent = String(best);

function cleanPilotName(value) {
  const cleaned = String(value || '').trim().replace(/[^\p{L}\p{N} _-]/gu, '').slice(0, 12);
  return cleaned || 'Racer';
}
function normalizeRoomCode(value) {
  return String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
}
function makeRoomCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const values = crypto.getRandomValues(new Uint8Array(6));
  return Array.from(values, (value) => alphabet[value % alphabet.length]).join('');
}
function setLobbyStatus(message, status = '') {
  lobbyStatus.textContent = message;
  if (status) lobbyStatus.dataset.state = status;
  else delete lobbyStatus.dataset.state;
}
function setConnectionStatus(message) {
  raceConnection.textContent = message;
}
function updateRaceHud() {
  if (raceMode !== 'online' || !raceRoomCode) {
    raceHud.hidden = true;
    return;
  }
  raceHud.hidden = !overlay.classList.contains('is-hidden');
  roomTitle.textContent = `ROOM ${raceRoomCode}`;
  localPilotName.textContent = `${playerName} · YOU`;
  localPilotDistance.textContent = `${Math.floor(distance)} m`;
  const rival = [...remotePlayers.values()].sort((a, b) => b.distance - a.distance)[0];
  rivalPilotRow.hidden = !rival;
  if (rival) {
    rivalPilotName.textContent = `${rival.name}${rival.finished ? ' · FINISHED' : ''}`;
    rivalPilotDistance.textContent = `${Math.floor(rival.distance)} m`;
    rivalPilotRow.classList.toggle('is-ahead', rival.distance > distance);
  }
  setConnectionStatus(raceConnected
    ? roomPeerCount > 1 ? `${roomPeerCount} PILOTS ONLINE` : 'WAITING FOR RIVAL'
    : 'CONNECTING');
}
function createRivalRacer(id) {
  const rival = player.clone(true);
  rival.scale.setScalar(0.82);
  rival.traverse((child) => {
    if (child.isMesh) {
      child.material = child.material.clone();
      child.material.color.lerp(new THREE.Color(0xff62b5), 0.48);
      child.material.emissive.setHex(0xff238f);
      child.material.emissiveIntensity = Math.max(child.material.emissiveIntensity, 1.25);
    } else if (child.isPointLight) {
      child.color.setHex(0xff4ba7);
      child.intensity *= 0.8;
    }
  });
  rival.visible = false;
  scene.add(rival);
  rivalRacers.set(id, rival);
  return rival;
}
function removeRivalRacer(id) {
  const rival = rivalRacers.get(id);
  if (!rival) return;
  scene.remove(rival);
  rival.traverse((child) => {
    if (child.isMesh) child.material.dispose();
  });
  rivalRacers.delete(id);
}
function syncPresence() {
  if (!raceChannel) return;
  const presenceById = new Map();
  for (const entry of Object.values(raceChannel.presenceState()).flat()) {
    if (!entry || typeof entry.playerId !== 'string') continue;
    const previous = presenceById.get(entry.playerId);
    if (!previous || (entry.joinedAt || 0) < (previous.joinedAt || 0)) {
      presenceById.set(entry.playerId, entry);
    }
  }
  const participants = [...presenceById.values()]
    .sort((a, b) => (a.joinedAt || 0) - (b.joinedAt || 0) || a.playerId.localeCompare(b.playerId));
  const hostPresence = participants.find((entry) => entry.host === true);
  const allowed = hostPresence
    ? [hostPresence, ...participants.filter((entry) => entry.playerId !== hostPresence.playerId).slice(0, 1)]
    : participants.slice(0, 2);
  roomPeerCount = allowed.length;
  roomSlotAllowed = allowed.some((entry) => entry.playerId === playerId);
  if (!roomSlotAllowed) {
    for (const id of remotePlayers.keys()) removeRivalRacer(id);
    remotePlayers.clear();
    setLobbyStatus('This room already has two pilots. Join another room.', 'error');
    startRaceButton.hidden = true;
    startRaceButton.disabled = true;
    updateRaceHud();
    return;
  }
  const activeIds = new Set(allowed.map((entry) => entry.playerId));
  for (const entry of allowed) {
    if (entry.playerId === playerId) continue;
    const current = remotePlayers.get(entry.playerId) || {
      playerId: entry.playerId, name: cleanPilotName(entry.name), lane: 1, distance: 0, jump: false, slide: false, finished: false
    };
    current.name = cleanPilotName(entry.name);
    remotePlayers.set(entry.playerId, current);
    if (!rivalRacers.has(entry.playerId)) createRivalRacer(entry.playerId);
  }
  for (const id of remotePlayers.keys()) {
    if (!activeIds.has(id)) {
      remotePlayers.delete(id);
      removeRivalRacer(id);
    }
  }
  if (raceConnected) {
    setLobbyStatus(participants.length > allowed.length
      ? 'This room already has two pilots. Join another room.'
      : roomPeerCount > 1 ? 'Rival connected. Host can start the race.' : 'Room ready. Share the code and wait for a rival.',
    participants.length > allowed.length ? 'error' : 'success');
  }
  startRaceButton.hidden = !isRoomHost || !raceConnected || !roomSlotAllowed;
  startRaceButton.disabled = roomPeerCount !== 2 || participants.length > allowed.length;
  updateRaceHud();
}
function handleRemotePosition(payload) {
  if (!payload || typeof payload.playerId !== 'string' || payload.playerId.length > 64
    || !/^[a-z0-9-]+$/i.test(payload.playerId) || payload.playerId === playerId) return;
  if (remotePlayers.size >= 1 && !remotePlayers.has(payload.playerId)) return;
  const lane = Number(payload.lane);
  const remoteDistance = Number(payload.distance);
  if (!Number.isInteger(lane) || lane < 0 || lane > 2 || !Number.isFinite(remoteDistance) || remoteDistance < 0) return;
  const current = remotePlayers.get(payload.playerId) || { playerId: payload.playerId };
  Object.assign(current, {
    name: cleanPilotName(payload.name),
    lane,
    distance: Math.min(remoteDistance, 1e9),
    jump: Boolean(payload.jump),
    slide: Boolean(payload.slide),
    finished: Boolean(payload.finished)
  });
  remotePlayers.set(payload.playerId, current);
  if (!rivalRacers.has(payload.playerId)) createRivalRacer(payload.playerId);
  updateRaceHud();
}
function handleRaceStart(payload) {
  const startAt = Number(payload && payload.startAt);
  if (!Number.isFinite(startAt) || startAt < Date.now() - 2000 || startAt > Date.now() + 10000) return;
  if (raceStartTimer) window.clearTimeout(raceStartTimer);
  raceMode = 'online';
  state = 'countdown';
  hideOverlay();
  const delay = Math.max(0, startAt - Date.now());
  notify('RACE STARTING');
  raceStartTimer = window.setTimeout(() => {
    raceStartTimer = null;
    resetRun();
    state = 'playing';
    hideOverlay();
    updateRaceHud();
  }, delay);
}
function reportSignalFailure(error) {
  if (signalErrorShown) return;
  signalErrorShown = true;
  console.warn('Neon Run Realtime connection failed.', error);
  raceConnected = false;
  setLobbyStatus('Connection interrupted. Check your network, then create or join again.', 'error');
  setConnectionStatus('SIGNAL LOST');
  updateRaceHud();
}
async function disconnectRace() {
  if (raceStartTimer) {
    window.clearTimeout(raceStartTimer);
    raceStartTimer = null;
  }
  const channel = raceChannel;
  raceChannel = null;
  raceConnected = false;
  raceMode = 'solo';
  raceRoomCode = '';
  isRoomHost = false;
  roomPeerCount = 1;
  roomSlotAllowed = true;
  for (const id of remotePlayers.keys()) removeRivalRacer(id);
  remotePlayers.clear();
  raceHud.hidden = true;
  if (channel && supabaseClient) {
    try {
      const result = await supabaseClient.removeChannel(channel);
      if (result !== 'ok') console.warn('Neon Run could not cleanly close the Realtime room.', result);
    } catch (error) {
      console.warn('Neon Run could not cleanly close the Realtime room.', error);
    }
  }
}
async function connectRoom(code, host) {
  await disconnectRace();
  raceRoomCode = code;
  isRoomHost = host;
  roomSlotAllowed = true;
  playerName = cleanPilotName(pilotNameInput.value);
  pilotNameInput.value = playerName;
  raceMode = 'online';
  signalErrorShown = false;
  roomCodeInput.value = code;
  roomCodeValue.textContent = code;
  roomCodeLine.hidden = false;
  startRaceButton.hidden = !host;
  startRaceButton.disabled = true;
  setLobbyStatus('Connecting to the trailhead…');
  updateRaceHud();
  try {
    if (!supabaseClient) {
      supabaseClient = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
        realtime: { params: { eventsPerSecond: 14 } }
      });
    }
    const channel = supabaseClient.channel(`neon-run-${code}`, {
      config: { presence: { key: playerId }, broadcast: { self: false } }
    });
    raceChannel = channel;
    channel
      .on('presence', { event: 'sync' }, syncPresence)
      .on('broadcast', { event: 'race-position' }, ({ payload }) => handleRemotePosition(payload))
      .on('broadcast', { event: 'race-start' }, ({ payload }) => handleRaceStart(payload));
    channel.subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        channel.track({ playerId, name: playerName, joinedAt: Date.now(), host: isRoomHost })
          .then((result) => {
            if (raceChannel !== channel) return;
            if (result !== 'ok') throw new Error(`Presence tracking returned ${result}.`);
            raceConnected = true;
            roomCodeLine.hidden = false;
            setLobbyStatus('Room connected. Share the code and line up.', 'success');
            syncPresence();
          })
          .catch(reportSignalFailure);
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        reportSignalFailure(new Error(`Realtime subscription status: ${status}`));
      } else if (status === 'CLOSED' && raceChannel === channel) {
        reportSignalFailure(new Error('Realtime channel closed.'));
      }
    });
  } catch (error) {
    reportSignalFailure(error);
  }
}
async function copyRoomCode() {
  try {
    await navigator.clipboard.writeText(raceRoomCode);
    notify('ROOM CODE COPIED');
  } catch (error) {
    console.warn('Could not copy the Neon Run room code.', error);
    notify(`COPY BLOCKED · ${raceRoomCode}`);
  }
}
function sendRaceBroadcast(event, payload) {
  if (!raceChannel || !raceConnected) return;
  raceChannel.send({ type: 'broadcast', event, payload })
    .then((status) => {
      if (status !== 'ok') reportSignalFailure(new Error(`Realtime broadcast returned ${status}.`));
    })
    .catch(reportSignalFailure);
}
function broadcastRaceState(dt) {
  if (raceMode !== 'online' || !raceChannel || !raceConnected) return;
  if (state === 'over') {
    if (!finishBroadcastSent) {
      finishBroadcastSent = true;
      sendRaceBroadcast('race-position', {
        playerId, name: playerName, lane: lanesIndex.target, distance,
        jump: false, slide: false, finished: true
      });
    }
    return;
  }
  if (state !== 'playing') return;
  broadcastClock -= dt;
  if (broadcastClock > 0) return;
  broadcastClock = 0.12;
  sendRaceBroadcast('race-position', {
    playerId, name: playerName, lane: lanesIndex.target, distance,
    jump: jumpTime > 0, slide: slideTime > 0, finished: false
  });
}
function updateRivalRacers(dt) {
  const racing = raceMode === 'online' && raceConnected && state === 'playing';
  for (const [id, rival] of rivalRacers) {
    const data = remotePlayers.get(id);
    rival.visible = Boolean(racing && data);
    if (!racing || !data) continue;
    const sameLaneOffset = data.lane === lanesIndex.target ? (id < playerId ? -0.74 : 0.74) : 0;
    const targetX = lanes[data.lane] + sameLaneOffset;
    const distanceOffset = THREE.MathUtils.clamp((data.distance - distance) * 0.018, -1.5, 1.5);
    rival.position.x = THREE.MathUtils.damp(rival.position.x, targetX, 10, dt);
    rival.position.y = THREE.MathUtils.damp(rival.position.y, data.jump ? 0.5 : 0, 7, dt);
    rival.position.z = THREE.MathUtils.damp(rival.position.z, player.position.z + distanceOffset, 5, dt);
    rival.rotation.z = THREE.MathUtils.damp(rival.rotation.z, (data.lane - lanesIndex.target) * -0.08, 7, dt);
    rival.rotation.y = Math.sin(clock.elapsedTime * 1.5) * 0.025;
  }
}
function startOnlineRace() {
  if (!isRoomHost || !roomSlotAllowed || roomPeerCount !== 2 || !raceConnected) return;
  const startAt = Date.now() + 2200;
  sendRaceBroadcast('race-start', { startAt });
  handleRaceStart({ startAt });
}
function openLobby() {
  menuCard.hidden = true;
  lobbyCard.hidden = false;
  overlay.setAttribute('aria-labelledby', 'lobby-title');
  overlay.classList.remove('is-hidden');
  roomCodeLine.hidden = true;
  startRaceButton.hidden = true;
  setLobbyStatus('Online trail races use a short-lived Supabase Realtime room.');
  pilotNameInput.focus();
}
function showOverlay(mode) {
  overlay.classList.remove('is-hidden');
  menuCard.hidden = false;
  lobbyCard.hidden = true;
  overlay.setAttribute('aria-labelledby', 'title');
  const canLeaveOnline = raceMode === 'online' && (mode === 'paused' || mode === 'over');
  onlineAction.hidden = mode === 'menu' ? raceMode === 'online' : !canLeaveOnline;
  onlineAction.textContent = canLeaveOnline ? 'Leave race' : 'Race a friend';
  if (mode === 'menu') {
    eyebrow.textContent = 'Forest trail runner';
    title.innerHTML = 'Neon<br><span>Run</span>';
    copy.textContent = 'Steer the jeep through three lanes, clear trail hazards, collect signal fragments, and keep the run alive.';
    action.textContent = 'Start solo';
    finePrint.textContent = 'Three lives · One unending trail · Find your line';
  } else if (mode === 'paused') {
    eyebrow.textContent = 'Signal suspended';
    title.innerHTML = 'Run<br><span>Paused</span>';
    copy.textContent = 'Catch your breath. The trail will be here when you are ready.';
    action.textContent = 'Resume run';
    finePrint.textContent = 'Press ESC to resume';
  } else {
    eyebrow.textContent = 'Run complete';
    title.innerHTML = 'Signal<br><span>Lost</span>';
    copy.textContent = `You covered ${Math.floor(distance)} meters and recovered ${fragments} data ${fragments === 1 ? 'fragment' : 'fragments'}. Ready to beat your record?`;
    action.textContent = 'Run it back';
    finePrint.textContent = `Personal best · ${best} m`;
  }
  window.requestAnimationFrame(() => action.focus());
}
function hideOverlay() {
  overlay.classList.add('is-hidden');
  canvas.focus();
}
function resetRun() {
  for (const item of entities) removeEntity(item);
  entities.length = 0;
  lanesIndex.current = 1;
  lanesIndex.target = 1;
  player.position.x = 0;
  player.position.y = 0;
  player.rotation.set(0, 0, 0);
  player.visible = true;
  chassis.scale.y = 1;
  elapsed = 0;
  distance = 0;
  fragments = 0;
  lives = 3;
  speed = 20;
  spawnClock = 1.2;
  jumpTime = 0;
  slideTime = 0;
  invulnerable = 0;
  broadcastClock = 0;
  finishBroadcastSent = false;
  updateHud();
}
function startRun() {
  if (state === 'paused') {
    state = 'playing';
    clock.getDelta();
    hideOverlay();
    return;
  }
  resetRun();
  state = 'playing';
  hideOverlay();
}
function endRun() {
  state = 'over';
  if (Math.floor(distance) > best) {
    best = Math.floor(distance);
    bestLabel.textContent = String(best);
    try {
      localStorage.setItem('neon-run-best', String(best));
    } catch (error) {
      console.warn('Could not save the Neon Run score.', error);
    }
  }
  showOverlay('over');
  updateRaceHud();
}
function updateHud() {
  scoreLabel.textContent = String(Math.floor(distance));
  fragmentLabel.textContent = String(fragments);
  livesLabel.textContent = `${'♥ '.repeat(lives)}${'♡ '.repeat(3 - lives)}`.trim();
  livesLabel.setAttribute('aria-label', `${lives} ${lives === 1 ? 'life' : 'lives'} remaining`);
  speedLabel.textContent = String(Math.round(speed * 3.6));
}
function notify(message) {
  toast.textContent = message;
  toast.classList.add('show');
  window.clearTimeout(toastTimeout);
  toastTimeout = window.setTimeout(() => toast.classList.remove('show'), 750);
}
function removeEntity(item) {
  scene.remove(item);
  item.traverse((child) => {
    if (child.geometry && child.geometry !== collectibleGeometry && child.geometry !== coinCoreGeometry) child.geometry.dispose();
  });
}
function moveLane(direction) {
  if (state !== 'playing') return;
  lanesIndex.target = THREE.MathUtils.clamp(lanesIndex.target + direction, 0, 2);
}
function jump() {
  if (state === 'playing' && jumpTime <= 0 && slideTime <= 0) jumpTime = 0.82;
}
function slide() {
  if (state === 'playing' && slideTime <= 0 && jumpTime <= 0) slideTime = 0.72;
}
function togglePause() {
  if (state === 'playing') {
    state = 'paused';
    showOverlay('paused');
  } else if (state === 'paused') {
    startRun();
  }
}
action.addEventListener('click', startRun);
onlineAction.addEventListener('click', () => {
  if (raceMode !== 'online') {
    openLobby();
    return;
  }
  void disconnectRace().then(() => {
    state = 'menu';
    showOverlay('menu');
  });
});
document.querySelector('#create-room').addEventListener('click', () => {
  const code = makeRoomCode();
  roomCodeInput.value = code;
  void connectRoom(code, true);
});
document.querySelector('#join-room').addEventListener('click', () => {
  const code = normalizeRoomCode(roomCodeInput.value);
  roomCodeInput.value = code;
  if (code.length !== 6) {
    setLobbyStatus('Enter a valid six-character room code.', 'error');
    roomCodeInput.focus();
    return;
  }
  void connectRoom(code, false);
});
document.querySelector('#copy-room').addEventListener('click', copyRoomCode);
document.querySelector('#copy-room-hud').addEventListener('click', copyRoomCode);
document.querySelector('#start-race').addEventListener('click', startOnlineRace);
document.querySelector('#leave-room').addEventListener('click', async () => {
  await disconnectRace();
  notify('LEFT RACE · SOLO MODE');
});
document.querySelector('#back-to-menu').addEventListener('click', async () => {
  await disconnectRace();
  showOverlay('menu');
});
overlay.addEventListener('keydown', (event) => {
  if (event.key !== 'Tab') return;
  const focusable = [...overlay.querySelectorAll('button:not([disabled]), input:not([disabled])')]
    .filter((element) => element.getClientRects().length);
  if (!focusable.length) {
    event.preventDefault();
    overlay.focus();
  } else if (event.shiftKey && document.activeElement === focusable[0]) {
    event.preventDefault();
    focusable[focusable.length - 1].focus();
  } else if (!event.shiftKey && document.activeElement === focusable[focusable.length - 1]) {
    event.preventDefault();
    focusable[0].focus();
  }
});
window.addEventListener('keydown', (event) => {
  const key = event.key.toLowerCase();
  if (['arrowleft', 'arrowright', 'arrowup', 'arrowdown', ' '].includes(key)) event.preventDefault();
  if (key === 'arrowleft' || key === 'a') moveLane(-1);
  else if (key === 'arrowright' || key === 'd') moveLane(1);
  else if (key === 'arrowup' || key === 'w' || key === ' ') jump();
  else if (key === 'arrowdown' || key === 's') slide();
  else if (key === 'enter' && !lobbyCard.hidden) {
    event.preventDefault();
    if (document.activeElement === roomCodeInput) document.querySelector('#join-room').click();
  }
  else if (key === 'escape' && !lobbyCard.hidden) document.querySelector('#back-to-menu').click();
  else if (key === 'escape' && state !== 'menu' && state !== 'over') togglePause();
  else if (key === 'enter' && (state === 'menu' || state === 'over')) startRun();
});
document.querySelectorAll('[data-action]').forEach((button) => {
  button.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    const command = button.dataset.action;
    if (command === 'left') moveLane(-1);
    else if (command === 'right') moveLane(1);
    else if (command === 'jump') jump();
    else slide();
  });
});

function spawnWave() {
  const lane = Math.floor(Math.random() * 3);
  const roll = Math.random();
  if (roll < 0.25) {
    addEntity('fragment', lane, -94);
  } else {
    addEntity(roll < 0.51 ? 'gate' : roll < 0.76 ? 'beam' : 'crate', lane, -94);
    if (Math.random() < 0.3) addEntity('fragment', (lane + (Math.random() < 0.5 ? 1 : 2)) % 3, -105);
  }
}
function handleEntity(item) {
  if (item.userData.hit || Math.abs(item.position.z - player.position.z) > 1.05) return;
  if (item.userData.lane !== lanesIndex.target && Math.abs(player.position.x - item.position.x) > 1.25) return;
  if (item.userData.kind === 'fragment') {
    item.userData.hit = true;
    fragments += 1;
    distance += 30;
    scene.remove(item);
    notify('+ 30 M  /  DATA FRAGMENT');
    return;
  }
  const kind = item.userData.kind;
  const cleared = kind === 'gate' ? slideTime > 0.08 : kind === 'beam' ? jumpTime > 0.12 : false;
  if (cleared) {
    item.userData.hit = true;
    if (kind !== 'crate') notify(kind === 'gate' ? 'CLEAN SLIDE' : 'NICE AIR');
    return;
  }
  if (invulnerable > 0) {
    item.userData.hit = true;
    return;
  }
  item.userData.hit = true;
  invulnerable = 1.05;
  lives -= 1;
  player.rotation.z = 0.16;
  notify(`${kind === 'gate' ? 'LOW CLEARANCE' : kind === 'beam' ? 'ENERGY SURGE' : 'COLLISION'}  /  -1 LIFE`);
  if (lives <= 0) endRun();
}

function update(dt) {
  const moving = state === 'playing';
  const worldSpeed = moving ? speed : 0;
  if (moving) {
    elapsed += dt;
    speed = 20 + Math.min(20, elapsed * 0.22);
    distance += speed * dt;
    spawnClock -= dt;
    if (spawnClock <= 0) {
      spawnWave();
      spawnClock = Math.max(0.58, 1.18 - elapsed * 0.004) + Math.random() * 0.3;
    }
    if (jumpTime > 0) jumpTime = Math.max(0, jumpTime - dt);
    if (slideTime > 0) slideTime = Math.max(0, slideTime - dt);
    if (invulnerable > 0) invulnerable = Math.max(0, invulnerable - dt);
    lanesIndex.current = THREE.MathUtils.damp(lanesIndex.current, lanesIndex.target, 13, dt);
    player.position.x = lanes[1] + (lanesIndex.current - 1) * (lanes[2] - lanes[1]);
    const jumpProgress = jumpTime > 0 ? 1 - jumpTime / 0.82 : 0;
    player.position.y = jumpTime > 0 ? Math.sin(jumpProgress * Math.PI) * 2.15 : 0;
    chassis.scale.y = THREE.MathUtils.damp(chassis.scale.y, slideTime > 0 ? 0.48 : 1, 18, dt);
    player.rotation.z = THREE.MathUtils.damp(player.rotation.z, (lanesIndex.target - lanesIndex.current) * 0.12, 8, dt);
    if (invulnerable > 0) player.visible = Math.floor(invulnerable * 14) % 2 === 0;
    else player.visible = true;
    if (player.rotation.z !== 0 && Math.abs(player.rotation.z) < 0.035) player.rotation.z = 0;
    for (const mark of laneMarks) {
      mark.position.z += worldSpeed * dt;
      if (mark.position.z > 7) mark.position.z -= 117;
    }
    for (const wheel of jeepWheels) wheel.rotation.x -= worldSpeed * dt * 1.4;
    updateForest(worldSpeed * dt * 0.74);
    streetProps.position.z += worldSpeed * dt;
    if (streetProps.position.z > 10) streetProps.position.z -= 120;
    for (const beamGroup of volumetricBeams) {
      beamGroup.position.z += worldSpeed * dt * 0.74;
      if (beamGroup.position.z > 12) beamGroup.position.z -= 120;
    }
    for (const item of entities) {
      item.position.z += worldSpeed * dt;
      item.rotation.y += dt * (item.userData.kind === 'fragment' ? 2.8 : 0.45);
      item.position.y = item.userData.kind === 'fragment' ? 1.3 + Math.sin(elapsed * 3 + item.userData.phase) * 0.15 : 0;
      handleEntity(item);
    }
    for (let i = entities.length - 1; i >= 0; i--) {
      if (entities[i].position.z > 13 || entities[i].userData.hit) {
        removeEntity(entities[i]);
        entities.splice(i, 1);
      }
    }
    updateHud();
  } else {
    const idleTime = clock.elapsedTime;
    player.visible = true;
    player.position.y = Math.sin(idleTime * 1.6) * 0.06;
    player.rotation.y = Math.sin(idleTime * 0.55) * 0.035;
  }
  updateRivalRacers(dt);
  broadcastRaceState(dt);
  if (raceMode === 'online') updateRaceHud();
  const atmosphereTime = clock.elapsedTime;
  lanternGlow.intensity = 2.5 + Math.sin(atmosphereTime * 0.3) * 0.28;
  canopyGlow.intensity = 2.2 + Math.cos(atmosphereTime * 0.22) * 0.22;
  for (const beamGroup of volumetricBeams) {
    for (const beam of beamGroup.children) beam.material.uniforms.beamTime.value = atmosphereTime;
  }
  bloomPass.strength = bloomBaseStrength + Math.sin(atmosphereTime * 0.7) * 0.025;
  afterimagePass.uniforms.damp.value = moving ? THREE.MathUtils.mapLinear(speed, 20, 40, 0.74, 0.91) : 0.82;
  const dustPositionAttribute = dustGeometry.getAttribute('position');
  for (let i = 0; i < dustCount; i++) {
    let z = dustPositionAttribute.getZ(i);
    z += (moving ? speed : 1.2) * dt;
    if (z > 10) z = -118 - Math.random() * 10;
    const y = 0.35 + ((dustPositions[i * 3 + 1] - 0.35 + dt * (0.08 + (i % 7) * 0.012)) % 5.8);
    dustPositionAttribute.setXYZ(
      i,
      dustPositions[i * 3] + Math.sin(atmosphereTime * 0.38 + dustSeeds[i]) * 0.035,
      y,
      z,
    );
  }
  dustPositionAttribute.needsUpdate = true;
  dustParticles.rotation.y = Math.sin(atmosphereTime * 0.08) * 0.015;
}

function animate() {
  const dt = Math.min(clock.getDelta(), 0.04);
  update(dt);
  composer.render();
  requestAnimationFrame(animate);
}
animate();
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  const pixelRatio = Math.min(window.devicePixelRatio || 1, 1.55);
  renderer.setPixelRatio(pixelRatio);
  renderer.setSize(window.innerWidth, window.innerHeight);
  composer.setPixelRatio(pixelRatio);
  composer.setSize(window.innerWidth, window.innerHeight);
  bloomPass.strength = window.innerWidth < 680 ? 0.24 : 0.32;
});
updateHud();
