import * as THREE from 'three';
import { TrackData } from './trackBuilder';
import {
  ControlsState,
  DriftTelemetry,
  GameMode,
  GearValue,
  P2PRole,
  P2PSubMode,
  RemoteCarPacket,
  TandemHeat,
  TransmissionMode,
} from './types';

export interface CarPhysicsState {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  yaw: number;
  yawRate: number;
  steerAngle: number;
  speedMs: number;
  slipAngleRad: number;
  frontWheelSpin: number;
  rearWheelSpin: number;
  pitchRad: number;
  rollRad: number;
  surfaceSampleIdx: number;
  surfaceNormal: THREE.Vector3;
  isDrifting: boolean;
  isBraking: boolean;
  isHandbrake: boolean;
  offRoad: boolean;
  frontDamage: number;
  rearDamage: number;
}

export interface PhysicsEvents {
  backfireTriggered: boolean;
  turboBovTriggered: boolean;
  impacts: Array<{ pos: THREE.Vector3; vel: THREE.Vector3; intensity: number }>;
}

const ROAD_TIRE_CLEARANCE = 0.012;
const DRIFT_ATTACK_DURATION = 90;

interface GearSpec {
  ratio: number;
  maxSpeedMs: number;
  torqueMult: number;
}

const GEAR_TABLE: Record<1 | 2 | 3 | 4 | 5 | 6, GearSpec> = {
  1: { ratio: 3.62, maxSpeedMs: 15.5, torqueMult: 1.48 },
  2: { ratio: 2.35, maxSpeedMs: 25.5, torqueMult: 1.24 },
  3: { ratio: 1.68, maxSpeedMs: 36.5, torqueMult: 1.04 },
  4: { ratio: 1.28, maxSpeedMs: 47.5, torqueMult: 0.88 },
  5: { ratio: 1.02, maxSpeedMs: 58.0, torqueMult: 0.74 },
  6: { ratio: 0.84, maxSpeedMs: 68.0, torqueMult: 0.60 },
};

export class DriftPhysicsEngine {
  public player: CarPhysicsState;
  public ai: CarPhysicsState;
  public transmissionMode: TransmissionMode = 'auto';
  public currentGear: GearValue = 1;

  private activeComboScore = 0;
  private comboMultiplier = 1;
  private totalScore = 0;
  private bestScore = 0;
  private lastDriftSign = 0;
  private transitionTimer = 0;
  private settleTimer = 0;
  private lastClipZoneHit = -1;
  private clipCooldown = 0;
  private wallTapCooldown = 0;
  private carBumpCooldown = 0;
  private callout: string | null = null;
  private calloutTimer = 0;
  private lastBankedPoints = 0;

  private prevThrottle = false;
  private lastRpm = 1400;
  private currentRpm = 1400;
  private neutralRev = 1400;
  private autoShiftCooldown = 0;
  private shiftLockTimer = 0;
  private throttleOnTime = 0;
  private bovCooldown = 0;
  private backfireCooldown = 0;
  private backfireQueue = 0;
  private backfireQueueTimer = 0;

  // Smooth Progressive Steering State
  public steeringSensitivity = 1.0;
  private steerHoldDir = 0;
  private steerHoldTime = 0;
  private progressiveSteerAxis = 0;

  // Lap & Mode State
  private lap = 1;
  private lapDistanceTraveled = 0;
  private tandemHeat: TandemHeat = 1;
  private heat1Score = 0;
  private heat2Score = 0;
  private aiScore = 0;
  private tandemProximityScore = 0;
  private tandemProximityMultiplier: 1 | 2 | 3 = 1;
  private attackTimeLeft = DRIFT_ATTACK_DURATION;
  private attackComplete = false;

  // P2P Multiplayer State
  public p2pRole: P2PRole = 'host';
  public p2pSubMode: P2PSubMode = 'battle';
  public hasRemoteTarget = false;
  public remoteScore = 0;
  public remoteHeat1Score = 0;
  public remoteHeat2Score = 0;

  // AI Spline Driver State
  private aiCurveIndexFloat = 0;
  private aiCurrentSpeed = 24;

  private readonly _fwd = new THREE.Vector3();
  private readonly _left = new THREE.Vector3();
  private readonly _targetQuat = new THREE.Quaternion();
  private readonly _upVec = new THREE.Vector3(0, 1, 0);
  private readonly _diffVec = new THREE.Vector3();

  constructor(private track: TrackData, initialBestScore = 0) {
    this.bestScore = initialBestScore;
    const startIdx = this.track.startSampleIndex;
    this.player = this.spawnAtSample(startIdx);
    this.ai = this.spawnAtSample(startIdx + 6);
    this.aiCurveIndexFloat = startIdx + 6;
  }

  private spawnAtSample(sampleIdx: number, lateralOffset = 0): CarPhysicsState {
    const count = this.track.samples.length;
    const idx = ((sampleIdx % count) + count) % count;
    const s = this.track.samples[idx];
    const spawnXZ = s.point.clone().addScaledVector(s.right, lateralOffset);
    const exactSurf = this.track.querySurface(spawnXZ.x, spawnXZ.z, idx);
    const yaw = Math.atan2(s.tangent.x, s.tangent.z);

    return {
      pos: new THREE.Vector3(spawnXZ.x, exactSurf.surfaceY + ROAD_TIRE_CLEARANCE, spawnXZ.z),
      vel: new THREE.Vector3(0, 0, 0),
      yaw,
      yawRate: 0,
      steerAngle: 0,
      speedMs: 0,
      slipAngleRad: 0,
      frontWheelSpin: 0,
      rearWheelSpin: 0,
      pitchRad: 0,
      rollRad: 0,
      surfaceSampleIdx: exactSurf.sampleIndex,
      surfaceNormal: exactSurf.surfaceNormal.clone(),
      isDrifting: false,
      isBraking: false,
      isHandbrake: false,
      offRoad: false,
      frontDamage: 0,
      rearDamage: 0,
    };
  }

  public updateRemoteTarget(
    x: number,
    y: number,
    z: number,
    vx: number,
    vz: number,
    yaw: number,
    isDrifting: boolean,
    packet?: RemoteCarPacket
  ) {
    this.ai.pos.set(x, y, z);
    this.ai.vel.set(vx, 0, vz);
    this.ai.yaw = yaw;
    this.ai.isDrifting = isDrifting;
    this.hasRemoteTarget = true;
    if (packet) {
      this.remoteScore = packet.score;
      this.remoteHeat1Score = packet.heat1Score;
      this.remoteHeat2Score = packet.heat2Score;
    }
  }

