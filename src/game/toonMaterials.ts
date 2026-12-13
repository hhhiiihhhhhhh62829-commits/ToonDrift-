import * as THREE from 'three';

let cachedToonGradient: THREE.DataTexture | null = null;
let cachedSoftToonGradient: THREE.DataTexture | null = null;

export function getToonGradientMap(): THREE.DataTexture {
  if (cachedToonGradient) return cachedToonGradient;
  // Crisp 4-step FR Legends anime cel-shading gradient
  const data = new Uint8Array([72, 138, 210, 255]);
  const tex = new THREE.DataTexture(data, 4, 1, THREE.RedFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  cachedToonGradient = tex;
  return tex;
}

export function getSoftToonGradientMap(): THREE.DataTexture {
  if (cachedSoftToonGradient) return cachedSoftToonGradient;
  const data = new Uint8Array([92, 165, 228, 255]);
  const tex = new THREE.DataTexture(data, 4, 1, THREE.RedFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  cachedSoftToonGradient = tex;
  return tex;
}

let cachedMatteToonGradient: THREE.DataTexture | null = null;

export function getMatteToonGradientMap(): THREE.DataTexture {
  if (cachedMatteToonGradient) return cachedMatteToonGradient;
  // Flatter, low-contrast 4-step ramp so matte paint lacks crisp lacquer highlights
  const data = new Uint8Array([102, 138, 174, 198]);
  const tex = new THREE.DataTexture(data, 4, 1, THREE.RedFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  cachedMatteToonGradient = tex;
  return tex;
}

/**
 * Creates a smooth-normal attribute (or vertex-averaged normal) so inverted-hull
 * outlines extrude seamlessly across hard-edged extruded/beveled panels without cracks.
 */
export function prepareSmoothOutlineGeometry(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const posAttr = geometry.attributes.position;
  const normAttr = geometry.attributes.normal;
  if (!posAttr || !normAttr) return geometry;

  const accum = new Map<string, THREE.Vector3>();
  const v = new THREE.Vector3();
  const n = new THREE.Vector3();

  for (let i = 0; i < posAttr.count; i++) {
    v.fromBufferAttribute(posAttr, i);
    n.fromBufferAttribute(normAttr, i);
    const key = `${Math.round(v.x * 1000)}_${Math.round(v.y * 1000)}_${Math.round(v.z * 1000)}`;
    const existing = accum.get(key);
    if (existing) {
      existing.add(n);
    } else {
      accum.set(key, n.clone());
    }
  }

  const smoothNormals = new Float32Array(posAttr.count * 3);
  for (let i = 0; i < posAttr.count; i++) {
    v.fromBufferAttribute(posAttr, i);
    const key = `${Math.round(v.x * 1000)}_${Math.round(v.y * 1000)}_${Math.round(v.z * 1000)}`;
    const avg = accum.get(key)!.clone().normalize();
    smoothNormals[i * 3] = avg.x;
    smoothNormals[i * 3 + 1] = avg.y;
    smoothNormals[i * 3 + 2] = avg.z;
  }

  geometry.setAttribute('aSmoothNormal', new THREE.BufferAttribute(smoothNormals, 3));
  return geometry;
}

export function createInkOutlineMaterial(
  outlineThickness = 0.025,
  inkColor = 0x101218,
  fogColor = 0xcfe7fa,
  fogDensity = 0.0022
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uThickness: { value: outlineThickness },
      uInkColor: { value: new THREE.Color(inkColor) },
      uFogColor: { value: new THREE.Color(fogColor) },
      uFogDensity: { value: fogDensity },
    },
    vertexShader: `
      attribute vec3 aSmoothNormal;
      uniform float uThickness;
      varying float vFogDepth;

      void main() {
        vec3 n = length(aSmoothNormal) > 0.001 ? normalize(aSmoothNormal) : normalize(normal);
        vec3 displaced = position + n * uThickness;
        vec4 mvPosition;
        #ifdef USE_INSTANCING
          mvPosition = modelViewMatrix * instanceMatrix * vec4(displaced, 1.0);
        #else
          mvPosition = modelViewMatrix * vec4(displaced, 1.0);
        #endif
        vFogDepth = -mvPosition.z;
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: `
      uniform vec3 uInkColor;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      varying float vFogDepth;

      void main() {
        float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * vFogDepth * vFogDepth);
        vec3 finalCol = mix(uInkColor, uFogColor, clamp(fogFactor, 0.0, 1.0));
        gl_FragColor = vec4(finalCol, 1.0);
      }
    `,
    side: THREE.BackSide,
    depthWrite: true,
    depthTest: true,
  });
}

export function createOutlinedMesh(
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  outlineThickness = 0.024,
  options?: {
    castShadow?: boolean;
    receiveShadow?: boolean;
    creaseLines?: boolean;
    creaseThreshold?: number;
    outlineMat?: THREE.Material;
  }
): THREE.Group {
  prepareSmoothOutlineGeometry(geometry);

  const group = new THREE.Group();
  const mainMesh = new THREE.Mesh(geometry, material);
  mainMesh.castShadow = options?.castShadow ?? true;
  mainMesh.receiveShadow = options?.receiveShadow ?? true;
  group.add(mainMesh);

  if (outlineThickness > 0) {
    const outMat = options?.outlineMat ?? createInkOutlineMaterial(outlineThickness);
    const outlineMesh = new THREE.Mesh(geometry, outMat);
    outlineMesh.castShadow = false;
    outlineMesh.receiveShadow = false;
    group.add(outlineMesh);
  }

  if (options?.creaseLines) {
    const edges = new THREE.EdgesGeometry(geometry, options.creaseThreshold ?? 26);
    const lines = new THREE.LineSegments(
      edges,
      new THREE.LineBasicMaterial({ color: 0x11131a, transparent: true, opacity: 0.72 })
    );
    group.add(lines);
  }

  return group;
}

export function createAsphaltTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  // Base stylized cel-shaded dark charcoal asphalt
  ctx.fillStyle = '#323741';
  ctx.fillRect(0, 0, 512, 512);

  // Subtle racing-line rubber groove darkening
  const gradLeft = ctx.createLinearGradient(85, 0, 195, 0);
  gradLeft.addColorStop(0, 'rgba(20, 22, 28, 0)');
  gradLeft.addColorStop(0.5, 'rgba(20, 22, 28, 0.25)');
  gradLeft.addColorStop(1, 'rgba(20, 22, 28, 0)');
  ctx.fillStyle = gradLeft;
  ctx.fillRect(85, 0, 110, 512);

  const gradRight = ctx.createLinearGradient(317, 0, 427, 0);
  gradRight.addColorStop(0, 'rgba(20, 22, 28, 0)');
  gradRight.addColorStop(0.5, 'rgba(20, 22, 28, 0.25)');
  gradRight.addColorStop(1, 'rgba(20, 22, 28, 0)');
  ctx.fillStyle = gradRight;
  ctx.fillRect(317, 0, 110, 512);

  // Subtle cel-shaded gravel speckles
  for (let i = 0; i < 1400; i++) {
    const x = (Math.sin(i * 12.9898) * 43758.5453) % 1;
    const y = (Math.sin(i * 78.233) * 19341.123) % 1;
    const px = Math.abs(x) * 512;
    const py = Math.abs(y) * 512;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.045)' : 'rgba(12,14,18,0.12)';
    ctx.fillRect(px, py, 2, 2);
  }

  // Crisp outer white track lines with dark ink edges
  ctx.fillStyle = '#151820';
  ctx.fillRect(16, 0, 18, 512);
  ctx.fillRect(478, 0, 18, 512);

  ctx.fillStyle = '#f3f5f8';
  ctx.fillRect(20, 0, 10, 512);
  ctx.fillRect(482, 0, 10, 512);

  // Dashed center line (touge yellow-amber)
  ctx.fillStyle = '#151820';
  for (let y = 16; y < 512; y += 128) {
    ctx.fillRect(250, y - 2, 12, 68);
  }
  ctx.fillStyle = '#f5b727';
  for (let y = 16; y < 512; y += 128) {
    ctx.fillRect(252, y, 8, 64);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 140);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

/** Linear roughness map for realistic asphalt wet/gloss tire grooves and subtle damp patches */
export function createAsphaltWetRoughnessTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  // Base semi-matte asphalt (roughness ~ 0.68 -> grayscale 173)
  ctx.fillStyle = 'rgb(174, 174, 174)';
  ctx.fillRect(0, 0, 256, 256);

  // Darker (smoother/glossier) tire-polished racing grooves for crisp specular reflections
  const gLeft = ctx.createLinearGradient(38, 0, 102, 0);
  gLeft.addColorStop(0, 'rgba(72, 72, 72, 0)');
  gLeft.addColorStop(0.5, 'rgba(64, 64, 64, 0.85)');
  gLeft.addColorStop(1, 'rgba(72, 72, 72, 0)');
  ctx.fillStyle = gLeft;
  ctx.fillRect(38, 0, 64, 256);

  const gRight = ctx.createLinearGradient(154, 0, 218, 0);
  gRight.addColorStop(0, 'rgba(72, 72, 72, 0)');
  gRight.addColorStop(0.5, 'rgba(64, 64, 64, 0.85)');
  gRight.addColorStop(1, 'rgba(72, 72, 72, 0)');
  ctx.fillStyle = gRight;
  ctx.fillRect(154, 0, 64, 256);

  // Subtle organic damp patches across the asphalt
  for (let i = 0; i < 18; i++) {
    const px = Math.abs((Math.sin(i * 31.7) * 43758.54) % 1) * 256;
    const py = Math.abs((Math.sin(i * 67.3) * 19341.22) % 1) * 256;
    const r = 18 + (i % 4) * 10;
    const patch = ctx.createRadialGradient(px, py, 2, px, py, r);
    patch.addColorStop(0, 'rgba(52, 52, 52, 0.72)');
    patch.addColorStop(1, 'rgba(52, 52, 52, 0)');
    ctx.fillStyle = patch;
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 140);
  tex.colorSpace = THREE.NoColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

export function createCurbTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#e63946';
  ctx.fillRect(0, 0, 128, 128);
  ctx.fillStyle = '#f4f6f9';
  ctx.fillRect(0, 128, 128, 128);

  // Crisp comic ink seam lines
  ctx.fillStyle = '#11131a';
  ctx.fillRect(0, 0, 128, 6);
  ctx.fillRect(0, 125, 128, 6);
  ctx.fillRect(0, 0, 7, 256);
  ctx.fillRect(121, 0, 7, 256);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

export function createIntercoolerTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#aeb7c4';
  ctx.fillRect(0, 0, 256, 128);

  // Horizontal cooling fin rows
  for (let y = 4; y < 128; y += 8) {
    ctx.fillStyle = '#2c3340';
    ctx.fillRect(0, y, 256, 3);
    ctx.fillStyle = '#dde3ec';
    ctx.fillRect(0, y + 3, 256, 2);
  }

  // Vertical core dividers
  ctx.fillStyle = '#222731';
  for (let x = 0; x < 256; x += 32) {
    ctx.fillRect(x, 0, 2, 128);
  }

  // Stenciled FR-style intercooler logo
  ctx.font = 'bold 34px "Barlow Condensed", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(20, 24, 32, 0.72)';
  ctx.fillText('TOUGE', 128, 66);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

export function createBannerTexture(
  title: string,
  subtitle: string,
  accentHex: string,
  maxAnisotropy: number
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#14171f';
  ctx.fillRect(0, 0, 512, 128);

  // Accent stripe
  ctx.fillStyle = accentHex;
  ctx.fillRect(0, 0, 28, 128);
  ctx.fillRect(484, 0, 28, 128);

  // Checkered border strip
  for (let x = 32; x < 480; x += 24) {
    ctx.fillStyle = (Math.floor(x / 24) % 2 === 0) ? '#f8f9fa' : '#14171f';
    ctx.fillRect(x, 8, 24, 12);
    ctx.fillRect(x, 108, 24, 12);
  }

  ctx.fillStyle = '#ffffff';
  ctx.font = 'italic 800 50px "Barlow Condensed", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(title, 256, 56);

  ctx.fillStyle = accentHex;
  ctx.font = '700 22px "Barlow Condensed", sans-serif';
  ctx.fillText(subtitle, 256, 94);

  // Crisp outline border
  ctx.strokeStyle = '#090b10';
  ctx.lineWidth = 6;
  ctx.strokeRect(3, 3, 506, 122);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

export function createStartFinishLineTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;

  const sq = 32;
  for (let y = 0; y < 128; y += sq) {
    for (let x = 0; x < 512; x += sq) {
      const even = ((x / sq) + (y / sq)) % 2 === 0;
      ctx.fillStyle = even ? '#f8fafc' : '#14171f';
      ctx.fillRect(x, y, sq, sq);
    }
  }
  ctx.strokeStyle = '#11131a';
  ctx.lineWidth = 6;
  ctx.strokeRect(0, 0, 512, 128);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

export function createTireWallTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#252932';
  ctx.fillRect(0, 0, 256, 128);
  ctx.fillStyle = '#151820';
  for (let x = 0; x < 256; x += 24) {
    ctx.fillRect(x, 0, 8, 128);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}
