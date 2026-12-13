import { formatGearLabel, GearValue, TransmissionMode } from '../game/types';

interface TachometerGaugeProps {
  speedKmh: number;
  rpm: number;
  gear: GearValue;
  transmissionMode: TransmissionMode;
  redline: boolean;
  driftAngleDeg: number;
  isDrifting: boolean;
  compact?: boolean;
}

const RPM_SEGMENTS = 14;

export function TachometerGauge({
  speedKmh,
  rpm,
  gear,
  transmissionMode,
  redline,
  driftAngleDeg,
  isDrifting,
  compact = false,
}: TachometerGaugeProps) {
  const rpmRatio = Math.min(1, Math.max(0, rpm / 8500));
  const arcRadius = 42;
  const arcCircumference = 2 * Math.PI * arcRadius;
  const arcSpan = arcCircumference * 0.68;
  const filledArc = arcSpan * rpmRatio;
  const activeSegments = Math.round(rpmRatio * RPM_SEGMENTS);
  const gearLabel = formatGearLabel(gear);

  // Sharp shift-flash oscillation synced to RPM jitter when at redline (no pulsing dots)
  const shiftFlashOn = redline && Math.floor(rpm / 65) % 2 === 0;

  const gearTextColor =
    gear === -1
      ? 'text-rose-400'
      : gear === 0
        ? 'text-sky-300'
        : redline
          ? 'text-rose-400'
          : 'text-amber-400';

  return (
    <div
      className={`pointer-events-none select-none rounded-xl border-2 bg-[#10141c]/94 shadow-lg transition-colors duration-75 ${
        shiftFlashOn ? 'border-rose-500 ring-2 ring-rose-500/60' : 'border-[#090b10]'
      } ${compact ? 'px-2.5 py-1.5' : 'px-3.5 py-2.5'}`}
    >
      <div className="flex items-center gap-2.5">
        {/* Analog Sweep Arc + Digital KM/H Speedometer */}
        <div className={`relative shrink-0 ${compact ? 'h-14 w-14' : 'h-20 w-20'}`}>
          <svg viewBox="0 0 100 100" className="h-full w-full -rotate-[212deg]">
            <circle
              cx="50"
              cy="50"
              r={arcRadius}
              fill="none"
              stroke="#242a36"
              strokeWidth="10"
              strokeDasharray={`${arcSpan} ${arcCircumference}`}
              strokeLinecap="round"
            />
            <circle
              cx="50"
              cy="50"
              r={arcRadius}
              fill="none"
              stroke={redline ? '#ef4444' : isDrifting ? '#f59e0b' : '#38bdf8'}
              strokeWidth="10"
              strokeDasharray={`${filledArc} ${arcCircumference}`}
              strokeLinecap="round"
            />
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center pt-1">
            <span
              className={`font-mono-num font-bold leading-none text-white ${
                compact ? 'text-sm' : 'text-xl'
              }`}
            >
              {speedKmh}
            </span>
            <span className="text-[9px] font-semibold tracking-wider text-slate-400">KM/H</span>
          </div>
        </div>

        {/* Bold Gear Box, Drift Angle & Segmented RPM Bar */}
        <div className={`flex flex-col justify-between gap-1 ${compact ? 'min-w-[106px]' : 'min-w-[138px]'}`}>
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-baseline gap-1.5">
              <span
                className={`font-display font-extrabold leading-none ${gearTextColor} ${
                  compact ? 'text-2xl' : 'text-3xl'
                }`}
              >
                {gearLabel}
              </span>
              <span className="rounded bg-[#1b2230] px-1 py-0.5 font-mono-num text-[9px] font-bold tracking-wider text-slate-300 uppercase">
                {transmissionMode === 'manual' ? 'MAN' : 'AUTO'}
              </span>
            </div>

            {redline ? (
              <span
                className={`rounded px-1.5 py-0.5 font-display text-[10px] font-extrabold tracking-wider ${
                  shiftFlashOn ? 'bg-rose-500 text-white' : 'bg-amber-400 text-slate-950'
                }`}
              >
                SHIFT!
              </span>
            ) : (
              <span
                className={`font-mono-num font-bold leading-none ${
                  compact ? 'text-xs' : 'text-sm'
                } ${isDrifting ? 'text-amber-400' : 'text-slate-300'}`}
              >
                {driftAngleDeg}°
              </span>
            )}
          </div>

          {/* Segmented RPM Tachometer Bar */}
          <div className="flex items-center gap-[2px]" aria-label={`RPM ${Math.round(rpm)}`}>
            {Array.from({ length: RPM_SEGMENTS }, (_, idx) => {
              const lit = idx < activeSegments;
              const isHigh = idx >= RPM_SEGMENTS - 3;
              const isMid = idx >= RPM_SEGMENTS - 6 && !isHigh;
              return (
                <span
                  key={idx}
                  className={`h-2 flex-1 rounded-[1px] ${
                    lit
                      ? isHigh
                        ? shiftFlashOn
                          ? 'bg-rose-400'
                          : 'bg-red-500'
                        : isMid
                          ? 'bg-amber-400'
                          : 'bg-sky-400'
                      : 'bg-[#222938]'
                  }`}
                />
              );
            })}
          </div>

          <div className="flex items-center justify-between font-mono-num text-[10px] text-slate-400">
            <span>{(rpm / 1000).toFixed(1)}k RPM</span>
            {redline && !compact && (
              <span className="font-bold text-rose-400">{driftAngleDeg}°</span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