  public reset(
    mode: GameMode,
    preserveBattle = false,
    p2pRole: P2PRole = this.p2pRole,
    p2pSubMode: P2PSubMode = this.p2pSubMode
  ) {
    const startIdx = this.track.startSampleIndex;
    this.p2pRole = p2pRole;
    this.p2pSubMode = p2pSubMode;
    if (mode !== 'p2p') {
      this.hasRemoteTarget = false;
    }
    this.activeComboScore = 0;
    this.comboMultiplier = 1;
    this.lastDriftSign = 0;
    this.settleTimer = 0;
    this.lapDistanceTraveled = 0;
    this.backfireQueue = 0;
    this.throttleOnTime = 0;
    this.tandemProximityMultiplier = 1;
    this.currentGear = 1;
    this.currentRpm = 1400;
    this.neutralRev = 1400;
    this.autoShiftCooldown = 0;
    this.shiftLockTimer = 0;
    this.steerHoldDir = 0;
    this.steerHoldTime = 0;
    this.progressiveSteerAxis = 0;

    if (!preserveBattle) {
      this.totalScore = 0;
      this.lap = 1;
      this.tandemHeat = 1;
      this.heat1Score = 0;
      this.heat2Score = 0;
      this.aiScore = 0;
      this.remoteScore = 0;
      this.remoteHeat1Score = 0;
      this.remoteHeat2Score = 0;
      this.tandemProximityScore = 0;
      this.attackTimeLeft = DRIFT_ATTACK_DURATION;
      this.attackComplete = false;
    }

    if (mode === 'tandem') {
      if (this.tandemHeat === 1) {
        // Heat 1: AI leads ahead of start line, Player chases from start line
        this.player = this.spawnAtSample(startIdx, 0);
        this.ai = this.spawnAtSample(startIdx + 6, 1.2);
        this.aiCurveIndexFloat = (startIdx + 6) % this.track.samples.length;
        this.aiCurrentSpeed = 24;
        this.setCallout('HEAT 1 · CHASE THE LEAD AI!', 2.2);
      } else {
        // Heat 2: Player leads on start line, Smart AI chases right behind
        this.player = this.spawnAtSample(startIdx, 0);
        this.ai = this.spawnAtSample(startIdx - 5, -1.2);
        this.aiCurveIndexFloat =
          (startIdx - 5 + this.track.samples.length) % this.track.samples.length;
        this.aiCurrentSpeed = 24;
        this.setCallout('HEAT 2 · LEAD & SHAKE THE CHASER!', 2.2);
      }
    } else if (mode === 'p2p') {
      if (this.p2pSubMode === 'battle') {
        const playerLeads =
          (this.tandemHeat === 1 && this.p2pRole === 'host') ||
          (this.tandemHeat === 2 && this.p2pRole === 'guest');
        if (playerLeads) {
          this.player = this.spawnAtSample(startIdx + 6, 1.2);
          this.setCallout(`HEAT ${this.tandemHeat} · YOU LEAD!`, 2.2);
        } else {
          this.player = this.spawnAtSample(startIdx, 0);
          this.setCallout(`HEAT ${this.tandemHeat} · CHASE THE LEADER!`, 2.2);
        }
      } else {
        // Free Tandem Cruise: side-by-side grid start
        const lat = this.p2pRole === 'host' ? -1.8 : 1.8;
        this.player = this.spawnAtSample(startIdx, lat);
        this.setCallout('FREE TANDEM CRUISE · SIDE-BY-SIDE!', 2.2);
      }
    } else if (mode === 'solo-attack') {
      this.player = this.spawnAtSample(startIdx, 0);
      this.setCallout('DRIFT ATTACK · 90S RUN!', 2.0);
    } else {
      this.player = this.spawnAtSample(startIdx, 0);
      this.setCallout('SOLO PRACTICE · FREE DRIFT', 1.8);
    }
  }

  private setCallout(text: string, duration = 1.35) {
    this.callout = text;
    this.calloutTimer = duration;
  }

  private bankActiveComboNow() {
    if (this.activeComboScore > 5) {
      const banked = Math.round(this.activeComboScore);
      this.totalScore += banked;
      this.lastBankedPoints = banked;
      if (this.totalScore > this.bestScore) {
        this.bestScore = this.totalScore;
      }
      this.activeComboScore = 0;
      this.comboMultiplier = 1;
      this.lastDriftSign = 0;
    }
  }

  public setSteeringSensitivity(val: number) {
    this.steeringSensitivity = THREE.MathUtils.clamp(val, 0.3, 1.5);
  }

  public setTransmissionMode(mode: TransmissionMode) {
    this.transmissionMode = mode;
    if (mode === 'auto' && this.currentGear === 0) {
      this.currentGear = 1;
    }
  }

  private applyManualShiftDelta(delta: number) {
    if (delta === 0) return;
    const prev = this.currentGear;
    let next = prev;
    if (delta > 0) {
      next = Math.min(6, prev + 1) as GearValue;
    } else {
      const candidate = prev - 1;
      // Gate Reverse (-1) only when rolling slowly or stopped so downshifting never drops into R at highway speed
      if (candidate === -1) {
        this._fwd.set(Math.sin(this.player.yaw), 0, Math.cos(this.player.yaw));
        const vFwd = this.player.vel.dot(this._fwd);
        next = vFwd < 3.5 ? -1 : 0;
      } else {
        next = Math.max(-1, candidate) as GearValue;
      }
    }

    if (next !== prev) {
      this.currentGear = next;
      this.autoShiftCooldown = 0.25;
      // Shift-lock drift kick when downshifting aggressively into a turn at speed!
      if (delta < 0 && next >= 1 && prev > next && this.player.speedMs > 9.5) {
        this.shiftLockTimer = 0.34;
        if (Math.abs(this.progressiveSteerAxis) > 0.14) {
          this.setCallout(`SHIFT-LOCK ${next}ND!`, 0.9);
        }
      }
    }
  }

