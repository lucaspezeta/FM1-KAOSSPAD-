import { Maximize2, Minimize2, ZoomIn } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ARP_PATTERNS,
  KEY_NAMES,
  KO1_SCALES,
  PEN_PRESSURE_TARGETS,
  PEN_TILT_TARGETS,
  Y_TARGETS,
  type Fm1FirmwareEntry,
} from '../fm1/catalog';
import type { KaossPatch } from '../fm1/fwsc';

export type ScreenTab = 'fm1' | 'configs' | 'library';
export type LcdColorScheme = 'native' | 'amber' | 'white' | 'paper';

interface TouchEmulatedScreenProps {
  activeTab: ScreenTab;
  onChangeTab: (tab: ScreenTab) => void;
  lcdFrame: Uint16Array | null;
  lcdScheme: LcdColorScheme;
  onCycleLcdScheme: () => void;
  emuStatus: 'idle' | 'loading' | 'running' | 'error';
  emuDetail: string;
  firmwares: Fm1FirmwareEntry[];
  catalogFromRemote: boolean;
  currentFw: Fm1FirmwareEntry;
  mhz: number;
  currentPatch: KaossPatch;
  keyIndex: number;
  scaleId: string;
  baseOctave: number;
  octaveSpan: number;
  bpm: number;
  arpEnabled: boolean;
  arpPattern: string;
  noteHold: boolean;
  yAxisTarget: string;
  penPressureTarget: string;
  penTiltTarget: string;
  synthMix: number;
  emuGain: number;
  fm1Bypassed: boolean;
  kaossBypassed: boolean;
  currentNoteLabel: string;
  vuLevel: number;
  onSelectFirmware: (fw: Fm1FirmwareEntry, bootNow?: boolean) => void;
  onStepFirmware: (delta: number) => void;
  onBootFirmware: () => void;
  onStepPatch: (delta: number) => void;
  onStepKey: (delta: number) => void;
  onStepScale: (delta: number) => void;
  onStepOctave: (delta: number) => void;
  onCycleSpan: () => void;
  onToggleHold: () => void;
  onToggleArp: () => void;
  onStepArpPattern: (delta: number) => void;
  onStepYTarget: (delta: number) => void;
  onStepPenPressureTarget: (delta: number) => void;
  onStepPenTiltTarget: (delta: number) => void;
  onSetMhz: (mhz: number) => void;
  onSetEnginePreset: (preset: 'hybrid' | 'emu' | 'kaoss') => void;
  onToggleFm1Bypass: () => void;
  onToggleKaossBypass: () => void;
  onUploadFile: (file: File) => void;
  onFm1ButtonPulse: (matrixId: number) => void;
  onFm1EncoderStep?: (encIndex: number, clicks: number) => void;
  onZoom3dLcd?: () => void;
}

const CLOCKS = [60, 80, 100, 120, 160, 200, 240];

const COLOR_SCHEMES: Record<LcdColorScheme, [number[], number[]] | null> = {
  native: null,
  amber: [
    [8, 6, 4],
    [250, 204, 21],
  ],
  white: [
    [0, 0, 0],
    [248, 250, 252],
  ],
  paper: [
    [244, 244, 240],
    [15, 23, 42],
  ],
};

function rgb565ToRgb(p: number): [number, number, number] {
  return [((p >> 11) * 255) / 31, (((p >> 5) & 63) * 255) / 63, ((p & 31) * 255) / 31];
}

