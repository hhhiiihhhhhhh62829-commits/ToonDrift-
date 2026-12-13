export type CarChassisStyle = 's15' | 'rx7' | 'ae86';

export type PaintFinish = 'gloss' | 'matte';

export type RimStyle = 'te37' | 'mesh' | 'blitz';

export type WingStyle = 'gt' | 'ducktail' | 'wingless';

export type WindowTint = 'clear' | 'smoke' | 'limo';

export type GameMode = 'solo-practice' | 'solo-attack' | 'tandem' | 'p2p';

export type P2PSubMode = 'battle' | 'cruise';

export type P2PRole = 'host' | 'guest';

export type TandemHeat = 1 | 2 | 'complete';

export type CameraMode = 'chase' | 'tandem' | 'hood';

export type TransmissionMode = 'auto' | 'manual';

export type ShadingMode = 'cel' | 'realistic';

export type SmokeQuality = 'low' | 'medium' | 'high';

export type ControlType = 'buttons' | 'tilt' | 'wheel';

export type ControlButtonId =
  | 'left'
  | 'right'
  | 'wheel'
  | 'throttle'
  | 'brake'
  | 'handbrake'
  | 'shiftUp'
  | 'shiftDown';

export interface ControlButtonLayout {
  xPct: number; // viewport % left/center (0..100)
  yPct: number; // viewport % top/center (0..100)
  scale: number; // 0.65..1.55
  opacity: number; // 0.3..1.0
}

export type ControlLayoutMap = Record<ControlButtonId, ControlButtonLayout>;

export const DEFAULT_CONTROL_LAYOUT: ControlLayoutMap = {
  left: { xPct: 8.5, yPct: 85.5, scale: 1.0, opacity: 0.94 },
  right: { xPct: 19.5, yPct: 85.5, scale: 1.0, opacity: 0.94 },
  wheel: { xPct: 14.0, yPct: 79.0, scale: 1.0, opacity: 0.94 },
  throttle: { xPct: 91.5, yPct: 83.5, scale: 1.0, opacity: 0.96 },
  brake: { xPct: 81.0, yPct: 86.5, scale: 1.0, opacity: 0.94 },
  handbrake: { xPct: 70.5, yPct: 86.5, scale: 1.0, opacity: 0.94 },
  shiftUp: { xPct: 61.5, yPct: 76.5, scale: 1.0, opacity: 0.94 },
  shiftDown: { xPct: 61.5, yPct: 88.5, scale: 1.0, opacity: 0.94 },
};

export interface GameSettings {
  shadingMode: ShadingMode;
  smokeQuality: SmokeQuality;
  transmissionMode: TransmissionMode;
  steeringSensitivity: number; // 0.3 to 1.5
  controlType: ControlType;
  controlLayout: ControlLayoutMap;
}

export const DEFAULT_GAME_SETTINGS: GameSettings = {
  shadingMode: 'cel',
  smokeQuality: 'high',
  transmissionMode: 'auto',
  steeringSensitivity: 1.0,
  controlType: 'buttons',
  controlLayout: DEFAULT_CONTROL_LAYOUT,
};

/** -1 = Reverse (R), 0 = Neutral (N), 1..6 = Forward 6-speed gears */
export type GearValue = -1 | 0 | 1 | 2 | 3 | 4 | 5 | 6;

export function formatGearLabel(gear: GearValue): string {
  if (gear === -1) return 'R';
  if (gear === 0) return 'N';
  return String(gear);
}

export interface PaintPreset {
  id: string;
  name: string;
  bodyHex: string;
  twoToneLowerHex?: string;
  wheelHex: string;
  caliperHex: string;
  cageHex: string;
}

export interface GarageConfig {
  paintId: string;
  paintFinish: PaintFinish;
  chassisStyle: CarChassisStyle;
  rimStyle: RimStyle;
  camberDeg: number; // 0, 5, 10 (negative camber inward tilt)
  wingStyle: WingStyle;
  windowTint: WindowTint;
}

export interface DriftTelemetry {
  speedKmh: number;
  rpm: number;
  gear: GearValue;
  transmissionMode: TransmissionMode;
  redline: boolean;
  driftAngleDeg: number;
  isDrifting: boolean;
  isHandbrake: boolean;
  isBraking: boolean;
  activeComboScore: number;
  comboMultiplier: number;
  totalScore: number;
  bestScore: number;
  lap: number;
  lapProgress: number; // 0..1
  tandemProximityScore: number;
  tandemProximityMultiplier: 1 | 2 | 3;
  tandemDistanceM: number | null;
  tandemHeat: TandemHeat;
  heat1Score: number;
  heat2Score: number;
  aiScore: number;
  attackTimeLeft: number;
  attackComplete: boolean;
  driftCallout: string | null;
  lastBankedPoints: number;
  frontDamage: number;
  rearDamage: number;
}

export interface ControlsState {
  throttle: boolean;
  brake: boolean;
  left: boolean;
  right: boolean;
  handbrake: boolean;
  /** Optional analog tilt-steer input in [-1 (right), +1 (left)] */
  tiltAxis: number;
  /** Optional virtual steering wheel input in [-1 (right), +1 (left)] */
  wheelAxis?: number;
  /** Queued manual shift steps (+1 upshift, -1 downshift), consumed by physics tick */
  pendingShiftDelta?: number;
}

export interface RemoteCarPacket {
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  yaw: number;
  steerAngle: number;
  slipAngleRad: number;
  speedMs: number;
  pitchRad: number;
  rollRad: number;
  nx: number;
  ny: number;
  nz: number;
  isBraking: boolean;
  isDrifting: boolean;
  backfire: boolean;
  frontDamage: number;
  rearDamage: number;
  score: number;
  heat1Score: number;
  heat2Score: number;
  heatProgress: number;
}
