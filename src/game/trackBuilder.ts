import * as THREE from 'three';
import {
  createAsphaltTexture,
  createAsphaltWetRoughnessTexture,
  createBannerTexture,
  createCurbTexture,
  createInkOutlineMaterial,
  createOutlinedMesh,
  createStartFinishLineTexture,
  createTireWallTexture,
  getSoftToonGradientMap,
  getToonGradientMap,
  prepareSmoothOutlineGeometry,
} from './toonMaterials';
import { ShadingMode } from './types';

export interface TrackSample {
  point: THREE.Vector3;
  tangent: THREE.Vector3;
  right: THREE.Vector3;
  normal: THREE.Vector3;
  curvature: number; // signed: + left turn, - right turn
  bankAngle: number;
  arcLength: number;
}

export interface ClipZone {
  id: number;
  sampleIndex: number;
  side: 'outer' | 'inner';
  center: THREE.Vector3;
  tangent: THREE.Vector3;
  label: string;
}

export interface TrackData {
  group: THREE.Group;
  curve: THREE.CatmullRomCurve3;
  samples: TrackSample[];
  totalLength: number;
  roadHalfWidth: number;
  wallHalfWidth: number;
  startSampleIndex: number;
  clipZones: ClipZone[];
  querySurface: (x: number, z: number, hintIdx?: number) => {
    sampleIndex: number;
    sample: TrackSample;
    lateralOffset: number;
    surfaceY: number;
    surfaceNormal: THREE.Vector3;
    progress: number;
  };
  setShadingMode: (mode: ShadingMode) => void;
  dispose: () => void;
}