export function TouchEmulatedScreen({
  activeTab,
  onChangeTab,
  lcdFrame,
  lcdScheme,
  onCycleLcdScheme,
  emuStatus,
  emuDetail,
  firmwares,
  catalogFromRemote,
  currentFw,
  mhz,
  currentPatch,
  keyIndex,
  scaleId,
  baseOctave,
  octaveSpan,
  bpm,
  arpEnabled,
  arpPattern,
  noteHold,
  yAxisTarget,
  penPressureTarget,
  penTiltTarget,
  synthMix,
  emuGain,
  fm1Bypassed,
  kaossBypassed,
  currentNoteLabel,
  vuLevel,
  onSelectFirmware,
  onStepFirmware,
  onBootFirmware,
  onStepPatch,
  onStepKey,
  onStepScale,
  onStepOctave,
  onCycleSpan,
  onToggleHold,
  onToggleArp,
  onStepArpPattern,
  onStepYTarget,
  onStepPenPressureTarget,
  onStepPenTiltTarget,
  onSetMhz,
  onSetEnginePreset,
  onToggleFm1Bypass,
  onToggleKaossBypass,
  onUploadFile,
  onFm1ButtonPulse,
  onFm1EncoderStep,
  onZoom3dLcd,
}: TouchEmulatedScreenProps) {
  const lcdCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const zoomCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [zoomed, setZoomed] = useState(false);

  // Close zoom modal with ESC
  useEffect(() => {
    if (!zoomed) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setZoomed(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [zoomed]);

  const paintLcdCanvas = useCallback(
    (canvas: HTMLCanvasElement | null) => {
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      if (lcdFrame && lcdFrame.length === 240 * 240) {
        const img = ctx.createImageData(240, 240);
        const px = new Uint32Array(img.data.buffer);
        const sc = COLOR_SCHEMES[lcdScheme];
        for (let i = 0; i < 57600; i++) {
          const [r, g, b] = rgb565ToRgb(lcdFrame[i]);
          if (!sc) {
            px[i] = 0xff000000 | (Math.round(b) << 16) | (Math.round(g) << 8) | Math.round(r);
          } else {
            const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
            const t = Math.min(1, Math.max(0, ((luma + (Math.max(r, g, b) - luma) / 4) / 255 - 0.1) / 0.45));
            const R = Math.round(sc[0][0] + (sc[1][0] - sc[0][0]) * t);
            const G = Math.round(sc[0][1] + (sc[1][1] - sc[0][1]) * t);
            const B = Math.round(sc[0][2] + (sc[1][2] - sc[0][2]) * t);
            px[i] = 0xff000000 | (B << 16) | (G << 8) | R;
          }
        }
        ctx.putImageData(img, 0, 0);
        return;
      }

      // Diagnostic FM-1 Display when WASM is standby
      ctx.fillStyle = '#07080c';
      ctx.fillRect(0, 0, 240, 240);

      ctx.strokeStyle = fm1Bypassed ? '#475569' : '#ef4444';
      ctx.lineWidth = 2;
      ctx.strokeRect(6, 6, 228, 228);

      ctx.fillStyle = '#181b24';
      ctx.fillRect(8, 8, 224, 28);
      ctx.fillStyle = fm1Bypassed ? '#94a3b8' : '#facc15';
      ctx.font = 'bold 12px monospace';
      ctx.fillText(`FW: ${currentFw.name.slice(0, 14).toUpperCase()}`, 14, 26);
      ctx.fillStyle = '#94a3b8';
      ctx.fillText(`${mhz}M`, 196, 26);

      ctx.fillStyle = kaossBypassed ? '#64748b' : '#ef4444';
      ctx.font = 'bold 14px monospace';
      ctx.fillText(currentPatch.name.slice(0, 20), 14, 58);

      ctx.fillStyle = '#cbd5e1';
      ctx.font = '11px monospace';
      ctx.fillText(`ALG:0${currentPatch.algorithm + 1}  FB:${Math.round(currentPatch.feedback * 100)}%  CUT:${currentPatch.cutoff}`, 14, 78);

      // Mini 4-OP routing boxes
      const opX = [20, 74, 128, 182];
      for (let i = 0; i < 4; i++) {
        ctx.strokeStyle = i === 0 ? '#facc15' : '#ef4444';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(opX[i], 92, 38, 28);
        ctx.fillStyle = '#e2e8f0';
        ctx.font = 'bold 10px monospace';
        ctx.fillText(`OP${i + 1}`, opX[i] + 8, 106);
        ctx.fillStyle = '#94a3b8';
        ctx.font = '9px monospace';
        ctx.fillText(`x${currentPatch.ops[i].ratio}`, opX[i] + 8, 117);
      }

      // Live note & scale info
      ctx.fillStyle = '#11131a';
      ctx.fillRect(14, 132, 212, 42);
      ctx.strokeStyle = '#262b38';
      ctx.strokeRect(14, 132, 212, 42);
      ctx.fillStyle = '#facc15';
      ctx.font = 'bold 15px monospace';
      ctx.fillText(`NOTE: ${currentNoteLabel}`, 22, 152);
      ctx.fillStyle = '#94a3b8';
      ctx.font = '11px monospace';
      ctx.fillText(`${KEY_NAMES[keyIndex]} ${scaleId} · ${bpm} BPM`, 22, 168);

      // VU meter bar
      ctx.fillStyle = '#161922';
      ctx.fillRect(14, 184, 212, 12);
      ctx.fillStyle = vuLevel > 0.75 ? '#ef4444' : '#f59e0b';
      ctx.fillRect(14, 184, Math.round(212 * Math.min(1, vuLevel)), 12);

      ctx.fillStyle = emuStatus === 'error' ? '#f87171' : '#34d399';
      ctx.font = '10px monospace';
      ctx.fillText(
        emuStatus === 'loading'
          ? 'BOOTING WASM CPU...'
          : emuStatus === 'error'
            ? 'SYNTH MODE (WASM ERR)'
            : 'BOOT WASM PARA LCD REAL',
        14,
        218,
      );
    },
    [lcdFrame, lcdScheme, currentFw, mhz, currentPatch, currentNoteLabel, keyIndex, scaleId, bpm, vuLevel, emuStatus, fm1Bypassed, kaossBypassed],
  );

  // Paint both normal LCD and zoomed LCD modal when open
  useEffect(() => {
    paintLcdCanvas(lcdCanvasRef.current);
    if (zoomed) {
      paintLcdCanvas(zoomCanvasRef.current);
    }
  }, [paintLcdCanvas, zoomed]);

  const filteredFirmwares = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return firmwares.slice(0, 60);
    return firmwares
      .filter((f) => `${f.name} ${f.author} ${f.about} ${f.id}`.toLowerCase().includes(q))
      .slice(0, 60);
  }, [firmwares, searchQuery]);

  const scaleLabel = KO1_SCALES.find((s) => s.id === scaleId)?.label || scaleId;
  const arpLabel = ARP_PATTERNS.find((a) => a.id === arpPattern)?.label || arpPattern;
  const yLabel = Y_TARGETS.find((y) => y.id === yAxisTarget)?.label || yAxisTarget;
  const pressLabel = PEN_PRESSURE_TARGETS.find((p) => p.id === penPressureTarget)?.label || penPressureTarget;
  const tiltLabel = PEN_TILT_TARGETS.find((t) => t.id === penTiltTarget)?.label || penTiltTarget;

  return (
    <div className="lcd-bezel rounded-2xl p-3 flex flex-col gap-3 relative overflow-hidden">
      {/* Touch Screen Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/90 pb-2">
        <div className="flex items-center gap-2 text-xs font-mono-tech text-slate-400">
          <span className={fm1Bypassed ? 'text-slate-500 line-through' : 'text-amber-400 font-bold'}>
            {currentFw.name}
          </span>
          <span aria-hidden="true">·</span>
          <span>{mhz} MHz</span>
          <span aria-hidden="true">·</span>
          <span className={emuStatus === 'running' ? 'text-emerald-400' : emuStatus === 'loading' ? 'text-amber-300' : 'text-slate-400'}>
            {emuStatus === 'running' ? 'WASM ATIVO' : emuStatus === 'loading' ? 'CARREGANDO' : 'STANDBY'}
          </span>
        </div>

        {/* Touch Mode Tabs + Zoom Trigger */}
        <div className="flex items-center gap-1.5">
          <div className="flex items-center gap-1 bg-[#0e1016] p-1 rounded-lg border border-slate-800">
            {(
              [
                ['fm1', 'TELA FM-1'],
                ['configs', 'CONFIGS & BYPASS'],
                ['library', `FW FM-1 (${firmwares.length})`],
              ] as [ScreenTab, string][]
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => onChangeTab(id)}
                className={`px-2 py-1.5 rounded text-[10px] sm:text-[11px] font-mono-tech font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  activeTab === id ? 'bg-red-600 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setZoomed(true)}
            title="Ampliar Tela do FM-1 em Tela Cheia"
            className="hw-btn-amber px-2.5 py-1.5 rounded-lg text-[10px] font-mono-tech font-bold flex items-center gap-1 cursor-pointer shrink-0"
          >
            <Maximize2 className="w-3.5 h-3.5" />
            ZOOM
          </button>
        </div>
      </div>

      {/* TAB 1: Live 240x240 FM-1 LCD + Interactive Touch Config Tiles */}
      {activeTab === 'fm1' && (
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-stretch">
          {/* Left: 240x240 Emulated FM-1 Screen */}
          <div className="md:col-span-5 flex flex-col items-center justify-between gap-2 bg-[#090b0f] border border-slate-800 rounded-xl p-2.5">
            <div className="w-full flex items-center justify-between text-[10px] font-mono-tech text-slate-400">
              <span>LCD FM-1 240×240</span>
              <div className="flex items-center gap-2">
                {onZoom3dLcd && (
                  <button
                    type="button"
                    onClick={onZoom3dLcd}
                    className="text-cyan-400 hover:text-cyan-300 cursor-pointer font-semibold flex items-center gap-0.5"
                    title="Focar câmera 3D na tela do FM-1"
                  >
                    <ZoomIn className="w-3 h-3" />
                    3D
                  </button>
                )}
                <button
                  type="button"
                  onClick={onCycleLcdScheme}
                  className="text-amber-400 hover:text-amber-300 cursor-pointer font-semibold"
                >
                  {lcdScheme.toUpperCase()}
                </button>
              </div>
            </div>

            <div className="relative w-full max-w-[240px] aspect-square rounded-lg overflow-hidden border border-slate-700 bg-black">
              <canvas
                ref={lcdCanvasRef}
                width={240}
                height={240}
                onClick={() => setZoomed(true)}
                title="Clique para ampliar a tela do FM-1"
                style={{ imageRendering: 'pixelated' }}
                className="w-full h-full block cursor-pointer"
              />
              <div className="lcd-scanlines pointer-events-none absolute inset-0" />
            </div>

            {/* Quick Hardware Screen Buttons (Touch directly) */}
            <div className="w-full grid grid-cols-4 gap-1.5">
              {[
                ['HOME', 8],
                ['EDIT', 6],
                ['ARP', 10],
                ['SEQ', 11],
              ].map(([label, matId]) => (
                <button
                  key={label}
                  type="button"
                  onClick={() => onFm1ButtonPulse(Number(matId))}
                  className="hw-btn py-1.5 rounded text-[10px] font-mono-tech font-bold text-slate-200 cursor-pointer"
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Right: Touch-Interactive Config Tiles (No Dropdown Lists!) */}
          <div className="md:col-span-7 grid grid-cols-2 gap-2">
            {/* Firmware Tile */}
            <div className="col-span-2 bg-[#0d1017] border border-slate-800 rounded-xl p-2.5 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => onStepFirmware(-1)}
                className="hw-btn w-10 h-10 rounded-lg text-sm font-bold text-slate-200 cursor-pointer shrink-0"
                aria-label="Firmware anterior"
              >
                ‹
              </button>
              <div className="min-w-0 text-center flex-1">
                <div className="text-[10px] font-mono-tech text-slate-400">
                  BIBLIOTECA FM-1 {fm1Bypassed ? '(BYPASS)' : '(ATIVA)'}
                </div>
                <div className="text-xs sm:text-sm font-display font-bold text-amber-400 truncate">
                  {currentFw.name} {currentFw.version}
                </div>
              </div>
              <button
                type="button"
                onClick={() => onStepFirmware(1)}
                className="hw-btn w-10 h-10 rounded-lg text-sm font-bold text-slate-200 cursor-pointer shrink-0"
                aria-label="Próximo firmware"
              >
                ›
              </button>
              <button
                type="button"
                onClick={onBootFirmware}
                className="hw-btn-red px-3 h-10 rounded-lg text-[11px] font-display font-bold cursor-pointer shrink-0"
              >
                BOOT WASM
              </button>
            </div>

            {/* Touch Tile: Program / Patch (Kaossilator) */}
            <TouchStepTile
              title={`PRESET KAOSS ${kaossBypassed ? '(BYPASS)' : ''}`}
              value={currentPatch.name}
              sub={currentPatch.category}
              accent={kaossBypassed ? 'text-slate-500' : 'text-amber-300'}
              onPrev={() => onStepPatch(-1)}
              onNext={() => onStepPatch(1)}
            />

            {/* Touch Tile: Scale */}
            <TouchStepTile
              title="ESCALA KO-1"
              value={scaleLabel}
              sub={`${KEY_NAMES[keyIndex]} ROOT`}
              accent="text-red-300"
              onPrev={() => onStepScale(-1)}
              onNext={() => onStepScale(1)}
            />

            {/* Touch Tile: Root Key & Octave */}
            <TouchStepTile
              title="TONALIDADE (KEY)"
              value={`${KEY_NAMES[keyIndex]} (OIT ${baseOctave})`}
              sub={`RANGE ${octaveSpan} OCT`}
              accent="text-slate-100"
              onPrev={() => onStepKey(-1)}
              onNext={() => onStepKey(1)}
            />

            {/* Touch Tile: Gate Arp */}
            <div className="bg-[#0d1017] border border-slate-800 rounded-xl p-2 flex items-center justify-between gap-1.5">
              <button
                type="button"
                onClick={onToggleArp}
                className={`px-2.5 h-10 rounded-lg text-[10px] font-mono-tech font-bold cursor-pointer shrink-0 ${
                  arpEnabled ? 'hw-btn-emerald' : 'hw-btn text-slate-400'
                }`}
              >
                {arpEnabled ? 'ARP ON' : 'ARP OFF'}
              </button>
              <button
                type="button"
                onClick={() => onStepArpPattern(1)}
                className="flex-1 text-left min-w-0 px-2 py-1 rounded hover:bg-slate-800/60 cursor-pointer"
              >
                <div className="text-[9px] font-mono-tech text-slate-400">GATE PATTERN</div>
                <div className="text-xs font-mono-tech font-bold text-emerald-300 truncate">{arpLabel}</div>
              </button>
            </div>

            {/* Touch Tile: Y-Axis Target */}
            <TouchStepTile
              title="EIXO Y MODULAÇÃO"
              value={yLabel}
              sub="TOQUE PARA TROCAR"
              accent="text-cyan-300"
              onPrev={() => onStepYTarget(-1)}
              onNext={() => onStepYTarget(1)}
            />

            {/* Touch Tile: Octave / Range / Hold */}
            <div className="bg-[#0d1017] border border-slate-800 rounded-xl p-2 flex items-center justify-between gap-1.5">
              <button
                type="button"
                onClick={() => onStepOctave(-1)}
                className="hw-btn w-9 h-10 rounded-lg font-bold text-sm cursor-pointer"
              >
                -
              </button>
              <button
                type="button"
                onClick={onCycleSpan}
                className="flex-1 text-center cursor-pointer hover:bg-slate-800/50 rounded py-1"
              >
                <div className="text-[9px] font-mono-tech text-slate-400">OIT / SPAN</div>
                <div className="text-xs font-mono-tech font-bold text-amber-300">
                  C{baseOctave} · {octaveSpan}O
                </div>
              </button>
              <button
                type="button"
                onClick={() => onStepOctave(1)}
                className="hw-btn w-9 h-10 rounded-lg font-bold text-sm cursor-pointer"
              >
                +
              </button>
              <button
                type="button"
                onClick={onToggleHold}
                className={`px-2.5 h-10 rounded-lg text-[10px] font-mono-tech font-bold cursor-pointer ${
                  noteHold ? 'hw-btn-amber' : 'hw-btn text-slate-400'
                }`}
              >
                HOLD
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: Touch Configs, Bypass Separation, Clock MHz & Stylus Routing */}
      {activeTab === 'configs' && (
        <div className="space-y-3">
          {/* Bypass & Source Separation Strip */}
          <div className="bg-[#0d1017] border border-slate-800 rounded-xl p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono-tech text-slate-400">
              <span>SEPARAÇÃO DE TIMBRES &amp; BYPASS INDIVIDUAL</span>
              <span className="text-amber-400">
                EMU {Math.round(emuGain * 100)}% / KAOSS {Math.round(synthMix * 100)}%
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
              <button
                type="button"
                onClick={onToggleFm1Bypass}
                className={`py-2 px-2 rounded-lg text-[11px] font-mono-tech font-bold cursor-pointer ${
                  fm1Bypassed ? 'hw-btn-red text-red-200' : 'hw-btn-amber text-amber-200'
                }`}
              >
                {fm1Bypassed ? 'FM-1: BYPASS' : 'FM-1: ATIVO'}
              </button>
              <button
                type="button"
                onClick={onToggleKaossBypass}
                className={`py-2 px-2 rounded-lg text-[11px] font-mono-tech font-bold cursor-pointer ${
                  kaossBypassed ? 'hw-btn-red text-red-200' : 'hw-btn-emerald text-emerald-200'
                }`}
              >
                {kaossBypassed ? 'KAOSS: BYPASS' : 'KAOSS: ATIVO'}
              </button>
              <button
                type="button"
                onClick={() => onSetEnginePreset('emu')}
                className={`py-2 px-2 rounded-lg text-[11px] font-mono-tech font-bold cursor-pointer ${
                  !fm1Bypassed && kaossBypassed ? 'hw-btn-amber' : 'hw-btn text-slate-300'
                }`}
              >
                SÓ FM-1
              </button>
              <button
                type="button"
                onClick={() => onSetEnginePreset('hybrid')}
                className={`py-2 px-2 rounded-lg text-[11px] font-mono-tech font-bold cursor-pointer ${
                  !fm1Bypassed && !kaossBypassed ? 'hw-btn-amber' : 'hw-btn text-slate-300'
                }`}
              >
                HÍBRIDO
              </button>
              <button
                type="button"
                onClick={() => onSetEnginePreset('kaoss')}
                className={`py-2 px-2 rounded-lg text-[11px] font-mono-tech font-bold cursor-pointer ${
                  fm1Bypassed && !kaossBypassed ? 'hw-btn-emerald' : 'hw-btn text-slate-300'
                }`}
              >
                SÓ KAOSS
              </button>
            </div>
          </div>

          {/* CPU Clock Touch Tiles */}
          <div className="bg-[#0d1017] border border-slate-800 rounded-xl p-3 space-y-2">
            <div className="flex items-center justify-between text-[10px] font-mono-tech text-slate-400">
              <span>CLOCK CPU PI32V2 (FM-1 EMU)</span>
              <span className="text-red-400">{mhz} MHz</span>
            </div>
            <div className="grid grid-cols-7 gap-1">
              {CLOCKS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => onSetMhz(c)}
                  className={`py-2 rounded text-[10px] font-mono-tech font-bold cursor-pointer ${
                    mhz === c ? 'hw-btn-red' : 'hw-btn text-slate-400'
                  }`}
                >
                  {c}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <TouchStepTile
              title="GAOMON PEN PRESSURE DEST"
              value={pressLabel}
              sub="8192 NÍVEIS"
              accent="text-amber-300"
              onPrev={() => onStepPenPressureTarget(-1)}
              onNext={() => onStepPenPressureTarget(1)}
            />
            <TouchStepTile
              title="GAOMON PEN TILT X/Y DEST"
              value={tiltLabel}
              sub="INCLINAÇÃO ±60°"
              accent="text-cyan-300"
              onPrev={() => onStepPenTiltTarget(-1)}
              onNext={() => onStepPenTiltTarget(1)}
            />
          </div>

          {/* Cartridge Upload */}
          <div className="bg-[#0d1017] border border-slate-800 rounded-xl p-3 flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-mono-tech text-slate-300">
              Carregar cartucho local <span className="text-amber-400">.fwsc</span> ou banco DX7{' '}
              <span className="text-amber-400">.syx</span>
              <div className="text-[10px] text-slate-500 mt-0.5">{emuDetail}</div>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept=".fwsc,.syx,.bin,.json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) onUploadFile(file);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="hw-btn-amber px-4 py-2 rounded-lg text-xs font-mono-tech font-bold cursor-pointer"
            >
              ABRIR .FWSC / .SYX
            </button>
          </div>
        </div>
      )}

      {/* TAB 3: FM-1 Firmware Hub Library */}
      {activeTab === 'library' && (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar na biblioteca FM-1 (ex: loom, felucca, sloop, a22, sid)..."
              className="flex-1 min-w-[200px] bg-[#0d1017] border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-100 focus:outline-none focus:border-amber-400"
            />
            <span className="text-[11px] font-mono-tech text-slate-400">
              {catalogFromRemote ? 'Catálogo GitHub ao vivo' : 'Catálogo local'} · {firmwares.length} firmwares
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-[250px] overflow-y-auto pr-1">
            {filteredFirmwares.map((fw) => {
              const active = fw.id === currentFw.id;
              return (
                <button
                  key={fw.id}
                  type="button"
                  onClick={() => onSelectFirmware(fw, true)}
                  className={`text-left p-2.5 rounded-xl border transition-colors cursor-pointer ${
                    active
                      ? 'bg-red-950/50 border-red-500 text-white'
                      : 'bg-[#0d1017] border-slate-800 hover:border-slate-600 text-slate-200'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-display font-bold text-xs truncate text-amber-300">{fw.name}</span>
                    <span className="text-[10px] font-mono-tech text-slate-400 shrink-0">{fw.version}</span>
                  </div>
                  <div className="text-[10px] font-mono-tech text-slate-400 mt-0.5 truncate">
                    {fw.author}
                    {fw.minMhz ? ` · min ${fw.minMhz} MHz` : ''}
                  </div>
                  <p className="text-[11px] text-slate-400 line-clamp-2 mt-1">{fw.about}</p>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* FULLSCREEN / ZOOM MODAL FOR FM-1 SCREEN */}
      {zoomed && (
        <div className="fixed inset-0 z-50 bg-[#050609]/95 flex items-center justify-center p-3 sm:p-6">
          <div className="hw-chassis w-full max-w-4xl rounded-3xl overflow-hidden border border-amber-500/40 shadow-2xl">
            <div className="kaoss-stripe h-1.5 w-full" />

            <div className="px-5 py-3 bg-[#0c0d12] border-b border-slate-800 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <span className="font-display font-bold text-sm sm:text-base text-amber-400">
                  VISOR FM-1 AMPLIADO (240×240 PIXEL)
                </span>
                <span className="text-xs font-mono-tech text-slate-400">
                  {currentFw.name} · {mhz} MHz
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onCycleLcdScheme}
                  className="hw-btn px-3 py-1.5 rounded-lg text-xs font-mono-tech text-amber-300 cursor-pointer"
                >
                  COR: {lcdScheme.toUpperCase()}
                </button>
                <button
                  type="button"
                  onClick={() => setZoomed(false)}
                  className="hw-btn-red px-3 py-1.5 rounded-lg text-xs font-mono-tech font-bold flex items-center gap-1 cursor-pointer"
                >
                  <Minimize2 className="w-3.5 h-3.5" />
                  FECHAR (ESC)
                </button>
              </div>
            </div>

            <div className="p-4 sm:p-6 grid grid-cols-1 md:grid-cols-12 gap-5 items-center bg-[#090b10]">
              {/* Enlarged Razor-Sharp Pixelated LCD */}
              <div className="md:col-span-6 flex flex-col items-center">
                <div className="relative w-full max-w-[400px] aspect-square rounded-2xl overflow-hidden border-2 border-slate-700 bg-black shadow-xl">
                  <canvas
                    ref={zoomCanvasRef}
                    width={240}
                    height={240}
                    style={{ imageRendering: 'pixelated' }}
                    className="w-full h-full block"
                  />
                  <div className="lcd-scanlines pointer-events-none absolute inset-0" />
                </div>
              </div>

              {/* Tactile FM-1 Hardware Controls Side Deck */}
              <div className="md:col-span-6 space-y-3">
                {/* Firmware Switch + Boot */}
                <div className="bg-[#0d1017] border border-slate-800 rounded-xl p-3 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onStepFirmware(-1)}
                    className="hw-btn w-10 h-10 rounded-lg font-bold text-base cursor-pointer"
                  >
                    ‹
                  </button>
                  <div className="flex-1 text-center min-w-0">
                    <div className="text-[10px] font-mono-tech text-slate-400">FIRMWARE FM-1</div>
                    <div className="text-sm font-display font-bold text-amber-400 truncate">
                      {currentFw.name} {currentFw.version}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onStepFirmware(1)}
                    className="hw-btn w-10 h-10 rounded-lg font-bold text-base cursor-pointer"
                  >
                    ›
                  </button>
                  <button
                    type="button"
                    onClick={onBootFirmware}
                    className="hw-btn-red px-3 h-10 rounded-lg text-xs font-display font-bold cursor-pointer"
                  >
                    BOOT
                  </button>
                </div>

                {/* Encoders Stepper Controls */}
                {onFm1EncoderStep && (
                  <div className="bg-[#0d1017] border border-slate-800 rounded-xl p-3 space-y-2">
                    <div className="text-[10px] font-mono-tech text-slate-400">ENCODERS FM-1 (GIRO DIRETO)</div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                      {[
                        ['SEL', 0],
                        ['PRST', 1],
                        ['ALG', 2],
                        ['K1', 3],
                        ['K2', 4],
                        ['K3', 5],
                        ['K4', 6],
                      ].map(([lbl, encId]) => (
                        <div key={lbl} className="bg-[#080a0f] border border-slate-800 rounded-lg p-1 flex items-center justify-between gap-1">
                          <button
                            type="button"
                            onClick={() => onFm1EncoderStep(Number(encId), -1)}
                            className="hw-btn w-6 h-6 rounded text-xs font-bold cursor-pointer"
                          >
                            -
                          </button>
                          <span className="text-[10px] font-mono-tech font-bold text-amber-300">{lbl}</span>
                          <button
                            type="button"
                            onClick={() => onFm1EncoderStep(Number(encId), 1)}
                            className="hw-btn w-6 h-6 rounded text-xs font-bold cursor-pointer"
                          >
                            +
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* 14 Hardware Buttons */}
                <div className="bg-[#0d1017] border border-slate-800 rounded-xl p-3 space-y-2">
                  <div className="text-[10px] font-mono-tech text-slate-400">BOTÕES DO PAINEL FM-1</div>
                  <div className="grid grid-cols-5 gap-1.5">
                    {[
                      ['OCT-', 0],
                      ['OCT+', 1],
                      ['FX', 2],
                      ['SEL', 3],
                      ['ENV', 4],
                      ['LFO', 5],
                      ['EDIT', 6],
                      ['GLO', 7],
                      ['HOME', 8],
                      ['SAVE', 9],
                      ['ARP', 10],
                      ['SEQ', 11],
                      ['PLAY', 12],
                      ['REC', 13],
                    ].map(([lbl, id]) => (
                      <button
                        key={lbl}
                        type="button"
                        onClick={() => onFm1ButtonPulse(Number(id))}
                        className={`py-2 rounded-lg text-[11px] font-mono-tech font-bold cursor-pointer ${
                          lbl === 'PLAY'
                            ? 'hw-btn-emerald'
                            : lbl === 'REC'
                              ? 'hw-btn-red'
                              : 'hw-btn text-slate-200'
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function TouchStepTile({
  title,
  value,
  sub,
  accent,
  onPrev,
  onNext,
}: {
  title: string;
  value: string;
  sub: string;
  accent: string;
  onPrev: () => void;
  onNext: () => void;
}) {
  return (
    <div className="bg-[#0d1017] border border-slate-800 rounded-xl p-2 flex items-center justify-between gap-1.5">
      <button
        type="button"
        onClick={onPrev}
        className="hw-btn w-9 h-10 rounded-lg font-bold text-sm text-slate-200 cursor-pointer shrink-0"
        aria-label={`Anterior ${title}`}
      >
        ‹
      </button>
      <div className="min-w-0 text-center flex-1">
        <div className="text-[9px] font-mono-tech text-slate-400 truncate">{title}</div>
        <div className={`text-xs font-mono-tech font-bold truncate ${accent}`}>{value}</div>
        <div className="text-[9px] font-mono-tech text-slate-500 truncate">{sub}</div>
      </div>
      <button
        type="button"
        onClick={onNext}
        className="hw-btn w-9 h-10 rounded-lg font-bold text-sm text-slate-200 cursor-pointer shrink-0"
        aria-label={`Próximo ${title}`}
      >
        ›
      </button>
    </div>
  );
}
