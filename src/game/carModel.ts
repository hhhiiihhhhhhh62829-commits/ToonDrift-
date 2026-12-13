import * as THREE from 'three';
import {
  createInkOutlineMaterial,
  createIntercoolerTexture,
  createOutlinedMesh,
  getMatteToonGradientMap,
  getToonGradientMap,
  prepareSmoothOutlineGeometry,
} from './toonMaterials';
import {
  CarChassisStyle,
  GarageConfig,
  PaintFinish,
  PaintPreset,
  RimStyle,
  ShadingMode,
  WindowTint,
  WingStyle,
} from './types';

export const DEFAULT_GARAGE_CONFIG: GarageConfig = {
  paintId: 'pearl-white',
  paintFinish: 'gloss',
  chassisStyle: 's15',
  rimStyle: 'te37',
  camberDeg: 5,
  wingStyle: 'gt',
  windowTint: 'clear',
};

export const PAINT_PRESETS: PaintPreset[] = [
  {
    id: 'pearl-white',
    name: 'Championship White',
    bodyHex: '#f2f4f8',
    twoToneLowerHex: '#181b22',
    wheelHex: '#d4a34a',
    caliperHex: '#e63946',
    cageHex: '#2563eb',
  },
  {
    id: 'bayside-blue',
    name: 'Bayside Blue',
    bodyHex: '#1d6ce0',
    twoToneLowerHex: '#161b26',
    wheelHex: '#f1f5f9',
    caliperHex: '#f59e0b',
    cageHex: '#facc15',
  },
  {
    id: 'sakura-pink',
    name: 'Tokyo Sakura',
    bodyHex: '#f472b6',
    twoToneLowerHex: '#1e1b26',
    wheelHex: '#e2e8f0',
    caliperHex: '#06b6d4',
    cageHex: '#ffffff',
  },
  {
    id: 'sunburst-yellow',
    name: 'Keiichi Yellow',
    bodyHex: '#facc15',
    twoToneLowerHex: '#171920',
    wheelHex: '#94a3b8',
    caliperHex: '#dc2626',
    cageHex: '#2563eb',
  },
  {
    id: 'midnight-crimson',
    name: 'Advan Crimson',
    bodyHex: '#dc2626',
    twoToneLowerHex: '#14161c',
    wheelHex: '#d97706',
    caliperHex: '#facc15',
    cageHex: '#f8fafc',
  },
  {
    id: 'emerald-mint',
    name: 'Ebisu Mint',
    bodyHex: '#34d399',
    twoToneLowerHex: '#151922',
    wheelHex: '#f8fafc',
    caliperHex: '#ef4444',
    cageHex: '#f43f5e',
  },
];

export interface DriftCarRig {
  root: THREE.Group;
  bodyTiltGroup: THREE.Group;
  frontLeftSteer: THREE.Group;
  frontRightSteer: THREE.Group;
  wheelSpinGroups: THREE.Group[];
  rearLeftWheelPos: THREE.Vector3;
  rearRightWheelPos: THREE.Vector3;
  setSteerAngle: (angleRad: number) => void;
  spinWheels: (frontDelta: number, rearDelta: number) => void;
  setSuspensionTilt: (pitchRad: number, rollRad: number) => void;
  setBraking: (braking: boolean) => void;
  applyDamage: (frontDmg: number, rearDmg: number, elapsed: number, speedMs: number) => void;
  triggerBackfire: () => void;
  updateBackfire: (dt: number) => void;
  applyPaint: (preset: PaintPreset, finish?: PaintFinish) => void;
  setChassisStyle: (style: CarChassisStyle) => void;
  setRimStyle: (style: RimStyle) => void;
  setCamber: (camberDeg: number) => void;
  setWingStyle: (style: WingStyle) => void;
  setWindowTint: (tint: WindowTint) => void;
  setShadingMode: (mode: ShadingMode) => void;
  applyGarageConfig: (config: GarageConfig) => void;
  dispose: () => void;
}

export function getPaintPresetById(id: string): PaintPreset {
  return PAINT_PRESETS.find((p) => p.id === id) ?? PAINT_PRESETS[0];
}