export function buildMountainDriftTrack(maxAnisotropy: number): TrackData {
  const group = new THREE.Group();
  const toonGrad = getToonGradientMap();
  const softGrad = getSoftToonGradientMap();
  const roadHalfWidth = 8.2; // 16.4m wide drift-friendly asphalt
  const wallHalfWidth = 10.6; // guardrail / barrier collision boundary

  // Continuous winding ~1,750m mountain touge circuit with hairpins, S-bends, elevation & sweepers
  const rawControlPoints: [number, number, number][] = [
    // Start/Finish Main Straight (+Z direction)
    [0, 1.5, -140],
    [0, 1.5, 0],
    [0, 2.0, 125],
    // Turn 1: Fast sweeping entry right-hander into uphill climb
    [34, 4.5, 225],
    [118, 8.2, 268],
    [205, 11.5, 232],
    // Turn 2-3: Touge S-Bends ("Snake Esses")
    [245, 13.8, 148],
    [195, 15.2, 72],
    [232, 16.4, -10],
    [308, 15.0, -56],
    // Turn 4: Tight 180-degree Mountain Hairpin (Upper Peak)
    [348, 12.8, -142],
    [292, 10.6, -218],
    [206, 9.2, -196],
    [168, 8.4, -112],
    // Turn 5-6: Downhill Technical Chicane & Double-Apex Sweeper
    [112, 6.8, -68],
    [54, 5.0, -118],
    [82, 3.6, -205],
    [38, 2.2, -268],
    [-58, 1.8, -264],
    // Final Wide Banked Bowl onto Main Straight
    [-108, 2.4, -196],
    [-54, 1.6, -158],
  ];

  const curvePts = rawControlPoints.map(([x, y, z]) => new THREE.Vector3(x, y, z));
  const curve = new THREE.CatmullRomCurve3(curvePts, true, 'catmullrom', 0.48);
  const totalLength = curve.getLength(); // ~1780+ meters

  const SAMPLE_COUNT = 760;
  const samples: TrackSample[] = [];
  const worldUp = new THREE.Vector3(0, 1, 0);

  // First pass: positions, tangents, arc lengths
  const rawTangents: THREE.Vector3[] = [];
  for (let i = 0; i < SAMPLE_COUNT; i++) {
    const u = i / SAMPLE_COUNT;
    const pt = curve.getPointAt(u);
    const tan = curve.getTangentAt(u).normalize();
    rawTangents.push(tan);
    samples.push({
      point: pt,
      tangent: tan,
      right: new THREE.Vector3().crossVectors(tan, worldUp).normalize(),
      normal: new THREE.Vector3(0, 1, 0),
      curvature: 0,
      bankAngle: 0,
      arcLength: u * totalLength,
    });
  }

  // Second pass: signed horizontal curvature & smooth banking tilt
  const rawCurv = new Float32Array(SAMPLE_COUNT);
  for (let i = 0; i < SAMPLE_COUNT; i++) {
    const prev = rawTangents[(i - 2 + SAMPLE_COUNT) % SAMPLE_COUNT];
    const next = rawTangents[(i + 2) % SAMPLE_COUNT];
    // Horizontal cross product Y gives signed turn rate
    const crossY = prev.z * next.x - prev.x * next.z;
    rawCurv[i] = crossY;
  }

  for (let i = 0; i < SAMPLE_COUNT; i++) {
    // Smooth curvature over neighbor window
    let sum = 0;
    for (let k = -4; k <= 4; k++) {
      sum += rawCurv[(i + k + SAMPLE_COUNT) % SAMPLE_COUNT];
    }
    const avgCurv = sum / 9;
    const s = samples[i];
    s.curvature = avgCurv;
    // Gentle inward corner banking (up to ~6.5 degrees: outer edge raised, inner edge lowered)
    s.bankAngle = THREE.MathUtils.clamp(-avgCurv * 2.1, -0.115, 0.115);

    const flatRight = new THREE.Vector3().crossVectors(s.tangent, worldUp).normalize();
    const rotQ = new THREE.Quaternion().setFromAxisAngle(s.tangent, s.bankAngle);
    s.right = flatRight.clone().applyQuaternion(rotQ).normalize();
    s.normal = new THREE.Vector3().crossVectors(s.right, s.tangent).normalize();
  }

  // =========================================================================
  // 1. CONTINUOUS ASPHALT RIBBON + ROAD SHOULDER GRAVEL APRON
  // =========================================================================
  const buildTrackRibbonGeometry = (
    leftOffset: number,
    rightOffset: number,
    yOffset: number,
    uvVScale: number
  ): THREE.BufferGeometry => {
    const positions = new Float32Array((SAMPLE_COUNT + 1) * 2 * 3);
    const normals = new Float32Array((SAMPLE_COUNT + 1) * 2 * 3);
    const uvs = new Float32Array((SAMPLE_COUNT + 1) * 2 * 2);
    const indices: number[] = [];

    for (let i = 0; i <= SAMPLE_COUNT; i++) {
      const s = samples[i % SAMPLE_COUNT];
      const vCoord = (i / SAMPLE_COUNT) * uvVScale;

      const pL = s.point.clone().addScaledVector(s.right, leftOffset).addScaledVector(s.normal, yOffset);
      const pR = s.point.clone().addScaledVector(s.right, rightOffset).addScaledVector(s.normal, yOffset);

      const idx = i * 2;
      positions[idx * 3] = pL.x;
      positions[idx * 3 + 1] = pL.y;
      positions[idx * 3 + 2] = pL.z;
      positions[(idx + 1) * 3] = pR.x;
      positions[(idx + 1) * 3 + 1] = pR.y;
      positions[(idx + 1) * 3 + 2] = pR.z;

      normals[idx * 3] = s.normal.x;
      normals[idx * 3 + 1] = s.normal.y;
      normals[idx * 3 + 2] = s.normal.z;
      normals[(idx + 1) * 3] = s.normal.x;
      normals[(idx + 1) * 3 + 1] = s.normal.y;
      normals[(idx + 1) * 3 + 2] = s.normal.z;

      uvs[idx * 2] = 0;
      uvs[idx * 2 + 1] = vCoord;
      uvs[(idx + 1) * 2] = 1;
      uvs[(idx + 1) * 2 + 1] = vCoord;

      if (i < SAMPLE_COUNT) {
        const a = idx;
        const b = idx + 1;
        const c = idx + 2;
        const d = idx + 3;
        indices.push(a, b, c, b, d, c);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    return geo;
  };

  // Track material-swap & outline-visibility registries for Cel <-> Ultra Realistic switching
  const trackOutlines: THREE.Object3D[] = [];
  const trackSwaps: Array<{
    mesh: THREE.Mesh;
    cel: THREE.Material;
    realistic: THREE.Material;
  }> = [];

  // Asphalt Surface (Cel Toon vs Wet/Gloss Specular Physical Material)
  const asphaltTex = createAsphaltTexture(maxAnisotropy);
  const asphaltWetRoughTex = createAsphaltWetRoughnessTexture(maxAnisotropy);
  asphaltTex.repeat.set(1, 1);
  asphaltWetRoughTex.repeat.set(1, 1);
  const asphaltGeo = buildTrackRibbonGeometry(-roadHalfWidth, roadHalfWidth, 0.02, 110);
  const asphaltMat = new THREE.MeshToonMaterial({
    map: asphaltTex,
    gradientMap: softGrad,
  });
  const asphaltPhysMat = new THREE.MeshPhysicalMaterial({
    map: asphaltTex,
    roughnessMap: asphaltWetRoughTex,
    roughness: 0.42,
    metalness: 0.14,
    clearcoat: 0.56,
    clearcoatRoughness: 0.22,
    reflectivity: 0.88,
    envMapIntensity: 1.35,
  });
  const asphaltMesh = new THREE.Mesh(asphaltGeo, asphaltMat);
  asphaltMesh.receiveShadow = true;
  trackSwaps.push({ mesh: asphaltMesh, cel: asphaltMat, realistic: asphaltPhysMat });
  group.add(asphaltMesh);

  // Outer Runoff Shoulder Strip (cel-shaded concrete/earth apron between road & guardrails)
  const shoulderMat = new THREE.MeshToonMaterial({
    color: 0x5c6356,
    gradientMap: softGrad,
  });
  const shoulderPhysMat = new THREE.MeshStandardMaterial({
    color: 0x535a4e,
    roughness: 0.88,
    metalness: 0.04,
  });
  const leftShoulderGeo = buildTrackRibbonGeometry(-wallHalfWidth - 1.5, -roadHalfWidth, -0.02, 40);
  const rightShoulderGeo = buildTrackRibbonGeometry(roadHalfWidth, wallHalfWidth + 1.5, -0.02, 40);
  const lShoulder = new THREE.Mesh(leftShoulderGeo, shoulderMat);
  const rShoulder = new THREE.Mesh(rightShoulderGeo, shoulderMat);
  lShoulder.receiveShadow = true;
  rShoulder.receiveShadow = true;
  trackSwaps.push(
    { mesh: lShoulder, cel: shoulderMat, realistic: shoulderPhysMat },
    { mesh: rShoulder, cel: shoulderMat, realistic: shoulderPhysMat }
  );
  group.add(lShoulder, rShoulder);

  // Start / Finish Checkered Strip
  const sfTex = createStartFinishLineTexture(maxAnisotropy);
  const sfGeo = new THREE.PlaneGeometry(roadHalfWidth * 2 - 0.6, 4.2);
  sfGeo.rotateX(-Math.PI / 2);
  const sfMat = new THREE.MeshToonMaterial({
    map: sfTex,
    gradientMap: softGrad,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  const sfPhysMat = new THREE.MeshPhysicalMaterial({
    map: sfTex,
    roughness: 0.38,
    metalness: 0.08,
    clearcoat: 0.45,
    clearcoatRoughness: 0.28,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  const sfMesh = new THREE.Mesh(sfGeo, sfMat);
  const startSample = samples[25];
  sfMesh.position.copy(startSample.point).addScaledVector(startSample.normal, 0.035);
  sfMesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), startSample.tangent);
  trackSwaps.push({ mesh: sfMesh, cel: sfMat, realistic: sfPhysMat });
  group.add(sfMesh);

  // =========================================================================
  // 2. RED-AND-WHITE FIA CURBING ON CORNERS
  // =========================================================================
  const curbTex = createCurbTexture(maxAnisotropy);
  const curbMat = new THREE.MeshToonMaterial({
    map: curbTex,
    gradientMap: toonGrad,
  });
  const curbPhysMat = new THREE.MeshStandardMaterial({
    map: curbTex,
    roughness: 0.62,
    metalness: 0.05,
  });
  const curbOutlineMat = createInkOutlineMaterial(0.03, 0x101218);

  const buildCurbSegment = (startIdx: number, endIdx: number, sideSign: number) => {
    const count = endIdx - startIdx;
    if (count < 2) return;
    const positions = new Float32Array((count + 1) * 2 * 3);
    const normals = new Float32Array((count + 1) * 2 * 3);
    const uvs = new Float32Array((count + 1) * 2 * 2);
    const indices: number[] = [];

    const innerOff = sideSign * (roadHalfWidth - 0.1);
    const outerOff = sideSign * (roadHalfWidth + 1.35);

    for (let j = 0; j <= count; j++) {
      const s = samples[(startIdx + j) % SAMPLE_COUNT];
      const p1 = s.point.clone().addScaledVector(s.right, innerOff).addScaledVector(s.normal, 0.045);
      const p2 = s.point.clone().addScaledVector(s.right, outerOff).addScaledVector(s.normal, 0.11);

      const idx = j * 2;
      positions[idx * 3] = p1.x;
      positions[idx * 3 + 1] = p1.y;
      positions[idx * 3 + 2] = p1.z;
      positions[(idx + 1) * 3] = p2.x;
      positions[(idx + 1) * 3 + 1] = p2.y;
      positions[(idx + 1) * 3 + 2] = p2.z;

      normals[idx * 3] = s.normal.x;
      normals[idx * 3 + 1] = s.normal.y;
      normals[idx * 3 + 2] = s.normal.z;
      normals[(idx + 1) * 3] = s.normal.x;
      normals[(idx + 1) * 3 + 1] = s.normal.y;
      normals[(idx + 1) * 3 + 2] = s.normal.z;

      uvs[idx * 2] = 0;
      uvs[idx * 2 + 1] = j * 0.45;
      uvs[(idx + 1) * 2] = 1;
      uvs[(idx + 1) * 2 + 1] = j * 0.45;

      if (j < count) {
        if (sideSign > 0) {
          indices.push(idx, idx + 1, idx + 2, idx + 1, idx + 3, idx + 2);
        } else {
          indices.push(idx, idx + 2, idx + 1, idx + 1, idx + 2, idx + 3);
        }
      }
    }
    const cGeo = new THREE.BufferGeometry();
    cGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    cGeo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    cGeo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    cGeo.setIndex(indices);
    const curbMesh = new THREE.Mesh(cGeo, curbMat);
    curbMesh.receiveShadow = true;
    trackSwaps.push({ mesh: curbMesh, cel: curbMat, realistic: curbPhysMat });
    group.add(curbMesh);
  };

  // Detect corner runs and lay FIA curbing on both inner apex and outer exit
  let runStart = -1;
  for (let i = 0; i <= SAMPLE_COUNT; i++) {
    const isCorner = i < SAMPLE_COUNT && Math.abs(samples[i].curvature) > 0.015;
    if (isCorner && runStart === -1) {
      runStart = i;
    } else if (!isCorner && runStart !== -1) {
      if (i - runStart >= 5) {
        buildCurbSegment(Math.max(0, runStart - 2), Math.min(SAMPLE_COUNT - 1, i + 2), -1);
        buildCurbSegment(Math.max(0, runStart - 2), Math.min(SAMPLE_COUNT - 1, i + 2), 1);
      }
      runStart = -1;
    }
  }

  // =========================================================================
  // 3. ARMCO METAL GUARDRAILS WITH INK OUTLINES
  // =========================================================================
  const railMat = new THREE.MeshToonMaterial({
    color: 0xd0d7e2,
    gradientMap: toonGrad,
  });
  const railPhysMat = new THREE.MeshStandardMaterial({
    color: 0xcbd5e1,
    metalness: 0.86,
    roughness: 0.25,
    envMapIntensity: 1.5,
  });
  const postMat = new THREE.MeshToonMaterial({
    color: 0x3b4252,
    gradientMap: toonGrad,
  });
  const postPhysMat = new THREE.MeshStandardMaterial({
    color: 0x363d4d,
    metalness: 0.72,
    roughness: 0.42,
  });
  const railOutlineMat = createInkOutlineMaterial(0.032, 0x101218);

  const buildArmcoRail = (sideSign: number) => {
    const railOffset = sideSign * wallHalfWidth;
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i < SAMPLE_COUNT; i += 2) {
      const s = samples[i];
      pts.push(s.point.clone().addScaledVector(s.right, railOffset).addScaledVector(s.normal, 0.56));
    }
    const railCurve = new THREE.CatmullRomCurve3(pts, true);
    // Custom rectangular corrugated rail beam via Tube/extrusion profile
    const railGeo = new THREE.TubeGeometry(railCurve, SAMPLE_COUNT / 2, 0.16, 4, true);
    prepareSmoothOutlineGeometry(railGeo);
    const railMesh = new THREE.Mesh(railGeo, railMat);
    railMesh.castShadow = true;
    railMesh.receiveShadow = true;
    trackSwaps.push({ mesh: railMesh, cel: railMat, realistic: railPhysMat });
    group.add(railMesh);

    const railOut = new THREE.Mesh(railGeo, railOutlineMat);
    trackOutlines.push(railOut);
    group.add(railOut);
  };

  buildArmcoRail(-1);
  buildArmcoRail(1);

  // Instanced Guardrail Posts (both sides every ~4.5m)
  const postCountPerSide = Math.floor(SAMPLE_COUNT / 2);
  const totalPosts = postCountPerSide * 2;
  const postGeo = new THREE.BoxGeometry(0.14, 0.85, 0.14);
  prepareSmoothOutlineGeometry(postGeo);
  const postInst = new THREE.InstancedMesh(postGeo, postMat, totalPosts);
  const postOutInst = new THREE.InstancedMesh(postGeo, railOutlineMat, totalPosts);
  postInst.castShadow = true;
  trackSwaps.push({ mesh: postInst, cel: postMat, realistic: postPhysMat });
  trackOutlines.push(postOutInst);

  const dummy = new THREE.Object3D();
  let pIdx = 0;
  for (const sideSign of [-1, 1]) {
    for (let i = 0; i < SAMPLE_COUNT; i += 2) {
      if (pIdx >= totalPosts) break;
      const s = samples[i];
      const pos = s.point.clone().addScaledVector(s.right, sideSign * (wallHalfWidth + 0.14));
      dummy.position.set(pos.x, pos.y + 0.36, pos.z);
      dummy.lookAt(pos.clone().add(s.tangent));
      dummy.updateMatrix();
      postInst.setMatrixAt(pIdx, dummy.matrix);
      postOutInst.setMatrixAt(pIdx, dummy.matrix);
      pIdx++;
    }
  }
  postInst.instanceMatrix.needsUpdate = true;
  postOutInst.instanceMatrix.needsUpdate = true;
  postInst.computeBoundingSphere();
  postOutInst.computeBoundingSphere();
  group.add(postInst, postOutInst);

  // =========================================================================
  // 4. TIRE WALLS AT SHARP CORNERS (Red & White Stacked Drift Tires)
  // =========================================================================
  const tireWallTex = createTireWallTexture(maxAnisotropy);
  const tireStackGeo = new THREE.CylinderGeometry(0.46, 0.46, 0.72, 12);
  prepareSmoothOutlineGeometry(tireStackGeo);
  const tireStackMat = new THREE.MeshToonMaterial({
    map: tireWallTex,
    gradientMap: toonGrad,
  });
  const tireStackPhysMat = new THREE.MeshStandardMaterial({
    map: tireWallTex,
    roughness: 0.85,
    metalness: 0.05,
  });
  const tireWallMatrices: THREE.Matrix4[] = [];
  const tireWallColors: THREE.Color[] = [];

  for (let i = 0; i < SAMPLE_COUNT; i += 2) {
    const s = samples[i];
    if (Math.abs(s.curvature) > 0.042) {
      // Place tire wall on the OUTER side of the corner
      const outerSide = s.curvature > 0 ? 1 : -1;
      const pos = s.point
        .clone()
        .addScaledVector(s.right, outerSide * (wallHalfWidth - 0.65))
        .addScaledVector(s.normal, 0.36);
      dummy.position.copy(pos);
      dummy.rotation.set(0, Math.random() * 0.4, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      tireWallMatrices.push(dummy.matrix.clone());
      tireWallColors.push(new THREE.Color(i % 4 === 0 ? 0xe63946 : 0xf1f5f9));
    }
  }

  if (tireWallMatrices.length > 0) {
    const tireInst = new THREE.InstancedMesh(tireStackGeo, tireStackMat, tireWallMatrices.length);
    const tireOut = new THREE.InstancedMesh(tireStackGeo, curbOutlineMat, tireWallMatrices.length);
    tireInst.castShadow = true;
    tireInst.receiveShadow = true;
    for (let i = 0; i < tireWallMatrices.length; i++) {
      tireInst.setMatrixAt(i, tireWallMatrices[i]);
      tireOut.setMatrixAt(i, tireWallMatrices[i]);
      tireInst.setColorAt(i, tireWallColors[i]);
    }
    tireInst.instanceMatrix.needsUpdate = true;
    tireOut.instanceMatrix.needsUpdate = true;
    if (tireInst.instanceColor) tireInst.instanceColor.needsUpdate = true;
    tireInst.computeBoundingSphere();
    tireOut.computeBoundingSphere();
    trackSwaps.push({ mesh: tireInst, cel: tireStackMat, realistic: tireStackPhysMat });
    trackOutlines.push(tireOut);
    group.add(tireInst, tireOut);
  }

  // =========================================================================
  // 5. START/FINISH GANTRY & DRIFT CLIPPING-ZONE BANNERS
  // =========================================================================
  const gantryPillarMat = new THREE.MeshToonMaterial({ color: 0x2a2f3a, gradientMap: toonGrad });
  const gantryPillarPhysMat = new THREE.MeshStandardMaterial({
    color: 0x2a2f3a,
    metalness: 0.72,
    roughness: 0.36,
  });
  const registerTrackOutlinedGroup = (
    og: THREE.Group,
    celMat: THREE.Material,
    physMat: THREE.Material
  ) => {
    for (const child of og.children) {
      if ((child as THREE.Mesh).isMesh) {
        const m = child as THREE.Mesh;
        if (m.material === railOutlineMat) {
          trackOutlines.push(m);
        } else {
          trackSwaps.push({ mesh: m, cel: celMat, realistic: physMat });
        }
      }
    }
  };
  const buildGantry = (
    sampleIdx: number,
    title: string,
    subtitle: string,
    accentHex: string,
    height = 6.2
  ) => {
    const s = samples[sampleIdx % SAMPLE_COUNT];
    const gantryGroup = new THREE.Group();
    gantryGroup.position.copy(s.point);
    const yaw = Math.atan2(s.tangent.x, s.tangent.z);
    gantryGroup.rotation.y = yaw;

    const span = wallHalfWidth * 2 + 1.2;
    for (const side of [-1, 1]) {
      const colGeo = new THREE.BoxGeometry(0.45, height, 0.45);
      colGeo.translate(side * (span / 2), height / 2, 0);
      const col = createOutlinedMesh(colGeo, gantryPillarMat, 0.03, { outlineMat: railOutlineMat });
      registerTrackOutlinedGroup(col, gantryPillarMat, gantryPillarPhysMat);
      gantryGroup.add(col);
    }

    const trussGeo = new THREE.BoxGeometry(span + 0.6, 0.55, 0.55);
    trussGeo.translate(0, height - 0.3, 0);
    const truss = createOutlinedMesh(trussGeo, gantryPillarMat, 0.03, { outlineMat: railOutlineMat });
    registerTrackOutlinedGroup(truss, gantryPillarMat, gantryPillarPhysMat);
    gantryGroup.add(truss);

    const bannerTex = createBannerTexture(title, subtitle, accentHex, maxAnisotropy);
    const bannerMat = new THREE.MeshToonMaterial({
      map: bannerTex,
      gradientMap: softGrad,
      side: THREE.DoubleSide,
    });
    const bannerPhysMat = new THREE.MeshStandardMaterial({
      map: bannerTex,
      roughness: 0.45,
      metalness: 0.1,
      side: THREE.DoubleSide,
    });
    const bannerGeo = new THREE.BoxGeometry(span - 2.2, 2.0, 0.25);
    bannerGeo.translate(0, height - 1.4, 0);
    const banner = createOutlinedMesh(bannerGeo, bannerMat, 0.03, { outlineMat: railOutlineMat });
    registerTrackOutlinedGroup(banner, bannerMat, bannerPhysMat);
    gantryGroup.add(banner);

    group.add(gantryGroup);
  };

  buildGantry(25, 'TOUGE LEGENDS', 'MOUNTAIN CIRCUIT · DRIFT PARK', '#ef4444', 6.8);
  buildGantry(145, 'CLIP ZONE 01', 'HIGH SPEED ENTRY · HOLD ANGLE', '#f59e0b', 6.0);
  buildGantry(365, 'APEX HAIRPIN', 'OUTER WALL CLIP · FULL LOCK', '#ef4444', 6.0);
  buildGantry(545, 'SNAKE ESSES', 'SYNCHRONIZED TRANSITION', '#06b6d4', 6.0);

  // Road-surface glowing orange/amber Drift Clipping-Zone Strips + ClipZone data
  const clipZoneSampleIndices = [132, 215, 365, 455, 555, 665];
  const clipZones: ClipZone[] = [];
  const clipMat = new THREE.MeshBasicMaterial({
    color: 0xf59e0b,
    transparent: true,
    opacity: 0.78,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });

  clipZoneSampleIndices.forEach((sIdx, idx) => {
    const s = samples[sIdx];
    const outerSide = s.curvature >= 0 ? 1 : -1;
    const stripGeo = new THREE.PlaneGeometry(2.2, 18.0);
    stripGeo.rotateX(-Math.PI / 2);
    const strip = new THREE.Mesh(stripGeo, clipMat);
    const pos = s.point
      .clone()
      .addScaledVector(s.right, outerSide * (roadHalfWidth - 1.4))
      .addScaledVector(s.normal, 0.045);
    strip.position.copy(pos);
    strip.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), s.tangent);
    group.add(strip);

    // Trackside vertical clipping flag boards
    const boardTex = createBannerTexture('CLIP', `ZONE 0${idx + 1}`, '#f59e0b', maxAnisotropy);
    const boardMat = new THREE.MeshToonMaterial({ map: boardTex, gradientMap: softGrad });
    const boardPhysMat = new THREE.MeshStandardMaterial({
      map: boardTex,
      roughness: 0.48,
      metalness: 0.12,
    });
    const boardGeo = new THREE.BoxGeometry(0.18, 1.4, 3.6);
    const boardPos = s.point
      .clone()
      .addScaledVector(s.right, outerSide * (wallHalfWidth + 0.5))
      .addScaledVector(s.normal, 1.35);
    const boardGroup = createOutlinedMesh(boardGeo, boardMat, 0.025, { outlineMat: railOutlineMat });
    registerTrackOutlinedGroup(boardGroup, boardMat, boardPhysMat);
    boardGroup.position.copy(boardPos);
    boardGroup.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), s.tangent);
    group.add(boardGroup);

    clipZones.push({
      id: idx + 1,
      sampleIndex: sIdx,
      side: 'outer',
      center: pos,
      tangent: s.tangent.clone(),
      label: `CLIP ZONE 0${idx + 1}`,
    });
  });

  // =========================================================================
  // 6. SCULPTED CEL-SHADED MOUNTAIN TERRAIN (Conforming cleanly beneath road)
  // =========================================================================
  const terrainSize = 1150;
  const terrainSegs = 136;
  const terrainGeo = new THREE.PlaneGeometry(terrainSize, terrainSize, terrainSegs, terrainSegs);
  terrainGeo.rotateX(-Math.PI / 2);
  terrainGeo.translate(115, 0, -10); // center around track bounds

  const posAttr = terrainGeo.attributes.position;
  const colors = new Float32Array(posAttr.count * 3);
  const grassLow = new THREE.Color('#4b8c4a');
  const grassMid = new THREE.Color('#3b7843');
  const mountainRock = new THREE.Color('#5a6b6e');
  const tmpCol = new THREE.Color();

  // Precompute coarse spatial check against track samples
  for (let i = 0; i < posAttr.count; i++) {
    const vx = posAttr.getX(i);
    const vz = posAttr.getZ(i);

    let minDistSq = Infinity;
    let nearestY = 0;
    for (let s = 0; s < SAMPLE_COUNT; s += 2) {
      const sp = samples[s].point;
      const dx = vx - sp.x;
      const dz = vz - sp.z;
      const dSq = dx * dx + dz * dz;
      if (dSq < minDistSq) {
        minDistSq = dSq;
        nearestY = sp.y;
      }
    }

    const dist = Math.sqrt(minDistSq);
    // Natural rolling hills away from the roadbed
    const hillWave =
      Math.sin(vx * 0.015) * Math.cos(vz * 0.015) * 14.0 +
      Math.sin(vx * 0.038 + vz * 0.025) * 6.5 +
      Math.max(0, (dist - 42) * 0.14);

    // Outer mountain rim rises dramatically around the perimeter
    const rimDist = Math.hypot(vx - 115, vz + 10);
    const outerRidge = Math.max(0, (rimDist - 310) * 0.28);

    // Blend smoothly from exact roadbed under-clearance to mountain terrain
    const blend = THREE.MathUtils.smoothstep(dist, 13.5, 38.0);
    const roadUnderY = nearestY - 0.65;
    const naturalY = nearestY - 0.5 + hillWave + outerRidge;
    const finalY = THREE.MathUtils.lerp(roadUnderY, naturalY, blend);
    posAttr.setY(i, finalY);

    // Vertex color variation for stylized anime hillside bands
    if (finalY > 28) {
      tmpCol.copy(grassMid).lerp(mountainRock, THREE.MathUtils.clamp((finalY - 28) / 28, 0, 1));
    } else {
      tmpCol.copy(grassLow).lerp(grassMid, THREE.MathUtils.clamp((Math.sin(vx * 0.05) + 1) * 0.5, 0, 1));
    }
    colors[i * 3] = tmpCol.r;
    colors[i * 3 + 1] = tmpCol.g;
    colors[i * 3 + 2] = tmpCol.b;
  }

  terrainGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  terrainGeo.computeVertexNormals();

  const terrainMat = new THREE.MeshToonMaterial({
    vertexColors: true,
    gradientMap: softGrad,
  });
  const terrainPhysMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.02,
  });
  const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
  terrainMesh.receiveShadow = true;
  trackSwaps.push({ mesh: terrainMesh, cel: terrainMat, realistic: terrainPhysMat });
  group.add(terrainMesh);

  // =========================================================================
  // 7. LUSH CEL-SHADED PINE & SAKURA TREES (Instanced + Ink Outlines!)
  // =========================================================================
  const treeOutlineMat = createInkOutlineMaterial(0.055, 0x0e1016);
  const trunkMat = new THREE.MeshToonMaterial({ color: 0x5c3d2e, gradientMap: toonGrad });
  const trunkPhysMat = new THREE.MeshStandardMaterial({ color: 0x543829, roughness: 0.9, metalness: 0 });
  const pineMat = new THREE.MeshToonMaterial({ color: 0x2d6a4f, gradientMap: toonGrad });
  const pinePhysMat = new THREE.MeshStandardMaterial({ color: 0x2d6a4f, roughness: 0.78, metalness: 0 });
  const sakuraMat = new THREE.MeshToonMaterial({ color: 0xff8fab, gradientMap: toonGrad });
  const sakuraPhysMat = new THREE.MeshStandardMaterial({ color: 0xff8fab, roughness: 0.72, metalness: 0 });

  const treeCoords: Array<{ x: number; y: number; z: number; scale: number; isSakura: boolean }> = [];

  // Deterministic pseudo-random scatter around the hills outside track walls
  for (let i = 0; i < 650; i++) {
    const a = (Math.sin(i * 17.31) * 43758.5453) % 1;
    const b = (Math.sin(i * 91.73) * 19341.912) % 1;
    const tx = 115 + (Math.abs(a) - 0.5) * 760;
    const tz = -10 + (Math.abs(b) - 0.5) * 680;

    let minDistSq = Infinity;
    let nearestY = 0;
    for (let s = 0; s < SAMPLE_COUNT; s += 3) {
      const sp = samples[s].point;
      const dx = tx - sp.x;
      const dz = tz - sp.z;
      const dSq = dx * dx + dz * dz;
      if (dSq < minDistSq) {
        minDistSq = dSq;
        nearestY = sp.y;
      }
    }
    const dist = Math.sqrt(minDistSq);
    if (dist < 17.5 || dist > 280) continue;

    // Evaluate same terrain height function
    const hillWave =
      Math.sin(tx * 0.015) * Math.cos(tz * 0.015) * 14.0 +
      Math.sin(tx * 0.038 + tz * 0.025) * 6.5 +
      Math.max(0, (dist - 42) * 0.14);
    const rimDist = Math.hypot(tx - 115, tz + 10);
    const outerRidge = Math.max(0, (rimDist - 310) * 0.28);
    const blend = THREE.MathUtils.smoothstep(dist, 12.5, 36.0);
    const ty = THREE.MathUtils.lerp(nearestY - 0.35, nearestY - 0.5 + hillWave + outerRidge, blend);

    // Keep sakura clusters closer to trackside turns & pine groves up the hills
    const isSakura = (i % 3 === 0) && dist < 85;
    const scale = 0.85 + Math.abs(Math.sin(i * 5.7)) * 0.65;
    treeCoords.push({ x: tx, y: ty, z: tz, scale, isSakura });
  }

  const pines = treeCoords.filter((t) => !t.isSakura);
  const sakuras = treeCoords.filter((t) => t.isSakura);

  // Helper to bucket trees into a 4x4 spatial grid so frustum culling skips distant clusters
  const chunkTrees = (list: typeof treeCoords): Array<typeof treeCoords> => {
    const gridCols = 4;
    const minX = 115 - 380;
    const spanX = 760;
    const minZ = -10 - 340;
    const spanZ = 680;
    const buckets: Array<typeof treeCoords> = Array.from({ length: gridCols * gridCols }, () => []);
    for (const t of list) {
      const cx = Math.min(gridCols - 1, Math.max(0, Math.floor(((t.x - minX) / spanX) * gridCols)));
      const cz = Math.min(gridCols - 1, Math.max(0, Math.floor(((t.z - minZ) / spanZ) * gridCols)));
      buckets[cz * gridCols + cx].push(t);
    }
    return buckets.filter((b) => b.length > 0);
  };

  // Multi-tiered Pine Tree Geometry (Spatial-chunked & frustum-culled InstancedMeshes)
  if (pines.length > 0) {
    const trunkGeo = new THREE.CylinderGeometry(0.24, 0.38, 2.2, 7);
    trunkGeo.translate(0, 1.1, 0);
    prepareSmoothOutlineGeometry(trunkGeo);

    const cone1 = new THREE.ConeGeometry(2.1, 3.0, 8);
    cone1.translate(0, 3.2, 0);
    const cone2 = new THREE.ConeGeometry(1.6, 2.6, 8);
    cone2.translate(0, 4.9, 0);
    const cone3 = new THREE.ConeGeometry(1.05, 2.2, 8);
    cone3.translate(0, 6.4, 0);
    prepareSmoothOutlineGeometry(cone1);
    prepareSmoothOutlineGeometry(cone2);
    prepareSmoothOutlineGeometry(cone3);

    const pColor = new THREE.Color();
    for (const cluster of chunkTrees(pines)) {
      const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, cluster.length);
      const trunkOut = new THREE.InstancedMesh(trunkGeo, treeOutlineMat, cluster.length);
      const c1Inst = new THREE.InstancedMesh(cone1, pineMat, cluster.length);
      const c1Out = new THREE.InstancedMesh(cone1, treeOutlineMat, cluster.length);
      const c2Inst = new THREE.InstancedMesh(cone2, pineMat, cluster.length);
      const c2Out = new THREE.InstancedMesh(cone2, treeOutlineMat, cluster.length);
      const c3Inst = new THREE.InstancedMesh(cone3, pineMat, cluster.length);
      const c3Out = new THREE.InstancedMesh(cone3, treeOutlineMat, cluster.length);

      c1Inst.castShadow = true;
      c2Inst.castShadow = true;

      cluster.forEach((t, idx) => {
        dummy.position.set(t.x, t.y, t.z);
        dummy.rotation.set(0, (t.x + t.z) * 0.17, 0);
        dummy.scale.setScalar(t.scale);
        dummy.updateMatrix();
        trunkInst.setMatrixAt(idx, dummy.matrix);
        trunkOut.setMatrixAt(idx, dummy.matrix);
        c1Inst.setMatrixAt(idx, dummy.matrix);
        c1Out.setMatrixAt(idx, dummy.matrix);
        c2Inst.setMatrixAt(idx, dummy.matrix);
        c2Out.setMatrixAt(idx, dummy.matrix);
        c3Inst.setMatrixAt(idx, dummy.matrix);
        c3Out.setMatrixAt(idx, dummy.matrix);

        pColor.set(idx % 2 === 0 ? 0x2d6a4f : 0x40916c);
        c1Inst.setColorAt(idx, pColor);
        c2Inst.setColorAt(idx, pColor);
        c3Inst.setColorAt(idx, pColor);
      });

      trackSwaps.push(
        { mesh: trunkInst, cel: trunkMat, realistic: trunkPhysMat },
        { mesh: c1Inst, cel: pineMat, realistic: pinePhysMat },
        { mesh: c2Inst, cel: pineMat, realistic: pinePhysMat },
        { mesh: c3Inst, cel: pineMat, realistic: pinePhysMat }
      );
      trackOutlines.push(trunkOut, c1Out, c2Out, c3Out);

      for (const m of [trunkInst, trunkOut, c1Inst, c1Out, c2Inst, c2Out, c3Inst, c3Out]) {
        m.frustumCulled = true;
        m.instanceMatrix.needsUpdate = true;
        if (m.instanceColor) m.instanceColor.needsUpdate = true;
        m.computeBoundingSphere();
        group.add(m);
      }
    }
  }

  // Cel-Shaded Sakura Trees (Spatial-chunked & frustum-culled InstancedMeshes)
  if (sakuras.length > 0) {
    const sTrunkGeo = new THREE.CylinderGeometry(0.22, 0.38, 2.5, 7);
    sTrunkGeo.translate(0, 1.25, 0);
    prepareSmoothOutlineGeometry(sTrunkGeo);

    const puffA = new THREE.DodecahedronGeometry(1.75, 1);
    puffA.translate(0, 3.6, 0);
    const puffB = new THREE.DodecahedronGeometry(1.3, 1);
    puffB.translate(1.05, 3.2, 0.45);
    const puffC = new THREE.DodecahedronGeometry(1.25, 1);
    puffC.translate(-0.95, 3.3, -0.5);
    prepareSmoothOutlineGeometry(puffA);
    prepareSmoothOutlineGeometry(puffB);
    prepareSmoothOutlineGeometry(puffC);

    const sColor = new THREE.Color();
    for (const cluster of chunkTrees(sakuras)) {
      const sTrunkInst = new THREE.InstancedMesh(sTrunkGeo, trunkMat, cluster.length);
      const sTrunkOut = new THREE.InstancedMesh(sTrunkGeo, treeOutlineMat, cluster.length);
      const pAInst = new THREE.InstancedMesh(puffA, sakuraMat, cluster.length);
      const pAOut = new THREE.InstancedMesh(puffA, treeOutlineMat, cluster.length);
      const pBInst = new THREE.InstancedMesh(puffB, sakuraMat, cluster.length);
      const pBOut = new THREE.InstancedMesh(puffB, treeOutlineMat, cluster.length);
      const pCInst = new THREE.InstancedMesh(puffC, sakuraMat, cluster.length);
      const pCOut = new THREE.InstancedMesh(puffC, treeOutlineMat, cluster.length);

      pAInst.castShadow = true;

      cluster.forEach((t, idx) => {
        dummy.position.set(t.x, t.y, t.z);
        dummy.rotation.set(0, (t.x - t.z) * 0.21, 0);
        dummy.scale.setScalar(t.scale);
        dummy.updateMatrix();

        sTrunkInst.setMatrixAt(idx, dummy.matrix);
        sTrunkOut.setMatrixAt(idx, dummy.matrix);
        pAInst.setMatrixAt(idx, dummy.matrix);
        pAOut.setMatrixAt(idx, dummy.matrix);
        pBInst.setMatrixAt(idx, dummy.matrix);
        pBOut.setMatrixAt(idx, dummy.matrix);
        pCInst.setMatrixAt(idx, dummy.matrix);
        pCOut.setMatrixAt(idx, dummy.matrix);

        sColor.set(idx % 3 === 0 ? 0xff7597 : idx % 3 === 1 ? 0xff9ebb : 0xffb3c6);
        pAInst.setColorAt(idx, sColor);
        pBInst.setColorAt(idx, sColor);
        pCInst.setColorAt(idx, sColor);
      });

      trackSwaps.push(
        { mesh: sTrunkInst, cel: trunkMat, realistic: trunkPhysMat },
        { mesh: pAInst, cel: sakuraMat, realistic: sakuraPhysMat },
        { mesh: pBInst, cel: sakuraMat, realistic: sakuraPhysMat },
        { mesh: pCInst, cel: sakuraMat, realistic: sakuraPhysMat }
      );
      trackOutlines.push(sTrunkOut, pAOut, pBOut, pCOut);

      for (const m of [sTrunkInst, sTrunkOut, pAInst, pAOut, pBInst, pBOut, pCInst, pCOut]) {
        m.frustumCulled = true;
        m.instanceMatrix.needsUpdate = true;
        if (m.instanceColor) m.instanceColor.needsUpdate = true;
        m.computeBoundingSphere();
        group.add(m);
      }
    }
  }

  // Pre-allocated raycaster & scratch vectors for exact road-mesh surface height snapping
  const surfaceRaycaster = new THREE.Raycaster();
  const rayOrigin = new THREE.Vector3();
  const rayDir = new THREE.Vector3(0, -1, 0);
  const drivableMeshes: THREE.Object3D[] = [asphaltMesh, lShoulder, rShoulder];
  // Ensure world matrices on road meshes are ready immediately (before first render!)
  asphaltMesh.updateMatrixWorld(true);
  lShoulder.updateMatrixWorld(true);
  rShoulder.updateMatrixWorld(true);

  const _interpPt = new THREE.Vector3();
  const _interpRight = new THREE.Vector3();
  const _interpNorm = new THREE.Vector3();
  const _hits: THREE.Intersection[] = [];

  // Continuous segment-interpolated spline + downward Raycaster onto actual asphalt/shoulder meshes
  const querySurface = (x: number, z: number, hintIdx?: number) => {
    let bestIdx = 0;
    let bestDistSq = Infinity;

    if (hintIdx !== undefined) {
      const windowRadius = 35;
      for (let k = -windowRadius; k <= windowRadius; k++) {
        const idx = (hintIdx + k + SAMPLE_COUNT) % SAMPLE_COUNT;
        const p = samples[idx].point;
        const dx = x - p.x;
        const dz = z - p.z;
        const dSq = dx * dx + dz * dz;
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestIdx = idx;
        }
      }
    }

    if (bestDistSq > 48 * 48 || hintIdx === undefined) {
      for (let i = 0; i < SAMPLE_COUNT; i++) {
        const p = samples[i].point;
        const dx = x - p.x;
        const dz = z - p.z;
        const dSq = dx * dx + dz * dz;
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestIdx = i;
        }
      }
    }

    const s0 = samples[bestIdx];
    const relX = x - s0.point.x;
    const relZ = z - s0.point.z;

    // Continuous projection fraction along tangent between adjacent spline samples
    const prevS = samples[(bestIdx - 1 + SAMPLE_COUNT) % SAMPLE_COUNT];
    const nextS = samples[(bestIdx + 1) % SAMPLE_COUNT];
    const segDot = relX * s0.tangent.x + relZ * s0.tangent.z;
    let sA = s0;
    let sB = nextS;
    let frac = 0;
    if (segDot < 0) {
      sA = prevS;
      sB = s0;
      const segLen = Math.max(0.1, sB.point.distanceTo(sA.point));
      frac = THREE.MathUtils.clamp(1 + segDot / segLen, 0, 1);
    } else {
      const segLen = Math.max(0.1, sB.point.distanceTo(sA.point));
      frac = THREE.MathUtils.clamp(segDot / segLen, 0, 1);
    }

    _interpPt.lerpVectors(sA.point, sB.point, frac);
    _interpRight.lerpVectors(sA.right, sB.right, frac).normalize();
    _interpNorm.lerpVectors(sA.normal, sB.normal, frac).normalize();

    const lateralOffset = (x - _interpPt.x) * _interpRight.x + (z - _interpPt.z) * _interpRight.z;
    // Exact ribbon formula Y: point.y + lateralOffset * right.y + 0.02 * normal.y
    const ribbonOffset = Math.abs(lateralOffset) <= roadHalfWidth ? 0.02 : -0.02;
    let surfaceY = _interpPt.y + lateralOffset * _interpRight.y + ribbonOffset * _interpNorm.y;

    // Downward Raycaster directly onto rendered asphalt/shoulder triangles for 100% flush contact!
    rayOrigin.set(x, _interpPt.y + 8.0, z);
    surfaceRaycaster.set(rayOrigin, rayDir);
    surfaceRaycaster.far = 20.0;
    _hits.length = 0;
    surfaceRaycaster.intersectObjects(drivableMeshes, false, _hits);
    if (_hits.length > 0) {
      surfaceY = _hits[0].point.y;
      if (_hits[0].face) {
        _interpNorm.copy(_hits[0].face.normal).normalize();
      }
    }

    return {
      sampleIndex: bestIdx,
      sample: s0,
      lateralOffset,
      surfaceY,
      surfaceNormal: _interpNorm.clone(),
      progress: bestIdx / SAMPLE_COUNT,
    };
  };

  return {
    group,
    curve,
    samples,
    totalLength,
    roadHalfWidth,
    wallHalfWidth,
    startSampleIndex: 25,
    clipZones,
    querySurface,
    setShadingMode: (mode: ShadingMode) => {
      const isReal = mode === 'realistic';
      for (const obj of trackOutlines) obj.visible = !isReal;
      for (const s of trackSwaps) {
        s.mesh.material = isReal ? s.realistic : s.cel;
      }
    },
    dispose: () => {
      group.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          m.geometry.dispose();
          if (Array.isArray(m.material)) m.material.forEach((mat) => mat.dispose());
          else m.material.dispose();
        }
      });
      for (const s of trackSwaps) {
        s.cel.dispose();
        s.realistic.dispose();
      }
      asphaltTex.dispose();
      asphaltWetRoughTex.dispose();
      curbTex.dispose();
      sfTex.dispose();
      tireWallTex.dispose();
    },
  };
}