  public step(
    dt: number,
    controls: ControlsState,
    mode: GameMode
  ): { telemetry: DriftTelemetry; events: PhysicsEvents } {
    const clampedDt = Math.min(dt, 0.045);
    const events: PhysicsEvents = {
      backfireTriggered: false,
      turboBovTriggered: false,
      impacts: [],
    };
    const isAiTandem = mode === 'tandem';
    const isP2PBattle = mode === 'p2p' && this.p2pSubMode === 'battle';
    const isP2PWithPeer = mode === 'p2p' && this.hasRemoteTarget;
    const isTandemScoring = isAiTandem || isP2PWithPeer;

    if (this.calloutTimer > 0) {
      this.calloutTimer -= clampedDt;
      if (this.calloutTimer <= 0) this.callout = null;
    }
    if (this.clipCooldown > 0) this.clipCooldown -= clampedDt;
    if (this.wallTapCooldown > 0) this.wallTapCooldown -= clampedDt;
    if (this.carBumpCooldown > 0) this.carBumpCooldown -= clampedDt;
    if (this.backfireCooldown > 0) this.backfireCooldown -= clampedDt;
    if (this.bovCooldown > 0) this.bovCooldown -= clampedDt;
    if (this.autoShiftCooldown > 0) this.autoShiftCooldown -= clampedDt;
    if (this.shiftLockTimer > 0) this.shiftLockTimer -= clampedDt;

    // Consume queued manual gear shift inputs
    if (controls.pendingShiftDelta && controls.pendingShiftDelta !== 0) {
      const steps = Math.sign(controls.pendingShiftDelta);
      this.applyManualShiftDelta(steps);
      controls.pendingShiftDelta = 0;
    }

    // Freeze scoring if Drift Attack or Tandem Battle results screen is active
    const pausedForResults =
      (mode === 'solo-attack' && this.attackComplete) ||
      ((isAiTandem || isP2PBattle) && this.tandemHeat === 'complete');

    if (!pausedForResults) {
      const prevPos = this.player.pos.clone();
      this.stepPlayerRWD(clampedDt, controls, isTandemScoring, events);
      const stepDist = Math.hypot(
        this.player.pos.x - prevPos.x,
        this.player.pos.z - prevPos.z
      );
      this.lapDistanceTraveled += stepDist;

      if (isAiTandem) {
        this.stepTandemAI(clampedDt);
        this.resolveCarToCarCollision(events);
      } else if (isP2PWithPeer) {
        this.resolveCarToCarCollision(events);
      }
    } else {
      // Gently coast player to a stop on results overlay
      this.player.vel.multiplyScalar(Math.exp(-3.5 * clampedDt));
      this.player.vel.y = 0;
      this.player.speedMs = Math.hypot(this.player.vel.x, this.player.vel.z);
    }

    // Mode Progression: Drift Attack Timer
    if (mode === 'solo-attack' && !this.attackComplete) {
      this.attackTimeLeft = Math.max(0, this.attackTimeLeft - clampedDt);
      if (this.attackTimeLeft <= 0) {
        this.bankActiveComboNow();
        this.attackComplete = true;
        this.setCallout('TIME UP! DRIFT ATTACK COMPLETE', 2.5);
      }
    }

    // Mode Progression: 2-Heat FR Legends Tandem Battle (1 Lap per Heat)
    const heatProgress = THREE.MathUtils.clamp(
      this.lapDistanceTraveled / this.track.totalLength,
      0,
      1
    );
    if ((isAiTandem || isP2PBattle) && this.tandemHeat !== 'complete' && heatProgress >= 0.96) {
      this.bankActiveComboNow();
      if (this.tandemHeat === 1) {
        this.heat1Score = Math.round(this.totalScore);
        this.totalScore = 0;
        this.tandemHeat = 2;
        this.lap = 2;
        this.reset(mode, true);
      } else if (this.tandemHeat === 2) {
        this.heat2Score = Math.round(this.totalScore);
        this.tandemHeat = 'complete';
        this.setCallout('TANDEM BATTLE COMPLETE!', 3.0);
      }
    } else if (!isAiTandem && !isP2PBattle && heatProgress >= 1.0) {
      this.lap += 1;
      this.lapDistanceTraveled -= this.track.totalLength;
      this.setCallout(`LAP ${this.lap}!`, 1.8);
    }

    const speedKmh = Math.round(this.player.speedMs * 3.6);
    const rpm = Math.round(this.currentRpm);

    if (controls.throttle) {
      this.throttleOnTime += clampedDt;
    }

    if (
      this.prevThrottle &&
      !controls.throttle &&
      this.lastRpm > 4600 &&
      this.throttleOnTime > 0.35 &&
      this.bovCooldown <= 0 &&
      !pausedForResults
    ) {
      events.turboBovTriggered = true;
      this.bovCooldown = 0.55;
      this.throttleOnTime = 0;
    }

    if (
      this.prevThrottle &&
      !controls.throttle &&
      this.lastRpm > 5000 &&
      this.backfireCooldown <= 0 &&
      !pausedForResults
    ) {
      events.backfireTriggered = true;
      this.backfireCooldown = 0.55;
      this.backfireQueue = Math.random() < 0.65 ? 1 : 0;
      this.backfireQueueTimer = 0.11;
    } else if (this.backfireQueue > 0) {
      this.backfireQueueTimer -= clampedDt;
      if (this.backfireQueueTimer <= 0) {
        events.backfireTriggered = true;
        this.backfireQueue--;
      }
    }
    this.prevThrottle = controls.throttle;
    this.lastRpm = rpm;

    const surf = this.track.querySurface(
      this.player.pos.x,
      this.player.pos.z,
      this.player.surfaceSampleIdx
    );

    const tandemDistanceM = isTandemScoring
      ? Number(this.player.pos.distanceTo(this.ai.pos).toFixed(1))
      : null;

    const displayedTotal =
      isAiTandem || isP2PBattle
        ? this.tandemHeat === 1
          ? Math.round(this.totalScore)
          : this.tandemHeat === 2
            ? this.heat1Score + Math.round(this.totalScore)
            : this.heat1Score + this.heat2Score
        : Math.round(this.totalScore);

    const peerDisplayScore =
      mode === 'p2p' ? Math.round(this.remoteScore) : Math.round(this.aiScore);

    return {
      telemetry: {
        speedKmh,
        rpm,
        gear: this.currentGear,
        transmissionMode: this.transmissionMode,
        redline: rpm >= 7350,
        driftAngleDeg: Math.round(THREE.MathUtils.radToDeg(Math.abs(this.player.slipAngleRad))),
        isDrifting: this.player.isDrifting,
        isHandbrake: this.player.isHandbrake,
        isBraking: this.player.isBraking,
        activeComboScore: Math.round(this.activeComboScore),
        comboMultiplier: this.comboMultiplier,
        totalScore: displayedTotal,
        bestScore: Math.round(Math.max(this.bestScore, displayedTotal)),
        lap: this.lap,
        lapProgress: isAiTandem || isP2PBattle ? heatProgress : surf.progress,
        tandemProximityScore: Math.round(this.tandemProximityScore),
        tandemProximityMultiplier: this.tandemProximityMultiplier,
        tandemDistanceM,
        tandemHeat: this.tandemHeat,
        heat1Score: this.heat1Score,
        heat2Score: this.heat2Score,
        aiScore: peerDisplayScore,
        attackTimeLeft: this.attackTimeLeft,
        attackComplete: this.attackComplete,
        driftCallout: this.callout,
        lastBankedPoints: Math.round(this.lastBankedPoints),
        frontDamage: this.player.frontDamage,
        rearDamage: this.player.rearDamage,
      },
      events,
    };
  }

