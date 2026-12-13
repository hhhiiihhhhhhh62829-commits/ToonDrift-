import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Flag,
  Palette,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Smartphone,
  Trophy,
  Users,
  Volume2,
  VolumeX,
  Wifi,
  X,
} from 'lucide-react';
import { LandscapeGuard } from './components/LandscapeGuard';
import { TachometerGauge } from './components/TachometerGauge';
import { PressedButtonsState, TouchControls } from './components/TouchControls';
import { DEFAULT_GARAGE_CONFIG, PAINT_PRESETS } from './game/carModel';
import { DriftCanvas, TimedRemotePacket } from './game/DriftCanvas';
import { P2PConnectionStatus, sanitizeRoomCode, TougeP2PClient } from './game/p2pNetwork';
import {
  CameraMode,
  CarChassisStyle,
  ControlsState,
  DriftTelemetry,
  GameMode,
  GarageConfig,
  P2PRole,
  P2PSubMode,
  PaintFinish,
  RemoteCarPacket,
  RimStyle,
  TransmissionMode,
  WindowTint,
  WingStyle,
} from './game/types';

const BEST_SCORE_STORAGE_KEY = 'touge_legends_best_score_v1';
const GARAGE_STORAGE_KEY = 'touge_legends_garage_v1';
const TRANSMISSION_STORAGE_KEY = 'touge_legends_trans_v1';

type ScreenState = 'home' | 'p2p-lobby' | 'race';

const INITIAL_TELEMETRY: DriftTelemetry = {
  speedKmh: 0,
  rpm: 1400,
  gear: 1,
  transmissionMode: 'auto',
  redline: false,
  driftAngleDeg: 0,
  isDrifting: false,
  isHandbrake: false,
  isBraking: false,
  activeComboScore: 0,
  comboMultiplier: 1,
  totalScore: 0,
  bestScore: 0,
  lap: 1,
  lapProgress: 0,
  tandemProximityScore: 0,
  tandemProximityMultiplier: 1,
  tandemDistanceM: null,
  tandemHeat: 1,
  heat1Score: 0,
  heat2Score: 0,
  aiScore: 0,
  attackTimeLeft: 90,
  attackComplete: false,
  driftCallout: null,
  lastBankedPoints: 0,
  frontDamage: 0,
  rearDamage: 0,
};

const CHASSIS_OPTIONS: Array<{ id: CarChassisStyle; label: string }> = [
  { id: 's15', label: 'S15 Aero' },
  { id: 'rx7', label: 'RX-7 GT' },
  { id: 'ae86', label: 'AE86 Coupe' },
];

const RIM_OPTIONS: Array<{ id: RimStyle; label: string }> = [
  { id: 'te37', label: '6-Spoke' },
  { id: 'mesh', label: 'Deep Mesh' },
  { id: 'blitz', label: '5-Star' },
];

const CAMBER_OPTIONS: Array<{ deg: number; label: string }> = [
  { deg: 0, label: '0° Grip' },
  { deg: 5, label: '-5° Street' },
  { deg: 10, label: '-10° Oni' },
];

const WING_OPTIONS: Array<{ id: WingStyle; label: string }> = [
  { id: 'gt', label: 'GT Wing' },
  { id: 'ducktail', label: 'Ducktail' },
  { id: 'wingless', label: 'Wingless' },
];

const TINT_OPTIONS: Array<{ id: WindowTint; label: string }> = [
  { id: 'clear', label: 'Clear' },
  { id: 'smoke', label: 'Smoke' },
  { id: 'limo', label: 'Dark Limo' },
];

const FINISH_OPTIONS: Array<{ id: PaintFinish; label: string }> = [
  { id: 'gloss', label: 'Gloss' },
  { id: 'matte', label: 'Matte' },
];

const SOLO_MODES: Array<{ id: GameMode; label: string }> = [
  { id: 'tandem', label: 'Tandem vs AI' },
  { id: 'solo-attack', label: 'Drift Attack' },
  { id: 'solo-practice', label: 'Solo Practice' },
];

const CAMERA_ORDER: CameraMode[] = ['chase', 'tandem', 'hood'];
const CAMERA_LABELS: Record<CameraMode, string> = {
  chase: 'Chase',
  tandem: 'Close',
  hood: 'Hood',
};

function loadSavedGarage(): GarageConfig {
  try {
    const raw = localStorage.getItem(GARAGE_STORAGE_KEY);
    if (!raw) return DEFAULT_GARAGE_CONFIG;
    const parsed = JSON.parse(raw) as Partial<GarageConfig>;
    return {
      ...DEFAULT_GARAGE_CONFIG,
      ...parsed,
    };
  } catch {
    return DEFAULT_GARAGE_CONFIG;
  }
}

