import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { createDriftCar, DEFAULT_GARAGE_CONFIG, DriftCarRig, PAINT_PRESETS } from './carModel';
import { DriftPhysicsEngine } from './driftPhysics';
import {
  CollisionSparkSystem,
  SakuraPetalSystem,
  SkidMarkSystem,
  TireSmokeSystem,
} from './skidMarksAndSmoke';
import { DriftSoundEngine } from './soundEngine';
import { buildMountainDriftTrack } from './trackBuilder';
import {
  CameraMode,
  ControlsState,
  DriftTelemetry,
  GameMode,
  GarageConfig,
  P2PRole,
  P2PSubMode,
  RemoteCarPacket,
  ShadingMode,
  SmokeQuality,
  TransmissionMode,
} from './types';

export interface TimedRemotePacket {
  packet: RemoteCarPacket;
  receivedAtMs: number;
}

interface DriftCanvasProps {
  controlsRef: React.MutableRefObject<ControlsState>;
  garageConfig: GarageConfig;
  remoteGarageConfig: GarageConfig | null;
  gameMode: GameMode;
  transmissionMode: TransmissionMode;
  shadingMode: ShadingMode;
  smokeQuality: SmokeQuality;
  steeringSensitivity: number;
  paused?: boolean;
  p2pRole: P2PRole;
  p2pSubMode: P2PSubMode;
  p2pConnected: boolean;
  showcaseMode: boolean;
  cameraMode: CameraMode;
  soundEnabled: boolean;
  resetSignal: number;
  initialBestScore: number;
  remotePacketRef: React.MutableRefObject<TimedRemotePacket | null>;
  onSendCarState?: (packet: RemoteCarPacket) => void;
  onTelemetry: (telemetry: DriftTelemetry) => void;
  onContextError?: (msg: string | null) => void;
}

// Reusable math scratch objects (Zero GC in render loop)
const _camDesired = new THREE.Vector3();
const _camLookTarget = new THREE.Vector3();
const _camCurrentPos = new THREE.Vector3();
const _camCurrentLook = new THREE.Vector3();
const _velDir = new THREE.Vector3();
const _fwdDir = new THREE.Vector3();
const _blendDir = new THREE.Vector3();
const _rearL = new THREE.Vector3();
const _rearR = new THREE.Vector3();
const _aiRearL = new THREE.Vector3();
const _aiRearR = new THREE.Vector3();
const _remUp = new THREE.Vector3(0, 1, 0);
const _remNorm = new THREE.Vector3(0, 1, 0);
const _remAlignQuat = new THREE.Quaternion();
const _remYawQuat = new THREE.Quaternion();
const _remVel = new THREE.Vector3();