export function createDriftCar(
  maxAnisotropy: number,
  initialPaint: PaintPreset = PAINT_PRESETS[0],
  initialStyle: CarChassisStyle = 's15'
): DriftCarRig {
  const glossGradientMap = getToonGradientMap();
  const matteGradientMap = getMatteToonGradientMap();
  const gradientMap = glossGradientMap;
  const root = new THREE.Group();
  const bodyTiltGroup = new THREE.Group();
  root.add(bodyTiltGroup);

  const carOutlineMat = createInkOutlineMaterial(0.022, 0x0e1016);
  const wheelOutlineMat = createInkOutlineMaterial(0.018, 0x0e1016);
  const detailOutlineMat = createInkOutlineMaterial(0.014, 0x0e1016);

  // Dynamic materials
  const bodyPaintMat = new THREE.MeshToonMaterial({
    color: new THREE.Color(initialPaint.bodyHex),
    gradientMap,
  });
  const lowerTrimPaintMat = new THREE.MeshToonMaterial({
    color: new THREE.Color(initialPaint.twoToneLowerHex ?? '#181b22'),
    gradientMap,
  });
  const carbonMat = new THREE.MeshToonMaterial({
    color: 0x1e222b,
    gradientMap,
  });
  const darkMetalMat = new THREE.MeshToonMaterial({
    color: 0x262b36,
    gradientMap,
  });
  const chromeMat = new THREE.MeshToonMaterial({
    color: 0xe2e8f0,
    gradientMap,
  });
  const wheelDishMat = new THREE.MeshToonMaterial({
    color: new THREE.Color(initialPaint.wheelHex),
    gradientMap,
  });
  const caliperMat = new THREE.MeshToonMaterial({
    color: new THREE.Color(initialPaint.caliperHex),
    gradientMap,
  });
  const cageMat = new THREE.MeshToonMaterial({
    color: new THREE.Color(initialPaint.cageHex),
    gradientMap,
  });
  const tireMat = new THREE.MeshToonMaterial({
    color: 0x1c1f26,
    gradientMap,
  });
  const interiorDarkMat = new THREE.MeshToonMaterial({
    color: 0x20242d,
    gradientMap,
  });
  const seatMat = new THREE.MeshToonMaterial({
    color: 0xb91c1c,
    gradientMap,
  });

  // Clear tinted anime/PBR glass so the roll cage & seats are visible inside
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x9bd0f5,
    transparent: true,
    opacity: 0.34,
    roughness: 0.08,
    metalness: 0.05,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    ior: 1.52,
    reflectivity: 0.85,
    envMapIntensity: 0.65,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const headlightLensMat = new THREE.MeshToonMaterial({
    color: 0xf8fafc,
    emissive: 0xfff3c4,
    emissiveIntensity: 0.65,
    gradientMap,
  });
  const taillightGlowMat = new THREE.MeshToonMaterial({
    color: 0xff2a3c,
    emissive: 0xff1128,
    emissiveIntensity: 1.0,
    gradientMap,
  });
  const brakeGlowMat = new THREE.MeshToonMaterial({
    color: 0xff3b4d,
    emissive: 0xff0d22,
    emissiveIntensity: 0.45,
    gradientMap,
  });
  const reverseLightMat = new THREE.MeshToonMaterial({
    color: 0xf1f5f9,
    emissive: 0xe2e8f0,
    emissiveIntensity: 0.35,
    gradientMap,
  });

  const fmicTex = createIntercoolerTexture(maxAnisotropy);
  const fmicMat = new THREE.MeshToonMaterial({
    map: fmicTex,
    gradientMap,
  });

  // Physically-Based Materials for "Ultra Realistic Shading" mode
  const bodyPaintPhysMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(initialPaint.bodyHex),
    metalness: 0.48,
    roughness: 0.14,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    ior: 1.5,
    reflectivity: 0.95,
    envMapIntensity: 1.75,
  });
  const lowerTrimPhysMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(initialPaint.twoToneLowerHex ?? '#181b22'),
    metalness: 0.35,
    roughness: 0.22,
    clearcoat: 0.85,
    clearcoatRoughness: 0.08,
    envMapIntensity: 1.35,
  });
  const carbonPhysMat = new THREE.MeshPhysicalMaterial({
    color: 0x1a1e26,
    metalness: 0.22,
    roughness: 0.26,
    clearcoat: 0.92,
    clearcoatRoughness: 0.12,
    envMapIntensity: 1.25,
  });
  const darkMetalPhysMat = new THREE.MeshStandardMaterial({
    color: 0x232833,
    metalness: 0.72,
    roughness: 0.36,
    envMapIntensity: 1.3,
  });
  const chromePhysMat = new THREE.MeshPhysicalMaterial({
    color: 0xeaf0f6,
    metalness: 0.96,
    roughness: 0.07,
    clearcoat: 0.9,
    clearcoatRoughness: 0.04,
    envMapIntensity: 1.95,
  });
  const wheelDishPhysMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(initialPaint.wheelHex),
    metalness: 0.88,
    roughness: 0.16,
    clearcoat: 0.92,
    clearcoatRoughness: 0.06,
    envMapIntensity: 1.7,
  });
  const caliperPhysMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(initialPaint.caliperHex),
    metalness: 0.62,
    roughness: 0.2,
    clearcoat: 0.95,
    clearcoatRoughness: 0.06,
    envMapIntensity: 1.4,
  });
  const cagePhysMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(initialPaint.cageHex),
    metalness: 0.55,
    roughness: 0.22,
    clearcoat: 0.8,
    envMapIntensity: 1.2,
  });
  const tirePhysMat = new THREE.MeshStandardMaterial({
    color: 0x171a20,
    metalness: 0.05,
    roughness: 0.84,
    envMapIntensity: 0.75,
  });
  const interiorDarkPhysMat = new THREE.MeshStandardMaterial({
    color: 0x1a1e26,
    metalness: 0.08,
    roughness: 0.78,
  });
  const seatPhysMat = new THREE.MeshStandardMaterial({
    color: 0xa61b1b,
    metalness: 0.04,
    roughness: 0.86,
  });
  const headlightLensPhysMat = new THREE.MeshPhysicalMaterial({
    color: 0xf8fafc,
    emissive: 0xfff3c4,
    emissiveIntensity: 0.85,
    roughness: 0.08,
    metalness: 0.1,
    clearcoat: 1.0,
    envMapIntensity: 1.8,
  });
  const taillightGlowPhysMat = new THREE.MeshStandardMaterial({
    color: 0xff2a3c,
    emissive: 0xff1128,
    emissiveIntensity: 1.35,
    roughness: 0.15,
    metalness: 0.1,
  });
  const brakeGlowPhysMat = new THREE.MeshStandardMaterial({
    color: 0xff3b4d,
    emissive: 0xff0d22,
    emissiveIntensity: 0.5,
    roughness: 0.15,
    metalness: 0.1,
  });
  const reverseLightPhysMat = new THREE.MeshStandardMaterial({
    color: 0xf1f5f9,
    emissive: 0xe2e8f0,
    emissiveIntensity: 0.45,
    roughness: 0.15,
    metalness: 0.1,
  });
  const fmicPhysMat = new THREE.MeshStandardMaterial({
    map: fmicTex,
    metalness: 0.82,
    roughness: 0.28,
    envMapIntensity: 1.4,
  });

  const celToRealisticMap = new Map<THREE.Material, THREE.Material>([
    [bodyPaintMat, bodyPaintPhysMat],
    [lowerTrimPaintMat, lowerTrimPhysMat],
    [carbonMat, carbonPhysMat],
    [darkMetalMat, darkMetalPhysMat],
    [chromeMat, chromePhysMat],
    [wheelDishMat, wheelDishPhysMat],
    [caliperMat, caliperPhysMat],
    [cageMat, cagePhysMat],
    [tireMat, tirePhysMat],
    [interiorDarkMat, interiorDarkPhysMat],
    [seatMat, seatPhysMat],
    [headlightLensMat, headlightLensPhysMat],
    [taillightGlowMat, taillightGlowPhysMat],
    [brakeGlowMat, brakeGlowPhysMat],
    [reverseLightMat, reverseLightPhysMat],
    [fmicMat, fmicPhysMat],
  ]);

  let currentShadingMode: ShadingMode = 'cel';
  let currentPaintFinish: PaintFinish = 'gloss';
  const outlineObjects: THREE.Object3D[] = [];
  const matSwapBindings: Array<{
    mesh: THREE.Mesh;
    cel: THREE.Material;
    realistic: THREE.Material;
  }> = [];
  const headlightOutlines: THREE.Object3D[] = [];
  const headlightSwapBindings: Array<{
    mesh: THREE.Mesh;
    cel: THREE.Material;
    realistic: THREE.Material;
  }> = [];

  const registerMesh = (mesh: THREE.Mesh, celMat: THREE.Material, isHeadlight = false) => {
    const realisticMat = celToRealisticMap.get(celMat);
    if (!realisticMat) return;
    const targetList = isHeadlight ? headlightSwapBindings : matSwapBindings;
    targetList.push({ mesh, cel: celMat, realistic: realisticMat });
    if (currentShadingMode === 'realistic') {
      mesh.material = realisticMat;
    }
  };

  const registerOutlinedGroup = (g: THREE.Group, celMat: THREE.Material, isHeadlight = false) => {
    const outList = isHeadlight ? headlightOutlines : outlineObjects;
    for (const child of g.children) {
      if ((child as THREE.LineSegments).isLineSegments) {
        child.visible = currentShadingMode === 'cel';
        outList.push(child);
      } else if ((child as THREE.Mesh).isMesh) {
        const m = child as THREE.Mesh;
        if (
          m.material === carOutlineMat ||
          m.material === wheelOutlineMat ||
          m.material === detailOutlineMat
        ) {
          m.visible = currentShadingMode === 'cel';
          outList.push(m);
        } else {
          registerMesh(m, celMat, isHeadlight);
        }
      }
    }
  };

  const addPart = (
    parent: THREE.Object3D,
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    outlineMat: THREE.Material | null = carOutlineMat,
    crease = false,
    isHeadlight = false
  ): THREE.Group => {
    const g = createOutlinedMesh(geo, mat, outlineMat ? 0.02 : 0, {
      outlineMat: outlineMat ?? undefined,
      creaseLines: crease,
      creaseThreshold: 28,
    });
    registerOutlinedGroup(g, mat, isHeadlight);
    parent.add(g);
    return g;
  };

  // =========================================================================
  // 1. SCULPTED COUPE MAIN SHELL (Side-profile silhouette + sculpted fenders)
  // =========================================================================
  // Side profile extruded across car width (X: -0.84 to +0.84)
  // Coordinates in Shape: x = Z (front +2.05 to rear -2.02), y = height above ground
  const bodyProfile = new THREE.Shape();
  bodyProfile.moveTo(-2.02, 0.28); // rear lower valance
  bodyProfile.lineTo(-2.08, 0.72); // rear bumper upper
  bodyProfile.lineTo(-1.95, 0.90); // trunk rear edge
  bodyProfile.lineTo(-1.26, 0.94); // trunk front / rear deck
  bodyProfile.lineTo(-0.74, 1.32); // C-pillar rear glass slope
  bodyProfile.lineTo(0.24, 1.33); // roof crown
  bodyProfile.lineTo(0.84, 0.92); // A-pillar windshield base
  bodyProfile.lineTo(1.94, 0.76); // sloped aero hood nose
  bodyProfile.lineTo(2.04, 0.44); // front bumper nose
  bodyProfile.lineTo(1.96, 0.23); // front splitter lip
  bodyProfile.lineTo(1.62, 0.23); // front wheel arch front
  bodyProfile.absarc(1.28, 0.34, 0.36, 0.12, Math.PI - 0.12, false); // front arch cutout
  bodyProfile.lineTo(0.92, 0.22); // side skirt front
  bodyProfile.lineTo(-0.92, 0.22); // side skirt rear
  bodyProfile.lineTo(-0.94, 0.34);
  bodyProfile.absarc(-1.28, 0.34, 0.36, 0.12, Math.PI - 0.12, false); // rear arch cutout
  bodyProfile.lineTo(-1.68, 0.26);
  bodyProfile.closePath();

  // Lower chassis tub (below beltline, full width)
  const lowerProfile = new THREE.Shape();
  lowerProfile.moveTo(-2.02, 0.28);
  lowerProfile.lineTo(-2.07, 0.74);
  lowerProfile.lineTo(-1.96, 0.90);
  lowerProfile.lineTo(-1.12, 0.94);
  lowerProfile.lineTo(0.86, 0.92);
  lowerProfile.lineTo(1.94, 0.76);
  lowerProfile.lineTo(2.04, 0.44);
  lowerProfile.lineTo(1.96, 0.23);
  lowerProfile.lineTo(1.64, 0.23);
  lowerProfile.absarc(1.28, 0.34, 0.36, 0.05, Math.PI - 0.05, false);
  lowerProfile.lineTo(0.92, 0.22);
  lowerProfile.lineTo(-0.92, 0.22);
  lowerProfile.absarc(-1.28, 0.34, 0.36, 0.05, Math.PI - 0.05, false);
  lowerProfile.lineTo(-1.66, 0.26);
  lowerProfile.closePath();

  const lowerGeo = new THREE.ExtrudeGeometry(lowerProfile, {
    depth: 1.68,
    bevelEnabled: true,
    bevelThickness: 0.05,
    bevelSize: 0.04,
    bevelSegments: 2,
    curveSegments: 14,
  });
  // Rotate so shape-X -> +Z, shape-Y -> +Y, extrude depth -> X centered at 0
  lowerGeo.translate(0, 0, -0.84);
  lowerGeo.rotateY(-Math.PI / 2);
  lowerGeo.computeVertexNormals();
  addPart(bodyTiltGroup, lowerGeo, bodyPaintMat, carOutlineMat, true);

  // Side Skirts (lower aero rocker panels, can take two-tone color)
  for (const side of [-1, 1]) {
    const skirtGeo = new THREE.BoxGeometry(0.11, 0.14, 1.72);
    skirtGeo.translate(side * 0.89, 0.25, 0);
    addPart(bodyTiltGroup, skirtGeo, lowerTrimPaintMat, detailOutlineMat, true);

    // Side skirt aero splitter blade
    const bladeGeo = new THREE.BoxGeometry(0.15, 0.03, 1.74);
    bladeGeo.translate(side * 0.91, 0.19, 0);
    addPart(bodyTiltGroup, bladeGeo, carbonMat, detailOutlineMat);
  }

  // Sculpted Hood Power Bulge & Aero Vents
  const hoodBulgeGeo = new THREE.BoxGeometry(0.92, 0.045, 0.96);
  hoodBulgeGeo.rotateX(0.11);
  hoodBulgeGeo.translate(0, 0.87, 1.32);
  addPart(bodyTiltGroup, hoodBulgeGeo, bodyPaintMat, detailOutlineMat, true);

  const hoodVentGeo = new THREE.BoxGeometry(0.46, 0.03, 0.24);
  hoodVentGeo.rotateX(0.11);
  hoodVentGeo.translate(0, 0.88, 1.44);
  addPart(bodyTiltGroup, hoodVentGeo, carbonMat, detailOutlineMat);

  // =========================================================================
  // 2. OPEN CABIN FRAME (Pillars, Roof Panel, Clear Glass, Roll Cage & Seats)
  // =========================================================================
  // Roof panel
  const roofGeo = new THREE.BoxGeometry(1.30, 0.055, 0.96);
  roofGeo.translate(0, 1.325, -0.25);
  addPart(bodyTiltGroup, roofGeo, bodyPaintMat, carOutlineMat, true);

  // Left & Right A-Pillars, B-Pillars, C-Pillars + Roof Rails
  for (const side of [-1, 1]) {
    // A-pillar
    const aPillar = new THREE.BoxGeometry(0.065, 0.06, 0.72);
    aPillar.rotateX(-0.56);
    aPillar.rotateZ(side * 0.16);
    aPillar.translate(side * 0.70, 1.13, 0.54);
    addPart(bodyTiltGroup, aPillar, bodyPaintMat, detailOutlineMat);

    // C-pillar (sloping coupe fastback buttress)
    const cPillar = new THREE.BoxGeometry(0.095, 0.07, 0.74);
    cPillar.rotateX(0.56);
    cPillar.rotateZ(-side * 0.16);
    cPillar.translate(side * 0.70, 1.13, -1.00);
    addPart(bodyTiltGroup, cPillar, bodyPaintMat, detailOutlineMat);

    // B-pillar (thin dark window divider)
    const bPillar = new THREE.BoxGeometry(0.04, 0.39, 0.07);
    bPillar.rotateZ(-side * 0.18);
    bPillar.translate(side * 0.70, 1.13, -0.22);
    addPart(bodyTiltGroup, bPillar, darkMetalMat, null);

    // Side mirrors (JDM Ganador aero style)
    const mirrorStem = new THREE.BoxGeometry(0.14, 0.04, 0.06);
    mirrorStem.translate(side * 0.89, 0.95, 0.66);
    addPart(bodyTiltGroup, mirrorStem, carbonMat, detailOutlineMat);
    const mirrorHead = new THREE.BoxGeometry(0.14, 0.09, 0.11);
    mirrorHead.translate(side * 0.97, 0.97, 0.63);
    addPart(bodyTiltGroup, mirrorHead, bodyPaintMat, detailOutlineMat);
  }

  // Clear Tinted Windows (Windshield, Rear Glass, Side Windows)
  const windshieldGeo = new THREE.PlaneGeometry(1.32, 0.72);
  windshieldGeo.rotateX(-Math.PI / 2 + 0.56);
  windshieldGeo.translate(0, 1.125, 0.54);
  const windshieldMesh = new THREE.Mesh(windshieldGeo, glassMat);
  windshieldMesh.renderOrder = 5;
  bodyTiltGroup.add(windshieldMesh);

  // Windshield Sunstrip Banner ("TOUGE WORKS")
  const sunstripGeo = new THREE.PlaneGeometry(1.24, 0.14);
  sunstripGeo.rotateX(-Math.PI / 2 + 0.56);
  sunstripGeo.translate(0, 1.275, 0.30);
  const sunstripMesh = new THREE.Mesh(sunstripGeo, carbonMat);
  sunstripMesh.renderOrder = 6;
  bodyTiltGroup.add(sunstripMesh);

  const rearGlassGeo = new THREE.PlaneGeometry(1.28, 0.72);
  rearGlassGeo.rotateX(Math.PI / 2 - 0.56);
  rearGlassGeo.rotateY(Math.PI);
  rearGlassGeo.translate(0, 1.125, -0.98);
  const rearGlassMesh = new THREE.Mesh(rearGlassGeo, glassMat);
  rearGlassMesh.renderOrder = 5;
  bodyTiltGroup.add(rearGlassMesh);

  for (const side of [-1, 1]) {
    const sideWinShape = new THREE.Shape();
    sideWinShape.moveTo(-0.74, -0.17);
    sideWinShape.lineTo(0.80, -0.18);
    sideWinShape.lineTo(0.24, 0.18);
    sideWinShape.lineTo(-0.68, 0.18);
    sideWinShape.closePath();
    const sideWinGeo = new THREE.ShapeGeometry(sideWinShape);
    sideWinGeo.rotateY(-Math.PI / 2);
    sideWinGeo.rotateZ(side * 0.15);
    sideWinGeo.translate(side * 0.70, 1.11, 0.0);
    const sideWinMesh = new THREE.Mesh(sideWinGeo, glassMat);
    sideWinMesh.renderOrder = 5;
    bodyTiltGroup.add(sideWinMesh);
  }

  // Interior Cabin Floor, Dash, Seats, Steering Wheel & 6-Point Roll Cage
  const cabinFloor = new THREE.Mesh(new THREE.BoxGeometry(1.28, 0.04, 1.48), interiorDarkMat);
  cabinFloor.position.set(0, 0.52, -0.18);
  registerMesh(cabinFloor, interiorDarkMat);
  bodyTiltGroup.add(cabinFloor);

  const dashGeo = new THREE.BoxGeometry(1.26, 0.24, 0.38);
  const dashMesh = new THREE.Mesh(dashGeo, interiorDarkMat);
  dashMesh.position.set(0, 0.80, 0.56);
  registerMesh(dashMesh, interiorDarkMat);
  bodyTiltGroup.add(dashMesh);

  // Steering Wheel (RHD JDM right side: x = -0.34)
  const steerWheelGroup = new THREE.Group();
  steerWheelGroup.position.set(-0.34, 0.88, 0.34);
  steerWheelGroup.rotation.x = 0.35;
  const swRim = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.018, 8, 18), carbonMat);
  registerMesh(swRim, carbonMat);
  steerWheelGroup.add(swRim);
  const swSpoke = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.025, 0.015), chromeMat);
  registerMesh(swSpoke, chromeMat);
  steerWheelGroup.add(swSpoke);
  bodyTiltGroup.add(steerWheelGroup);

  // Twin Racing Bucket Seats
  for (const side of [-1, 1]) {
    const seatGroup = new THREE.Group();
    seatGroup.position.set(side * 0.33, 0.56, -0.12);
    const cushion = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.10, 0.44), seatMat);
    cushion.position.set(0, 0.05, 0.05);
    registerMesh(cushion, seatMat);
    const backrest = new THREE.Mesh(new THREE.BoxGeometry(0.40, 0.56, 0.11), seatMat);
    backrest.position.set(0, 0.33, -0.16);
    backrest.rotation.x = -0.18;
    registerMesh(backrest, seatMat);
    const headrest = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.18, 0.10), interiorDarkMat);
    headrest.position.set(0, 0.62, -0.22);
    registerMesh(headrest, interiorDarkMat);
    seatGroup.add(cushion, backrest, headrest);
    bodyTiltGroup.add(seatGroup);
  }

  // Welded 6-Point Tubular Roll Cage (Clearly visible through windows!)
  const addCageBar = (p1: THREE.Vector3, p2: THREE.Vector3, radius = 0.025) => {
    const dir = new THREE.Vector3().subVectors(p2, p1);
    const len = dir.length();
    const barGeo = new THREE.CylinderGeometry(radius, radius, len, 8);
    const bar = new THREE.Mesh(barGeo, cageMat);
    bar.position.copy(p1).addScaledVector(dir, 0.5);
    bar.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    registerMesh(bar, cageMat);
    bodyTiltGroup.add(bar);
  };

  // Main B-pillar hoop
  addCageBar(new THREE.Vector3(-0.56, 0.55, -0.38), new THREE.Vector3(-0.54, 1.24, -0.38));
  addCageBar(new THREE.Vector3(0.56, 0.55, -0.38), new THREE.Vector3(0.54, 1.24, -0.38));
  addCageBar(new THREE.Vector3(-0.54, 1.24, -0.38), new THREE.Vector3(0.54, 1.24, -0.38));
  // Diagonal cross brace + harness bar
  addCageBar(new THREE.Vector3(-0.54, 1.22, -0.38), new THREE.Vector3(0.55, 0.58, -0.38));
  addCageBar(new THREE.Vector3(-0.55, 0.84, -0.38), new THREE.Vector3(0.55, 0.84, -0.38));
  // Roof halo + A-pillar downbars
  for (const side of [-1, 1]) {
    addCageBar(new THREE.Vector3(side * 0.54, 1.24, -0.38), new THREE.Vector3(side * 0.53, 1.24, 0.22));
    addCageBar(new THREE.Vector3(side * 0.53, 1.24, 0.22), new THREE.Vector3(side * 0.55, 0.72, 0.62));
    // Rear strut-tower X-stays
    addCageBar(new THREE.Vector3(side * 0.54, 1.22, -0.38), new THREE.Vector3(side * 0.44, 0.72, -1.10));
  }
  addCageBar(new THREE.Vector3(-0.53, 1.24, 0.22), new THREE.Vector3(0.53, 1.24, 0.22));
  addCageBar(new THREE.Vector3(-0.52, 1.18, -0.42), new THREE.Vector3(0.44, 0.74, -1.08), 0.02);
  addCageBar(new THREE.Vector3(0.52, 1.18, -0.42), new THREE.Vector3(-0.44, 0.74, -1.08), 0.02);

  // =========================================================================
  // 3. FRONT BUMPER WITH FMIC INTERCOOLER CUTOUT, SPLITTER & CANARDS
  // =========================================================================
  // Deep grille recess cavity
  const recessGeo = new THREE.BoxGeometry(1.12, 0.26, 0.16);
  recessGeo.translate(0, 0.39, 1.98);
  const recessMesh = new THREE.Mesh(recessGeo, carbonMat);
  registerMesh(recessMesh, carbonMat);
  bodyTiltGroup.add(recessMesh);

  // Front-Mounted Intercooler (FMIC) Core visible through cutout!
  const fmicCoreGeo = new THREE.BoxGeometry(0.96, 0.23, 0.11);
  fmicCoreGeo.translate(0, 0.39, 2.04);
  addPart(bodyTiltGroup, fmicCoreGeo, fmicMat, detailOutlineMat);

  // Intercooler aluminum end-tanks & charge pipes
  for (const side of [-1, 1]) {
    const tankGeo = new THREE.BoxGeometry(0.09, 0.22, 0.12);
    tankGeo.translate(side * 0.52, 0.39, 2.03);
    addPart(bodyTiltGroup, tankGeo, chromeMat, detailOutlineMat);
  }

  // Sculpted Front Bumper Group (separates/droops on wall taps without hiding FMIC!)
  const frontBumperGroup = new THREE.Group();
  bodyTiltGroup.add(frontBumperGroup);

  // Sculpted Left & Right Front Bumper Cheeks flanking the intercooler cutout
  for (const side of [-1, 1]) {
    const cheekGeo = new THREE.BoxGeometry(0.40, 0.32, 0.22);
    cheekGeo.translate(side * 0.74, 0.42, 2.00);
    addPart(frontBumperGroup, cheekGeo, bodyPaintMat, carOutlineMat, true);

    // Front bumper corner aero canards
    const canardGeo = new THREE.BoxGeometry(0.14, 0.025, 0.22);
    canardGeo.rotateZ(side * 0.24);
    canardGeo.translate(side * 0.95, 0.34, 1.94);
    addPart(frontBumperGroup, canardGeo, carbonMat, detailOutlineMat);
  }

  // Front Bumper Upper Crossbar & Front Splitter Lip
  const upperBarGeo = new THREE.BoxGeometry(1.64, 0.11, 0.20);
  upperBarGeo.translate(0, 0.62, 2.02);
  addPart(frontBumperGroup, upperBarGeo, bodyPaintMat, detailOutlineMat, true);

  const frontSplitterGeo = new THREE.BoxGeometry(1.88, 0.035, 0.34);
  frontSplitterGeo.translate(0, 0.19, 2.02);
  addPart(frontBumperGroup, frontSplitterGeo, carbonMat, carOutlineMat);

  // =========================================================================
  // 4. REAR BUMPER, DIFFUSER & JDM TITANIUM CANNON EXHAUST + BACKFIRE
  // =========================================================================
  const rearBumperGroup = new THREE.Group();
  bodyTiltGroup.add(rearBumperGroup);

  const rearDiffuserGeo = new THREE.BoxGeometry(1.58, 0.14, 0.22);
  rearDiffuserGeo.translate(0, 0.25, -2.02);
  addPart(rearBumperGroup, rearDiffuserGeo, carbonMat, carOutlineMat);

  for (const fx of [-0.52, -0.18, 0.18, 0.52]) {
    const finGeo = new THREE.BoxGeometry(0.03, 0.15, 0.26);
    finGeo.translate(fx, 0.25, -2.04);
    addPart(rearBumperGroup, finGeo, carbonMat, detailOutlineMat);
  }

  // Angled JDM Cannon Exhaust Muffler (right rear)
  const exhaustGroup = new THREE.Group();
  exhaustGroup.position.set(-0.56, 0.24, -2.08);
  exhaustGroup.rotation.x = -0.14;
  exhaustGroup.rotation.y = -0.12;
  const mufflerPipeGeo = new THREE.CylinderGeometry(0.068, 0.068, 0.26, 14);
  mufflerPipeGeo.rotateX(Math.PI / 2);
  addPart(exhaustGroup, mufflerPipeGeo, chromeMat, detailOutlineMat);
  const mufflerTipInner = new THREE.Mesh(
    new THREE.CylinderGeometry(0.054, 0.054, 0.05, 12),
    carbonMat
  );
  mufflerTipInner.rotation.x = Math.PI / 2;
  mufflerTipInner.position.z = -0.12;
  exhaustGroup.add(mufflerTipInner);

  // Blue/Orange Cel-Shaded Exhaust Backfire Pop Flame Rig
  const backfireGroup = new THREE.Group();
  backfireGroup.position.set(0, 0, -0.14);
  backfireGroup.visible = false;

  const outerFlameGeo = new THREE.ConeGeometry(0.13, 0.62, 7);
  outerFlameGeo.rotateX(-Math.PI / 2);
  outerFlameGeo.translate(0, 0, -0.28);
  const outerFlameMat = new THREE.MeshBasicMaterial({
    color: 0xff6b1a,
    transparent: true,
    opacity: 0.92,
  });
  const outerFlame = new THREE.Mesh(outerFlameGeo, outerFlameMat);

  const innerFlameGeo = new THREE.ConeGeometry(0.075, 0.38, 7);
  innerFlameGeo.rotateX(-Math.PI / 2);
  innerFlameGeo.translate(0, 0, -0.17);
  const innerFlameMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.98,
  });
  const innerFlame = new THREE.Mesh(innerFlameGeo, innerFlameMat);

  backfireGroup.add(outerFlame, innerFlame);
  exhaustGroup.add(backfireGroup);
  bodyTiltGroup.add(exhaustGroup);

  // =========================================================================
  // 5. WIDEBODY FENDER FLARES (4 Bolt-On Overfenders)
  // =========================================================================
  const flareShape = new THREE.Shape();
  flareShape.absarc(0, 0, 0.43, -0.12, Math.PI + 0.12, false);
  flareShape.absarc(0, 0, 0.34, Math.PI + 0.12, -0.12, true);
  flareShape.closePath();

  const flareGeo = new THREE.ExtrudeGeometry(flareShape, {
    depth: 0.11,
    bevelEnabled: true,
    bevelThickness: 0.025,
    bevelSize: 0.02,
    bevelSegments: 2,
    curveSegments: 16,
  });
  flareGeo.translate(0, 0, -0.055);
  flareGeo.rotateY(Math.PI / 2);
  flareGeo.computeVertexNormals();

  const wheelPositions: Array<{ x: number; z: number; isFront: boolean; isLeft: boolean }> = [
    { x: 0.90, z: 1.28, isFront: true, isLeft: true },
    { x: -0.90, z: 1.28, isFront: true, isLeft: false },
    { x: 0.91, z: -1.28, isFront: false, isLeft: true },
    { x: -0.91, z: -1.28, isFront: false, isLeft: false },
  ];

  for (const wp of wheelPositions) {
    const flare = createOutlinedMesh(flareGeo, bodyPaintMat, 0.02, {
      outlineMat: carOutlineMat,
      creaseLines: true,
    });
    flare.position.set(wp.isLeft ? wp.x - 0.01 : wp.x + 0.01, 0.35, wp.z);
    registerOutlinedGroup(flare, bodyPaintMat);
    bodyTiltGroup.add(flare);
  }

  // =========================================================================
  // 6. CHASSIS-MOUNTED REAR GT WING / DUCKTAIL / WINGLESS
  // =========================================================================
  const ducktailGroup = new THREE.Group();
  const ducktailGeo = new THREE.BoxGeometry(1.62, 0.13, 0.18);
  ducktailGeo.rotateX(0.42);
  ducktailGeo.translate(0, 0.94, -1.96);
  addPart(ducktailGroup, ducktailGeo, bodyPaintMat, carOutlineMat, true);
  ducktailGroup.visible = false;
  bodyTiltGroup.add(ducktailGroup);

  const gtWingGroup = new THREE.Group();
  gtWingGroup.position.set(0, 0.94, -1.86);

  // Twin Wing Uprights
  for (const side of [-1, 1]) {
    const uprightShape = new THREE.Shape();
    uprightShape.moveTo(0, 0);
    uprightShape.lineTo(0.18, 0);
    uprightShape.lineTo(0.06, 0.38);
    uprightShape.lineTo(-0.08, 0.38);
    uprightShape.closePath();
    const uprightGeo = new THREE.ExtrudeGeometry(uprightShape, {
      depth: 0.025,
      bevelEnabled: false,
    });
    uprightGeo.translate(0, 0, -0.0125);
    uprightGeo.rotateY(-Math.PI / 2);
    const upright = createOutlinedMesh(uprightGeo, darkMetalMat, 0.012, {
      outlineMat: detailOutlineMat,
    });
    upright.position.set(side * 0.44, 0, 0);
    registerOutlinedGroup(upright, darkMetalMat);
    gtWingGroup.add(upright);
  }

  // Main GT Wing Airfoil Blade
  const wingBladeGeo = new THREE.BoxGeometry(1.78, 0.045, 0.28);
  wingBladeGeo.rotateX(0.18);
  wingBladeGeo.translate(0, 0.39, -0.02);
  addPart(gtWingGroup, wingBladeGeo, carbonMat, carOutlineMat, true);

  // Wing Endplates
  for (const side of [-1, 1]) {
    const endplateGeo = new THREE.BoxGeometry(0.03, 0.20, 0.36);
    endplateGeo.translate(side * 0.90, 0.38, -0.02);
    addPart(gtWingGroup, endplateGeo, bodyPaintMat, detailOutlineMat, true);
  }
  bodyTiltGroup.add(gtWingGroup);

  // =========================================================================
  // 7. HEADLIGHTS (3 JDM Chassis Variants: S15, RX-7, AE86) & LED TAILLIGHTS
  // =========================================================================
  const headlightGroup = new THREE.Group();
  bodyTiltGroup.add(headlightGroup);

  const buildHeadlights = (style: CarChassisStyle) => {
    headlightOutlines.length = 0;
    headlightSwapBindings.length = 0;
    while (headlightGroup.children.length > 0) {
      headlightGroup.remove(headlightGroup.children[0]);
    }
    for (const side of [-1, 1]) {
      if (style === 's15') {
        // Angled Silvia Spec-R swept projector headlights
        const housing = new THREE.BoxGeometry(0.38, 0.11, 0.18);
        housing.rotateY(side * -0.22);
        housing.rotateZ(side * 0.10);
        housing.translate(side * 0.62, 0.67, 1.93);
        addPart(headlightGroup, housing, darkMetalMat, detailOutlineMat, false, true);

        const lens = new THREE.BoxGeometry(0.32, 0.075, 0.06);
        lens.rotateY(side * -0.22);
        lens.rotateZ(side * 0.10);
        lens.translate(side * 0.62, 0.67, 2.00);
        const lensMesh = new THREE.Mesh(lens, headlightLensMat);
        registerMesh(lensMesh, headlightLensMat, true);
        headlightGroup.add(lensMesh);
      } else if (style === 'rx7') {
        // Half-open "sleepy eye" pop-up headlights
        const lid = new THREE.BoxGeometry(0.34, 0.06, 0.24);
        lid.rotateX(-0.34);
        lid.translate(side * 0.60, 0.78, 1.88);
        addPart(headlightGroup, lid, bodyPaintMat, detailOutlineMat, false, true);

        const lens = new THREE.BoxGeometry(0.30, 0.075, 0.05);
        lens.translate(side * 0.60, 0.72, 1.99);
        const lensMesh = new THREE.Mesh(lens, headlightLensMat);
        registerMesh(lensMesh, headlightLensMat, true);
        headlightGroup.add(lensMesh);
      } else {
        // AE86 boxy Trueno pop-up headlights + corner amber indicators
        const pod = new THREE.BoxGeometry(0.32, 0.15, 0.22);
        pod.translate(side * 0.60, 0.78, 1.88);
        addPart(headlightGroup, pod, bodyPaintMat, detailOutlineMat, false, true);

        const lens = new THREE.BoxGeometry(0.26, 0.11, 0.04);
        lens.translate(side * 0.60, 0.77, 1.99);
        const lensMesh = new THREE.Mesh(lens, headlightLensMat);
        registerMesh(lensMesh, headlightLensMat, true);
        headlightGroup.add(lensMesh);
      }
    }
  };
  buildHeadlights(initialStyle);

  // Rear Smoked Taillight Bar + Glowing Red LEDs + Brake Lights
  const tailBarGeo = new THREE.BoxGeometry(1.66, 0.16, 0.08);
  tailBarGeo.translate(0, 0.75, -2.04);
  addPart(bodyTiltGroup, tailBarGeo, darkMetalMat, detailOutlineMat);

  for (const side of [-1, 1]) {
    // Outer glowing red LED tail ring/bar
    const outerLed = new THREE.BoxGeometry(0.34, 0.09, 0.04);
    outerLed.translate(side * 0.61, 0.76, -2.075);
    const outerLedMesh = new THREE.Mesh(outerLed, taillightGlowMat);
    registerMesh(outerLedMesh, taillightGlowMat);
    bodyTiltGroup.add(outerLedMesh);

    // Inner high-intensity brake light element
    const brakeLed = new THREE.BoxGeometry(0.22, 0.065, 0.045);
    brakeLed.translate(side * 0.36, 0.76, -2.075);
    const brakeLedMesh = new THREE.Mesh(brakeLed, brakeGlowMat);
    registerMesh(brakeLedMesh, brakeGlowMat);
    bodyTiltGroup.add(brakeLedMesh);

    // Reverse white LED strip
    const revLed = new THREE.BoxGeometry(0.18, 0.03, 0.042);
    revLed.translate(side * 0.44, 0.70, -2.075);
    const revLedMesh = new THREE.Mesh(revLed, reverseLightMat);
    registerMesh(revLedMesh, reverseLightMat);
    bodyTiltGroup.add(revLedMesh);
  }

  // Rear JDM License Plate ("TOUGE-86")
  const plateGeo = new THREE.BoxGeometry(0.34, 0.17, 0.03);
  plateGeo.translate(0, 0.56, -2.07);
  addPart(bodyTiltGroup, plateGeo, chromeMat, detailOutlineMat);

  // =========================================================================
  // 8. DEEP-DISH ALLOY WHEELS, ROTORS & STATIONARY BRAKE CALIPERS
  // =========================================================================
  // Stretched tire Lathe profile
  const tireRadius = 0.335;
  const tireHalfW = 0.135;
  const tireProfilePts = [
    new THREE.Vector2(0.225, -tireHalfW),
    new THREE.Vector2(0.31, -tireHalfW * 0.92),
    new THREE.Vector2(tireRadius, -tireHalfW * 0.72),
    new THREE.Vector2(tireRadius, tireHalfW * 0.72),
    new THREE.Vector2(0.31, tireHalfW * 0.92),
    new THREE.Vector2(0.225, tireHalfW),
  ];
  const tireGeo = new THREE.LatheGeometry(tireProfilePts, 24);
  tireGeo.rotateZ(Math.PI / 2);
  tireGeo.computeVertexNormals();
  prepareSmoothOutlineGeometry(tireGeo);

  // Deep-dish stepped alloy lip barrel
  const lipPts = [
    new THREE.Vector2(0.18, -0.02),
    new THREE.Vector2(0.225, -0.02),
    new THREE.Vector2(0.232, 0.115),
    new THREE.Vector2(0.215, 0.125),
    new THREE.Vector2(0.195, 0.095),
    new THREE.Vector2(0.195, 0.03),
  ];
  const lipGeo = new THREE.LatheGeometry(lipPts, 22);
  lipGeo.rotateZ(Math.PI / 2);
  lipGeo.computeVertexNormals();

  // Brake rotor disc + caliper geometry
  const rotorGeo = new THREE.CylinderGeometry(0.175, 0.175, 0.03, 18);
  rotorGeo.rotateZ(Math.PI / 2);
  const caliperGeo = new THREE.BoxGeometry(0.05, 0.13, 0.08);

  const frontLeftSteer = new THREE.Group();
  const frontRightSteer = new THREE.Group();
  const wheelSpinGroups: THREE.Group[] = [];
  const frontSpinGroups: THREE.Group[] = [];
  const rearSpinGroups: THREE.Group[] = [];
  const camberHolders: Array<{ group: THREE.Group; isLeft: boolean }> = [];
  const rimStyleGroups: Array<{
    te37: THREE.Group;
    mesh: THREE.Group;
    blitz: THREE.Group;
  }> = [];

  for (const wp of wheelPositions) {
    const activeSteerParent = wp.isFront
      ? wp.isLeft
        ? frontLeftSteer
        : frontRightSteer
      : new THREE.Group();
    activeSteerParent.position.set(wp.x, tireRadius, wp.z);
    root.add(activeSteerParent);

    // Negative camber stance pivot (tilts top of wheel inward toward chassis)
    const camberGroup = new THREE.Group();
    activeSteerParent.add(camberGroup);
    camberHolders.push({ group: camberGroup, isLeft: wp.isLeft });

    // Stationary brake caliper (rotates with steer & camber, does NOT spin with wheel)
    const caliper = createOutlinedMesh(caliperGeo, caliperMat, 0.01, {
      outlineMat: detailOutlineMat,
    });
    caliper.position.set(wp.isLeft ? 0.025 : -0.025, 0.06, -0.11);
    registerOutlinedGroup(caliper, caliperMat);
    camberGroup.add(caliper);

    // Spinning hub
    const spinGroup = new THREE.Group();
    camberGroup.add(spinGroup);
    wheelSpinGroups.push(spinGroup);
    if (wp.isFront) frontSpinGroups.push(spinGroup);
    else rearSpinGroups.push(spinGroup);

    // Ventilated rotor
    const rotorMesh = new THREE.Mesh(rotorGeo, chromeMat);
    rotorMesh.position.x = wp.isLeft ? -0.02 : 0.02;
    registerMesh(rotorMesh, chromeMat);
    spinGroup.add(rotorMesh);

    // Tire + ink outline
    const tireMesh = new THREE.Mesh(tireGeo, tireMat);
    tireMesh.castShadow = true;
    registerMesh(tireMesh, tireMat);
    spinGroup.add(tireMesh);
    const tireOut = new THREE.Mesh(tireGeo, wheelOutlineMat);
    outlineObjects.push(tireOut);
    spinGroup.add(tireOut);

    // Deep-dish outer chrome lip
    const lipMesh = new THREE.Mesh(lipGeo, chromeMat);
    if (!wp.isLeft) lipMesh.rotation.y = Math.PI;
    registerMesh(lipMesh, chromeMat);
    spinGroup.add(lipMesh);

    const outerSign = wp.isLeft ? 1 : -1;

    // Style 1: TE37 6-Spoke Concave JDM Star
    const te37Group = new THREE.Group();
    const teHub = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.06, 12), wheelDishMat);
    teHub.rotation.z = Math.PI / 2;
    teHub.position.x = outerSign * 0.035;
    registerMesh(teHub, wheelDishMat);
    te37Group.add(teHub);
    for (let s = 0; s < 6; s++) {
      const ang = (s / 6) * Math.PI * 2;
      const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.19, 0.038), wheelDishMat);
      spoke.position.set(outerSign * 0.045, Math.cos(ang) * 0.115, Math.sin(ang) * 0.115);
      spoke.rotation.x = ang;
      spoke.rotation.z = outerSign * -0.14;
      registerMesh(spoke, wheelDishMat);
      te37Group.add(spoke);
    }
    spinGroup.add(te37Group);

    // Style 2: Classic BBS / VS-XX Cross-Lace Deep Mesh
    const meshGroup = new THREE.Group();
    const meshHub = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.068, 0.065, 6), chromeMat);
    meshHub.rotation.z = Math.PI / 2;
    meshHub.position.x = outerSign * 0.048;
    registerMesh(meshHub, chromeMat);
    meshGroup.add(meshHub);
    for (let s = 0; s < 10; s++) {
      const ang = (s / 10) * Math.PI * 2;
      for (const twist of [-0.26, 0.26]) {
        const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.19, 0.017), wheelDishMat);
        spoke.position.set(
          outerSign * 0.04,
          Math.cos(ang + twist * 0.45) * 0.118,
          Math.sin(ang + twist * 0.45) * 0.118
        );
        spoke.rotation.x = ang + twist;
        registerMesh(spoke, wheelDishMat);
        meshGroup.add(spoke);
      }
    }
    meshGroup.visible = false;
    spinGroup.add(meshGroup);

    // Style 3: Blitz 03 5-Spoke Split Twin Star
    const blitzGroup = new THREE.Group();
    const blitzHub = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.052, 0.065, 10), chromeMat);
    blitzHub.rotation.z = Math.PI / 2;
    blitzHub.position.x = outerSign * 0.042;
    registerMesh(blitzHub, chromeMat);
    blitzGroup.add(blitzHub);
    for (let s = 0; s < 5; s++) {
      const ang = (s / 5) * Math.PI * 2;
      for (const offsetAng of [-0.14, 0.14]) {
        const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.195, 0.024), wheelDishMat);
        const a = ang + offsetAng;
        spoke.position.set(outerSign * 0.048, Math.cos(a) * 0.118, Math.sin(a) * 0.118);
        spoke.rotation.x = a;
        spoke.rotation.z = outerSign * -0.11;
        registerMesh(spoke, wheelDishMat);
        blitzGroup.add(spoke);
      }
    }
    blitzGroup.visible = false;
    spinGroup.add(blitzGroup);

    rimStyleGroups.push({ te37: te37Group, mesh: meshGroup, blitz: blitzGroup });
  }

  // Contact shadow grounding plane beneath the car
  const shadowCanvas = document.createElement('canvas');
  shadowCanvas.width = 128;
  shadowCanvas.height = 256;
  const sctx = shadowCanvas.getContext('2d')!;
  const radGrad = sctx.createRadialGradient(64, 128, 18, 64, 128, 62);
  radGrad.addColorStop(0, 'rgba(10, 12, 18, 0.72)');
  radGrad.addColorStop(0.65, 'rgba(10, 12, 18, 0.36)');
  radGrad.addColorStop(1, 'rgba(10, 12, 18, 0)');
  sctx.fillStyle = radGrad;
  sctx.fillRect(0, 0, 128, 256);
  const shadowTex = new THREE.CanvasTexture(shadowCanvas);
  const contactShadow = new THREE.Mesh(
    new THREE.PlaneGeometry(2.35, 4.75),
    new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    })
  );
  contactShadow.rotation.x = -Math.PI / 2;
  contactShadow.position.y = 0.018;
  root.add(contactShadow);

  const rearLeftWheelPos = new THREE.Vector3(0.91, 0.02, -1.28);
  const rearRightWheelPos = new THREE.Vector3(-0.91, 0.02, -1.28);

  let backfireTimer = 0;

  const applyPaintFn = (preset: PaintPreset, finish: PaintFinish = 'gloss') => {
    currentPaintFinish = finish;
    bodyPaintMat.color.set(preset.bodyHex);
    const targetRamp = finish === 'matte' ? matteGradientMap : glossGradientMap;
    if (bodyPaintMat.gradientMap !== targetRamp) {
      bodyPaintMat.gradientMap = targetRamp;
      bodyPaintMat.needsUpdate = true;
    }
    lowerTrimPaintMat.color.set(preset.twoToneLowerHex ?? '#181b22');
    if (lowerTrimPaintMat.gradientMap !== targetRamp) {
      lowerTrimPaintMat.gradientMap = targetRamp;
      lowerTrimPaintMat.needsUpdate = true;
    }
    wheelDishMat.color.set(preset.wheelHex);
    caliperMat.color.set(preset.caliperHex);
    cageMat.color.set(preset.cageHex);

    // Sync Ultra Realistic PBR clearcoat/roughness paint materials too
    bodyPaintPhysMat.color.set(preset.bodyHex);
    bodyPaintPhysMat.roughness = finish === 'matte' ? 0.52 : 0.13;
    bodyPaintPhysMat.clearcoat = finish === 'matte' ? 0.18 : 1.0;
    bodyPaintPhysMat.clearcoatRoughness = finish === 'matte' ? 0.48 : 0.04;
    bodyPaintPhysMat.metalness = finish === 'matte' ? 0.25 : 0.5;
    bodyPaintPhysMat.needsUpdate = true;

    lowerTrimPhysMat.color.set(preset.twoToneLowerHex ?? '#181b22');
    lowerTrimPhysMat.roughness = finish === 'matte' ? 0.56 : 0.2;
    lowerTrimPhysMat.clearcoat = finish === 'matte' ? 0.15 : 0.85;
    lowerTrimPhysMat.needsUpdate = true;

    wheelDishPhysMat.color.set(preset.wheelHex);
    caliperPhysMat.color.set(preset.caliperHex);
    cagePhysMat.color.set(preset.cageHex);
  };

  const setRimStyleFn = (style: RimStyle) => {
    for (const r of rimStyleGroups) {
      r.te37.visible = style === 'te37';
      r.mesh.visible = style === 'mesh';
      r.blitz.visible = style === 'blitz';
    }
  };

  const setCamberFn = (camberDeg: number) => {
    const rad = THREE.MathUtils.degToRad(Math.max(0, Math.min(14, camberDeg)));
    for (const h of camberHolders) {
      // Top of tire tilts inward toward centerline: +Z on left (+X), -Z on right (-X)
      h.group.rotation.z = h.isLeft ? rad : -rad;
      h.group.position.y = Math.sin(rad) * 0.07;
    }
  };

  const setWingStyleFn = (style: WingStyle) => {
    gtWingGroup.visible = style === 'gt';
    ducktailGroup.visible = style === 'ducktail';
  };

  const setWindowTintFn = (tint: WindowTint) => {
    if (tint === 'limo') {
      glassMat.color.setHex(0x0f141d);
      glassMat.opacity = 0.84;
    } else if (tint === 'smoke') {
      glassMat.color.setHex(0x3b4d63);
      glassMat.opacity = 0.52;
    } else {
      glassMat.color.setHex(0x9bd0f5);
      glassMat.opacity = currentShadingMode === 'realistic' ? 0.34 : 0.28;
    }
    glassMat.needsUpdate = true;
  };

  const setShadingModeFn = (mode: ShadingMode) => {
    currentShadingMode = mode;
    const isReal = mode === 'realistic';
    for (const obj of outlineObjects) obj.visible = !isReal;
    for (const obj of headlightOutlines) obj.visible = !isReal;

    for (const b of matSwapBindings) {
      b.mesh.material = isReal ? b.realistic : b.cel;
    }
    for (const b of headlightSwapBindings) {
      b.mesh.material = isReal ? b.realistic : b.cel;
    }

    glassMat.envMapIntensity = isReal ? 2.4 : 0.65;
    glassMat.roughness = isReal ? 0.025 : 0.08;
    glassMat.metalness = isReal ? 0.14 : 0.05;
    glassMat.clearcoat = 1.0;
    glassMat.clearcoatRoughness = isReal ? 0.02 : 0.05;
    glassMat.needsUpdate = true;

    applyPaintFn(
      PAINT_PRESETS.find((p) => `#${new THREE.Color(p.bodyHex).getHexString()}` === `#${bodyPaintMat.color.getHexString()}`) ??
        {
          id: 'custom',
          name: 'Custom',
          bodyHex: `#${bodyPaintMat.color.getHexString()}`,
          twoToneLowerHex: `#${lowerTrimPaintMat.color.getHexString()}`,
          wheelHex: `#${wheelDishMat.color.getHexString()}`,
          caliperHex: `#${caliperMat.color.getHexString()}`,
          cageHex: `#${cageMat.color.getHexString()}`,
        },
      currentPaintFinish
    );
  };

  return {
    root,
    bodyTiltGroup,
    frontLeftSteer,
    frontRightSteer,
    wheelSpinGroups,
    rearLeftWheelPos,
    rearRightWheelPos,
    setSteerAngle: (angleRad: number) => {
      frontLeftSteer.rotation.y = angleRad;
      frontRightSteer.rotation.y = angleRad;
    },
    spinWheels: (frontDelta: number, rearDelta: number) => {
      for (const g of frontSpinGroups) g.rotation.x += frontDelta;
      for (const g of rearSpinGroups) g.rotation.x += rearDelta;
    },
    setSuspensionTilt: (pitchRad: number, rollRad: number) => {
      bodyTiltGroup.rotation.x = pitchRad;
      bodyTiltGroup.rotation.z = rollRad;
    },
    setBraking: (braking: boolean) => {
      brakeGlowMat.emissiveIntensity = braking ? 3.2 : 0.45;
      taillightGlowMat.emissiveIntensity = braking ? 2.1 : 1.0;
      brakeGlowPhysMat.emissiveIntensity = braking ? 3.4 : 0.5;
      taillightGlowPhysMat.emissiveIntensity = braking ? 2.2 : 1.35;
    },
    applyDamage: (frontDmg: number, rearDmg: number, elapsed: number, speedMs: number) => {
      const rattle = Math.sin(elapsed * 32) * Math.min(0.025, speedMs * 0.0012);
      if (frontDmg >= 3) {
        frontBumperGroup.visible = false;
      } else {
        frontBumperGroup.visible = true;
        frontBumperGroup.position.y = frontDmg === 0 ? 0 : frontDmg === 1 ? -0.045 : -0.09 + rattle;
        frontBumperGroup.rotation.z = frontDmg === 0 ? 0 : frontDmg === 1 ? 0.065 : 0.14 + rattle;
        frontBumperGroup.rotation.x = frontDmg === 0 ? 0 : frontDmg === 1 ? 0.04 : 0.11;
      }
      if (rearDmg >= 3) {
        rearBumperGroup.visible = false;
      } else {
        rearBumperGroup.visible = true;
        rearBumperGroup.position.y = rearDmg === 0 ? 0 : rearDmg === 1 ? -0.04 : -0.085 + rattle;
        rearBumperGroup.rotation.z = rearDmg === 0 ? 0 : rearDmg === 1 ? -0.07 : -0.15 - rattle;
        rearBumperGroup.rotation.x = rearDmg === 0 ? 0 : rearDmg === 1 ? -0.04 : -0.10;
      }
    },
    triggerBackfire: () => {
      backfireTimer = 0.14;
      backfireGroup.visible = true;
      backfireGroup.rotation.z = Math.random() * Math.PI * 2;
      const lenScale = 0.85 + Math.random() * 0.65;
      backfireGroup.scale.set(0.9 + Math.random() * 0.35, 0.9 + Math.random() * 0.35, lenScale);
    },
    updateBackfire: (dt: number) => {
      if (backfireTimer > 0) {
        backfireTimer -= dt;
        if (backfireTimer <= 0) {
          backfireGroup.visible = false;
        } else {
          const pulse = backfireTimer / 0.14;
          backfireGroup.rotation.z += dt * 45;
          backfireGroup.scale.setScalar(0.65 + pulse * 0.55);
          outerFlameMat.opacity = pulse * 0.95;
          innerFlameMat.opacity = pulse;
        }
      }
    },
    applyPaint: applyPaintFn,
    setChassisStyle: (style: CarChassisStyle) => {
      buildHeadlights(style);
    },
    setRimStyle: setRimStyleFn,
    setCamber: setCamberFn,
    setWingStyle: setWingStyleFn,
    setWindowTint: setWindowTintFn,
    setShadingMode: setShadingModeFn,
    applyGarageConfig: (config: GarageConfig) => {
      applyPaintFn(getPaintPresetById(config.paintId), config.paintFinish);
      buildHeadlights(config.chassisStyle);
      setRimStyleFn(config.rimStyle);
      setCamberFn(config.camberDeg);
      setWingStyleFn(config.wingStyle);
      setWindowTintFn(config.windowTint);
    },
    dispose: () => {
      root.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          m.geometry.dispose();
        }
      });
      for (const [celM, realM] of celToRealisticMap.entries()) {
        celM.dispose();
        realM.dispose();
      }
      glassMat.dispose();
      carOutlineMat.dispose();
      wheelOutlineMat.dispose();
      detailOutlineMat.dispose();
      outerFlameMat.dispose();
      innerFlameMat.dispose();
      (contactShadow.material as THREE.Material).dispose();
      fmicTex.dispose();
      shadowTex.dispose();
    },
  };
}
