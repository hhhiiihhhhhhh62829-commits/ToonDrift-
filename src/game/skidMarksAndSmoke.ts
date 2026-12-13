import * as THREE from 'three';
import { ShadingMode, SmokeQuality } from './types';

const MAX_SKID_QUADS = 6500;

export class SkidMarkSystem {
  public readonly mesh: THREE.Mesh;
  private positions: Float32Array;
  private colors: Float32Array;
  private headQuad = 0;
  private lastLeft = new THREE.Vector3();
  private lastRight = new THREE.Vector3();
  private hasPrevLeft = false;
  private hasPrevRight = false;

  private readonly _dir = new THREE.Vector3();
  private readonly _side = new THREE.Vector3();
  private readonly _up = new THREE.Vector3(0, 1, 0);

  constructor() {
    const vertCount = MAX_SKID_QUADS * 4;
    this.positions = new Float32Array(vertCount * 3);
    this.colors = new Float32Array(vertCount * 4);
    const indices = new Uint32Array(MAX_SKID_QUADS * 6);

    for (let i = 0; i < MAX_SKID_QUADS; i++) {
      const v = i * 4;
      const idx = i * 6;
      indices[idx] = v;
      indices[idx + 1] = v + 1;
      indices[idx + 2] = v + 2;
      indices[idx + 3] = v + 1;
      indices[idx + 4] = v + 3;
      indices[idx + 5] = v + 2;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(this.colors, 4));
    geo.setIndex(new THREE.BufferAttribute(indices, 1));

    const mat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });

    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
  }

  private emitQuad(p0: THREE.Vector3, p1: THREE.Vector3, halfWidth: number, alpha: number) {
    this._dir.subVectors(p1, p0);
    const len = this._dir.length();
    if (len < 0.08 || len > 4.5) return;
    this._dir.divideScalar(len);
    this._side.crossVectors(this._dir, this._up).normalize().multiplyScalar(halfWidth);

    const vBase = this.headQuad * 4;
    const p = this.positions;
    const c = this.colors;

    p[vBase * 3] = p0.x - this._side.x;
    p[vBase * 3 + 1] = p0.y;
    p[vBase * 3 + 2] = p0.z - this._side.z;

    p[(vBase + 1) * 3] = p0.x + this._side.x;
    p[(vBase + 1) * 3 + 1] = p0.y;
    p[(vBase + 1) * 3 + 2] = p0.z + this._side.z;

    p[(vBase + 2) * 3] = p1.x - this._side.x;
    p[(vBase + 2) * 3 + 1] = p1.y;
    p[(vBase + 2) * 3 + 2] = p1.z - this._side.z;

    p[(vBase + 3) * 3] = p1.x + this._side.x;
    p[(vBase + 3) * 3 + 1] = p1.y;
    p[(vBase + 3) * 3 + 2] = p1.z + this._side.z;

    for (let k = 0; k < 4; k++) {
      const ci = (vBase + k) * 4;
      c[ci] = 0.05;
      c[ci + 1] = 0.06;
      c[ci + 2] = 0.08;
      c[ci + 3] = alpha;
    }

    this.headQuad = (this.headQuad + 1) % MAX_SKID_QUADS;
  }

  public updateWheelPair(
    emitting: boolean,
    leftPos: THREE.Vector3,
    rightPos: THREE.Vector3,
    intensity: number
  ) {
    if (!emitting) {
      this.hasPrevLeft = false;
      this.hasPrevRight = false;
      return;
    }

    const alpha = THREE.MathUtils.clamp(intensity, 0.3, 0.9);
    if (this.hasPrevLeft) {
      if (this.lastLeft.distanceToSquared(leftPos) > 0.04) {
        this.emitQuad(this.lastLeft, leftPos, 0.15, alpha);
        this.lastLeft.copy(leftPos);
      }
    } else {
      this.lastLeft.copy(leftPos);
      this.hasPrevLeft = true;
    }

    if (this.hasPrevRight) {
      if (this.lastRight.distanceToSquared(rightPos) > 0.04) {
        this.emitQuad(this.lastRight, rightPos, 0.15, alpha);
        this.lastRight.copy(rightPos);
      }
    } else {
      this.lastRight.copy(rightPos);
      this.hasPrevRight = true;
    }

    const posAttr = this.mesh.geometry.attributes.position as THREE.BufferAttribute;
    const colAttr = this.mesh.geometry.attributes.color as THREE.BufferAttribute;
    posAttr.needsUpdate = true;
    colAttr.needsUpdate = true;
  }

  public clear() {
    this.positions.fill(0);
    this.colors.fill(0);
    this.headQuad = 0;
    this.hasPrevLeft = false;
    this.hasPrevRight = false;
    (this.mesh.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (this.mesh.geometry.attributes.color as THREE.BufferAttribute).needsUpdate = true;
  }

  public dispose() {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}

interface SmokeParticle {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  age: number;
  life: number;
  baseScale: number;
  spin: number;
  rotZ: number;
  shade: number;
}

// Strictly capped lag-free tire smoke pool across the entire scene (45-60 range)
const MAX_SMOKE = 56;

function createSmokeSpriteTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.clearRect(0, 0, size, size);

  // Overlapping cel-shaded manga cloud lobes
  const lobes: Array<[number, number, number]> = [
    [64, 66, 36],
    [42, 68, 25],
    [86, 68, 24],
    [52, 46, 25],
    [78, 48, 23],
  ];

  // Crisp dark cartoon outer ink contour
  ctx.fillStyle = 'rgba(20, 26, 36, 0.72)';
  for (const [cx, cy, r] of lobes) {
    ctx.beginPath();
    ctx.arc(cx, cy, r + 3.5, 0, Math.PI * 2);
    ctx.fill();
  }

  // Cool mid-tone cel shadow base
  ctx.fillStyle = '#dbe4ef';
  for (const [cx, cy, r] of lobes) {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Bright top-lit manga white highlight core
  ctx.fillStyle = '#ffffff';
  const highlights: Array<[number, number, number]> = [
    [62, 60, 29],
    [44, 62, 18],
    [82, 62, 17],
    [53, 44, 19],
    [76, 46, 17],
  ];
  for (const [cx, cy, r] of highlights) {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Soft outer rim feathering via destination-in radial gradient
  ctx.globalCompositeOperation = 'destination-in';
  const mask = ctx.createRadialGradient(64, 62, 16, 64, 64, 60);
  mask.addColorStop(0, 'rgba(255,255,255,1)');
  mask.addColorStop(0.75, 'rgba(255,255,255,0.92)');
  mask.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = mask;
  ctx.fillRect(0, 0, size, size);
  ctx.globalCompositeOperation = 'source-over';

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

const SMOKE_QUALITY_CONFIG: Record<SmokeQuality, { maxPool: number; spawnRateMult: number }> = {
  low: { maxPool: 20, spawnRateMult: 0.45 },
  medium: { maxPool: 38, spawnRateMult: 0.72 },
  high: { maxPool: 56, spawnRateMult: 1.0 },
};

export class TireSmokeSystem {
  public readonly mesh: THREE.InstancedMesh;
  private readonly spriteTexture: THREE.CanvasTexture;
  private particles: SmokeParticle[] = [];
  private cursor = 0;
  private spawnTimer = 0;
  private activeCap = MAX_SMOKE;
  private spawnRateMult = 1.0;
  private readonly _dummy = new THREE.Object3D();
  private readonly _color = new THREE.Color();
  private readonly _rollQuat = new THREE.Quaternion();
  private readonly _zAxis = new THREE.Vector3(0, 0, 1);

  constructor() {
    this.spriteTexture = createSmokeSpriteTexture();
    const geo = new THREE.PlaneGeometry(1.32, 1.32);
    const mat = new THREE.MeshBasicMaterial({
      map: this.spriteTexture,
      color: 0xffffff,
      transparent: true,
      opacity: 0.86,
      alphaTest: 0.04,
      depthWrite: false,
    });
    this.mesh = new THREE.InstancedMesh(geo, mat, MAX_SMOKE);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;

    for (let i = 0; i < MAX_SMOKE; i++) {
      this.particles.push({
        active: false,
        pos: new THREE.Vector3(0, -100, 0),
        vel: new THREE.Vector3(),
        age: 0,
        life: 0.65,
        baseScale: 1,
        spin: (Math.random() - 0.5) * 1.8,
        rotZ: Math.random() * Math.PI * 2,
        shade: 1,
      });
      this._dummy.position.set(0, -100, 0);
      this._dummy.scale.setScalar(0.0001);
      this._dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this._dummy.matrix);
      this.mesh.setColorAt(i, this._color.setHex(0xffffff));
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  public setQuality(quality: SmokeQuality) {
    const cfg = SMOKE_QUALITY_CONFIG[quality];
    this.activeCap = cfg.maxPool;
    this.spawnRateMult = cfg.spawnRateMult;
    this.cursor = this.cursor % this.activeCap;
    // Deactivate particles beyond activeCap cleanly
    for (let i = this.activeCap; i < MAX_SMOKE; i++) {
      if (this.particles[i].active) {
        this.particles[i].active = false;
        this._dummy.position.set(0, -100, 0);
        this._dummy.scale.setScalar(0.0001);
        this._dummy.updateMatrix();
        this.mesh.setMatrixAt(i, this._dummy.matrix);
      }
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  public setShadingMode(mode: ShadingMode) {
    const mat = this.mesh.material as THREE.MeshBasicMaterial;
    mat.opacity = mode === 'realistic' ? 0.68 : 0.86;
    mat.needsUpdate = true;
  }

  public emitCluster(pos: THREE.Vector3, carVel: THREE.Vector3, intensity: number, puffs = 1) {
    const count = Math.min(2, Math.max(1, puffs));
    for (let k = 0; k < count; k++) {
      const idx = this.cursor;
      this.cursor = (this.cursor + 1) % this.activeCap;
      const p = this.particles[idx];

      p.active = true;
      p.pos.set(
        pos.x + (Math.random() - 0.5) * 0.36,
        pos.y + 0.24 + Math.random() * 0.16,
        pos.z + (Math.random() - 0.5) * 0.36
      );
      p.vel.set(
        carVel.x * 0.12 + (Math.random() - 0.5) * 2.2,
        0.85 + Math.random() * 0.95,
        carVel.z * 0.12 + (Math.random() - 0.5) * 2.2
      );
      p.age = 0;
      p.life = 0.52 + Math.random() * 0.28; // Fast fade-out so pooled smoke stays lag-free
      p.baseScale = 0.72 + intensity * 0.65 + Math.random() * 0.22;
      p.spin = (Math.random() - 0.5) * 1.8;
      p.rotZ = Math.random() * Math.PI * 2;
      p.shade = 0.94 + Math.random() * 0.06;

      this._color.setRGB(p.shade, p.shade, 1.0);
      this.mesh.setColorAt(idx, this._color);
    }
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  public update(
    dt: number,
    emitting: boolean,
    leftTire: THREE.Vector3,
    rightTire: THREE.Vector3,
    carVel: THREE.Vector3,
    intensity: number,
    cameraQuat: THREE.Quaternion
  ) {
    if (emitting) {
      // Scaled cleanly by Smoke Quality setting (Low / Medium / High)
      this.spawnTimer += dt * (16 + intensity * 12) * this.spawnRateMult;
      while (this.spawnTimer >= 1) {
        this.spawnTimer -= 1;
        this.emitCluster(leftTire, carVel, intensity, 1);
        this.emitCluster(rightTire, carVel, intensity, 1);
      }
    }

    let anyUpdated = false;
    for (let i = 0; i < MAX_SMOKE; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      anyUpdated = true;
      p.age += dt;
      if (p.age >= p.life) {
        p.active = false;
        this._dummy.position.set(0, -100, 0);
        this._dummy.scale.setScalar(0.0001);
        this._dummy.updateMatrix();
        this.mesh.setMatrixAt(i, this._dummy.matrix);
        continue;
      }

      const t = p.age / p.life;
      p.pos.addScaledVector(p.vel, dt);
      const horizDecay = Math.exp(-3.2 * dt);
      p.vel.x *= horizDecay;
      p.vel.z *= horizDecay;
      p.vel.y *= Math.exp(-1.4 * dt);

      // Fast billow expansion followed by rapid smooth fade-shrink in final 40%
      const expand = 0.68 + Math.pow(t, 0.52) * 1.95;
      const fadeShrink = t > 0.58 ? Math.max(0.001, 1 - (t - 0.58) / 0.42) : 1;
      const scale = p.baseScale * expand * fadeShrink;

      this._dummy.position.copy(p.pos);
      this._rollQuat.setFromAxisAngle(this._zAxis, p.rotZ + p.age * p.spin);
      this._dummy.quaternion.copy(cameraQuat).multiply(this._rollQuat);
      this._dummy.scale.setScalar(Math.max(0.001, scale));
      this._dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this._dummy.matrix);
    }

    if (anyUpdated) {
      this.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  public dispose() {
    this.spriteTexture.dispose();
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}

interface SparkParticle {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  age: number;
  life: number;
}

const MAX_SPARKS = 96;

export class CollisionSparkSystem {
  public readonly mesh: THREE.InstancedMesh;
  private particles: SparkParticle[] = [];
  private cursor = 0;
  private readonly _dummy = new THREE.Object3D();
  private readonly _color = new THREE.Color();
  private readonly _lookTarget = new THREE.Vector3();

  constructor() {
    // Elongated cel-shaded spark bolt
    const geo = new THREE.BoxGeometry(0.045, 0.045, 0.42);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
    });
    this.mesh = new THREE.InstancedMesh(geo, mat, MAX_SPARKS);
    this.mesh.frustumCulled = false;

    for (let i = 0; i < MAX_SPARKS; i++) {
      this.particles.push({
        active: false,
        pos: new THREE.Vector3(0, -100, 0),
        vel: new THREE.Vector3(),
        age: 0,
        life: 0.35,
      });
      this._dummy.position.set(0, -100, 0);
      this._dummy.scale.setScalar(0.001);
      this._dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this._dummy.matrix);
      this.mesh.setColorAt(i, this._color.setHex(0xffb703));
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  public burst(origin: THREE.Vector3, baseVel: THREE.Vector3, count = 16) {
    for (let i = 0; i < count; i++) {
      const p = this.particles[this.cursor];
      this.cursor = (this.cursor + 1) % MAX_SPARKS;

      p.active = true;
      p.pos.copy(origin);
      p.pos.y += 0.35 + Math.random() * 0.35;
      p.vel.set(
        baseVel.x * 0.35 + (Math.random() - 0.5) * 14,
        2.5 + Math.random() * 7.5,
        baseVel.z * 0.35 + (Math.random() - 0.5) * 14
      );
      p.age = 0;
      p.life = 0.22 + Math.random() * 0.24;

      this._color.setHex(i % 3 === 0 ? 0xfef08a : i % 3 === 1 ? 0xf97316 : 0xfacc15);
      this.mesh.setColorAt(this.cursor, this._color);
    }
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  public update(dt: number) {
    let anyActive = false;
    for (let i = 0; i < MAX_SPARKS; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      anyActive = true;
      p.age += dt;
      if (p.age >= p.life) {
        p.active = false;
        this._dummy.position.set(0, -100, 0);
        this._dummy.scale.setScalar(0.001);
        this._dummy.updateMatrix();
        this.mesh.setMatrixAt(i, this._dummy.matrix);
        continue;
      }

      p.vel.y -= 22.0 * dt;
      p.pos.addScaledVector(p.vel, dt);

      const t = p.age / p.life;
      this._dummy.position.copy(p.pos);
      this._lookTarget.copy(p.pos).add(p.vel);
      this._dummy.lookAt(this._lookTarget);
      this._dummy.scale.set(1, 1, Math.max(0.15, 1.3 - t));
      this._dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this._dummy.matrix);
    }
    if (anyActive) {
      this.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  public dispose() {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}

const MAX_PETALS = 90;

export class SakuraPetalSystem {
  public readonly mesh: THREE.InstancedMesh;
  private offsets: Float32Array;
  private readonly _dummy = new THREE.Object3D();

  constructor() {
    const geo = new THREE.PlaneGeometry(0.16, 0.11);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffa6c1,
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.InstancedMesh(geo, mat, MAX_PETALS);
    this.mesh.frustumCulled = false;
    this.offsets = new Float32Array(MAX_PETALS * 4);
    for (let i = 0; i < MAX_PETALS; i++) {
      this.offsets[i * 4] = (Math.random() - 0.5) * 46;
      this.offsets[i * 4 + 1] = Math.random() * 14 + 1;
      this.offsets[i * 4 + 2] = (Math.random() - 0.5) * 46;
      this.offsets[i * 4 + 3] = Math.random() * Math.PI * 2;
    }
  }

  public update(dt: number, elapsed: number, focusPos: THREE.Vector3) {
    for (let i = 0; i < MAX_PETALS; i++) {
      const idx = i * 4;
      let ox = this.offsets[idx];
      let oy = this.offsets[idx + 1];
      let oz = this.offsets[idx + 2];
      const phase = this.offsets[idx + 3];

      oy -= dt * 1.35;
      ox += Math.sin(elapsed * 1.4 + phase) * dt * 1.8;
      oz += Math.cos(elapsed * 1.1 + phase) * dt * 1.4;
      if (oy < -1) oy = 14;

      this.offsets[idx] = ox;
      this.offsets[idx + 1] = oy;
      this.offsets[idx + 2] = oz;

      this._dummy.position.set(focusPos.x + ox, focusPos.y + oy, focusPos.z + oz);
      this._dummy.rotation.set(elapsed * 2.1 + phase, elapsed * 1.7 + phase, elapsed + phase);
      this._dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this._dummy.matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  public dispose() {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