function formatTimer(seconds: number): string {
  const s = Math.max(0, seconds);
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${mins}:${rem < 10 ? '0' : ''}${rem.toFixed(1)}`;
}

function loadSavedTransmission(): TransmissionMode {
  try {
    const raw = localStorage.getItem(TRANSMISSION_STORAGE_KEY);
    return raw === 'manual' ? 'manual' : 'auto';
  } catch {
    return 'auto';
  }
}

export default function App() {
  const [initialBestScore] = useState<number>(() => {
    try {
      const raw = localStorage.getItem(BEST_SCORE_STORAGE_KEY);
      return raw ? Math.max(0, parseInt(raw, 10) || 0) : 0;
    } catch {
      return 0;
    }
  });

  const [screen, setScreen] = useState<ScreenState>('home');
  const [garageConfig, setGarageConfig] = useState<GarageConfig>(loadSavedGarage);
  const [remoteGarageConfig, setRemoteGarageConfig] = useState<GarageConfig | null>(null);
  const [transmissionMode, setTransmissionMode] = useState<TransmissionMode>(loadSavedTransmission);

  const [telemetry, setTelemetry] = useState<DriftTelemetry>({
    ...INITIAL_TELEMETRY,
    transmissionMode: loadSavedTransmission(),
    bestScore: initialBestScore,
  });
  const [gameMode, setGameMode] = useState<GameMode>('tandem');
  const [cameraMode, setCameraMode] = useState<CameraMode>('chase');
  const [soundEnabled, setSoundEnabled] = useState(false);
  const [userMuted, setUserMuted] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [resetSignal, setResetSignal] = useState(0);
  const [contextError, setContextError] = useState<string | null>(null);
  const [isTouchDevice, setIsTouchDevice] = useState(false);
  const [showTouchHudOverride, setShowTouchHudOverride] = useState<boolean | null>(null);
  const [tiltSteerEnabled, setTiltSteerEnabled] = useState(false);
  const [tiltAxisDisplay, setTiltAxisDisplay] = useState(0);

  // P2P Multiplayer State
  const [p2pRole, setP2PRole] = useState<P2PRole>('host');
  const [p2pSubMode, setP2PSubMode] = useState<P2PSubMode>('battle');
  const [p2pStatus, setP2PStatus] = useState<P2PConnectionStatus>('idle');
  const [p2pStatusMsg, setP2PStatusMsg] = useState<string>('');
  const [roomCode, setRoomCode] = useState<string>('');
  const [joinCodeInput, setJoinCodeInput] = useState<string>('');
  const [pingMs, setPingMs] = useState<number | null>(null);
  const [copiedInvite, setCopiedInvite] = useState(false);

  const p2pClientRef = useRef<TougeP2PClient | null>(null);
  const remotePacketRef = useRef<TimedRemotePacket | null>(null);
  const garageConfigRef = useRef(garageConfig);
  const p2pSubModeRef = useRef(p2pSubMode);
  const userMutedRef = useRef(userMuted);

  const [pressedButtons, setPressedButtons] = useState<PressedButtonsState>({
    left: false,
    right: false,
    throttle: false,
    brake: false,
    handbrake: false,
  });

  const controlsRef = useRef<ControlsState>({
    throttle: false,
    brake: false,
    left: false,
    right: false,
    handbrake: false,
    tiltAxis: 0,
  });

  const showTouchControls = showTouchHudOverride ?? isTouchDevice;
  const isShowcase = screen !== 'race';
  const p2pConnected = p2pStatus === 'connected';

  useEffect(() => {
    garageConfigRef.current = garageConfig;
    try {
      localStorage.setItem(GARAGE_STORAGE_KEY, JSON.stringify(garageConfig));
    } catch {
      // ignore
    }
    if (p2pClientRef.current?.isConnected()) {
      p2pClientRef.current.sendConfig(garageConfig);
    }
  }, [garageConfig]);

  useEffect(() => {
    p2pSubModeRef.current = p2pSubMode;
  }, [p2pSubMode]);

  useEffect(() => {
    userMutedRef.current = userMuted;
  }, [userMuted]);

  useEffect(() => {
    try {
      localStorage.setItem(TRANSMISSION_STORAGE_KEY, transmissionMode);
    } catch {
      // ignore
    }
  }, [transmissionMode]);

  const handleShift = useCallback((delta: number) => {
    controlsRef.current.pendingShiftDelta =
      (controlsRef.current.pendingShiftDelta ?? 0) + delta;
  }, []);

  const updateGarage = useCallback(<K extends keyof GarageConfig>(key: K, value: GarageConfig[K]) => {
    setGarageConfig((prev) => ({ ...prev, [key]: value }));
  }, []);

  const ensureP2PClient = useCallback(() => {
    if (p2pClientRef.current) return p2pClientRef.current;

    const client = new TougeP2PClient(
      {
        onStatusChange: (status, msg) => {
          setP2PStatus(status);
          setP2PStatusMsg(msg ?? '');
          if (status === 'connected') {
            setGameMode('p2p');
            setScreen('race');
            setSettingsOpen(false);
            if (!userMutedRef.current) {
              setSoundEnabled(true);
            }
          } else if (status === 'disconnected' || status === 'error') {
            setPingMs(null);
          }
        },
        onRoomCreated: (code) => {
          setRoomCode(code);
        },
        onRemoteConfig: (cfg) => {
          setRemoteGarageConfig(cfg);
        },
        onSubModeChange: (nextSub) => {
          setP2PSubMode(nextSub);
          remotePacketRef.current = null;
          setResetSignal((n) => n + 1);
        },
        onRemoteState: (packet) => {
          remotePacketRef.current = {
            packet,
            receivedAtMs: performance.now(),
          };
        },
        onRematch: () => {
          remotePacketRef.current = null;
          setResetSignal((n) => n + 1);
        },
        onPingUpdate: (ms) => {
          setPingMs(ms);
        },
      },
      garageConfigRef.current
    );

    p2pClientRef.current = client;
    return client;
  }, []);

  // Auto-join if opened via ?room=XXXX invite link
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const inviteCode = sanitizeRoomCode(params.get('room') ?? '');
    if (inviteCode.length === 4) {
      setJoinCodeInput(inviteCode);
      setP2PRole('guest');
      setScreen('p2p-lobby');
      const client = ensureP2PClient();
      client.joinRoom(inviteCode, garageConfigRef.current);
    }
    return () => {
      p2pClientRef.current?.dispose();
      p2pClientRef.current = null;
    };
  }, [ensureP2PClient]);

  useEffect(() => {
    const checkTouch = () => {
      const coarse = window.matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
      setIsTouchDevice(coarse);
    };
    checkTouch();
    window.addEventListener('resize', checkTouch);
    return () => window.removeEventListener('resize', checkTouch);
  }, []);

  useEffect(() => {
    if (!tiltSteerEnabled) {
      controlsRef.current.tiltAxis = 0;
      setTiltAxisDisplay(0);
      return;
    }

    const onDeviceOrientation = (e: DeviceOrientationEvent) => {
      const beta = e.beta ?? 0;
      const angle = window.screen.orientation?.angle ?? (window.orientation as number | undefined) ?? 90;
      const sign = angle === 270 || angle === -90 ? 1 : -1;
      const rawDeg = beta * sign;
      const deadzone = 4;
      let normalized = 0;
      if (Math.abs(rawDeg) > deadzone) {
        normalized = ((Math.abs(rawDeg) - deadzone) / 24) * Math.sign(rawDeg);
      }
      const clamped = Math.max(-1, Math.min(1, normalized));
      controlsRef.current.tiltAxis = clamped;
      setTiltAxisDisplay(clamped);
    };

    window.addEventListener('deviceorientation', onDeviceOrientation);
    return () => {
      window.removeEventListener('deviceorientation', onDeviceOrientation);
      controlsRef.current.tiltAxis = 0;
    };
  }, [tiltSteerEnabled]);

  const toggleTiltSteer = async () => {
    if (!tiltSteerEnabled) {
      const DeviceOrient = window.DeviceOrientationEvent as unknown as {
        requestPermission?: () => Promise<'granted' | 'denied'>;
      };
      if (typeof DeviceOrient?.requestPermission === 'function') {
        try {
          const perm = await DeviceOrient.requestPermission();
          if (perm !== 'granted') return;
        } catch {
          return;
        }
      }
    }
    setTiltSteerEnabled((v) => !v);
  };

  const handlePressChange = useCallback((key: keyof PressedButtonsState, active: boolean) => {
    setPressedButtons((prev) => (prev[key] === active ? prev : { ...prev, [key]: active }));
  }, []);

  const handleTelemetry = useCallback((next: DriftTelemetry) => {
    setTelemetry(next);
    try {
      if (next.bestScore > 0) {
        localStorage.setItem(BEST_SCORE_STORAGE_KEY, String(next.bestScore));
      }
    } catch {
      // Ignore storage quota errors
    }
  }, []);

  const handleSendCarState = useCallback((packet: RemoteCarPacket) => {
    p2pClientRef.current?.sendCarState(packet);
  }, []);

  const cycleCamera = useCallback(() => {
    setCameraMode((prev) => CAMERA_ORDER[(CAMERA_ORDER.indexOf(prev) + 1) % CAMERA_ORDER.length]);
  }, []);

  const handleReset = useCallback(() => {
    remotePacketRef.current = null;
    setResetSignal((n) => n + 1);
    if (gameMode === 'p2p' && p2pClientRef.current?.isConnected()) {
      p2pClientRef.current.sendRematch();
    }
  }, [gameMode]);

  const startSoloMode = (mode: GameMode) => {
    if (p2pClientRef.current) {
      p2pClientRef.current.dispose();
      p2pClientRef.current = null;
    }
    setP2PStatus('idle');
    setRoomCode('');
    setPingMs(null);
    remotePacketRef.current = null;
    setGameMode(mode);
    setScreen('race');
    setSettingsOpen(false);
    setResetSignal((n) => n + 1);
    if (!userMuted) {
      setSoundEnabled(true);
    }
  };

  const handleCreateRoom = () => {
    setP2PRole('host');
    setRemoteGarageConfig(null);
    remotePacketRef.current = null;
    const client = ensureP2PClient();
    client.createRoom(garageConfig, p2pSubMode);
  };

  const handleJoinRoom = () => {
    const clean = sanitizeRoomCode(joinCodeInput);
    if (clean.length !== 4) {
      setP2PStatus('error');
      setP2PStatusMsg('Enter a 4-character Room Code.');
      return;
    }
    setP2PRole('guest');
    setRemoteGarageConfig(null);
    remotePacketRef.current = null;
    const client = ensureP2PClient();
    client.joinRoom(clean, garageConfig);
  };

  const handleHostToggleP2PSubMode = (nextSub: P2PSubMode) => {
    setP2PSubMode(nextSub);
    if (p2pRole === 'host' && p2pClientRef.current?.isConnected()) {
      p2pClientRef.current.sendSubMode(nextSub);
      remotePacketRef.current = null;
      setResetSignal((n) => n + 1);
    }
  };

  const handleCopyInviteLink = async () => {
    if (!roomCode) return;
    const url = `${window.location.origin}${window.location.pathname}?room=${roomCode}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedInvite(true);
      window.setTimeout(() => setCopiedInvite(false), 1800);
    } catch {
      // Fallback copy via temporary input
      const temp = document.createElement('input');
      temp.value = url;
      document.body.appendChild(temp);
      temp.select();
      document.execCommand('copy');
      document.body.removeChild(temp);
      setCopiedInvite(true);
      window.setTimeout(() => setCopiedInvite(false), 1800);
    }
  };

  const handleBackToMenu = () => {
    if (p2pClientRef.current) {
      p2pClientRef.current.dispose();
      p2pClientRef.current = null;
    }
    setP2PStatus('idle');
    setP2PStatusMsg('');
    setRoomCode('');
    setPingMs(null);
    remotePacketRef.current = null;
    setSettingsOpen(false);
    setScreen('home');
    // Clean URL ?room= query if returning home
    if (window.location.search.includes('room=')) {
      window.history.replaceState({}, '', window.location.pathname);
    }
  };

  const toggleSound = () => {
    setSoundEnabled((prev) => {
      const next = !prev;
      setUserMuted(!next);
      return next;
    });
  };

  useEffect(() => {
    const setControl = (key: keyof PressedButtonsState, active: boolean) => {
      controlsRef.current[key] = active;
      setPressedButtons((prev) => (prev[key] === active ? prev : { ...prev, [key]: active }));
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (screen !== 'race') return;
      if (
        e.repeat &&
        (e.code === 'KeyC' ||
          e.code === 'KeyR' ||
          e.code === 'KeyH' ||
          e.code === 'KeyE' ||
          e.code === 'KeyQ')
      ) {
        return;
      }
      switch (e.code) {
        case 'KeyW':
        case 'ArrowUp':
          setControl('throttle', true);
          break;
        case 'KeyS':
        case 'ArrowDown':
          setControl('brake', true);
          break;
        case 'KeyA':
        case 'ArrowLeft':
          setControl('left', true);
          break;
        case 'KeyD':
        case 'ArrowRight':
          setControl('right', true);
          break;
        case 'Space':
          e.preventDefault();
          setControl('handbrake', true);
          break;
        case 'KeyE':
          handleShift(1);
          break;
        case 'KeyQ':
          handleShift(-1);
          break;
        case 'KeyC':
          cycleCamera();
          break;
        case 'KeyR':
          handleReset();
          break;
        case 'KeyH':
          setSettingsOpen((v) => !v);
          break;
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      switch (e.code) {
        case 'KeyW':
        case 'ArrowUp':
          setControl('throttle', false);
          break;
        case 'KeyS':
        case 'ArrowDown':
          setControl('brake', false);
          break;
        case 'KeyA':
        case 'ArrowLeft':
          setControl('left', false);
          break;
        case 'KeyD':
        case 'ArrowRight':
          setControl('right', false);
          break;
        case 'Space':
          setControl('handbrake', false);
          break;
      }
    };

    const clearAll = () => {
      controlsRef.current.throttle = false;
      controlsRef.current.brake = false;
      controlsRef.current.left = false;
      controlsRef.current.right = false;
      controlsRef.current.handbrake = false;
      setPressedButtons({
        left: false,
        right: false,
        throttle: false,
        brake: false,
        handbrake: false,
      });
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', clearAll);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', clearAll);
    };
  }, [cycleCamera, handleReset, handleShift, screen]);

  const isBattleMode =
    gameMode === 'tandem' || (gameMode === 'p2p' && p2pSubMode === 'battle');
  const myBattleTotal = telemetry.heat1Score + telemetry.heat2Score;
  const opponentBattleTotal = telemetry.aiScore;
  const tandemWon = myBattleTotal >= opponentBattleTotal;
  const attackRank =
    telemetry.totalScore >= 25000
      ? 'S'
      : telemetry.totalScore >= 15000
        ? 'A'
        : telemetry.totalScore >= 7500
          ? 'B'
          : 'C';

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-[#cfe7fa]">
      {/* Full-Viewport 3D WebGL Scene */}
      <DriftCanvas
        controlsRef={controlsRef}
        garageConfig={garageConfig}
        remoteGarageConfig={remoteGarageConfig}
        gameMode={gameMode}
        transmissionMode={transmissionMode}
        p2pRole={p2pRole}
        p2pSubMode={p2pSubMode}
        p2pConnected={p2pConnected}
        showcaseMode={isShowcase}
        cameraMode={cameraMode}
        soundEnabled={soundEnabled}
        resetSignal={resetSignal}
        initialBestScore={initialBestScore}
        remotePacketRef={remotePacketRef}
        onSendCarState={handleSendCarState}
        onTelemetry={handleTelemetry}
        onContextError={setContextError}
      />

      {/* Mobile Portrait Orientation Guard */}
      <LandscapeGuard />

      {/* =================================================================== */}
      {/* HOME SCREEN & GARAGE CUSTOMIZER                                     */}
      {/* =================================================================== */}
      {screen === 'home' && (
        <div className="fixed inset-0 z-20 flex flex-col justify-between p-3 sm:p-5 pointer-events-none">
          {/* Top Brand Bar */}
          <div className="flex items-center justify-between gap-3">
            <div className="pointer-events-auto rounded-xl border-2 border-[#090b10] bg-[#10141c]/95 px-3.5 py-2 shadow-xl">
              <h1 className="font-display text-2xl sm:text-3xl font-extrabold italic tracking-wide text-white leading-none">
                TOUGE <span className="text-amber-400">LEGENDS</span>
              </h1>
              <p className="mt-0.5 font-mono-num text-[11px] text-slate-300">
                BEST RUN {telemetry.bestScore.toLocaleString()} PTS
              </p>
            </div>

            <button
              type="button"
              onClick={toggleSound}
              className="pointer-events-auto flex h-10 items-center gap-2 rounded-xl border-2 border-[#090b10] bg-[#10141c]/95 px-3 text-xs font-bold text-slate-200 hover:bg-[#1b2230]"
            >
              {soundEnabled ? (
                <>
                  <Volume2 className="h-4 w-4 text-amber-400" />
                  <span>Audio On</span>
                </>
              ) : (
                <>
                  <VolumeX className="h-4 w-4 text-slate-400" />
                  <span>Audio Off</span>
                </>
              )}
            </button>
          </div>

          {/* Main Left Mode Menu + Right Garage Customizer (leaving center 3D car visible!) */}
          <div className="flex flex-1 items-center justify-between gap-3 py-2 min-h-0">
            {/* Left Column: Play Modes */}
            <div className="pointer-events-auto flex w-[230px] sm:w-[270px] flex-col gap-2 rounded-2xl border-2 border-[#090b10] bg-[#10141c]/95 p-3 shadow-2xl">
              <div className="flex items-center gap-1.5 border-b border-slate-800 pb-1.5 text-xs font-bold tracking-wider text-slate-400 uppercase">
                <Flag className="h-3.5 w-3.5 text-amber-400" />
                <span>Select Mode</span>
              </div>

              {SOLO_MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => startSoloMode(m.id)}
                  className="flex items-center justify-between rounded-xl border-2 border-[#090b10] bg-[#1b2230] px-3 py-2 text-left transition-colors hover:bg-amber-400 hover:text-slate-950 text-white group"
                >
                  <span className="font-display text-base sm:text-lg font-extrabold tracking-wide">
                    {m.label}
                  </span>
                  <Play className="h-4 w-4 text-amber-400 group-hover:text-slate-950" />
                </button>
              ))}

              <button
                type="button"
                onClick={() => {
                  setScreen('p2p-lobby');
                  setP2PStatus('idle');
                  setP2PStatusMsg('');
                }}
                className="mt-1 flex items-center justify-between rounded-xl border-2 border-[#090b10] bg-gradient-to-r from-sky-500 to-cyan-400 px-3 py-2.5 text-left text-slate-950 shadow-md hover:brightness-105"
              >
                <div>
                  <div className="font-display text-base sm:text-lg font-extrabold tracking-wide leading-tight">
                    2-Player Online (P2P)
                  </div>
                  <div className="text-[10px] font-bold opacity-85">
                    Room Code · Tandem or Cruise
                  </div>
                </div>
                <Users className="h-5 w-5 shrink-0" />
              </button>

              {/* Transmission Selector */}
              <div className="mt-1 flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-[#151a25] px-2.5 py-1.5">
                <span className="text-[10px] font-bold tracking-wider text-slate-400 uppercase">
                  Gearbox
                </span>
                <div className="flex rounded-lg bg-[#0d1018] p-0.5 text-[11px] font-bold">
                  <button
                    type="button"
                    onClick={() => setTransmissionMode('auto')}
                    className={`rounded-md px-2 py-0.5 ${
                      transmissionMode === 'auto'
                        ? 'bg-sky-400 text-slate-950'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    AUTO
                  </button>
                  <button
                    type="button"
                    onClick={() => setTransmissionMode('manual')}
                    className={`rounded-md px-2 py-0.5 ${
                      transmissionMode === 'manual'
                        ? 'bg-amber-400 text-slate-950'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    MANUAL
                  </button>
                </div>
              </div>
            </div>

            {/* Right Column: FR Legends Garage Customizer */}
            <div className="pointer-events-auto flex max-h-full w-[285px] sm:w-[345px] flex-col gap-2 overflow-y-auto rounded-2xl border-2 border-[#090b10] bg-[#10141c]/95 p-3 shadow-2xl text-white">
              <div className="flex items-center justify-between border-b border-slate-800 pb-1.5">
                <div className="flex items-center gap-1.5 text-xs font-bold tracking-wider text-amber-400 uppercase">
                  <Palette className="h-3.5 w-3.5" />
                  <span>Garage Customizer</span>
                </div>
                <span className="text-[10px] font-mono-num text-slate-400">LIVE 3D</span>
              </div>

              {/* Paint Color & Gloss/Matte Finish */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  {PAINT_PRESETS.map((preset) => {
                    const active = preset.id === garageConfig.paintId;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        title={preset.name}
                        onClick={() => updateGarage('paintId', preset.id)}
                        className={`h-6 w-6 rounded-full border-2 transition-transform ${
                          active ? 'scale-110 border-amber-400' : 'border-slate-700 hover:scale-105'
                        }`}
                        style={{ backgroundColor: preset.bodyHex }}
                      />
                    );
                  })}
                </div>
                <div className="flex rounded-lg bg-[#1a202c] p-0.5 text-[11px] font-bold">
                  {FINISH_OPTIONS.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => updateGarage('paintFinish', f.id)}
                      className={`rounded-md px-2 py-1 ${
                        garageConfig.paintFinish === f.id
                          ? 'bg-amber-400 text-slate-950'
                          : 'text-slate-300 hover:text-white'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Chassis Headlights */}
              <div>
                <div className="mb-1 text-[10px] font-bold tracking-wider text-slate-400 uppercase">
                  Chassis Style
                </div>
                <div className="grid grid-cols-3 gap-1 rounded-lg bg-[#1a202c] p-0.5 text-[11px] font-bold">
                  {CHASSIS_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => updateGarage('chassisStyle', opt.id)}
                      className={`rounded-md py-1 ${
                        garageConfig.chassisStyle === opt.id
                          ? 'bg-white text-slate-950'
                          : 'text-slate-300 hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Wheel Rim Style */}
              <div>
                <div className="mb-1 text-[10px] font-bold tracking-wider text-slate-400 uppercase">
                  Wheel Rims
                </div>
                <div className="grid grid-cols-3 gap-1 rounded-lg bg-[#1a202c] p-0.5 text-[11px] font-bold">
                  {RIM_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => updateGarage('rimStyle', opt.id)}
                      className={`rounded-md py-1 ${
                        garageConfig.rimStyle === opt.id
                          ? 'bg-amber-400 text-slate-950'
                          : 'text-slate-300 hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Camber Tilt (Stance) */}
              <div>
                <div className="mb-1 text-[10px] font-bold tracking-wider text-slate-400 uppercase">
                  Camber Stance
                </div>
                <div className="grid grid-cols-3 gap-1 rounded-lg bg-[#1a202c] p-0.5 text-[11px] font-bold">
                  {CAMBER_OPTIONS.map((opt) => (
                    <button
                      key={opt.deg}
                      type="button"
                      onClick={() => updateGarage('camberDeg', opt.deg)}
                      className={`rounded-md py-1 ${
                        garageConfig.camberDeg === opt.deg
                          ? 'bg-sky-400 text-slate-950'
                          : 'text-slate-300 hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Rear Wing Style */}
              <div>
                <div className="mb-1 text-[10px] font-bold tracking-wider text-slate-400 uppercase">
                  Rear Wing
                </div>
                <div className="grid grid-cols-3 gap-1 rounded-lg bg-[#1a202c] p-0.5 text-[11px] font-bold">
                  {WING_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => updateGarage('wingStyle', opt.id)}
                      className={`rounded-md py-1 ${
                        garageConfig.wingStyle === opt.id
                          ? 'bg-amber-400 text-slate-950'
                          : 'text-slate-300 hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Window Tint */}
              <div>
                <div className="mb-1 text-[10px] font-bold tracking-wider text-slate-400 uppercase">
                  Window Tint
                </div>
                <div className="grid grid-cols-3 gap-1 rounded-lg bg-[#1a202c] p-0.5 text-[11px] font-bold">
                  {TINT_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => updateGarage('windowTint', opt.id)}
                      className={`rounded-md py-1 ${
                        garageConfig.windowTint === opt.id
                          ? 'bg-white text-slate-950'
                          : 'text-slate-300 hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* 2-PLAYER ONLINE DRIFT (P2P) LOBBY                                   */}
      {/* =================================================================== */}
      {screen === 'p2p-lobby' && (
        <div className="fixed inset-0 z-20 flex items-center justify-center bg-[#090b10]/65 p-4">
          <div className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-2xl border-2 border-[#090b10] bg-[#10141c] p-5 text-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <Users className="h-5 w-5 text-sky-400" />
                <h2 className="font-display text-2xl font-extrabold tracking-wide">
                  2-PLAYER ONLINE DRIFT (P2P)
                </h2>
              </div>
              <button
                type="button"
                onClick={handleBackToMenu}
                className="flex items-center gap-1 rounded-lg bg-[#1b2230] px-2.5 py-1.5 text-xs font-bold text-slate-300 hover:text-white"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back
              </button>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
              {/* Host Section */}
              <div className="rounded-xl border border-slate-800 bg-[#161c28] p-3.5">
                <div className="text-xs font-bold tracking-wider text-amber-400 uppercase">
                  Host a Drift Room
                </div>

                {/* Host Mode Toggle */}
                <div className="mt-2 grid grid-cols-2 gap-1 rounded-lg bg-[#0f131c] p-1 text-xs font-bold">
                  <button
                    type="button"
                    onClick={() => handleHostToggleP2PSubMode('battle')}
                    className={`rounded-md py-1.5 ${
                      p2pSubMode === 'battle'
                        ? 'bg-amber-400 text-slate-950'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    1v1 Battle
                  </button>
                  <button
                    type="button"
                    onClick={() => handleHostToggleP2PSubMode('cruise')}
                    className={`rounded-md py-1.5 ${
                      p2pSubMode === 'cruise'
                        ? 'bg-sky-400 text-slate-950'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    Free Cruise
                  </button>
                </div>

                {!roomCode ? (
                  <button
                    type="button"
                    onClick={handleCreateRoom}
                    disabled={p2pStatus === 'creating'}
                    className="mt-3 w-full rounded-xl bg-amber-400 py-2.5 font-display text-base font-extrabold tracking-wide text-slate-950 hover:bg-amber-300 disabled:opacity-60"
                  >
                    {p2pStatus === 'creating' ? 'CREATING...' : 'CREATE DRIFT ROOM'}
                  </button>
                ) : (
                  <div className="mt-3 space-y-2">
                    <div className="flex items-center justify-between rounded-lg bg-[#0f131c] px-3 py-2">
                      <span className="text-xs text-slate-400">ROOM CODE</span>
                      <span className="font-mono-num text-2xl font-extrabold tracking-widest text-amber-400">
                        {roomCode}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={handleCopyInviteLink}
                      className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-sky-400 py-2 text-xs font-extrabold text-slate-950 hover:bg-sky-300"
                    >
                      {copiedInvite ? (
                        <>
                          <Check className="h-4 w-4" />
                          <span>Invite Link Copied!</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-4 w-4" />
                          <span>Copy Invite Link</span>
                        </>
                      )}
                    </button>
                  </div>
                )}
              </div>

              {/* Join Section */}
              <div className="rounded-xl border border-slate-800 bg-[#161c28] p-3.5">
                <div className="text-xs font-bold tracking-wider text-sky-400 uppercase">
                  Join Friend&apos;s Room
                </div>
                <p className="mt-1 text-[11px] text-slate-400">
                  Enter the 4-character Room Code or open their invite link.
                </p>

                <input
                  type="text"
                  maxLength={4}
                  value={joinCodeInput}
                  onChange={(e) => setJoinCodeInput(sanitizeRoomCode(e.target.value))}
                  placeholder="ABCD"
                  className="mt-2.5 w-full rounded-xl border-2 border-slate-700 bg-[#0f131c] px-3 py-2 text-center font-mono-num text-xl font-extrabold tracking-widest text-white uppercase focus:border-sky-400 focus:outline-none"
                />

                <button
                  type="button"
                  onClick={handleJoinRoom}
                  disabled={p2pStatus === 'joining' || joinCodeInput.length !== 4}
                  className="mt-2.5 w-full rounded-xl bg-sky-400 py-2.5 font-display text-base font-extrabold tracking-wide text-slate-950 hover:bg-sky-300 disabled:opacity-50"
                >
                  {p2pStatus === 'joining' ? 'CONNECTING...' : 'JOIN ROOM'}
                </button>
              </div>
            </div>

            {p2pStatusMsg && (
              <div
                className={`mt-3 rounded-xl border px-3 py-2 text-xs font-semibold ${
                  p2pStatus === 'error'
                    ? 'border-rose-500/50 bg-rose-950/60 text-rose-200'
                    : 'border-sky-500/40 bg-sky-950/50 text-sky-200'
                }`}
              >
                {p2pStatusMsg}
              </div>
            )}
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* IN-RACE FLOATING HUD, TACHOMETER & CONTROLS                         */}
      {/* =================================================================== */}
      {screen === 'race' && (
        <>
          <header className="pointer-events-none fixed inset-x-0 top-0 z-10 flex items-start justify-between gap-2 px-3 pt-2.5 sm:px-5 sm:pt-3.5">
            {/* Top-Left: Brand & Mode / Heat / Timer / P2P Ping */}
            <div className="pointer-events-auto flex flex-col rounded-xl border-2 border-[#090b10] bg-[#10141c]/92 px-3 py-1.5 shadow-md">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleBackToMenu}
                  title="Back to Home & Garage"
                  className="flex h-6 w-6 items-center justify-center rounded-md bg-[#1b2230] text-slate-300 hover:text-white"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                </button>
                <span className="font-display text-base sm:text-lg font-extrabold tracking-wide text-white whitespace-nowrap">
                  TOUGE LEGENDS
                </span>
              </div>
              <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-slate-300 font-mono-num whitespace-nowrap">
                {gameMode === 'p2p' ? (
                  <>
                    <span className="font-bold text-sky-300">
                      {p2pSubMode === 'battle'
                        ? telemetry.tandemHeat === 1
                          ? `HEAT 1 · ${p2pRole === 'host' ? 'LEAD' : 'CHASE'}`
                          : telemetry.tandemHeat === 2
                            ? `HEAT 2 · ${p2pRole === 'guest' ? 'LEAD' : 'CHASE'}`
                            : '1v1 COMPLETE'
                        : 'FREE CRUISE'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1">
                      <Wifi
                        className={`h-3 w-3 ${
                          pingMs !== null && pingMs < 90
                            ? 'text-emerald-400'
                            : pingMs !== null && pingMs < 180
                              ? 'text-amber-400'
                              : 'text-rose-400'
                        }`}
                      />
                      {pingMs !== null ? `${pingMs}ms` : 'P2P'}
                    </span>
                  </>
                ) : gameMode === 'tandem' ? (
                  <>
                    <span className="font-bold text-amber-400">
                      {telemetry.tandemHeat === 1
                        ? 'HEAT 1 · CHASE'
                        : telemetry.tandemHeat === 2
                          ? 'HEAT 2 · LEAD'
                          : 'BATTLE END'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{Math.round(telemetry.lapProgress * 100)}%</span>
                  </>
                ) : gameMode === 'solo-attack' ? (
                  <>
                    <span className="font-bold text-sky-300">DRIFT ATTACK</span>
                    <span aria-hidden="true">·</span>
                    <span
                      className={
                        telemetry.attackTimeLeft <= 10 ? 'font-bold text-rose-400' : 'text-amber-400'
                      }
                    >
                      {formatTimer(telemetry.attackTimeLeft)}
                    </span>
                  </>
                ) : (
                  <>
                    <span>SOLO PRACTICE</span>
                    <span aria-hidden="true">·</span>
                    <span>Lap {telemetry.lap}</span>
                    <span aria-hidden="true">·</span>
                    <span>{Math.round(telemetry.lapProgress * 100)}%</span>
                  </>
                )}
              </div>
            </div>

            {/* Top-Center: Live Drift Angle + Drift Score Multiplier + Tandem Proximity */}
            <div className="flex flex-col items-center">
              <div className="rounded-xl border-2 border-[#090b10] bg-[#10141c]/92 px-4 py-1.5 text-center shadow-lg">
                <div className="flex items-baseline justify-center gap-2.5">
                  <span className="font-mono-num text-xs sm:text-sm font-bold text-sky-300">
                    {telemetry.driftAngleDeg}°
                  </span>
                  <span className="font-display text-2xl sm:text-3xl font-extrabold italic tracking-tight text-amber-400 font-mono-num leading-none">
                    +{telemetry.activeComboScore.toLocaleString()}
                  </span>
                  <span className="font-display text-lg sm:text-xl font-extrabold text-red-400 leading-none">
                    {telemetry.comboMultiplier}x
                  </span>
                </div>
                <div className="mt-0.5 font-mono-num text-[10px] sm:text-[11px] text-slate-300">
                  SCORE {telemetry.totalScore.toLocaleString()}
                  {gameMode === 'p2p'
                    ? ` · FRIEND ${telemetry.aiScore.toLocaleString()}`
                    : ` · BEST ${telemetry.bestScore.toLocaleString()}`}
                  {(gameMode === 'tandem' || gameMode === 'p2p') && telemetry.tandemDistanceM !== null
                    ? ` · GAP ${telemetry.tandemDistanceM}m`
                    : ''}
                </div>
              </div>

              {(gameMode === 'tandem' || gameMode === 'p2p') &&
                telemetry.tandemProximityMultiplier > 1 && (
                  <div className="mt-1 rounded-lg border-2 border-[#090b10] bg-gradient-to-r from-cyan-400 to-amber-300 px-3 py-0.5 font-display text-xs sm:text-sm font-extrabold tracking-wider text-slate-950 shadow-lg">
                    PROXIMITY x{telemetry.tandemProximityMultiplier}
                  </div>
                )}

              {telemetry.driftCallout && (
                <div className="mt-1 rounded-lg border-2 border-[#090b10] bg-amber-400 px-3 py-0.5 font-display text-xs sm:text-sm font-extrabold tracking-wide text-slate-950 shadow">
                  {telemetry.driftCallout}
                </div>
              )}
            </div>

            {/* Top-Right: Audio, Camera, Rematch/Reset & Settings */}
            <div className="pointer-events-auto flex items-center gap-1.5">
              <button
                type="button"
                onClick={cycleCamera}
                title="Cycle Camera (C)"
                className="flex h-10 items-center gap-1.5 rounded-xl border-2 border-[#090b10] bg-[#10141c]/90 px-2.5 text-xs font-semibold text-slate-200 hover:bg-[#1b2230] hover:text-white"
              >
                <Camera className="h-4 w-4 text-sky-400" />
                <span className="hidden sm:inline">{CAMERA_LABELS[cameraMode]}</span>
              </button>

              <button
                type="button"
                onClick={handleReset}
                title={gameMode === 'p2p' ? 'Rematch / Reset Grid (R)' : 'Reset & Repair Bumpers (R)'}
                className="flex h-10 items-center gap-1.5 rounded-xl border-2 border-[#090b10] bg-[#10141c]/90 px-2.5 text-xs font-bold text-slate-200 hover:bg-[#1b2230] hover:text-white"
              >
                <RotateCcw className="h-4 w-4 text-rose-400" />
                {gameMode === 'p2p' && <span className="hidden sm:inline">Rematch</span>}
              </button>

              <button
                type="button"
                onClick={toggleSound}
                title={soundEnabled ? 'Mute Audio' : 'Enable Engine Audio'}
                className="flex h-10 w-10 items-center justify-center rounded-xl border-2 border-[#090b10] bg-[#10141c]/90 text-slate-200 hover:bg-[#1b2230] hover:text-white"
              >
                {soundEnabled ? (
                  <Volume2 className="h-4 w-4 text-amber-400" />
                ) : (
                  <VolumeX className="h-4 w-4" />
                )}
              </button>

              <button
                type="button"
                onClick={() => setSettingsOpen((v) => !v)}
                title="Quick Settings & Controls (H)"
                className={`flex h-10 items-center gap-1.5 rounded-xl border-2 border-[#090b10] px-3 text-xs font-bold whitespace-nowrap ${
                  settingsOpen
                    ? 'bg-amber-400 text-slate-950'
                    : 'bg-[#10141c]/90 text-white hover:bg-[#1b2230]'
                }`}
              >
                {settingsOpen ? <X className="h-4 w-4" /> : <SlidersHorizontal className="h-4 w-4" />}
                <span className="hidden sm:inline">Menu</span>
              </button>
            </div>
          </header>

          {/* Anime Speedometer, RPM & Gear Indicator Cluster */}
          <div
            className={`fixed z-10 flex items-end gap-2 ${
              showTouchControls
                ? 'pointer-events-none bottom-3 left-1/2 -translate-x-1/2'
                : 'bottom-5 left-5'
            }`}
          >
            <TachometerGauge
              speedKmh={telemetry.speedKmh}
              rpm={telemetry.rpm}
              gear={telemetry.gear}
              transmissionMode={transmissionMode}
              redline={telemetry.redline}
              driftAngleDeg={telemetry.driftAngleDeg}
              isDrifting={telemetry.isDrifting}
              compact={showTouchControls}
            />

            {/* Clickable Manual Shift +/- Buttons beside Tachometer on Desktop */}
            {!showTouchControls && transmissionMode === 'manual' && (
              <div className="pointer-events-auto flex flex-col gap-1.5">
                <button
                  type="button"
                  onClick={() => handleShift(1)}
                  title="Shift Up (E)"
                  className="flex h-10 w-12 items-center justify-center gap-0.5 rounded-xl border-2 border-[#090b10] bg-[#161e2e]/95 font-display text-sm font-extrabold text-sky-300 shadow-lg hover:bg-sky-400 hover:text-slate-950 active:scale-95"
                >
                  <ChevronUp className="h-4 w-4" />
                  <span>+</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleShift(-1)}
                  title="Shift Down (Q)"
                  className="flex h-10 w-12 items-center justify-center gap-0.5 rounded-xl border-2 border-[#090b10] bg-[#161e2e]/95 font-display text-sm font-extrabold text-amber-300 shadow-lg hover:bg-amber-400 hover:text-slate-950 active:scale-95"
                >
                  <ChevronDown className="h-4 w-4" />
                  <span>-</span>
                </button>
              </div>
            )}
          </div>

          {/* Desktop Keyboard Hint */}
          {!showTouchControls && (
            <div className="pointer-events-none fixed bottom-5 right-5 z-10 rounded-xl border-2 border-[#090b10] bg-[#10141c]/90 px-3.5 py-2 text-xs text-slate-300">
              <div className="font-mono-num">
                <span className="font-bold text-white">WASD / Arrows</span> Drive &amp; Counter-Steer
                <span className="mx-2 text-slate-500">·</span>
                <span className="font-bold text-amber-400">Space</span> E-Brake
              </div>
              <div className="mt-0.5 font-mono-num text-[11px] text-slate-400">
                {transmissionMode === 'manual' && (
                  <>
                    <span className="font-bold text-sky-300">Q / E</span> Shift ·{' '}
                  </>
                )}
                <span className="text-slate-200">R</span> Restart ·{' '}
                <span className="text-slate-200">C</span> Camera ·{' '}
                <span className="text-slate-200">H</span> Menu
              </div>
            </div>
          )}

          {/* Landscape Mobile Touch Controls */}
          <TouchControls
            controlsRef={controlsRef}
            pressed={pressedButtons}
            onPressChange={handlePressChange}
            transmissionMode={transmissionMode}
            onShift={handleShift}
            tiltSteerEnabled={tiltSteerEnabled}
            tiltAxis={tiltAxisDisplay}
            visible={showTouchControls}
          />

          {/* Tandem Battle 2-Heat Results Scorecard (AI & P2P 1v1 Battle) */}
          {isBattleMode && telemetry.tandemHeat === 'complete' && (
            <div className="fixed inset-0 z-30 flex items-center justify-center bg-[#090b10]/75 p-4">
              <div className="w-full max-w-md rounded-2xl border-2 border-[#090b10] bg-[#10141c] p-5 text-white shadow-2xl">
                <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                  <div className="flex items-center gap-2">
                    <Trophy className={`h-6 w-6 ${tandemWon ? 'text-amber-400' : 'text-slate-400'}`} />
                    <h2 className="font-display text-2xl font-extrabold tracking-wide">
                      {tandemWon ? 'TANDEM BATTLE VICTORY' : 'CLOSE BATTLE · REMATCH'}
                    </h2>
                  </div>
                </div>

                <div className="mt-4 space-y-2.5 font-mono-num text-sm">
                  <div className="flex justify-between text-slate-300">
                    <span>Heat 1</span>
                    <span className="font-bold text-white">{telemetry.heat1Score.toLocaleString()}</span>
                  </div>
                  <div className="flex justify-between text-slate-300">
                    <span>Heat 2</span>
                    <span className="font-bold text-white">{telemetry.heat2Score.toLocaleString()}</span>
                  </div>
                  <div className="flex justify-between border-t border-slate-800 pt-2 text-base">
                    <span className="font-bold text-amber-400">Your Total</span>
                    <span className="font-extrabold text-amber-400">
                      {myBattleTotal.toLocaleString()}
                    </span>
                  </div>
                  <div className="flex justify-between text-slate-300">
                    <span>{gameMode === 'p2p' ? 'Friend Total' : 'Drift AI Total'}</span>
                    <span className="font-bold text-sky-300">{opponentBattleTotal.toLocaleString()}</span>
                  </div>
                </div>

                <div className="mt-5 flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={handleReset}
                    className="flex-1 rounded-xl bg-amber-400 py-2.5 font-display text-base font-extrabold tracking-wide text-slate-950 hover:bg-amber-300"
                  >
                    REMATCH
                  </button>
                  <button
                    type="button"
                    onClick={handleBackToMenu}
                    className="rounded-xl bg-[#1b2230] px-4 py-2.5 text-xs font-bold text-slate-200 hover:bg-[#252e40]"
                  >
                    Garage Menu
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Drift Attack Completion Scorecard */}
          {gameMode === 'solo-attack' && telemetry.attackComplete && (
            <div className="fixed inset-0 z-30 flex items-center justify-center bg-[#090b10]/75 p-4">
              <div className="w-full max-w-sm rounded-2xl border-2 border-[#090b10] bg-[#10141c] p-5 text-center text-white shadow-2xl">
                <h2 className="font-display text-2xl font-extrabold tracking-wide">
                  DRIFT ATTACK COMPLETE
                </h2>
                <div className="my-4 inline-flex h-16 w-16 items-center justify-center rounded-2xl border-2 border-amber-400 bg-[#1a202c] font-display text-4xl font-extrabold text-amber-400">
                  {attackRank}
                </div>
                <div className="font-mono-num text-2xl font-extrabold text-white">
                  {telemetry.totalScore.toLocaleString()} PTS
                </div>
                <div className="mt-1 font-mono-num text-xs text-slate-400">
                  Best Run: {telemetry.bestScore.toLocaleString()} PTS
                </div>
                <div className="mt-5 flex gap-2.5">
                  <button
                    type="button"
                    onClick={handleReset}
                    className="flex-1 rounded-xl bg-amber-400 py-2.5 font-display text-base font-extrabold tracking-wide text-slate-950 hover:bg-amber-300"
                  >
                    RUN AGAIN
                  </button>
                  <button
                    type="button"
                    onClick={handleBackToMenu}
                    className="rounded-xl bg-[#1b2230] px-4 py-2.5 text-xs font-bold text-slate-200 hover:bg-[#252e40]"
                  >
                    Garage Menu
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Quick In-Race Drawer (Controls, P2P Mode Toggle, Return to Garage) */}
          {settingsOpen && (
            <div
              className="fixed left-1/2 top-20 z-30 w-[min(560px,92vw)] -translate-x-1/2 rounded-2xl border-2 border-[#090b10] bg-[#10141c]/96 p-4 shadow-2xl"
              role="dialog"
              aria-label="In-Race Options and Controls"
            >
              <div className="flex items-center justify-between border-b border-slate-800 pb-2.5">
                <h2 className="font-display text-lg font-extrabold tracking-wide text-white">
                  RACE OPTIONS &amp; CONTROLS
                </h2>
                <button
                  type="button"
                  onClick={() => setSettingsOpen(false)}
                  className="rounded-lg bg-[#1c2331] px-2.5 py-1 text-xs font-semibold text-slate-300 hover:text-white"
                >
                  Resume
                </button>
              </div>

              {gameMode === 'p2p' ? (
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#161c28] p-3">
                  <div>
                    <div className="text-xs font-bold text-sky-400">
                      P2P ROOM {roomCode} · {p2pRole.toUpperCase()}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {pingMs !== null ? `Ping: ${pingMs} ms` : 'Connected via WebRTC'}
                    </div>
                  </div>
                  {p2pRole === 'host' && (
                    <div className="flex rounded-lg bg-[#0f131c] p-1 text-xs font-bold">
                      <button
                        type="button"
                        onClick={() => handleHostToggleP2PSubMode('battle')}
                        className={`rounded-md px-2.5 py-1 ${
                          p2pSubMode === 'battle'
                            ? 'bg-amber-400 text-slate-950'
                            : 'text-slate-300 hover:text-white'
                        }`}
                      >
                        1v1 Battle
                      </button>
                      <button
                        type="button"
                        onClick={() => handleHostToggleP2PSubMode('cruise')}
                        className={`rounded-md px-2.5 py-1 ${
                          p2pSubMode === 'cruise'
                            ? 'bg-sky-400 text-slate-950'
                            : 'text-slate-300 hover:text-white'
                        }`}
                      >
                        Free Cruise
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <div className="mt-3 flex items-center gap-1 rounded-lg bg-[#1a202c] p-1">
                  {SOLO_MODES.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => startSoloMode(m.id)}
                      className={`flex-1 rounded-md px-2.5 py-1.5 text-xs font-semibold whitespace-nowrap ${
                        gameMode === m.id
                          ? 'bg-amber-400 text-slate-950'
                          : 'text-slate-300 hover:text-white'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              )}

              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 pt-3">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setTransmissionMode((prev) => (prev === 'auto' ? 'manual' : 'auto'))
                    }
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap ${
                      transmissionMode === 'manual'
                        ? 'bg-amber-400 text-slate-950'
                        : 'bg-[#1a202c] text-slate-200 hover:bg-[#242c3c]'
                    }`}
                  >
                    Gearbox: {transmissionMode === 'manual' ? 'Manual (Q/E)' : 'Auto'}
                  </button>

                  <button
                    type="button"
                    onClick={toggleTiltSteer}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap ${
                      tiltSteerEnabled
                        ? 'bg-amber-400 text-slate-950'
                        : 'bg-[#1a202c] text-slate-200 hover:bg-[#242c3c]'
                    }`}
                  >
                    <Smartphone className="h-3.5 w-3.5" />
                    Tilt-Steer: {tiltSteerEnabled ? 'On' : 'Off'}
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowTouchHudOverride((prev) => !(prev ?? isTouchDevice))}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap ${
                      showTouchControls
                        ? 'bg-sky-400 text-slate-950'
                        : 'bg-[#1a202c] text-slate-200 hover:bg-[#242c3c]'
                    }`}
                  >
                    Touch Controls: {showTouchControls ? 'Shown' : 'Hidden'}
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  {(telemetry.frontDamage > 0 || telemetry.rearDamage > 0) && (
                    <button
                      type="button"
                      onClick={handleReset}
                      className="rounded-lg bg-rose-500 px-3 py-1.5 text-xs font-bold text-white hover:bg-rose-400 whitespace-nowrap"
                    >
                      Repair Bumpers
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleBackToMenu}
                    className="rounded-lg bg-[#1b2230] px-3 py-1.5 text-xs font-bold text-amber-400 hover:bg-[#252e40] whitespace-nowrap"
                  >
                    Home &amp; Garage
                  </button>
                </div>
              </div>
            </div>
          )}
        </>
      )}

      {contextError && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-[#0e1116]/90 p-6 text-center">
          <div className="max-w-sm rounded-xl border-2 border-slate-700 bg-[#161b24] p-6">
            <h2 className="font-display text-xl font-bold text-white">Graphics Notice</h2>
            <p className="mt-2 text-sm text-slate-300">{contextError}</p>
          </div>
        </div>
      )}
    </div>
  );
}