  private stepPlayerRWD(
    dt: number,
    controls: ControlsState,
    tandemMode: boolean,
    events: PhysicsEvents
  ) {
    const car = this.player;

    this._fwd.set(Math.sin(car.yaw), 0, Math.cos(car.yaw));
    this._left.set(Math.cos(car.yaw), 0, -Math.sin(car.yaw));

    let vFwd = car.vel.dot(this._fwd);
    let vLat = car.vel.dot(this._left);
    const speed = Math.hypot(vFwd, vLat);

    // -------------------------------------------------------------------------
    // 1. SMOOTH PROGRESSIVE STEERING + SENSITIVITY + SPEED-SENSITIVE DAMPING
    // -------------------------------------------------------------------------
    const sens = this.steeringSensitivity;
    const digitalDir = (controls.left ? 1 : 0) - (controls.right ? 1 : 0);
    const wheelVal = controls.wheelAxis ?? 0;
    const analogInput = Math.abs(wheelVal) > 0.015 ? wheelVal : controls.tiltAxis;

    if (digitalDir !== 0) {
      if (digitalDir === this.steerHoldDir) {
        this.steerHoldTime += dt;
      } else {
        this.steerHoldDir = digitalDir;
        this.steerHoldTime = 0;
      }
      // Slower gentle initial turn-in for micro-corrections, ramping smoothly if held
      const holdFactor = THREE.MathUtils.clamp(this.steerHoldTime / 0.36, 0, 1);
      const turnInRate = THREE.MathUtils.lerp(2.7, 7.6, holdFactor) * (0.52 + 0.48 * sens);
      this.progressiveSteerAxis = THREE.MathUtils.lerp(
        this.progressiveSteerAxis,
        digitalDir,
        THREE.MathUtils.clamp(turnInRate * dt, 0, 1)
      );
    } else {
      this.steerHoldDir = 0;
      this.steerHoldTime = 0;
      if (Math.abs(analogInput) > 0.02) {
        const analogRate = (Math.abs(wheelVal) > 0.015 ? 16.0 : 9.0) * (0.65 + 0.35 * sens);
        this.progressiveSteerAxis = THREE.MathUtils.lerp(
          this.progressiveSteerAxis,
          THREE.MathUtils.clamp(analogInput, -1, 1),
          THREE.MathUtils.clamp(analogRate * dt, 0, 1)
        );
      } else {
        // Smooth auto-centering when steering input is released
        this.progressiveSteerAxis = THREE.MathUtils.lerp(
          this.progressiveSteerAxis,
          0,
          THREE.MathUtils.clamp(8.5 * dt, 0, 1)
        );
      }
    }

    // Nonlinear steering curve for finer center precision (scaled subtly by sensitivity)
    const expCurve = THREE.MathUtils.clamp(1.48 - 0.16 * sens, 1.15, 1.55);
    const shapedSteer =
      Math.sign(this.progressiveSteerAxis) *
      Math.pow(Math.abs(this.progressiveSteerAxis), expCurve);

    const currentSlipEst = Math.atan2(vLat, Math.max(Math.abs(vFwd), 2.5));
    const isCounterSteering =
      Math.abs(currentSlipEst) > 0.16 &&
      Math.abs(shapedSteer) > 0.05 &&
      Math.sign(shapedSteer) === Math.sign(currentSlipEst);

    // Speed-sensitive max steering angle (keeps full lock when counter-steering a drift!)
    const speedLockScale = isCounterSteering
      ? 1.0
      : THREE.MathUtils.lerp(1.0, 0.44, THREE.MathUtils.clamp((speed - 8) / 36, 0, 1));
    const sensLockMult = isCounterSteering ? 1.0 : THREE.MathUtils.clamp(0.68 + 0.32 * sens, 0.72, 1.14);
    const maxSteer = THREE.MathUtils.degToRad(44) * speedLockScale * sensLockMult;
    const targetSteer = shapedSteer * maxSteer;
    car.steerAngle = THREE.MathUtils.lerp(
      car.steerAngle,
      targetSteer,
      THREE.MathUtils.clamp((8.5 + 3.0 * sens) * dt, 0, 1)
    );

    // -------------------------------------------------------------------------
    // 2. 6-SPEED TRANSMISSION & TORQUE CURVE (AUTO vs MANUAL)
    // -------------------------------------------------------------------------
    if (this.transmissionMode === 'auto') {
      if (controls.brake && vFwd <= 0.6) {
        this.currentGear = -1;
      } else if (controls.throttle && this.currentGear <= 0) {
        this.currentGear = 1;
      } else if (this.currentGear >= 1 && this.autoShiftCooldown <= 0) {
        const gSpec = GEAR_TABLE[this.currentGear as 1 | 2 | 3 | 4 | 5 | 6];
        const estRpm = 1250 + (Math.max(0, vFwd) / gSpec.maxSpeedMs) * 7100;
        if (estRpm > 7550 && this.currentGear < 6 && controls.throttle) {
          this.currentGear = (this.currentGear + 1) as GearValue;
          this.autoShiftCooldown = 0.35;
        } else if (estRpm < 3100 && this.currentGear > 1) {
          this.currentGear = (this.currentGear - 1) as GearValue;
          this.autoShiftCooldown = 0.35;
        }
      }
    }

    let targetPitch = 0;
    const gear = this.currentGear;
    let wheelspinDriveBonus = 0;

    if (gear === 0) {
      // Neutral: engine revs freely with zero wheel drive
      const targetRev = controls.throttle ? 8300 : 1250;
      this.neutralRev = THREE.MathUtils.lerp(
        this.neutralRev,
        targetRev,
        THREE.MathUtils.clamp((controls.throttle ? 11 : 4.5) * dt, 0, 1)
      );
      this.currentRpm = this.neutralRev;
      vFwd *= Math.exp(-0.35 * dt);
      if (controls.brake) {
        vFwd = vFwd > 0 ? Math.max(0, vFwd - 34 * dt) : Math.min(0, vFwd + 34 * dt);
        targetPitch = 0.04;
      }
    } else if (gear === -1) {
      // Reverse Gear
      const reverseActive =
        this.transmissionMode === 'manual' ? controls.throttle : controls.brake;
      const revBrake =
        this.transmissionMode === 'manual' ? controls.brake : controls.throttle;
      if (reverseActive) {
        vFwd = Math.max(-16.0, vFwd - 21.0 * dt);
        targetPitch = 0.028;
      } else if (revBrake && vFwd < -0.3) {
        vFwd = Math.min(0, vFwd + 34.0 * dt);
      } else {
        vFwd *= Math.exp(-0.75 * dt);
      }
      const targetRev = 1350 + (Math.abs(vFwd) / 16.0) * 5800 + (reverseActive ? 650 : 0);
      this.currentRpm = THREE.MathUtils.lerp(
        this.currentRpm,
        THREE.MathUtils.clamp(targetRev, 1200, 8400),
        THREE.MathUtils.clamp(12 * dt, 0, 1)
      );
    } else {
      // Forward Gears 1..6 with Realistic Torque Curve & Rev Limiter
      const gSpec = GEAR_TABLE[gear as 1 | 2 | 3 | 4 | 5 | 6];
      const wheelRpmRatio = THREE.MathUtils.clamp(Math.max(0, vFwd) / gSpec.maxSpeedMs, 0, 1.1);
      const slipBoost =
        controls.throttle && Math.abs(currentSlipEst) > 0.2 ? 1250 : controls.throttle ? 320 : 0;
      const rawRpm = 1200 + wheelRpmRatio * 7100 + slipBoost;
      const targetRpm = THREE.MathUtils.clamp(rawRpm, 1200, 8550);
      this.currentRpm = THREE.MathUtils.lerp(
        this.currentRpm,
        targetRpm,
        THREE.MathUtils.clamp(14 * dt, 0, 1)
      );

      if (controls.throttle) {
        // Peak torque curve across mid-to-high RPM, tapering sharply at rev limiter
        const rpmNorm = THREE.MathUtils.clamp((this.currentRpm - 1200) / 7200, 0, 1);
        const torqueCurve = 0.72 + 0.44 * Math.sin(rpmNorm * Math.PI);
        const revLimiterCut = this.currentRpm >= 8400 ? 0.08 : 1.0;
        const speedCeilingFade = THREE.MathUtils.clamp(1 - vFwd / (gSpec.maxSpeedMs + 4), 0.12, 1);
        const baseAccel = 26.5 * gSpec.torqueMult * torqueCurve * revLimiterCut * speedCeilingFade;
        vFwd += baseAccel * dt;
        targetPitch = -0.036 * Math.min(1.2, gSpec.torqueMult * 0.85);
        wheelspinDriveBonus = gSpec.torqueMult * 12;
      } else if (controls.brake) {
        if (vFwd > 1.2) {
          vFwd = Math.max(0, vFwd - 38.0 * dt);
          targetPitch = 0.048;
        } else if (this.transmissionMode === 'auto') {
          vFwd = Math.max(-14.5, vForwardClamp(vFwd - 19.0 * dt));
          targetPitch = 0.028;
        } else {
          vFwd = Math.max(0, vFwd - 24.0 * dt);
        }
      } else {
        // Natural engine braking stronger in lower gears
        const engineBrake = 0.38 + (7 - gear) * 0.09;
        vFwd *= Math.exp(-engineBrake * dt);
      }
    }

    if (controls.handbrake) {
      vFwd *= Math.exp(-1.15 * dt);
      targetPitch = 0.036;
    }

    const surf = this.track.querySurface(car.pos.x, car.pos.z, car.surfaceSampleIdx);
    car.surfaceSampleIdx = surf.sampleIndex;
    car.offRoad = Math.abs(surf.lateralOffset) > this.track.roadHalfWidth + 0.55;
    if (car.offRoad) {
      vFwd *= Math.exp(-1.25 * dt);
    }

    const lf = 1.28;
    const lr = 1.28;
    const denom = Math.max(Math.abs(vFwd), 4.2);

    const vLatFront = vLat + car.yawRate * lf;
    const vLatRear = vLat - car.yawRate * lr;

    const vNorm = Math.max(speed, 4.0);
    const frontSlip =
      (vFwd * Math.sin(car.steerAngle) - vLatFront * Math.cos(car.steerAngle)) / vNorm;
    const frontGrip = car.offRoad ? 11.2 : 15.2;
    const frontLatAccel = frontGrip * THREE.MathUtils.clamp(frontSlip * 1.38, -1.12, 1.12);

    const slipRatioNow = Math.abs(Math.atan2(vLat, denom));
    let rearGrip = car.offRoad ? 9.5 : 15.2;
    if (controls.handbrake) {
      rearGrip = 2.6;
    } else if (this.shiftLockTimer > 0) {
      // Manual downshift shift-lock kicks the rear tires loose cleanly
      rearGrip = 4.8;
    } else if (controls.throttle && gear >= 1) {
      const activeSlideFactor =
        slipRatioNow > 0.16 || Math.abs(shapedSteer) > 0.16 ? 0.38 : 0.76;
      rearGrip *= activeSlideFactor;
    } else if (slipRatioNow > 0.18) {
      rearGrip *= 0.68;
    }

    const rearSlip = -vLatRear / vNorm;
    const rearLatAccel = rearGrip * THREE.MathUtils.clamp(rearSlip * 1.35, -1.0, 1.0);

    const dirSign = vFwd >= -0.4 ? 1 : -1;
    const totalLatAccel = (frontLatAccel + rearLatAccel) * 0.52;
    vLat += totalLatAccel * dt;

    const yawTorque = (frontLatAccel * lf - rearLatAccel * lr) * 1.36 * dirSign;
    const handbrakeKick = controls.handbrake ? shapedSteer * 5.6 : 0;
    const shiftKick =
      this.shiftLockTimer > 0 && Math.abs(shapedSteer) > 0.12 ? shapedSteer * 4.2 : 0;
    const highSpeedStability = THREE.MathUtils.lerp(1.0, 0.42, THREE.MathUtils.clamp((speed - 14) / 30, 0, 1));
    const powerKick =
      controls.throttle && gear >= 1 && Math.abs(shapedSteer) > 0.18 && slipRatioNow < 0.35
        ? shapedSteer * 1.85 * highSpeedStability
        : 0;

    car.yawRate += (yawTorque + handbrakeKick + shiftKick + powerKick) * dt;
    // Speed-sensitive yaw damping keeps straight-line & high-speed sweeping transitions controllable
    const yawDamp =
      (controls.handbrake ? 2.2 : 3.4) +
      (isCounterSteering ? 0.35 : THREE.MathUtils.clamp(speed / 18, 0, 2.2));
    car.yawRate *= Math.exp(-yawDamp * dt);
    car.yawRate = THREE.MathUtils.clamp(car.yawRate, -3.3, 3.3);
    car.yaw += car.yawRate * dt;

    this._fwd.set(Math.sin(car.yaw), 0, Math.cos(car.yaw));
    this._left.set(Math.cos(car.yaw), 0, -Math.sin(car.yaw));

    if (controls.throttle && slipRatioNow > 0.2 && gear >= 1) {
      vFwd += (2.2 + wheelspinDriveBonus * 0.08) * dt;
    }

    // Horizontal XZ velocity only — strictly clamp vy = 0 so walls never launch vertically
    car.vel.copy(this._fwd).multiplyScalar(vFwd).addScaledVector(this._left, vLat);
    car.vel.y = 0;
    car.pos.x += car.vel.x * dt;
    car.pos.z += car.vel.z * dt;

    // Guardrail collision in XZ plane (preserves momentum & clamps vertical vy = 0)
    let postSurf = this.track.querySurface(car.pos.x, car.pos.z, car.surfaceSampleIdx);
    car.surfaceSampleIdx = postSurf.sampleIndex;

    const maxAllowedOffset = this.track.wallHalfWidth - 1.15;
    if (Math.abs(postSurf.lateralOffset) > maxAllowedOffset) {
      const sign = Math.sign(postSurf.lateralOffset);
      const excess = Math.abs(postSurf.lateralOffset) - maxAllowedOffset;
      car.pos.x -= postSurf.sample.right.x * sign * excess;
      car.pos.z -= postSurf.sample.right.z * sign * excess;

      // Project horizontal velocity against horizontal wall normal
      const wallNormX = postSurf.sample.right.x * sign;
      const wallNormZ = postSurf.sample.right.z * sign;
      const normalImpact = car.vel.x * wallNormX + car.vel.z * wallNormZ;
      if (normalImpact > 0) {
        car.vel.x -= wallNormX * normalImpact * 1.25;
        car.vel.z -= wallNormZ * normalImpact * 1.25;
        car.vel.x *= 0.92;
        car.vel.z *= 0.92;
        car.vel.y = 0;

        if (normalImpact > 2.0) {
          events.impacts.push({
            pos: new THREE.Vector3(
              car.pos.x + wallNormX * 0.95,
              postSurf.surfaceY + 0.35,
              car.pos.z + wallNormZ * 0.95
            ),
            vel: car.vel.clone(),
            intensity: THREE.MathUtils.clamp(normalImpact / 14, 0.25, 1),
          });

          const fwdDotWall = this._fwd.x * wallNormX + this._fwd.z * wallNormZ;
          if (fwdDotWall > 0.15 && normalImpact > 4.2) {
            car.frontDamage = Math.min(3, car.frontDamage + 1);
          } else if (fwdDotWall < -0.15 && normalImpact > 3.8) {
            car.rearDamage = Math.min(3, car.rearDamage + 1);
          }

          if (normalImpact > 12.5 && this.activeComboScore > 150) {
            this.activeComboScore = 0;
            this.comboMultiplier = 1;
            this.setCallout('HARD IMPACT! COMBO LOST', 1.35);
          } else if (normalImpact > 2.4 && car.isDrifting && this.wallTapCooldown <= 0) {
            this.activeComboScore += 250 * this.comboMultiplier;
            this.wallTapCooldown = 1.4;
            this.setCallout('KISS THE WALL +250', 1.1);
          }
        }
      }

      // Re-sample road surface at clamped (X, Z)
      postSurf = this.track.querySurface(car.pos.x, car.pos.z, car.surfaceSampleIdx);
      car.surfaceSampleIdx = postSurf.sampleIndex;
    }

    // Exact Road-Surface Height Snap & Normal Alignment (Zero Sinking, Zero Floating!)
    car.pos.y = postSurf.surfaceY + ROAD_TIRE_CLEARANCE;
    car.surfaceNormal.lerp(postSurf.surfaceNormal, 1 - Math.exp(-16 * dt)).normalize();

    car.speedMs = Math.hypot(car.vel.x, car.vel.z);
    if (car.speedMs > 2.0) {
      const f = car.vel.dot(this._fwd);
      const l = car.vel.dot(this._left);
      car.slipAngleRad = Math.atan2(l, Math.max(Math.abs(f), 0.75));
    } else {
      car.slipAngleRad = 0;
    }

    const absSlipDeg = THREE.MathUtils.radToDeg(Math.abs(car.slipAngleRad));
    car.isHandbrake = controls.handbrake;
    car.isBraking = controls.brake || controls.handbrake;
    car.isDrifting =
      (absSlipDeg > 12 && car.speedMs > 5.5) || (controls.handbrake && car.speedMs > 4.5);

    const wheelRadius = 0.335;
    const forwardSpeed = car.vel.dot(this._fwd);
    car.frontWheelSpin = (forwardSpeed / wheelRadius) * dt;
    car.rearWheelSpin = controls.handbrake
      ? 0
      : ((forwardSpeed + (controls.throttle && car.isDrifting ? 16 : 0)) / wheelRadius) * dt;

    const lateralG = totalLatAccel * 0.0085 + car.slipAngleRad * 0.075;
    const targetRoll = THREE.MathUtils.clamp(-lateralG, -0.11, 0.11);
    car.pitchRad = THREE.MathUtils.damp(car.pitchRad, targetPitch, 10.5, dt);
    car.rollRad = THREE.MathUtils.damp(car.rollRad, targetRoll, 10.5, dt);

    this.updateScoring(dt, car, postSurf, tandemMode);
  }

