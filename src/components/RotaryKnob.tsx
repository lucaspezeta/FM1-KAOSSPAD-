import { useRef } from 'react';

interface RotaryKnobProps {
  label: string;
  displayValue: string;
  normalized: number; // 0..1
  accent?: 'amber' | 'red' | 'emerald' | 'cyan';
  size?: 'sm' | 'md' | 'lg';
  stepCount?: number;
  onChangeNormalized?: (next: number) => void;
  onStep?: (delta: number) => void;
  onDoubleClick?: () => void;
}

const ACCENT_HEX: Record<string, string> = {
  amber: '#f59e0b',
  red: '#ef4444',
  emerald: '#22c55e',
  cyan: '#06b6d4',
};

export function RotaryKnob({
  label,
  displayValue,
  normalized,
  accent = 'amber',
  size = 'md',
  onChangeNormalized,
  onStep,
  onDoubleClick,
}: RotaryKnobProps) {
  const dragRef = useRef<{ startY: number; startNorm: number; acc: number; moved: boolean } | null>(null);
  const clamped = Math.max(0, Math.min(1, normalized));
  const angle = -135 + clamped * 270;
  const strokeColor = ACCENT_HEX[accent] || '#f59e0b';

  const dim = size === 'sm' ? 46 : size === 'lg' ? 68 : 56;
  const r = dim / 2 - 5;
  const cx = dim / 2;
  const cy = dim / 2;
  const arcLen = 2 * Math.PI * r * (270 / 360);
  const fullCirc = 2 * Math.PI * r;
  const filledLen = arcLen * clamped;

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { startY: e.clientY, startNorm: clamped, acc: 0, moved: false };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d) return;
    const dy = d.startY - e.clientY;
    if (Math.abs(dy) > 3) d.moved = true;

    if (onStep) {
      const delta = dy - d.acc;
      const stepPx = 14;
      if (Math.abs(delta) >= stepPx) {
        const steps = Math.trunc(delta / stepPx);
        d.acc += steps * stepPx;
        onStep(steps);
      }
    } else if (onChangeNormalized) {
      const next = Math.max(0, Math.min(1, d.startNorm + dy / 140));
      onChangeNormalized(next);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    dragRef.current = null;
    if (d && !d.moved && onStep) {
      const rect = e.currentTarget.getBoundingClientRect();
      const clickRight = e.clientX >= rect.left + rect.width / 2;
      onStep(clickRight ? 1 : -1);
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const dir = e.deltaY < 0 ? 1 : -1;
    if (onStep) {
      onStep(dir);
    } else if (onChangeNormalized) {
      onChangeNormalized(Math.max(0, Math.min(1, clamped + dir * 0.04)));
    }
  };

  return (
    <div className="flex flex-col items-center gap-1 select-none min-w-0">
      <span className="text-[10px] font-mono-tech text-slate-400 tracking-wide truncate max-w-full">
        {label}
      </span>
      <div
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuenow={Math.round(clamped * 100)}
        aria-valuemin={0}
        aria-valuemax={100}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={() => {
          dragRef.current = null;
        }}
        onWheel={handleWheel}
        onDoubleClick={onDoubleClick}
        onKeyDown={(e) => {
          if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
            e.preventDefault();
            if (onStep) onStep(1);
            else onChangeNormalized?.(Math.min(1, clamped + 0.05));
          } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
            e.preventDefault();
            if (onStep) onStep(-1);
            else onChangeNormalized?.(Math.max(0, clamped - 0.05));
          }
        }}
        style={{ width: dim, height: dim }}
        className="relative flex items-center justify-center cursor-ns-resize touch-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 rounded-full"
        title="Arraste para cima/baixo, use a roda do mouse ou clique nos lados para girar"
      >
        <svg width={dim} height={dim} className="absolute inset-0">
          {/* Background track arc */}
          <circle
            cx={cx}
            cy={cy}
            r={r}
            fill="none"
            stroke="#222633"
            strokeWidth={3.5}
            strokeLinecap="round"
            strokeDasharray={`${arcLen} ${fullCirc}`}
            transform={`rotate(135 ${cx} ${cy})`}
          />
          {/* Active LED arc */}
          <circle
            cx={cx}
            cy={cy}
            r={r}
            fill="none"
            stroke={strokeColor}
            strokeWidth={3.5}
            strokeLinecap="round"
            strokeDasharray={`${filledLen} ${fullCirc}`}
            transform={`rotate(135 ${cx} ${cy})`}
          />
        </svg>

        {/* Machined Rotary Cap */}
        <div
          style={{
            width: dim - 16,
            height: dim - 16,
            transform: `rotate(${angle}deg)`,
          }}
          className="rounded-full bg-[radial-gradient(circle_at_32%_28%,#4b5163_0%,#1c1f28_68%,#0d0e13_100%)] border border-slate-600/80 shadow-[0_4px_10px_rgba(0,0,0,0.85),inset_0_1px_1px_rgba(255,255,255,0.22)] relative flex items-start justify-center"
        >
          <span
            style={{ backgroundColor: strokeColor }}
            className="w-1 h-2.5 rounded-full mt-1 shadow-[0_0_6px_currentColor]"
          />
        </div>
      </div>
      <span className="text-[11px] font-mono-tech font-semibold text-slate-100 bg-[#0b0d11] border border-slate-800 px-1.5 py-0.5 rounded max-w-full truncate">
        {displayValue}
      </span>
    </div>
  );
}
