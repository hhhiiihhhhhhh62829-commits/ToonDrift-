import { useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp } from 'lucide-react';
import { ControlsState, TransmissionMode } from '../game/types';

export interface PressedButtonsState {
  left: boolean;
  right: boolean;
  throttle: boolean;
  brake: boolean;
  handbrake: boolean;
}

interface TouchControlsProps {
  controlsRef: React.MutableRefObject<ControlsState>;
  pressed: PressedButtonsState;
  onPressChange: (key: keyof PressedButtonsState, active: boolean) => void;
  transmissionMode: TransmissionMode;
  onShift: (delta: number) => void;
  tiltSteerEnabled: boolean;
  tiltAxis: number;
  visible: boolean;
}

export function TouchControls({
  controlsRef,
  pressed,
  onPressChange,
  transmissionMode,
  onShift,
  tiltSteerEnabled,
  tiltAxis,
  visible,
}: TouchControlsProps) {
  const [shiftPressed, setShiftPressed] = useState<'up' | 'down' | null>(null);

  if (!visible) return null;

  const bindKey = (key: keyof PressedButtonsState) => ({
    onPointerDown: (e: React.PointerEvent) => {
      e.preventDefault();
      (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
      controlsRef.current[key] = true;
      onPressChange(key, true);
    },
    onPointerUp: (e: React.PointerEvent) => {
      e.preventDefault();
      controlsRef.current[key] = false;
      onPressChange(key, false);
    },
    onPointerCancel: () => {
      controlsRef.current[key] = false;
      onPressChange(key, false);
    },
    onLostPointerCapture: () => {
      controlsRef.current[key] = false;
      onPressChange(key, false);
    },
  });

  const bindShift = (dir: 'up' | 'down', delta: number) => ({
    onPointerDown: (e: React.PointerEvent) => {
      e.preventDefault();
      (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
      setShiftPressed(dir);
      onShift(delta);
    },
    onPointerUp: (e: React.PointerEvent) => {
      e.preventDefault();
      setShiftPressed(null);
    },
    onPointerCancel: () => setShiftPressed(null),
    onLostPointerCapture: () => setShiftPressed(null),
  });

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-3 z-20 flex items-end justify-between px-3 sm:px-5">
      {/* Bottom-Left: Large Responsive Left & Right Steering Buttons (or Tilt Indicator) */}
      <div className="pointer-events-auto flex flex-col items-start gap-2">
        {tiltSteerEnabled && (
          <div className="rounded-lg border-2 border-[#090b10] bg-[#10141c]/90 px-2.5 py-1 text-[11px] font-bold text-amber-400 font-mono-num">
            TILT STEER {Math.round(-tiltAxis * 100)}%
          </div>
        )}
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            aria-label="Steer Left"
            {...bindKey('left')}
            className={`flex h-16 w-16 sm:h-[72px] sm:w-[72px] items-center justify-center rounded-xl border-2 border-[#090b10] transition-transform duration-75 ${
              pressed.left
                ? 'scale-95 bg-amber-400 text-slate-950 shadow-inner'
                : 'bg-[#121620]/90 text-white shadow-lg'
            }`}
          >
            <ChevronLeft className="h-9 w-9" />
          </button>
          <button
            type="button"
            aria-label="Steer Right"
            {...bindKey('right')}
            className={`flex h-16 w-16 sm:h-[72px] sm:w-[72px] items-center justify-center rounded-xl border-2 border-[#090b10] transition-transform duration-75 ${
              pressed.right
                ? 'scale-95 bg-amber-400 text-slate-950 shadow-inner'
                : 'bg-[#121620]/90 text-white shadow-lg'
            }`}
          >
            <ChevronRight className="h-9 w-9" />
          </button>
        </div>
      </div>

      {/* Bottom-Right: Optional Manual Shifter (+/-), E-Brake, Brake/Reverse, and Gas Pedals */}
      <div className="pointer-events-auto flex items-end gap-2">
        {transmissionMode === 'manual' && (
          <div className="mr-1 flex flex-col gap-1.5">
            <button
              type="button"
              aria-label="Shift Up"
              {...bindShift('up', 1)}
              className={`flex h-11 w-12 items-center justify-center gap-0.5 rounded-xl border-2 border-[#090b10] font-display text-sm font-extrabold transition-transform duration-75 ${
                shiftPressed === 'up'
                  ? 'scale-95 bg-sky-300 text-slate-950'
                  : 'bg-[#172030]/94 text-sky-300 shadow-lg'
              }`}
            >
              <ChevronUp className="h-4 w-4" />
              <span>+</span>
            </button>
            <button
              type="button"
              aria-label="Shift Down"
              {...bindShift('down', -1)}
              className={`flex h-11 w-12 items-center justify-center gap-0.5 rounded-xl border-2 border-[#090b10] font-display text-sm font-extrabold transition-transform duration-75 ${
                shiftPressed === 'down'
                  ? 'scale-95 bg-amber-300 text-slate-950'
                  : 'bg-[#172030]/94 text-amber-300 shadow-lg'
              }`}
            >
              <ChevronDown className="h-4 w-4" />
              <span>-</span>
            </button>
          </div>
        )}

        <button
          type="button"
          {...bindKey('handbrake')}
          className={`flex h-14 w-16 items-center justify-center rounded-xl border-2 border-[#090b10] font-display text-sm font-extrabold tracking-wider transition-transform duration-75 ${
            pressed.handbrake
              ? 'scale-95 bg-red-500 text-white ring-2 ring-amber-300'
              : 'bg-[#dc2626]/90 text-white shadow-lg'
          }`}
        >
          E-BRK
        </button>
        <button
          type="button"
          {...bindKey('brake')}
          className={`flex h-14 w-14 items-center justify-center rounded-xl border-2 border-[#090b10] font-display text-xs font-bold tracking-wider transition-transform duration-75 ${
            pressed.brake
              ? 'scale-95 bg-slate-200 text-slate-950'
              : 'bg-[#1c222e]/90 text-slate-100 shadow-lg'
          }`}
        >
          BRK
        </button>
        <button
          type="button"
          {...bindKey('throttle')}
          className={`flex h-20 w-16 sm:h-22 sm:w-[70px] items-center justify-center rounded-xl border-2 border-[#090b10] font-display text-base font-extrabold tracking-wider transition-transform duration-75 ${
            pressed.throttle
              ? 'scale-95 bg-amber-300 text-slate-950 ring-2 ring-white'
              : 'bg-amber-400/95 text-slate-950 shadow-lg'
          }`}
        >
          GAS
        </button>
      </div>
    </div>
  );
}