  private resolveCarToCarCollision(events: PhysicsEvents) {
    this._diffVec.subVectors(this.player.pos, this.ai.pos);
    this._diffVec.y = 0;
    const dist = this._diffVec.length();
    const minDist = 2.65;
    if (dist > 0.01 && dist < minDist) {
      const pushDir = this._diffVec.divideScalar(dist);
      const overlap = minDist - dist;
      this.player.pos.x += pushDir.x * overlap;
      this.player.pos.z += pushDir.z * overlap;

      // Re-snap Y strictly to road surface after horizontal push
      const surf = this.track.querySurface(
        this.player.pos.x,
        this.player.pos.z,
        this.player.surfaceSampleIdx
      );
      this.player.pos.y = surf.surfaceY + ROAD_TIRE_CLEARANCE;

      const relVx = this.player.vel.x - this.ai.vel.x;
      const relVz = this.player.vel.z - this.ai.vel.z;
      const approach = relVx * pushDir.x + relVz * pushDir.z;
      if (approach < 0) {
        this.player.vel.x -= pushDir.x * approach * 1.12;
        this.player.vel.z -= pushDir.z * approach * 1.12;
        this.player.vel.x *= 0.94;
        this.player.vel.z *= 0.94;
        this.player.vel.y = 0;

        if (this.carBumpCooldown <= 0) {
          this.carBumpCooldown = 0.45;
          const midPt = this.player.pos.clone().lerp(this.ai.pos, 0.5);
          events.impacts.push({
            pos: midPt,
            vel: this.player.vel.clone(),
            intensity: THREE.MathUtils.clamp(Math.abs(approach) / 10, 0.3, 0.9),
          });
          if (Math.abs(approach) > 3.5) {
            const fwdDot = this._fwd.x * pushDir.x + this._fwd.z * pushDir.z;
            if (fwdDot < -0.25) this.player.frontDamage = Math.min(3, this.player.frontDamage + 1);
            else if (fwdDot > 0.25)
              this.player.rearDamage = Math.min(3, this.player.rearDamage + 1);
          }
          if (this.player.isDrifting) {
            this.activeComboScore += 150 * this.comboMultiplier;
            this.setCallout('DOOR RUB! +150', 0.9);
          }
        }
      }
    }
  }