function createAnimeSkyDome(): THREE.Mesh {
  const geo = new THREE.SphereGeometry(750, 32, 20);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uTopColor: { value: new THREE.Color('#4a90d9') },
      uMidColor: { value: new THREE.Color('#9bd2f8') },
      uHorizonColor: { value: new THREE.Color('#cfe7fa') },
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
      uniform vec3 uTopColor;
      uniform vec3 uMidColor;
      uniform vec3 uHorizonColor;
      varying vec3 vWorldPos;
      void main() {
        float h = normalize(vWorldPos).y;
        vec3 col = mix(uHorizonColor, uMidColor, smoothstep(0.0, 0.28, max(h, 0.0)));
        col = mix(col, uTopColor, smoothstep(0.28, 0.85, max(h, 0.0)));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  return new THREE.Mesh(geo, mat);
}

const ZERO_CONTROLS: ControlsState = {
  throttle: false,
  brake: false,
  left: false,
  right: false,
  handbrake: false,
  tiltAxis: 0,
};

export function DriftCanvas({
  controlsRef,
  garageConfig,
  remoteGarageConfig,
  gameMode,
  transmissionMode,
  shadingMode,
  smokeQuality,
  steeringSensitivity,
  paused = false,
  p2pRole,
  p2pSubMode,
  p2pConnected,
  showcaseMode,
  cameraMode,
  soundEnabled,
  resetSignal,
  initialBestScore,
  remotePacketRef,
  onSendCarState,
  onTelemetry,
  onContextError,
}: DriftCanvasProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const playerCarRef = useRef<DriftCarRig | null>(null);
  const opponentCarRef = useRef<DriftCarRig | null>(null);
  const soundRef = useRef<DriftSoundEngine | null>(null);
  const physicsRef = useRef<DriftPhysicsEngine | null>(null);
  const skidRef = useRef<SkidMarkSystem | null>(null);
  const aiSkidRef = useRef<SkidMarkSystem | null>(null);
  const smokeRef = useRef<TireSmokeSystem | null>(null);
  const applyShadingRef = useRef<((mode: ShadingMode) => void) | null>(null);

  const gameModeRef = useRef(gameMode);
  const transmissionModeRef = useRef(transmissionMode);
  const shadingModeRef = useRef(shadingMode);
  const smokeQualityRef = useRef(smokeQuality);
  const steeringSensRef = useRef(steeringSensitivity);
  const pausedRef = useRef(paused);
  const p2pRoleRef = useRef(p2pRole);
  const p2pSubModeRef = useRef(p2pSubMode);
  const p2pConnectedRef = useRef(p2pConnected);
  const showcaseRef = useRef(showcaseMode);
  const cameraModeRef = useRef(cameraMode);
  const onTelemetryRef = useRef(onTelemetry);
  const onSendCarStateRef = useRef(onSendCarState);

  // Smoothed client-side interpolation state for P2P opponent
  const remoteSmoothRef = useRef({
    initialized: false,
    x: 0,
    y: 1.5,
    z: 0,
    yaw: 0,
    steerAngle: 0,
    pitchRad: 0,
    rollRad: 0,
    nx: 0,
    ny: 1,
    nz: 0,
    wheelSpin: 0,
    lastReceivedAtSeen: 0,
  });

  useEffect(() => {
    const prevMode = gameModeRef.current;
    const prevSub = p2pSubModeRef.current;
    const prevRole = p2pRoleRef.current;
    gameModeRef.current = gameMode;
    p2pRoleRef.current = p2pRole;
    p2pSubModeRef.current = p2pSubMode;
    p2pConnectedRef.current = p2pConnected;

    if (opponentCarRef.current) {
      opponentCarRef.current.root.visible =
        gameMode === 'tandem' || (gameMode === 'p2p' && p2pConnected);

      if (gameMode === 'tandem') {
        // Restore Keiichi Yellow AI look when entering Solo AI Tandem
        opponentCarRef.current.applyGarageConfig({
          ...DEFAULT_GARAGE_CONFIG,
          paintId: PAINT_PRESETS[3].id,
          chassisStyle: 'rx7',
        });
      } else if (gameMode === 'p2p' && remoteGarageConfig) {
        opponentCarRef.current.applyGarageConfig(remoteGarageConfig);
      }
    }

    if (
      physicsRef.current &&
      (prevMode !== gameMode || prevSub !== p2pSubMode || prevRole !== p2pRole)
    ) {
      remoteSmoothRef.current.initialized = false;
      physicsRef.current.reset(gameMode, false, p2pRole, p2pSubMode);
      skidRef.current?.clear();
      aiSkidRef.current?.clear();
    }
  }, [gameMode, p2pRole, p2pSubMode, p2pConnected, remoteGarageConfig]);

  useEffect(() => {
    showcaseRef.current = showcaseMode;
  }, [showcaseMode]);

  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);

  useEffect(() => {
    transmissionModeRef.current = transmissionMode;
    physicsRef.current?.setTransmissionMode(transmissionMode);
  }, [transmissionMode]);

  useEffect(() => {
    steeringSensRef.current = steeringSensitivity;
    physicsRef.current?.setSteeringSensitivity(steeringSensitivity);
  }, [steeringSensitivity]);

  useEffect(() => {
    smokeQualityRef.current = smokeQuality;
    smokeRef.current?.setQuality(smokeQuality);
  }, [smokeQuality]);

  useEffect(() => {
    shadingModeRef.current = shadingMode;
    applyShadingRef.current?.(shadingMode);
  }, [shadingMode]);

  useEffect(() => {
    cameraModeRef.current = cameraMode;
  }, [cameraMode]);

  useEffect(() => {
    onTelemetryRef.current = onTelemetry;
  }, [onTelemetry]);

  useEffect(() => {
    onSendCarStateRef.current = onSendCarState;
  }, [onSendCarState]);

  useEffect(() => {
    playerCarRef.current?.applyGarageConfig(garageConfig);
  }, [garageConfig]);

  useEffect(() => {
    if (gameModeRef.current === 'p2p' && remoteGarageConfig && opponentCarRef.current) {
      opponentCarRef.current.applyGarageConfig(remoteGarageConfig);
    }
  }, [remoteGarageConfig]);

  useEffect(() => {
    if (soundRef.current) {
      if (soundRef.current.isEnabled() !== soundEnabled) {
        soundRef.current.toggle();
      }
    }
  }, [soundEnabled]);

  useEffect(() => {
    if (resetSignal > 0 && physicsRef.current) {
      remoteSmoothRef.current.initialized = false;
      physicsRef.current.reset(
        gameModeRef.current,
        false,
        p2pRoleRef.current,
        p2pSubModeRef.current
      );
      skidRef.current?.clear();
      aiSkidRef.current?.clear();
    }
  }, [resetSignal]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = (() => {
      const probe = document.createElement('canvas');
      const gl = probe.getContext('webgl2') || probe.getContext('webgl');
      if (!gl) return true;
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
      const gpu = String(gl.getParameter(param));
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    })();

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
      });
    } catch {
      onContextError?.('WebGL could not be initialized on this browser.');
      return;
    }

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    // Cap devicePixelRatio at 1.75 for crisp cel edges + sustained 60fps on high-DPI mobile screens
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 1.75));
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const canvas = renderer.domElement;
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    container.appendChild(canvas);

    const handleContextLost = (e: Event) => {
      e.preventDefault();
      onContextError?.('Graphics context paused. Restoring...');
    };
    const handleContextRestored = () => {
      onContextError?.(null);
    };
    canvas.addEventListener('webglcontextlost', handleContextLost);
    canvas.addEventListener('webglcontextrestored', handleContextRestored);

    // Scene & Atmosphere
    const scene = new THREE.Scene();
    const skyColor = new THREE.Color(0xcfe7fa);
    scene.background = skyColor;
    scene.fog = new THREE.FogExp2(0xcfe7fa, 0.0022);

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    pmremGenerator.compileCubemapShader();
    const studioEnvRT = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
    const studioEnvTex = studioEnvRT.texture;
    scene.environment = studioEnvTex;

    // Real-time environment reflection CubeCamera for Ultra Realistic Shading
    const envCubeTarget = new THREE.WebGLCubeRenderTarget(128, {
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter,
    });
    const envCubeCamera = new THREE.CubeCamera(0.6, 800, envCubeTarget);
    let dynamicEnvRT: THREE.WebGLRenderTarget | null = null;
    let envCaptureAccum = 10;

    const skyDome = createAnimeSkyDome();
    scene.add(skyDome);

    // 3-Point Warm/Cool Lighting Rig
    const hemiLight = new THREE.HemisphereLight(0xa5d8ff, 0x4b6e48, 0.85);
    scene.add(hemiLight);

    const sunLight = new THREE.DirectionalLight(0xfff5e4, 1.85);
    sunLight.position.set(120, 160, 80);
    sunLight.castShadow = !isSoftwareGl;
    sunLight.shadow.mapSize.set(2048, 2048);
    sunLight.shadow.camera.near = 10;
    sunLight.shadow.camera.far = 280;
    const d = 55;
    sunLight.shadow.camera.left = -d;
    sunLight.shadow.camera.right = d;
    sunLight.shadow.camera.top = d;
    sunLight.shadow.camera.bottom = -d;
    sunLight.shadow.bias = -0.0005;
    sunLight.shadow.normalBias = 0.025;
    sunLight.shadow.radius = 1.0;
    scene.add(sunLight);
    scene.add(sunLight.target);

    const rimLight = new THREE.DirectionalLight(0xd8f3ff, 0.55);
    rimLight.position.set(-90, 60, -120);
    scene.add(rimLight);

    // Camera
    const camera = new THREE.PerspectiveCamera(
      58,
      Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
      0.2,
      1200
    );

    const maxAnisotropy = renderer.capabilities.getMaxAnisotropy();

    // Build Mountain Drift Track & Scenery (Spatial-chunked frustum-culled trees)
    const track = buildMountainDriftTrack(maxAnisotropy);
    scene.add(track.group);

    // Build Player & Opponent (AI / P2P Friend) Drift Cars
    const playerCar = createDriftCar(maxAnisotropy);
    playerCar.applyGarageConfig(garageConfig);
    scene.add(playerCar.root);
    playerCarRef.current = playerCar;

    const opponentCar = createDriftCar(maxAnisotropy, PAINT_PRESETS[3], 'rx7');
    opponentCar.root.visible =
      gameModeRef.current === 'tandem' ||
      (gameModeRef.current === 'p2p' && p2pConnectedRef.current);
    scene.add(opponentCar.root);
    opponentCarRef.current = opponentCar;

    // Pooled Skid Marks, Tire Smoke, Sparks & Sakura Petals
    const skidSystem = new SkidMarkSystem();
    scene.add(skidSystem.mesh);
    skidRef.current = skidSystem;

    const aiSkidSystem = new SkidMarkSystem();
    scene.add(aiSkidSystem.mesh);
    aiSkidRef.current = aiSkidSystem;

    const smokeSystem = new TireSmokeSystem();
    smokeSystem.setQuality(smokeQualityRef.current);
    scene.add(smokeSystem.mesh);
    smokeRef.current = smokeSystem;

    const sparkSystem = new CollisionSparkSystem();
    scene.add(sparkSystem.mesh);

    const petalSystem = new SakuraPetalSystem();
    scene.add(petalSystem.mesh);

    // Physics & Audio
    const physics = new DriftPhysicsEngine(track, initialBestScore);
    physics.setTransmissionMode(transmissionModeRef.current);
    physics.setSteeringSensitivity(steeringSensRef.current);
    physics.reset(gameModeRef.current, false, p2pRoleRef.current, p2pSubModeRef.current);
    physicsRef.current = physics;

    const soundEngine = new DriftSoundEngine();
    soundRef.current = soundEngine;

    const applyShadingMode = (mode: ShadingMode) => {
      const isReal = mode === 'realistic';
      playerCar.setShadingMode(mode);
      opponentCar.setShadingMode(mode);
      track.setShadingMode(mode);
      smokeSystem.setShadingMode(mode);

      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = isReal ? 1.12 : 1.05;

      if (isReal) {
        sunLight.color.setHex(0xffebd2);
        sunLight.intensity = 2.25;
        sunLight.shadow.radius = 2.8;
        rimLight.color.setHex(0xffc994);
        rimLight.intensity = 1.25;
        hemiLight.color.setHex(0x9bd4ff);
        hemiLight.groundColor.setHex(0x3a4c38);
        hemiLight.intensity = 0.78;
        envCaptureAccum = 10; // trigger real-time CubeCamera capture on next tick
      } else {
        sunLight.color.setHex(0xfff5e4);
        sunLight.intensity = 1.85;
        sunLight.shadow.radius = 1.0;
        rimLight.color.setHex(0xd8f3ff);
        rimLight.intensity = 0.55;
        rimLight.position.set(-90, 60, -120);
        hemiLight.color.setHex(0xa5d8ff);
        hemiLight.groundColor.setHex(0x4b6e48);
        hemiLight.intensity = 0.85;
        scene.environment = studioEnvTex;
      }
    };
    applyShadingRef.current = applyShadingMode;
    applyShadingMode(shadingModeRef.current);

    // Initial Camera Snap
    physics.applyTransformToMesh(physics.player, playerCar.root);
    _camCurrentPos.set(
      physics.player.pos.x - Math.sin(physics.player.yaw) * 8.2,
      physics.player.pos.y + 3.4,
      physics.player.pos.z - Math.cos(physics.player.yaw) * 8.2
    );
    _camCurrentLook.copy(physics.player.pos).add(new THREE.Vector3(0, 1.2, 0));
    camera.position.copy(_camCurrentPos);
    camera.lookAt(_camCurrentLook);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    // Resize Handling
    const handleResize = () => {
      if (!container) return;
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener('resize', handleResize);
    const resizeObserver = new ResizeObserver(handleResize);
    resizeObserver.observe(container);

    // Render Loop (Paced properly for hardware GPU vs Software WebGL)
    let frameId = 0;
    let disposed = false;
    const clock = new THREE.Clock();
    let hudEmitAccum = 0;
    let p2pSendAccum = 0;
    let smoothedSlipDirX = 0;
    let smoothedSlipDirZ = 1;

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync?.(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) return;
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    function tick() {
      if (disposed) return;
      const dt = Math.min(clock.getDelta(), 0.05);
      const elapsed = clock.getElapsedTime();
      const currentMode = gameModeRef.current;
      const isAiTandem = currentMode === 'tandem';
      const isP2P = currentMode === 'p2p' && p2pConnectedRef.current;
      const isShowcase = showcaseRef.current;

      // 1. Update P2P Client-Side Interpolated Opponent BEFORE physics collision check
      let remoteIsDrifting = false;
      if (isP2P && remotePacketRef.current) {
        const timed = remotePacketRef.current;
        const pkt = timed.packet;
        const sm = remoteSmoothRef.current;
        const nowMs = performance.now();
        const ageSec = THREE.MathUtils.clamp((nowMs - timed.receivedAtMs) / 1000, 0, 0.09);

        const targetX = pkt.x + pkt.vx * ageSec;
        const targetZ = pkt.z + pkt.vz * ageSec;

        if (!sm.initialized) {
          sm.initialized = true;
          sm.x = targetX;
          sm.y = pkt.y;
          sm.z = targetZ;
          sm.yaw = pkt.yaw;
          sm.steerAngle = pkt.steerAngle;
          sm.pitchRad = pkt.pitchRad;
          sm.rollRad = pkt.rollRad;
          sm.nx = pkt.nx;
          sm.ny = pkt.ny;
          sm.nz = pkt.nz;
        } else {
          sm.x = THREE.MathUtils.damp(sm.x, targetX, 22, dt);
          sm.y = THREE.MathUtils.damp(sm.y, pkt.y, 24, dt);
          sm.z = THREE.MathUtils.damp(sm.z, targetZ, 22, dt);

          let yawDiff = pkt.yaw - sm.yaw;
          while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
          while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
          sm.yaw += yawDiff * (1 - Math.exp(-18 * dt));

          sm.steerAngle = THREE.MathUtils.damp(sm.steerAngle, pkt.steerAngle, 18, dt);
          sm.pitchRad = THREE.MathUtils.damp(sm.pitchRad, pkt.pitchRad, 14, dt);
          sm.rollRad = THREE.MathUtils.damp(sm.rollRad, pkt.rollRad, 14, dt);
          sm.nx = THREE.MathUtils.damp(sm.nx, pkt.nx, 16, dt);
          sm.ny = THREE.MathUtils.damp(sm.ny, pkt.ny, 16, dt);
          sm.nz = THREE.MathUtils.damp(sm.nz, pkt.nz, 16, dt);
        }

        // Trigger remote backfire flame when a new packet has backfire === true
        if (pkt.backfire && timed.receivedAtMs !== sm.lastReceivedAtSeen) {
          opponentCar.triggerBackfire();
        }
        sm.lastReceivedAtSeen = timed.receivedAtMs;

        remoteIsDrifting = pkt.isDrifting;

        physics.updateRemoteTarget(sm.x, sm.y, sm.z, pkt.vx, pkt.vz, sm.yaw, pkt.isDrifting, pkt);

        // Apply smoothed transform + wheel steer/spin + damage to remote opponent car
        opponentCar.root.visible = true;
        opponentCar.root.position.set(sm.x, sm.y, sm.z);
        _remNorm.set(sm.nx, sm.ny, sm.nz).normalize();
        _remAlignQuat.setFromUnitVectors(_remUp, _remNorm);
        _remYawQuat.setFromAxisAngle(_remNorm, sm.yaw);
        opponentCar.root.quaternion.copy(_remYawQuat).multiply(_remAlignQuat);

        const spinDelta = (pkt.speedMs / 0.335) * dt;
        opponentCar.setSteerAngle(sm.steerAngle);
        opponentCar.spinWheels(spinDelta, spinDelta * (pkt.isDrifting ? 1.3 : 1.0));
        opponentCar.setSuspensionTilt(sm.pitchRad, sm.rollRad);
        opponentCar.setBraking(pkt.isBraking);
        opponentCar.applyDamage(pkt.frontDamage, pkt.rearDamage, elapsed, pkt.speedMs);
        opponentCar.updateBackfire(dt);

        opponentCar.root.updateMatrixWorld(true);
        _aiRearL.copy(opponentCar.rearLeftWheelPos).applyMatrix4(opponentCar.root.matrixWorld);
        _aiRearR.copy(opponentCar.rearRightWheelPos).applyMatrix4(opponentCar.root.matrixWorld);
        _aiRearL.y += 0.015;
        _aiRearR.y += 0.015;
        aiSkidSystem.updateWheelPair(pkt.isDrifting, _aiRearL, _aiRearR, 0.78);
        if (pkt.isDrifting && Math.random() < 0.35) {
          _remVel.set(pkt.vx, 0, pkt.vz);
          smokeSystem.emitCluster(Math.random() < 0.5 ? _aiRearL : _aiRearR, _remVel, 0.85, 1);
        }
      }

      // 2. Step Physics (Zero inputs in Home/Garage Showcase Mode; pause physics if Settings open in Solo)
      const isPausedSolo = pausedRef.current && !isP2P && !isShowcase;
      const stepDt = isPausedSolo ? 0 : dt;
      const activeControls = isShowcase || isPausedSolo ? ZERO_CONTROLS : controlsRef.current;
      const { telemetry, events } = physics.step(stepDt, activeControls, currentMode);

      // Update Player Car Rig
      physics.applyTransformToMesh(physics.player, playerCar.root);
      playerCar.setSteerAngle(physics.player.steerAngle);
      playerCar.spinWheels(physics.player.frontWheelSpin, physics.player.rearWheelSpin);
      playerCar.setSuspensionTilt(physics.player.pitchRad, physics.player.rollRad);
      playerCar.setBraking(physics.player.isBraking);
      playerCar.applyDamage(
        physics.player.frontDamage,
        physics.player.rearDamage,
        elapsed,
        physics.player.speedMs
      );

      if (events.backfireTriggered) {
        playerCar.triggerBackfire();
        soundEngine.triggerBackfirePop();
      }
      if (events.turboBovTriggered) {
        soundEngine.triggerTurboBlowOff();
      }
      playerCar.updateBackfire(stepDt);

      for (const imp of events.impacts) {
        sparkSystem.burst(imp.pos, imp.vel, Math.round(12 + imp.intensity * 14));
        soundEngine.triggerMetallicCrunch(imp.intensity);
      }
      sparkSystem.update(stepDt);

      // Compute world rear tire positions for skid marks & smoke
      playerCar.root.updateMatrixWorld(true);
      _rearL.copy(playerCar.rearLeftWheelPos).applyMatrix4(playerCar.root.matrixWorld);
      _rearR.copy(playerCar.rearRightWheelPos).applyMatrix4(playerCar.root.matrixWorld);
      _rearL.y += 0.015;
      _rearR.y += 0.015;

      const slipDeg = Math.abs(THREE.MathUtils.radToDeg(physics.player.slipAngleRad));
      const isSlippingOver12 = slipDeg > 12 && physics.player.speedMs > 5.0;
      const playerSlipIntensity =
        isSlippingOver12 || (physics.player.isHandbrake && physics.player.speedMs > 3.5)
          ? THREE.MathUtils.clamp((slipDeg / 42) * 0.78 + (physics.player.isHandbrake ? 0.35 : 0.2), 0.3, 1.0)
          : 0;

      if (!isPausedSolo) {
        skidSystem.updateWheelPair(playerSlipIntensity > 0.1, _rearL, _rearR, playerSlipIntensity);
      }

      // Update Solo AI Car when in Tandem AI mode
      if (isAiTandem) {
        opponentCar.root.visible = true;
        physics.applyTransformToMesh(physics.ai, opponentCar.root);
        opponentCar.setSteerAngle(physics.ai.steerAngle);
        opponentCar.spinWheels(physics.ai.frontWheelSpin, physics.ai.rearWheelSpin);
        opponentCar.setSuspensionTilt(physics.ai.pitchRad, physics.ai.rollRad);
        opponentCar.setBraking(physics.ai.isBraking);
        opponentCar.applyDamage(0, 0, elapsed, physics.ai.speedMs);

        opponentCar.root.updateMatrixWorld(true);
        _aiRearL.copy(opponentCar.rearLeftWheelPos).applyMatrix4(opponentCar.root.matrixWorld);
        _aiRearR.copy(opponentCar.rearRightWheelPos).applyMatrix4(opponentCar.root.matrixWorld);
        _aiRearL.y += 0.015;
        _aiRearR.y += 0.015;
        if (!isPausedSolo) {
          aiSkidSystem.updateWheelPair(physics.ai.isDrifting, _aiRearL, _aiRearR, 0.72);
        }
      } else if (!isP2P || !remotePacketRef.current) {
        if (!isP2P) opponentCar.root.visible = false;
        aiSkidSystem.updateWheelPair(false, _aiRearL, _aiRearR, 0);
      }

      // Emit billboarded pooled cel-shaded tire smoke clusters when slip > 12 deg
      if (!isPausedSolo) {
        const smokeEmit = playerSlipIntensity > 0.15;
        smokeSystem.update(
          dt,
          smokeEmit,
          _rearL,
          _rearR,
          physics.player.vel,
          playerSlipIntensity,
          camera.quaternion
        );
        if (isAiTandem && physics.ai.isDrifting && Math.random() < 0.35) {
          smokeSystem.emitCluster(
            Math.random() < 0.5 ? _aiRearL : _aiRearR,
            physics.ai.vel,
            0.8,
            1
          );
        } else if (isP2P && remoteIsDrifting) {
          // Remote smoke already emitted above
        }
      }

      // Fluttering sakura petals around car
      petalSystem.update(stepDt, elapsed, physics.player.pos);

      // Keep sun shadow frustum centered near the player
      sunLight.position.set(
        physics.player.pos.x + 85,
        physics.player.pos.y + 110,
        physics.player.pos.z + 55
      );
      sunLight.target.position.copy(physics.player.pos);
      sunLight.target.updateMatrixWorld();

      if (shadingModeRef.current === 'realistic') {
        rimLight.position.set(
          physics.player.pos.x - Math.sin(physics.player.yaw) * 48 + 26,
          physics.player.pos.y + 32,
          physics.player.pos.z - Math.cos(physics.player.yaw) * 48 - 18
        );
      }

      // Camera: Garage Showcase Orbit OR Dynamic Drift Chase Camera
      if (isShowcase) {
        const orbitAngle = physics.player.yaw + elapsed * 0.28 + 0.55;
        const radius = 5.6;
        _camDesired.set(
          physics.player.pos.x + Math.sin(orbitAngle) * radius,
          physics.player.pos.y + 1.85,
          physics.player.pos.z + Math.cos(orbitAngle) * radius
        );
        _camLookTarget.set(
          physics.player.pos.x - 0.55, // slight offset right so car sits cleanly beside left Garage card
          physics.player.pos.y + 0.78,
          physics.player.pos.z
        );
        _camCurrentPos.lerp(_camDesired, 1 - Math.exp(-5.0 * dt));
        _camCurrentLook.lerp(_camLookTarget, 1 - Math.exp(-6.0 * dt));
      } else {
        _fwdDir.set(Math.sin(physics.player.yaw), 0, Math.cos(physics.player.yaw));
        if (physics.player.speedMs > 3.0) {
          _velDir.set(physics.player.vel.x, 0, physics.player.vel.z).normalize();
        } else {
          _velDir.copy(_fwdDir);
        }

        // Blend 68% velocity travel vector + 32% car heading so drift angle shines in 3/4 view
        _blendDir.copy(_velDir).multiplyScalar(0.68).addScaledVector(_fwdDir, 0.32).normalize();
        smoothedSlipDirX = THREE.MathUtils.damp(smoothedSlipDirX, _blendDir.x, 5.2, dt);
        smoothedSlipDirZ = THREE.MathUtils.damp(smoothedSlipDirZ, _blendDir.z, 5.2, dt);
        const dirLen = Math.hypot(smoothedSlipDirX, smoothedSlipDirZ) || 1;
        const dirX = smoothedSlipDirX / dirLen;
        const dirZ = smoothedSlipDirZ / dirLen;

        const camMode = cameraModeRef.current;
        if (camMode === 'hood') {
          _camDesired.set(
            physics.player.pos.x + _fwdDir.x * 0.25,
            physics.player.pos.y + 1.56,
            physics.player.pos.z + _fwdDir.z * 0.25
          );
          _camLookTarget.set(
            physics.player.pos.x + _fwdDir.x * 16 + _velDir.x * 4,
            physics.player.pos.y + 1.15,
            physics.player.pos.z + _fwdDir.z * 16 + _velDir.z * 4
          );
          _camCurrentPos.lerp(_camDesired, 1 - Math.exp(-18 * dt));
          _camCurrentLook.lerp(_camLookTarget, 1 - Math.exp(-16 * dt));
        } else {
          const distBack = camMode === 'tandem' ? 6.4 : 8.2;
          const heightUp = camMode === 'tandem' ? 2.65 : 3.25;
          _camDesired.set(
            physics.player.pos.x - dirX * distBack,
            physics.player.pos.y + heightUp,
            physics.player.pos.z - dirZ * distBack
          );
          _camLookTarget.set(
            physics.player.pos.x + dirX * 4.5,
            physics.player.pos.y + 1.15,
            physics.player.pos.z + dirZ * 4.5
          );

          _camCurrentPos.x = THREE.MathUtils.damp(_camCurrentPos.x, _camDesired.x, 9.5, dt);
          _camCurrentPos.y = THREE.MathUtils.damp(_camCurrentPos.y, _camDesired.y, 7.5, dt);
          _camCurrentPos.z = THREE.MathUtils.damp(_camCurrentPos.z, _camDesired.z, 9.5, dt);

          _camCurrentLook.x = THREE.MathUtils.damp(_camCurrentLook.x, _camLookTarget.x, 12.0, dt);
          _camCurrentLook.y = THREE.MathUtils.damp(_camCurrentLook.y, _camLookTarget.y, 10.0, dt);
          _camCurrentLook.z = THREE.MathUtils.damp(_camCurrentLook.z, _camLookTarget.z, 12.0, dt);
        }
      }

      camera.position.copy(_camCurrentPos);
      camera.lookAt(_camCurrentLook);

      // Subtle dynamic FOV widening with speed
      const targetFov = isShowcase
        ? 46
        : cameraModeRef.current === 'hood'
          ? 66
          : 56 + THREE.MathUtils.clamp(physics.player.speedMs / 48, 0, 1) * 11;
      if (Math.abs(camera.fov - targetFov) > 0.05) {
        camera.fov = THREE.MathUtils.damp(camera.fov, targetFov, 6, dt);
        camera.updateProjectionMatrix();
      }

      skyDome.position.copy(camera.position);

      // Sound update (silent on showcase menu or paused)
      soundEngine.update(
        isShowcase || isPausedSolo ? 1400 : telemetry.rpm,
        !isShowcase && !isPausedSolo && controlsRef.current.throttle,
        isShowcase || isPausedSolo ? 0 : playerSlipIntensity
      );

      // Real-time PMREMGenerator environment reflection capture for Ultra Realistic Shading
      if (shadingModeRef.current === 'realistic') {
        envCaptureAccum += dt;
        const captureInterval = isSoftwareGl ? 9999 : 0.22;
        if (envCaptureAccum >= captureInterval) {
          envCaptureAccum = 0;
          const prevPlayerVis = playerCar.root.visible;
          playerCar.root.visible = false;
          envCubeCamera.position.set(
            physics.player.pos.x,
            physics.player.pos.y + 1.15,
            physics.player.pos.z
          );
          envCubeCamera.update(renderer, scene);
          playerCar.root.visible = prevPlayerVis;
          const nextEnvRT = pmremGenerator.fromCubemap(envCubeTarget.texture);
          scene.environment = nextEnvRT.texture;
          if (dynamicEnvRT) dynamicEnvRT.dispose();
          dynamicEnvRT = nextEnvRT;
        }
      }

      // Emit local car state to WebRTC peer at up to 60fps
      p2pSendAccum += dt;
      if (isP2P && !isShowcase && onSendCarStateRef.current && p2pSendAccum >= 0.016) {
        p2pSendAccum = 0;
        onSendCarStateRef.current({
          x: Number(physics.player.pos.x.toFixed(3)),
          y: Number(physics.player.pos.y.toFixed(3)),
          z: Number(physics.player.pos.z.toFixed(3)),
          vx: Number(physics.player.vel.x.toFixed(2)),
          vz: Number(physics.player.vel.z.toFixed(2)),
          yaw: Number(physics.player.yaw.toFixed(4)),
          steerAngle: Number(physics.player.steerAngle.toFixed(3)),
          slipAngleRad: Number(physics.player.slipAngleRad.toFixed(3)),
          speedMs: Number(physics.player.speedMs.toFixed(2)),
          pitchRad: Number(physics.player.pitchRad.toFixed(3)),
          rollRad: Number(physics.player.rollRad.toFixed(3)),
          nx: Number(physics.player.surfaceNormal.x.toFixed(3)),
          ny: Number(physics.player.surfaceNormal.y.toFixed(3)),
          nz: Number(physics.player.surfaceNormal.z.toFixed(3)),
          isBraking: physics.player.isBraking,
          isDrifting: physics.player.isDrifting,
          backfire: events.backfireTriggered,
          frontDamage: physics.player.frontDamage,
          rearDamage: physics.player.rearDamage,
          score: telemetry.totalScore,
          heat1Score: telemetry.heat1Score,
          heat2Score: telemetry.heat2Score,
          heatProgress: Number(telemetry.lapProgress.toFixed(3)),
        });
      }

      // Throttled React HUD update (~20 Hz so React UI stays ultra-snappy without overhead)
      hudEmitAccum += dt;
      if (hudEmitAccum >= 0.05) {
        hudEmitAccum = 0;
        onTelemetryRef.current(telemetry);
      }

      renderer.render(scene, camera);

      if (isSoftwareGl) afterDraw(tick);
      else frameId = requestAnimationFrame(tick);
    }

    if (isSoftwareGl) {
      renderer.render(scene, camera);
      afterDraw(tick);
    } else {
      frameId = requestAnimationFrame(tick);
    }

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      window.removeEventListener('resize', handleResize);
      resizeObserver.disconnect();
      canvas.removeEventListener('webglcontextlost', handleContextLost);
      canvas.removeEventListener('webglcontextrestored', handleContextRestored);

      soundEngine.dispose();
      playerCar.dispose();
      opponentCar.dispose();
      track.dispose();
      skidSystem.dispose();
      aiSkidSystem.dispose();
      smokeSystem.dispose();
      sparkSystem.dispose();
      petalSystem.dispose();
      skyDome.geometry.dispose();
      (skyDome.material as THREE.Material).dispose();
      studioEnvRT.dispose();
      if (dynamicEnvRT) dynamicEnvRT.dispose();
      envCubeTarget.dispose();
      pmremGenerator.dispose();
      renderer.dispose();
      if (canvas.parentElement === container) {
        container.removeChild(canvas);
      }
    };
  }, []);

  return <div ref={mountRef} className="w-full h-full" />;
}
