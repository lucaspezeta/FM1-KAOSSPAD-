import { Lock, Unlock } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { getScaleNotesCount, midiToNoteName, quantizeXToMidi } from '../audio/kaossEngine';

interface KaossXyPadProps {
  keyIndex: number;
  scaleId: string;
  baseOctave: number;
  octaveSpan: number;
  noteHold: boolean;
  xyActive: boolean;
  xyX: number;
  xyY: number;
  penPressure: number;
  penType: string;
  kaossBypassed?: boolean;
  fm1Bypassed?: boolean;
  onPadEvent: (
    phase: 'start' | 'move' | 'end',
    x: number,
    y: number,
    meta: { pointerType: string; pressure: number; tiltX: number; tiltY: number; buttons: number },
  ) => void;
}

interface TrailDot {
  x: number;
  y: number;
  life: number;
  radius: number;
}

export function KaossXyPad({
  keyIndex,
  scaleId,
  baseOctave,
  octaveSpan,
  noteHold,
  xyActive,
  xyX,
  xyY,
  penPressure,
  penType,
  kaossBypassed = false,
  fm1Bypassed = false,
  onPadEvent,
}: KaossXyPadProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const trailRef = useRef<TrailDot[]>([]);
  const activePtrRef = useRef<number | null>(null);
  const lockedPressRef = useRef(false);
  const virtualPosRef = useRef({ x: xyX, y: xyY });
  const [isLocked, setIsLocked] = useState(false);

  const stateRef = useRef({
    keyIndex,
    scaleId,
    baseOctave,
    octaveSpan,
    noteHold,
    xyActive,
    xyX,
    xyY,
    penPressure,
    isLocked,
    kaossBypassed,
    fm1Bypassed,
  });

  useEffect(() => {
    stateRef.current = {
      keyIndex,
      scaleId,
      baseOctave,
      octaveSpan,
      noteHold,
      xyActive,
      xyX,
      xyY,
      penPressure,
      isLocked,
      kaossBypassed,
      fm1Bypassed,
    };
  }, [
    keyIndex,
    scaleId,
    baseOctave,
    octaveSpan,
    noteHold,
    xyActive,
    xyX,
    xyY,
    penPressure,
    isLocked,
    kaossBypassed,
    fm1Bypassed,
  ]);

  // Listen to browser Pointer Lock changes (including ESC key exit)
  useEffect(() => {
    const onLockChange = () => {
      const canvas = canvasRef.current;
      const locked = Boolean(canvas && document.pointerLockElement === canvas);
      setIsLocked(locked);

      if (locked) {
        virtualPosRef.current = {
          x: stateRef.current.xyX,
          y: stateRef.current.xyY,
        };
      } else if (lockedPressRef.current) {
        lockedPressRef.current = false;
        activePtrRef.current = null;
        if (!stateRef.current.noteHold) {
          onPadEvent('end', virtualPosRef.current.x, virtualPosRef.current.y, {
            pointerType: 'mouse',
            pressure: 0,
            tiltX: 0,
            tiltY: 0,
            buttons: 0,
          });
        }
      }
    };

    const onLockError = () => {
      setIsLocked(false);
    };

    document.addEventListener('pointerlockchange', onLockChange);
    document.addEventListener('pointerlockerror', onLockError);
    return () => {
      document.removeEventListener('pointerlockchange', onLockChange);
      document.removeEventListener('pointerlockerror', onLockError);
    };
  }, [onPadEvent]);

  const togglePointerLock = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (document.pointerLockElement === canvas) {
      document.exitPointerLock();
    } else {
      try {
        canvas.requestPointerLock();
      } catch {
        // Fallback silently if pointer lock blocked by sandbox
      }
    }
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(240, Math.round(rect.width * dpr));
      const h = Math.max(240, Math.round(rect.height * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
    };
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    resize();

    const draw = () => {
      const s = stateRef.current;
      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);

      // Background radial glow
      const bg = ctx.createRadialGradient(w / 2, h / 2, w * 0.05, w / 2, h / 2, w * 0.72);
      bg.addColorStop(0, s.xyActive ? '#1b0d0e' : '#111319');
      bg.addColorStop(1, '#07080b');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);

      // Quantized vertical scale columns
      const cols = Math.max(5, Math.min(36, getScaleNotesCount(s.scaleId, s.octaveSpan)));
      for (let i = 0; i < cols; i++) {
        const px = (i / cols) * w;
        const isRoot = i % Math.max(1, Math.floor(cols / s.octaveSpan)) === 0;
        ctx.strokeStyle = isRoot ? 'rgba(245, 158, 11, 0.25)' : 'rgba(239, 68, 68, 0.1)';
        ctx.lineWidth = isRoot ? 1.5 : 1;
        ctx.beginPath();
        ctx.moveTo(px, 0);
        ctx.lineTo(px, h);
        ctx.stroke();
      }

      // Horizontal Y-modulation lines
      for (let j = 1; j < 8; j++) {
        const py = (j / 8) * h;
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, py);
        ctx.lineTo(w, py);
        ctx.stroke();
      }

      if (s.xyActive) {
        trailRef.current.push({
          x: s.xyX * w,
          y: (1 - s.xyY) * h,
          life: 1,
          radius: 22 + s.penPressure * 24,
        });
        if (trailRef.current.length > 36) trailRef.current.shift();
      }

      for (let i = trailRef.current.length - 1; i >= 0; i--) {
        const dot = trailRef.current[i];
        dot.life -= 0.035;
        if (dot.life <= 0) {
          trailRef.current.splice(i, 1);
          continue;
        }
        const g = ctx.createRadialGradient(dot.x, dot.y, 1, dot.x, dot.y, dot.radius * dot.life);
        g.addColorStop(0, `rgba(250, 204, 21, ${0.85 * dot.life})`);
        g.addColorStop(0.45, `rgba(239, 68, 68, ${0.42 * dot.life})`);
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(dot.x, dot.y, dot.radius * dot.life, 0, Math.PI * 2);
        ctx.fill();
      }

      const drawX = s.isLocked ? virtualPosRef.current.x : s.xyX;
      const drawY = s.isLocked ? virtualPosRef.current.y : s.xyY;

      if (s.xyActive || s.isLocked) {
        const cx = drawX * w;
        const cy = (1 - drawY) * h;

        // Highlight active scale column
        const colIdx = Math.min(cols - 1, Math.floor(drawX * cols));
        ctx.fillStyle = s.xyActive ? 'rgba(245, 158, 11, 0.12)' : 'rgba(56, 189, 248, 0.08)';
        ctx.fillRect((colIdx / cols) * w, 0, w / cols, h);

        // Crosshair
        ctx.strokeStyle = s.xyActive ? 'rgba(250, 204, 21, 0.72)' : 'rgba(56, 189, 248, 0.65)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(cx, 0);
        ctx.lineTo(cx, h);
        ctx.moveTo(0, cy);
        ctx.lineTo(w, cy);
        ctx.stroke();

        // Virtual Cursor / Active orb
        ctx.fillStyle = s.xyActive ? '#fef08a' : '#38bdf8';
        ctx.beginPath();
        ctx.arc(cx, cy, s.xyActive ? 7 + s.penPressure * 5 : 6, 0, Math.PI * 2);
        ctx.fill();

        if (s.isLocked) {
          ctx.strokeStyle = '#38bdf8';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(cx, cy, 13, 0, Math.PI * 2);
          ctx.stroke();
        }

        const midi = quantizeXToMidi(drawX, s.keyIndex, s.scaleId, s.baseOctave, s.octaveSpan);
        const noteLabel = midiToNoteName(midi);
        ctx.fillStyle = 'rgba(10, 11, 15, 0.85)';
        ctx.fillRect(10, 10, 96, 26);
        ctx.strokeStyle = s.isLocked ? 'rgba(56, 189, 248, 0.7)' : 'rgba(245, 158, 11, 0.55)';
        ctx.strokeRect(10, 10, 96, 26);
        ctx.fillStyle = s.xyActive ? '#fde047' : '#7dd3fc';
        ctx.font = 'bold 13px monospace';
        ctx.fillText(`${noteLabel} · ${Math.round(drawY * 100)}%`, 16, 28);
      }

      if (s.isLocked) {
        ctx.fillStyle = 'rgba(8, 15, 28, 0.88)';
        ctx.fillRect(w - 196, 10, 186, 24);
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.6)';
        ctx.strokeRect(w - 196, 10, 186, 24);
        ctx.fillStyle = '#bae6fd';
        ctx.font = 'bold 10px monospace';
        ctx.fillText('PAD TRAVADO · ESC SAI', w - 184, 26);
      }

      if (s.kaossBypassed && s.fm1Bypassed) {
        ctx.fillStyle = 'rgba(10, 11, 15, 0.72)';
        ctx.fillRect(0, h / 2 - 22, w, 44);
        ctx.fillStyle = '#f87171';
        ctx.font = 'bold 13px monospace';
        ctx.textAlign = 'center';
        ctx.fillText('MOTORES EM BYPASS (SILENCIOSO)', w / 2, h / 2 + 5);
        ctx.textAlign = 'start';
      }

      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, []);

  const coordsOf = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (document.pointerLockElement === e.currentTarget) {
      const dx = e.movementX / Math.max(1, rect.width);
      const dy = -e.movementY / Math.max(1, rect.height);
      const nx = Math.max(0, Math.min(1, virtualPosRef.current.x + dx));
      const ny = Math.max(0, Math.min(1, virtualPosRef.current.y + dy));
      virtualPosRef.current = { x: nx, y: ny };
      return { x: nx, y: ny };
    }
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, 1 - (e.clientY - rect.top) / rect.height));
    virtualPosRef.current = { x, y };
    return { x, y };
  };

  const targetHint =
    !kaossBypassed && !fm1Bypassed
      ? 'FM-1 + KAOSS'
      : !fm1Bypassed
        ? 'SÓ FM-1'
        : !kaossBypassed
          ? 'SÓ KAOSS'
          : 'BYPASSED';

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono-tech">
        <div className="flex items-center gap-2 text-slate-300">
          <span className="font-display font-bold tracking-wider text-slate-100">PAD XY</span>
          <span className="text-amber-400">
            X:{(isLocked ? virtualPosRef.current.x : xyX).toFixed(2)} Y:{(isLocked ? virtualPosRef.current.y : xyY).toFixed(2)}
          </span>
          <span className="text-[10px] text-slate-400">({targetHint})</span>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-[10px] text-slate-400 hidden sm:inline">
            {penType === 'pen' ? `STYLUS ${Math.round(penPressure * 100)}%` : noteHold ? 'HOLD ATIVO' : 'CLIQUE & ARRASTE'}
          </span>
          <button
            type="button"
            onClick={togglePointerLock}
            title="Travar o mouse dentro da área do Pad XY (pressione ESC para soltar)"
            className={`px-2.5 py-1 rounded-lg text-[10px] font-mono-tech font-bold flex items-center gap-1 cursor-pointer transition-colors ${
              isLocked ? 'hw-btn-amber text-amber-200' : 'hw-btn text-slate-300 hover:text-white'
            }`}
          >
            {isLocked ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
            {isLocked ? 'TRAVADO (ESC)' : 'TRAVAR MOUSE'}
          </button>
        </div>
      </div>

      <div
        className={`touchpad-frame rounded-2xl w-full h-[270px] sm:h-[310px] relative overflow-hidden ${
          isLocked ? 'ring-2 ring-cyan-400/70' : 'cursor-crosshair'
        }`}
      >
        <canvas
          ref={canvasRef}
          onPointerDown={(e) => {
            e.preventDefault();
            if (document.pointerLockElement === e.currentTarget) {
              lockedPressRef.current = true;
              activePtrRef.current = e.pointerId;
              const { x, y } = virtualPosRef.current;
              onPadEvent('start', x, y, {
                pointerType: e.pointerType,
                pressure: e.pointerType === 'pen' ? e.pressure || 0.5 : 0.85,
                tiltX: e.tiltX || 0,
                tiltY: e.tiltY || 0,
                buttons: e.buttons,
              });
              return;
            }
            e.currentTarget.setPointerCapture(e.pointerId);
            activePtrRef.current = e.pointerId;
            const { x, y } = coordsOf(e);
            onPadEvent('start', x, y, {
              pointerType: e.pointerType,
              pressure: e.pointerType === 'pen' ? e.pressure || 0.5 : 0.85,
              tiltX: e.tiltX || 0,
              tiltY: e.tiltY || 0,
              buttons: e.buttons,
            });
          }}
          onPointerMove={(e) => {
            if (document.pointerLockElement === e.currentTarget) {
              const { x, y } = coordsOf(e);
              if (lockedPressRef.current || (stateRef.current.noteHold && stateRef.current.xyActive)) {
                onPadEvent('move', x, y, {
                  pointerType: e.pointerType,
                  pressure: 0.85,
                  tiltX: 0,
                  tiltY: 0,
                  buttons: e.buttons,
                });
              }
              return;
            }
            if (activePtrRef.current !== e.pointerId) return;
            const { x, y } = coordsOf(e);
            onPadEvent('move', x, y, {
              pointerType: e.pointerType,
              pressure: e.pointerType === 'pen' ? e.pressure || 0.5 : 0.85,
              tiltX: e.tiltX || 0,
              tiltY: e.tiltY || 0,
              buttons: e.buttons,
            });
          }}
          onPointerUp={(e) => {
            if (document.pointerLockElement === e.currentTarget) {
              lockedPressRef.current = false;
              activePtrRef.current = null;
              const { x, y } = virtualPosRef.current;
              onPadEvent('end', x, y, {
                pointerType: e.pointerType,
                pressure: 0,
                tiltX: 0,
                tiltY: 0,
                buttons: e.buttons,
              });
              return;
            }
            if (activePtrRef.current !== e.pointerId) return;
            activePtrRef.current = null;
            const { x, y } = coordsOf(e);
            onPadEvent('end', x, y, {
              pointerType: e.pointerType,
              pressure: 0,
              tiltX: e.tiltX || 0,
              tiltY: e.tiltY || 0,
              buttons: e.buttons,
            });
          }}
          onPointerCancel={(e) => {
            if (activePtrRef.current !== e.pointerId) return;
            lockedPressRef.current = false;
            activePtrRef.current = null;
            const { x, y } = coordsOf(e);
            onPadEvent('end', x, y, {
              pointerType: e.pointerType,
              pressure: 0,
              tiltX: 0,
              tiltY: 0,
              buttons: 0,
            });
          }}
          className="w-full h-full block touch-none"
        />
      </div>
    </div>
  );
}