  private updateScoring(
    dt: number,
    car: CarPhysicsState,
    surf: ReturnType<TrackData['querySurface']>,
    tandemMode: boolean
  ) {
    const absSlipDeg = THREE.MathUtils.radToDeg(Math.abs(car.slipAngleRad));
    this.tandemProximityMultiplier = 1;

    if (car.isDrifting && absSlipDeg > 12 && !car.offRoad) {
      this.settleTimer = 0;
      const currentSign = Math.sign(car.slipAngleRad);

      if (this.lastDriftSign !== 0 && currentSign !== 0 && currentSign !== this.lastDriftSign) {
        if (this.transitionTimer < 1.35) {
          this.comboMultiplier = Math.min(5, this.comboMultiplier + 1);
          this.activeComboScore += 180 * this.comboMultiplier;
          this.setCallout(`MANJI TRANSITION · ${this.comboMultiplier}X!`, 1.15);
        }
      }
      if (currentSign !== 0) {
        this.lastDriftSign = currentSign;
        this.transitionTimer = 0;
      }

      // Dynamic Tandem Proximity Bonus (PROXIMITY x2 / x3!)
      let proxMult: 1 | 2 | 3 = 1;
      if (tandemMode) {
        const distToAI = Math.hypot(car.pos.x - this.ai.pos.x, car.pos.z - this.ai.pos.z);
        if (distToAI < 7.8) {
          proxMult = 3;
          this.tandemProximityMultiplier = 3;
          const bonus = 320 * dt;
          this.tandemProximityScore += bonus;
          if (!this.callout) {
            this.setCallout('DOOR-TO-DOOR PROXIMITY x3!', 0.65);
          }
        } else if (distToAI < 14.5) {
          proxMult = 2;
          this.tandemProximityMultiplier = 2;
          const bonus = 160 * dt;
          this.tandemProximityScore += bonus;
        }
      }

      const angleFactor = THREE.MathUtils.clamp(absSlipDeg / 42, 0.32, 1.75);
      const speedFactor = THREE.MathUtils.clamp(car.speedMs / 24, 0.4, 1.8);
      this.activeComboScore +=
        angleFactor * speedFactor * 165 * this.comboMultiplier * proxMult * dt;

      for (const cz of this.track.clipZones) {
        if (
          Math.abs(surf.sampleIndex - cz.sampleIndex) < 10 &&
          cz.id !== this.lastClipZoneHit &&
          this.clipCooldown <= 0
        ) {
          const d = car.pos.distanceTo(cz.center);
          if (d < 5.6) {
            this.lastClipZoneHit = cz.id;
            this.clipCooldown = 3.0;
            this.comboMultiplier = Math.min(5, this.comboMultiplier + 1);
            this.activeComboScore += 400 * this.comboMultiplier;
            this.setCallout(`${cz.label} HIT! +${400 * this.comboMultiplier}`, 1.25);
          }
        }
      }
    } else {
      this.transitionTimer += dt;
      this.settleTimer += dt;
      if (this.settleTimer > 0.85 && this.activeComboScore > 10) {
        this.bankActiveComboNow();
        this.setCallout(`BANKED +${this.lastBankedPoints.toLocaleString()}`, 1.3);
      }
    }
  }

