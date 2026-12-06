import { useState } from 'react';
import { RotaryKnob } from './RotaryKnob';

export interface TabletActionDef {
  id: string;
  label: string;
}

export const TABLET_ACTIONS: TabletActionDef[] = [
  { id: 'none', label: 'Sem Ação' },
  { id: 'bootFw', label: 'Boot Firmware WASM' },
  { id: 'prevFw', label: 'Firmware Anterior' },
  { id: 'nextFw', label: 'Próximo Firmware' },
  { id: 'prevPatch', label: 'Preset Anterior' },
  { id: 'nextPatch', label: 'Próximo Preset' },
  { id: 'toggleHold', label: 'Toggle Note HOLD' },
  { id: 'toggleArp', label: 'Toggle Gate Arp' },
  { id: 'tapTempo', label: 'Tap Tempo BPM' },
  { id: 'octDown', label: 'Oitava -' },
  { id: 'octUp', label: 'Oitava +' },
  { id: 'prevScale', label: 'Escala Anterior' },
  { id: 'nextScale', label: 'Próxima Escala' },
  { id: 'prevKey', label: 'Key -' },
  { id: 'nextKey', label: 'Key +' },
  { id: 'loopPlayStop', label: 'Loop Play / Stop' },
  { id: 'loopRecA', label: 'Loop Rec/Mute Track A' },
  { id: 'loopRecB', label: 'Loop Rec/Mute Track B' },
  { id: 'loopRecC', label: 'Loop Rec/Mute Track C' },
  { id: 'loopRecD', label: 'Loop Rec/Mute Track D' },
  { id: 'fm1Home', label: 'FM-1 Botão HOME' },
  { id: 'fm1Edit', label: 'FM-1 Botão EDIT' },
  { id: 'fm1Arp', label: 'FM-1 Botão ARP' },
  { id: 'fm1Seq', label: 'FM-1 Botão SEQ' },
  { id: 'fm1Play', label: 'FM-1 Botão PLAY/STOP' },
  { id: 'fm1Rec', label: 'FM-1 Botão REC' },
  { id: 'bypassFm1', label: 'Bypass FM-1 (Toggle)' },
  { id: 'bypassKaoss', label: 'Bypass Kaoss (Toggle)' },
  { id: 'panic', label: 'MIDI Panic (Silenciar)' },
];

export interface TabletKeyMapping {
  id: string; // K1..K12 or S1..S16
  kind: 'express' | 'soft';
  hotkey: string;
  action: string;
}

export const DEFAULT_GAOMON_MAPPINGS: TabletKeyMapping[] = [
  { id: 'K1', kind: 'express', hotkey: '1', action: 'prevPatch' },
  { id: 'K2', kind: 'express', hotkey: '2', action: 'nextPatch' },
  { id: 'K3', kind: 'express', hotkey: '3', action: 'toggleHold' },
  { id: 'K4', kind: 'express', hotkey: '4', action: 'toggleArp' },
  { id: 'K5', kind: 'express', hotkey: '5', action: 'octDown' },
  { id: 'K6', kind: 'express', hotkey: '6', action: 'octUp' },
  { id: 'K7', kind: 'express', hotkey: '7', action: 'loopRecA' },
  { id: 'K8', kind: 'express', hotkey: '8', action: 'loopRecB' },
  { id: 'K9', kind: 'express', hotkey: '9', action: 'loopRecC' },
  { id: 'K10', kind: 'express', hotkey: '0', action: 'loopRecD' },
  { id: 'K11', kind: 'express', hotkey: '-', action: 'tapTempo' },
  { id: 'K12', kind: 'express', hotkey: '=', action: 'loopPlayStop' },
  ...Array.from({ length: 16 }, (_, i) => ({
    id: `S${i + 1}`,
    kind: 'soft' as const,
    hotkey: `F${i + 1}`,
    action:
      i === 0
        ? 'prevFw'
        : i === 1
          ? 'nextFw'
          : i === 2
            ? 'bootFw'
            : i === 3
              ? 'nextScale'
              : i === 4
                ? 'nextKey'
                : i === 5
                  ? 'fm1Home'
                  : i === 6
                    ? 'fm1Edit'
                    : i === 7
                      ? 'fm1Play'
                      : i === 15
                        ? 'panic'
                        : 'none',
  })),
];

export interface MidiDeviceInfo {
  id: string;
  name: string;
  type: 'input' | 'output';
  enabled: boolean;
}

interface GaomonMidiStudioProps {
  open: boolean;
  onClose: () => void;
  mappings: TabletKeyMapping[];
  selectedKeyId: string;
  learnActive: boolean;
  lastRawSignal: string;
  penTelemetry: {
    active: boolean;
    x: number;
    y: number;
    pressure: number;
    tiltX: number;
    tiltY: number;
    buttons: number;
  };
  midiDevices: MidiDeviceInfo[];
  midiChannelFilter: number; // 0 = ALL, 1..16
  midiLastMsg: string;
  onSelectKey: (id: string) => void;
  onToggleLearn: (active: boolean) => void;
  onUpdateMapping: (id: string, patch: Partial<TabletKeyMapping>) => void;
  onResetMappings: () => void;
  onExportMappings: () => void;
  onToggleMidiDevice: (id: string, type: 'input' | 'output') => void;
  onStepMidiChannel: (delta: number) => void;
  onRefreshMidi: () => void;
  onTriggerAction: (actionId: string) => void;
}

export function GaomonMidiStudio({
  open,
  onClose,
  mappings,
  selectedKeyId,
  learnActive,
  lastRawSignal,
  penTelemetry,
  midiDevices,
  midiChannelFilter,
  midiLastMsg,
  onSelectKey,
  onToggleLearn,
  onUpdateMapping,
  onResetMappings,
  onExportMappings,
  onToggleMidiDevice,
  onStepMidiChannel,
  onRefreshMidi,
  onTriggerAction,
}: GaomonMidiStudioProps) {
  const [section, setSection] = useState<'gaomon' | 'midi'>('gaomon');

  if (!open) return null;

  const selectedMapping = mappings.find((m) => m.id === selectedKeyId) || mappings[0];
  const actionIdx = Math.max(
    0,
    TABLET_ACTIONS.findIndex((a) => a.id === selectedMapping.action),
  );
  const currentAction = TABLET_ACTIONS[actionIdx] || TABLET_ACTIONS[0];

  const k1to6 = mappings.filter((m) => ['K1', 'K2', 'K3', 'K4', 'K5', 'K6'].includes(m.id));
  const k7to12 = mappings.filter((m) => ['K7', 'K8', 'K9', 'K10', 'K11', 'K12'].includes(m.id));
  const softKeys = mappings.filter((m) => m.kind === 'soft');

  const midiInputs = midiDevices.filter((d) => d.type === 'input');
  const midiOutputs = midiDevices.filter((d) => d.type === 'output');

  return (
    <div className="fixed inset-0 z-40 bg-black/85 flex items-center justify-center p-3 sm:p-5 overflow-y-auto">
      <div className="hw-chassis w-full max-w-5xl rounded-2xl overflow-hidden my-auto">
        <div className="kaoss-stripe h-1.5 w-full" />

        {/* Modal Header */}
        <div className="px-5 py-3.5 bg-[#0c0d12] border-b border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display font-bold text-sm sm:text-base text-white tracking-wider">
              GAOMON 1060 PRO &amp; WEB MIDI STUDIO
            </h2>
            <p className="text-[11px] font-mono-tech text-slate-400">
              12 Express Keys · 16 Soft Keys · Stylus 8192 Pressure &amp; Tilt · MIDI In/Out Router
            </p>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1 p-1 bg-[#141720] rounded-lg border border-slate-800">
              <button
                type="button"
                onClick={() => setSection('gaomon')}
                className={`px-3 py-1.5 rounded text-xs font-mono-tech font-bold cursor-pointer ${
                  section === 'gaomon' ? 'bg-amber-500 text-black' : 'text-slate-300 hover:text-white'
                }`}
              >
                GAOMON 1060 PRO
              </button>
              <button
                type="button"
                onClick={() => setSection('midi')}
                className={`px-3 py-1.5 rounded text-xs font-mono-tech font-bold cursor-pointer ${
                  section === 'midi' ? 'bg-red-600 text-white' : 'text-slate-300 hover:text-white'
                }`}
              >
                WEB MIDI ({midiInputs.length + midiOutputs.length})
              </button>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="hw-btn px-3 py-1.5 rounded-lg text-xs font-bold text-slate-200 cursor-pointer"
            >
              FECHAR
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-5 space-y-4 max-h-[80vh] overflow-y-auto">
          {section === 'gaomon' && (
            <>
              {/* Live Stylus & Key Telemetry Strip */}
              <div className="bg-[#0d0f15] border border-slate-800 rounded-xl p-3 grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono-tech text-xs">
                <div>
                  <span className="text-[10px] text-slate-500 block">SINAL BRUTO</span>
                  <span className="text-amber-300 font-bold truncate block">{lastRawSignal}</span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-500 block">STYLUS X / Y</span>
                  <span className="text-slate-100">
                    {penTelemetry.x.toFixed(2)} / {penTelemetry.y.toFixed(2)}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-500 block">PRESSÃO (8192)</span>
                  <span className="text-emerald-400 font-bold">
                    {Math.round(penTelemetry.pressure * 100)}% ({Math.round(penTelemetry.pressure * 8192)})
                  </span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-500 block">TILT X / TILT Y</span>
                  <span className="text-cyan-300">
                    {penTelemetry.tiltX}° / {penTelemetry.tiltY}°
                  </span>
                </div>
              </div>

              {learnActive && (
                <div className="bg-red-950/70 border border-red-500 rounded-xl p-3 flex items-center justify-between gap-3">
                  <span className="text-xs font-mono-tech text-white font-bold">
                    MODO LEARN ATIVO PARA {selectedMapping.id}: Pressione agora o botão na Gaomon 1060 Pro ou teclado...
                  </span>
                  <button
                    type="button"
                    onClick={() => onToggleLearn(false)}
                    className="hw-btn px-3 py-1 rounded-lg text-xs font-bold text-red-200 cursor-pointer"
                  >
                    CANCELAR
                  </button>
                </div>
              )}

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                {/* Hardware Visual Map */}
                <div className="lg:col-span-7 bg-[#101218] border border-slate-800 rounded-2xl p-3.5 space-y-3">
                  <div className="flex items-center justify-between text-[10px] font-mono-tech text-slate-400">
                    <span>GAOMON 1060 PRO (12 EXPRESS + 16 SOFT KEYS)</span>
                    <span className="text-amber-400">CLIQUE PARA EDITAR OU TESTAR</span>
                  </div>

                  <div className="grid grid-cols-12 gap-3 bg-[#090a0e] border border-slate-800 rounded-xl p-3">
                    {/* Left Column: K1-K6, Divider, K7-K12 */}
                    <div className="col-span-4 sm:col-span-3 flex flex-col justify-between gap-1.5 border-r border-slate-800 pr-2.5">
                      <div className="space-y-1">
                        {k1to6.map((m) => (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => {
                              onSelectKey(m.id);
                              onTriggerAction(m.action);
                            }}
                            className={`w-full px-2 py-1.5 rounded text-left font-mono-tech text-[10px] flex items-center justify-between cursor-pointer ${
                              selectedKeyId === m.id ? 'hw-btn-amber' : 'hw-btn text-slate-300'
                            }`}
                          >
                            <span className="font-bold">{m.id}</span>
                            <span className="text-[9px] opacity-80 truncate max-w-[42px]">{m.hotkey}</span>
                          </button>
                        ))}
                      </div>

                      <div className="py-1 text-center text-[9px] font-mono-tech text-slate-500 border-y border-slate-800">
                        1060 PRO
                      </div>

                      <div className="space-y-1">
                        {k7to12.map((m) => (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => {
                              onSelectKey(m.id);
                              onTriggerAction(m.action);
                            }}
                            className={`w-full px-2 py-1.5 rounded text-left font-mono-tech text-[10px] flex items-center justify-between cursor-pointer ${
                              selectedKeyId === m.id ? 'hw-btn-amber' : 'hw-btn text-slate-300'
                            }`}
                          >
                            <span className="font-bold">{m.id}</span>
                            <span className="text-[9px] opacity-80 truncate max-w-[42px]">{m.hotkey}</span>
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Right Area: 16 Soft Keys + Active Surface */}
                    <div className="col-span-8 sm:col-span-9 flex flex-col gap-3">
                      <div>
                        <div className="text-[9px] font-mono-tech text-slate-500 mb-1.5">16 SOFT KEYS (TOPO)</div>
                        <div className="grid grid-cols-4 sm:grid-cols-8 gap-1">
                          {softKeys.map((m) => (
                            <button
                              key={m.id}
                              type="button"
                              onClick={() => {
                                onSelectKey(m.id);
                                onTriggerAction(m.action);
                              }}
                              className={`py-1.5 px-1 rounded text-center font-mono-tech text-[10px] cursor-pointer ${
                                selectedKeyId === m.id ? 'hw-btn-amber' : 'hw-btn text-slate-300'
                              }`}
                            >
                              <div className="font-bold">{m.id}</div>
                              <div className="text-[8px] opacity-75 truncate">{m.hotkey}</div>
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="flex-1 min-h-[150px] rounded-xl bg-[#0d0f15] border border-dashed border-amber-500/35 flex flex-col items-center justify-center p-4 text-center">
                        <div className="font-display font-bold text-xs text-amber-300">ÁREA ATIVA DA CANETA</div>
                        <p className="text-[11px] font-mono-tech text-slate-400 mt-1 max-w-xs">
                          Use a caneta diretamente no Kaossilator XY Pad principal para modular Pitch, FM Index, Filtro,
                          Pressão e Inclinação em tempo real.
                        </p>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Mapping Inspector (Uses Rotary Knob instead of Dropdown List!) */}
                <div className="lg:col-span-5 bg-[#101218] border border-slate-800 rounded-2xl p-4 flex flex-col justify-between gap-4">
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <div>
                        <div className="text-[10px] font-mono-tech text-slate-400">BOTÃO SELECIONADO</div>
                        <div className="text-lg font-display font-bold text-amber-400">{selectedMapping.id}</div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onToggleLearn(!learnActive)}
                        className={`px-3 py-2 rounded-lg text-xs font-mono-tech font-bold cursor-pointer ${
                          learnActive ? 'hw-btn-red' : 'hw-btn-emerald'
                        }`}
                      >
                        {learnActive ? 'OUVINDO...' : 'LEARN TECLA'}
                      </button>
                    </div>

                    <div className="bg-[#090a0e] border border-slate-800 rounded-xl p-3 flex items-center justify-between gap-3">
                      <div>
                        <div className="text-[10px] font-mono-tech text-slate-400">ATALHO DE TECLADO CAPTADO</div>
                        <div className="text-sm font-mono-tech font-bold text-white mt-0.5">
                          {selectedMapping.hotkey || 'Nenhum'}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onTriggerAction(selectedMapping.action)}
                        className="hw-btn-amber px-3 py-1.5 rounded-lg text-[11px] font-mono-tech font-bold cursor-pointer"
                      >
                        TESTAR AÇÃO
                      </button>
                    </div>

                    {/* Action Picker via Knob + Stepper */}
                    <div className="bg-[#090a0e] border border-slate-800 rounded-xl p-3 flex items-center justify-between gap-3">
                      <RotaryKnob
                        label="AÇÃO DO BOTÃO"
                        displayValue={currentAction.label}
                        normalized={actionIdx / Math.max(1, TABLET_ACTIONS.length - 1)}
                        accent="amber"
                        size="md"
                        onStep={(delta) => {
                          const next = (actionIdx + delta + TABLET_ACTIONS.length) % TABLET_ACTIONS.length;
                          onUpdateMapping(selectedMapping.id, { action: TABLET_ACTIONS[next].id });
                        }}
                      />
                      <div className="flex-1 space-y-2">
                        <div className="text-[11px] font-mono-tech text-slate-300 font-semibold">
                          {currentAction.label}
                        </div>
                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              const next = (actionIdx - 1 + TABLET_ACTIONS.length) % TABLET_ACTIONS.length;
                              onUpdateMapping(selectedMapping.id, { action: TABLET_ACTIONS[next].id });
                            }}
                            className="hw-btn flex-1 py-1.5 rounded text-xs font-bold cursor-pointer"
                          >
                            ‹ ANT
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const next = (actionIdx + 1) % TABLET_ACTIONS.length;
                              onUpdateMapping(selectedMapping.id, { action: TABLET_ACTIONS[next].id });
                            }}
                            className="hw-btn flex-1 py-1.5 rounded text-xs font-bold cursor-pointer"
                          >
                            PRÓX ›
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-800">
                    <button
                      type="button"
                      onClick={onResetMappings}
                      className="hw-btn flex-1 py-2 rounded-lg text-xs font-mono-tech text-slate-300 cursor-pointer"
                    >
                      RESTAURAR PADRÃO
                    </button>
                    <button
                      type="button"
                      onClick={onExportMappings}
                      className="hw-btn-amber flex-1 py-2 rounded-lg text-xs font-mono-tech font-bold cursor-pointer"
                    >
                      EXPORTAR .JSON
                    </button>
                  </div>
                </div>
              </div>
            </>
          )}

          {section === 'midi' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 bg-[#0d0f15] border border-slate-800 rounded-xl p-3">
                <div className="flex items-center gap-4">
                  <RotaryKnob
                    label="CANAL MIDI IN"
                    displayValue={midiChannelFilter === 0 ? 'ALL' : `CH ${midiChannelFilter}`}
                    normalized={midiChannelFilter / 16}
                    accent="red"
                    size="sm"
                    onStep={onStepMidiChannel}
                  />
                  <div className="text-xs font-mono-tech">
                    <div className="text-slate-400">ÚLTIMA MENSAGEM MIDI</div>
                    <div className="text-emerald-400 font-bold mt-0.5">{midiLastMsg}</div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onRefreshMidi}
                  className="hw-btn-amber px-4 py-2 rounded-lg text-xs font-mono-tech font-bold cursor-pointer"
                >
                  ESCANEAR PORTAS MIDI
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="bg-[#101218] border border-slate-800 rounded-xl p-3 space-y-2">
                  <div className="text-xs font-display font-bold text-amber-400">ENTRADAS MIDI (IN → FM-1 + KAOSS)</div>
                  {midiInputs.length === 0 ? (
                    <p className="text-xs font-mono-tech text-slate-500 py-4">
                      Nenhum controlador MIDI de entrada detectado. Conecte via USB e clique em Escanear.
                    </p>
                  ) : (
                    midiInputs.map((dev) => (
                      <button
                        key={dev.id}
                        type="button"
                        onClick={() => onToggleMidiDevice(dev.id, 'input')}
                        className={`w-full px-3 py-2 rounded-lg text-left text-xs font-mono-tech flex items-center justify-between cursor-pointer ${
                          dev.enabled ? 'hw-btn-emerald' : 'hw-btn text-slate-400'
                        }`}
                      >
                        <span className="truncate">{dev.name}</span>
                        <span>{dev.enabled ? 'ATIVO' : 'OFF'}</span>
                      </button>
                    ))
                  )}
                </div>

                <div className="bg-[#101218] border border-slate-800 rounded-xl p-3 space-y-2">
                  <div className="text-xs font-display font-bold text-red-400">SAÍDAS MIDI (XY PAD → HARDWARE/DAW)</div>
                  {midiOutputs.length === 0 ? (
                    <p className="text-xs font-mono-tech text-slate-500 py-4">
                      Nenhuma saída MIDI detectada.
                    </p>
                  ) : (
                    midiOutputs.map((dev) => (
                      <button
                        key={dev.id}
                        type="button"
                        onClick={() => onToggleMidiDevice(dev.id, 'output')}
                        className={`w-full px-3 py-2 rounded-lg text-left text-xs font-mono-tech flex items-center justify-between cursor-pointer ${
                          dev.enabled ? 'hw-btn-amber' : 'hw-btn text-slate-400'
                        }`}
                      >
                        <span className="truncate">{dev.name}</span>
                        <span>{dev.enabled ? 'ATIVO' : 'OFF'}</span>
                      </button>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