  private stepTandemAI(dt: number) {
    const ai = this.ai;
    const count = this.track.samples.length;
    const curIdx = ((Math.floor(this.aiCurveIndexFloat) % count) + count) % count;
    const lookAheadIdx = (curIdx + 8) % count;
    const curSample = this.track.samples[curIdx];
    const lookSample = this.track.samples[lookAheadIdx];

    const absCurv = Math.max(Math.abs(curSample.curvature), Math.abs(lookSample.curvature) * 0.8);
    // Natural spline cornering speed (slower in tight hairpins, faster on straights)
    const baseCornerSpeed = THREE.MathUtils.clamp(39.0 - absCurv * 255, 21.5, 41.0);

    let desiredSpeed = baseCornerSpeed;
    let targetLateral = 0;

    if (this.tandemHeat === 1) {
      // Heat 1 (AI Leads): keeps consistent smooth drift line, easing slightly if player lags far behind
      const distToPlayer = Math.hypot(ai.pos.x - this.player.pos.x, ai.pos.z - this.player.pos.z);
      const aheadCheck =
        (ai.pos.x - this.player.pos.x) * curSample.tangent.x +
        (ai.pos.z - this.player.pos.z) * curSample.tangent.z;
      if (aheadCheck > 0 && distToPlayer > 44) desiredSpeed *= 0.78;
      else if (aheadCheck < 0 && distToPlayer > 10) desiredSpeed *= 1.15;

      const outerSign = lookSample.curvature >= 0 ? 1 : -1;
      targetLateral = absCurv > 0.018 ? outerSign * 2.4 : 0;
    } else {
      // Heat 2 (AI Chases): Smart PD speed controller to hug player's rear quarter-panel!
      const pIdx = this.player.surfaceSampleIdx;
      let signedDelta = pIdx - curIdx;
      if (signedDelta > count / 2) signedDelta -= count;
      if (signedDelta < -count / 2) signedDelta += count;

      const metersGap = (signedDelta / count) * this.track.totalLength;
      // Ideal chase gap: ~5.2m behind player
      const gapError = metersGap - 5.2;
      const playerSpd = Math.max(12, this.player.speedMs);
      desiredSpeed = THREE.MathUtils.clamp(playerSpd + gapError * 1.9, 10.0, 48.0);

      // Offset slightly toward inside/outside door of player's line so AI hugs quarter-panel without ramming
      const pSurf = this.track.querySurface(
        this.player.pos.x,
        this.player.pos.z,
        this.player.surfaceSampleIdx
      );
      const doorSide = pSurf.lateralOffset > 0 ? -2.2 : 2.2;
      targetLateral = THREE.MathUtils.clamp(
        pSurf.lateralOffset + doorSide,
        -this.track.roadHalfWidth + 1.8,
        this.track.roadHalfWidth - 1.8
      );
    }

    this.aiCurrentSpeed = THREE.MathUtils.damp(this.aiCurrentSpeed, desiredSpeed, 4.5, dt);
    const stepSamples = ((this.aiCurrentSpeed * dt) / this.track.totalLength) * count;
    this.aiCurveIndexFloat = (this.aiCurveIndexFloat + stepSamples) % count;

    const nextIdx = Math.floor(this.aiCurveIndexFloat) % count;
    const nextFrac = this.aiCurveIndexFloat - Math.floor(this.aiCurveIndexFloat);
    const sA = this.track.samples[nextIdx];
    const sB = this.track.samples[(nextIdx + 1) % count];

    const interpPos = sA.point.clone().lerp(sB.point, nextFrac);
    const interpRight = sA.right.clone().lerp(sB.right, nextFrac).normalize();
    const interpTan = sA.tangent.clone().lerp(sB.tangent, nextFrac).normalize();

    const targetX = interpPos.x + interpRight.x * targetLateral;
    const targetZ = interpPos.z + interpRight.z * targetLateral;

    ai.vel.set((targetX - ai.pos.x) / Math.max(dt, 0.001), 0, (targetZ - ai.pos.z) / Math.max(dt, 0.001));
    ai.pos.x = targetX;
    ai.pos.z = targetZ;

    // Exact Road-Surface Height Snap for AI too!
    const aiSurf = this.track.querySurface(ai.pos.x, ai.pos.z, nextIdx);
    ai.pos.y = aiSurf.surfaceY + ROAD_TIRE_CLEARANCE;
    ai.surfaceSampleIdx = aiSurf.sampleIndex;
    ai.surfaceNormal.lerp(aiSurf.surfaceNormal, 1 - Math.exp(-16 * dt)).normalize();
    ai.speedMs = this.aiCurrentSpeed;

    // Kick AI tail out into dramatic high-angle drifts through corners!
    const tangentYaw = Math.atan2(interpTan.x, interpTan.z);
    const targetDriftAngle = THREE.MathUtils.clamp(
      (sA.curvature * 0.7 + lookSample.curvature * 0.3) * 11.5,
      -0.86,
      0.86
    );
    const targetYaw = tangentYaw + targetDriftAngle;

    let diff = targetYaw - ai.yaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    ai.yaw += diff * (1 - Math.exp(-7.2 * dt));

    ai.slipAngleRad = targetDriftAngle;
    ai.isDrifting = Math.abs(targetDriftAngle) > 0.19 && ai.speedMs > 10;
    ai.isBraking = absCurv > 0.042;
    ai.steerAngle = THREE.MathUtils.damp(ai.steerAngle, -targetDriftAngle * 0.78, 10, dt);
    ai.frontWheelSpin = (ai.speedMs / 0.335) * dt;
    ai.rearWheelSpin = ai.frontWheelSpin * (ai.isDrifting ? 1.28 : 1.0);
    ai.rollRad = THREE.MathUtils.damp(ai.rollRad, -targetDriftAngle * 0.065, 8, dt);
    ai.pitchRad = THREE.MathUtils.damp(ai.pitchRad, ai.isBraking ? 0.025 : -0.02, 8, dt);

    // Accumulate AI battle score cleanly during both heats
    if (ai.isDrifting) {
      const aiAnglePts = Math.abs(targetDriftAngle) * 165 * dt;
      const dist = Math.hypot(ai.pos.x - this.player.pos.x, ai.pos.z - this.player.pos.z);
      const aiChaseBonus = this.tandemHeat === 2 && dist < 11.0 ? 1.75 : 1.0;
      this.aiScore += aiAnglePts * aiChaseBonus;
    }
  }

  public applyTransformToMesh(carState: CarPhysicsState, group: THREE.Group) {
    group.position.copy(carState.pos);
    this._targetQuat.setFromUnitVectors(this._upVec, carState.surfaceNormal);
    const yawQuat = new THREE.Quaternion().setFromAxisAngle(carState.surfaceNormal, carState.yaw);
    group.quaternion.copy(yawQuat).multiply(this._targetQuat);
  }
}

function vForwardClamp(val: number): number {
  return Math.max(-14.5, val);
}
