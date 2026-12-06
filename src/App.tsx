import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  KaossSynthEngine,
  midiToNoteName,
  quantizeXToMidi,
  type ActiveVoice,
  type PenTelemetry,
} from './audio/kaossEngine';
import { Fm1ThreeStage, type CameraPreset, type ThreeStageHandle } from './components/Fm1ThreeStage';
import {
  DEFAULT_GAOMON_MAPPINGS,
  GaomonMidiStudio,
  type MidiDeviceInfo,
  type TabletKeyMapping,
} from './components/GaomonMidiStudio';
import { KaossXyPad } from './components/KaossXyPad';
import { RotaryKnob } from './components/RotaryKnob';
import {
  TouchEmulatedScreen,
  type LcdColorScheme,
  type ScreenTab,
} from './components/TouchEmulatedScreen';
import {
  ARP_PATTERNS,
  FALLBACK_FIRMWARES,
  fetchFm1Catalog,
  KAOSS_PATCH_BANK,
  KEY_NAMES,
  KO1_SCALES,
  PEN_PRESSURE_TARGETS,
  PEN_TILT_TARGETS,
  Y_TARGETS,
  type Fm1FirmwareEntry,
} from './fm1/catalog';
import { Fm1EmulatorBridge } from './fm1/emulatorBridge';
import { inspectFwscPackage, parseDx7Sysex, type KaossPatch } from './fm1/fwsc';

const CLOCKS = [60, 80, 100, 120, 160, 200, 240];
const BAR_OPTIONS = [1, 2, 4, 8];
const GAOMON_STORAGE_KEY = 'kaoss_fm1_gaomon_map_v1';

// Exact 27-key FM-1 layout (C..D+2) matching fm1.glb key indices 0..26 (matrixId 14..40)
const FM1_MINI_KEYS = Array.from({ length: 27 }, (_, semi) => {
  const noteInOct = semi % 12;
  const isBlack = [1, 3, 6, 8, 10].includes(noteInOct);
  const labels = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  return {
    semi,
    matrixId: 14 + semi,
    isBlack,
    label: labels[noteInOct],
  };
});

interface LoopEvent {
  step: number;
  midi: number;
  y: number;
  patchSnapshot?: KaossPatch;
  yTargetSnapshot?: string;
}

interface LoopTrack {
  id: 'A' | 'B' | 'C' | 'D';
  recording: boolean;
  muted: boolean;
  sourceMode: 'empty' | 'kaoss' | 'fm1-audio' | 'hybrid';
  profileLabel: string;
  frozenPatch: KaossPatch | null;
  frozenYTarget: string;
  events: LoopEvent[];
  audioBuffer: AudioBuffer | null;
}

function clonePatch(patch: KaossPatch): KaossPatch {
  return {
    ...patch,
    ops: [
      { ...patch.ops[0] },
      { ...patch.ops[1] },
      { ...patch.ops[2] },
      { ...patch.ops[3] },
    ],
  };
}

function createEmptyTrack(id: 'A' | 'B' | 'C' | 'D'): LoopTrack {
  return {
    id,
    recording: false,
    muted: false,
    sourceMode: 'empty',
    profileLabel: 'VAZIA',
    frozenPatch: null,
    frozenYTarget: 'fmIndex',
    events: [],
    audioBuffer: null,
  };
}

const QWERTY_MAP: Record<string, number> = {
  z: 0,
  s: 1,
  x: 2,
  d: 3,
  c: 4,
  v: 5,
  g: 6,
  b: 7,
  h: 8,
  n: 9,
  j: 10,
  m: 11,
  ',': 12,
  q: 12,
  '2': 13,
  w: 14,
  '3': 15,
  e: 16,
  r: 17,
  '5': 18,
  t: 19,
  '6': 20,
  y: 21,
  '7': 22,
  u: 23,
  i: 24,
  '9': 25,
  o: 26,
  '0': 27,
  p: 28,
};

export default function App() {
  const initialParams = useMemo(() => new URLSearchParams(window.location.search), []);

  // Power & Audio/Emulator Core
  const [poweredOn, setPoweredOn] = useState(false);
  const [emuStatus, setEmuStatus] = useState<'idle' | 'loading' | 'running' | 'error'>('idle');
  const [emuDetail, setEmuDetail] = useState('Aguardando Power On para bootar CPU pi32v2');
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // Individual Engine Bypass (Separates FM-1 vs Kaossilator libraries so there is zero conflict)
  const [fm1Bypass, setFm1Bypass] = useState(false);
  const [kaossBypass, setKaossBypass] = useState(false);

  // Firmware Catalog & Selection
  const [firmwares, setFirmwares] = useState<Fm1FirmwareEntry[]>(FALLBACK_FIRMWARES);
  const [catalogFromRemote, setCatalogFromRemote] = useState(false);
  const [currentFwId, setCurrentFwId] = useState<string>(initialParams.get('fw') || 'loom');
  const [mhz, setMhz] = useState<number>(() => {
    const q = Number(initialParams.get('mhz'));
    return CLOCKS.includes(q) ? q : 100;
  });
  const [syxBankBytes, setSyxBankBytes] = useState<Uint8Array | null>(null);

  // Synth Patches & Sound Engine
  const [patches, setPatches] = useState<KaossPatch[]>(KAOSS_PATCH_BANK);
  const [patchIndex, setPatchIndex] = useState(0);
  const [keyIndex, setKeyIndex] = useState(0); // C
  const [scaleIndex, setScaleIndex] = useState(0); // Minor
  const [baseOctave, setBaseOctave] = useState(3);
  const [octaveSpan, setOctaveSpan] = useState(2);
  const [noteHold, setNoteHold] = useState(false);
  const [yTargetIndex, setYTargetIndex] = useState(0);
  const [masterVolume, setMasterVolume] = useState(0.82);
  const [emuGain, setEmuGain] = useState(0.85);
  const [synthMix, setSynthMix] = useState(0.82);

  // Arpeggiator & Tempo
  const [bpm, setBpm] = useState(124);
  const [arpEnabled, setArpEnabled] = useState(false);
  const [arpPatternIndex, setArpPatternIndex] = useState(0);
  const [arpGate, setArpGate] = useState(0.65);

  // Looper (Audio PCM for FM-1 + Frozen Snapshot for Kaossilator)
  const [loopPlaying, setLoopPlaying] = useState(false);
  const [loopBarsIndex, setLoopBarsIndex] = useState(1); // 2 bars
  const [currentStep, setCurrentStep] = useState(0);
  const [tracks, setTracks] = useState<LoopTrack[]>([
    createEmptyTrack('A'),
    createEmptyTrack('B'),
    createEmptyTrack('C'),
    createEmptyTrack('D'),
  ]);

  // 3D Stage, 27-Key Visuals & Touch Screen State
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>('studio');
  const [screenTab, setScreenTab] = useState<ScreenTab>('fm1');
  const [lcdScheme, setLcdScheme] = useState<LcdColorScheme>('native');
  const [lcdFrame, setLcdFrame] = useState<Uint16Array | null>(null);
  const [vuLevel, setVuLevel] = useState(0);
  const [currentNoteLabel, setCurrentNoteLabel] = useState('---');
  const [activeMiniKeys, setActiveMiniKeys] = useState<number[]>([]);

  // XY Pad & Stylus Telemetry
  const [xyActive, setXyActive] = useState(false);
  const [xyX, setXyX] = useState(0.5);
  const [xyY, setXyY] = useState(0.5);
  const [penPressureTargetIndex, setPenPressureTargetIndex] = useState(0);
  const [penTiltTargetIndex, setPenTiltTargetIndex] = useState(0);
  const [penTelemetry, setPenTelemetry] = useState({
    active: false,
    x: 0.5,
    y: 0.5,
    pressure: 0,
    tiltX: 0,
    tiltY: 0,
    buttons: 0,
    pointerType: 'mouse',
  });

  // Gaomon 1060 Pro & Web MIDI Studio Modal
  const [studioOpen, setStudioOpen] = useState(false);
  const [selectedTabletKeyId, setSelectedTabletKeyId] = useState('K1');
  const [learnActive, setLearnActive] = useState(false);
  const [lastRawSignal, setLastRawSignal] = useState('AGUARDANDO...');
  const [mappings, setMappings] = useState<TabletKeyMapping[]>(() => {
    try {
      const saved = localStorage.getItem(GAOMON_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {
      // ignore storage errors
    }
    return DEFAULT_GAOMON_MAPPINGS;
  });

  const [midiDevices, setMidiDevices] = useState<MidiDeviceInfo[]>([]);
  const [midiChannelFilter, setMidiChannelFilter] = useState(0); // 0 = ALL
  const [midiLastMsg, setMidiLastMsg] = useState('Nenhuma atividade MIDI ainda');

  // Mutable Hardware Refs
  const stageRef = useRef<ThreeStageHandle | null>(null);
  const synthRef = useRef<KaossSynthEngine | null>(null);
  const bridgeRef = useRef<Fm1EmulatorBridge | null>(null);
  const activePadVoiceRef = useRef<ActiveVoice | null>(null);
  const activePadMidiRef = useRef<number | null>(null);
  const qwertyVoicesRef = useRef<Map<string, { midi: number; voice: ActiveVoice | null }>>(new Map());
  const midiVoicesRef = useRef<Map<number, ActiveVoice | null>>(new Map());
  const tapHistoryRef = useRef<number[]>([]);
  const downMatrixRef = useRef(new Uint8Array(64));
  const ledsMatrixRef = useRef<Float32Array | null>(null);
  const encClicksRef = useRef(new Int32Array(8));
  const potRef = useRef(840);
  const midiAccessRef = useRef<MIDIAccess | null>(null);
  const midiOutputsRef = useRef<Map<string, MIDIOutput>>(new Map());
  const enabledMidiOutIdsRef = useRef<Set<string>>(new Set());
  const enabledMidiInIdsRef = useRef<Set<string>>(new Set());
  const arpStepRef = useRef(0);
  const stepRef = useRef(0);
  const tracksRef = useRef(tracks);
  const loopPlayingRef = useRef(loopPlaying);

  useEffect(() => {
    tracksRef.current = tracks;
  }, [tracks]);

  useEffect(() => {
    loopPlayingRef.current = loopPlaying;
  }, [loopPlaying]);

  const currentFw = useMemo(
    () => firmwares.find((f) => f.id === currentFwId || f.hub === currentFwId) || firmwares[0] || FALLBACK_FIRMWARES[0],
    [firmwares, currentFwId],
  );
  const currentPatch = patches[patchIndex] || KAOSS_PATCH_BANK[0];
  const currentScale = KO1_SCALES[scaleIndex] || KO1_SCALES[0];
  const currentYTarget = Y_TARGETS[yTargetIndex]?.id || 'fmIndex';
  const currentPenPressDest = PEN_PRESSURE_TARGETS[penPressureTargetIndex]?.id || 'fmAndVol';
  const currentPenTiltDest = PEN_TILT_TARGETS[penTiltTargetIndex]?.id || 'resAndDrive';
  const currentArpPattern = ARP_PATTERNS[arpPatternIndex]?.id || 'up16';
  const loopBars = BAR_OPTIONS[loopBarsIndex] || 2;
  const totalSteps = loopBars * 16;

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
  }, []);

  useEffect(() => {
    if (!toastMsg) return;
    const t = setTimeout(() => setToastMsg(null), 2600);
    return () => clearTimeout(t);
  }, [toastMsg]);

  // Persist Gaomon mappings
  useEffect(() => {
    try {
      localStorage.setItem(GAOMON_STORAGE_KEY, JSON.stringify(mappings));
    } catch {
      // ignore
    }
  }, [mappings]);

  // Sync URL query params (?fw=...&mhz=...)
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    q.set('fw', currentFw.id);
    q.set('mhz', String(mhz));
    window.history.replaceState(null, '', `?${q.toString()}`);
  }, [currentFw.id, mhz]);

  // Fetch live FM-1 Firmware Library on mount
  useEffect(() => {
    let alive = true;
    void fetchFm1Catalog().then(({ firmwares: list, fromRemote }) => {
      if (!alive) return;
      setFirmwares(list);
      setCatalogFromRemote(fromRemote);
    });
    return () => {
      alive = false;
    };
  }, []);

  // Initialize Synth & Bridge instances once
  if (!synthRef.current) {
    synthRef.current = new KaossSynthEngine();
  }
  if (!bridgeRef.current) {
    bridgeRef.current = new Fm1EmulatorBridge({
      onStatus: (status, detail) => {
        setEmuStatus(status);
        setEmuDetail(detail);
      },
      onFrame: (frame) => {
        ledsMatrixRef.current = frame.leds;
        if (frame.lcd) {
          setLcdFrame(frame.lcd);
          stageRef.current?.updateLcd(frame.lcd);
        }
        stageRef.current?.updateState({
          down: downMatrixRef.current,
          leds: frame.leds,
          encClicks: encClicksRef.current,
          pot: potRef.current,
          xyActive,
          xyX,
          xyY,
          fm1Bypassed: fm1Bypass,
          kaossBypassed: kaossBypass,
        });
      },
      onAudioCaptured: (captureId, buffer) => {
        const targetId = captureId as 'A' | 'B' | 'C' | 'D';
        setTracks((prev) =>
          prev.map((tr) =>
            tr.id === targetId
              ? {
                  ...tr,
                  recording: false,
                  audioBuffer: buffer,
                  sourceMode: tr.events.length > 0 ? 'hybrid' : 'fm1-audio',
                }
              : tr,
          ),
        );
        if (loopPlayingRef.current) {
          const track = tracksRef.current.find((t) => t.id === targetId);
          if (!track?.muted) {
            synthRef.current?.playAudioLoopBuffer(targetId, buffer, 0.92, 0);
          }
        }
        setToastMsg(`Pista ${targetId}: áudio FM-1 gravado (${buffer.duration.toFixed(1)}s)`);
      },
    });
  }

  useEffect(() => {
    return () => {
      synthRef.current?.stopAllAudioLoops();
      bridgeRef.current?.dispose();
    };
  }, []);

  // Sync Patch FX & Mix
  useEffect(() => {
    synthRef.current?.applyPatchFx(
      currentPatch,
      { yAxisTarget: currentYTarget, masterVolume, synthMix },
      bpm,
    );
  }, [currentPatch, currentYTarget, masterVolume, synthMix, bpm]);

  useEffect(() => {
    synthRef.current?.setMasterAndMix(masterVolume, synthMix);
    bridgeRef.current?.setGain(emuGain * masterVolume);
  }, [masterVolume, synthMix, emuGain]);

  // Sync Bypass state with FM-1 Bridge & 3D Stage
  useEffect(() => {
    bridgeRef.current?.setBypass(fm1Bypass);
    stageRef.current?.updateState({
      down: downMatrixRef.current,
      leds: ledsMatrixRef.current,
      encClicks: encClicksRef.current,
      pot: potRef.current,
      xyActive,
      xyX,
      xyY,
      fm1Bypassed: fm1Bypass,
      kaossBypassed: kaossBypass,
    });
  }, [fm1Bypass, kaossBypass, xyActive, xyX, xyY]);

  // Release live Kaoss voices if Kaoss gets bypassed
  useEffect(() => {
    if (kaossBypass) {
      activePadVoiceRef.current?.release();
      activePadVoiceRef.current = null;
      for (const [, held] of qwertyVoicesRef.current) {
        held.voice?.release();
      }
      for (const [, v] of midiVoicesRef.current) {
        v?.release();
      }
    }
  }, [kaossBypass]);

  // Sync Audio Loop Buffers with Play/Stop and Track Mute state
  useEffect(() => {
    const synth = synthRef.current;
    if (!synth) return;
    if (!loopPlaying) {
      synth.stopAllAudioLoops();
      return;
    }
    for (const tr of tracks) {
      if (tr.audioBuffer && !tr.recording) {
        const targetGain = tr.muted ? 0 : 0.92;
        synth.setAudioLoopGain(tr.id, targetGain);
      } else if (tr.recording) {
        synth.stopAudioLoop(tr.id);
      }
    }
  }, [loopPlaying, tracks]);

  // VU Meter polling
  useEffect(() => {
    if (!poweredOn) return;
    let raf = 0;
    const poll = () => {
      const lvl = synthRef.current?.readPeakLevel() || 0;
      setVuLevel((prev) => prev * 0.7 + lvl * 0.3);
      raf = requestAnimationFrame(poll);
    };
    raf = requestAnimationFrame(poll);
    return () => cancelAnimationFrame(raf);
  }, [poweredOn]);

  // Helper: Send MIDI to FM-1 WASM (when not bypassed) and external MIDI Out ports
  const sendMidiEverywhere = useCallback(
    (bytes: number[]) => {
      if (!fm1Bypass) {
        bridgeRef.current?.sendMidi(bytes);
      }
      for (const outId of enabledMidiOutIdsRef.current) {
        const out = midiOutputsRef.current.get(outId);
        try {
          out?.send(bytes);
        } catch {
          // ignore disconnected device
        }
      }
    },
    [fm1Bypass],
  );

  const bootSelectedFirmware = useCallback(
    async (fwOverride?: Fm1FirmwareEntry, mhzOverride?: number, syxOverride?: Uint8Array | null) => {
      const synth = synthRef.current!;
      const ctx = synth.init();
      setPoweredOn(true);
      const targetFw = fwOverride || currentFw;
      const targetMhz = mhzOverride ?? mhz;
      try {
        await bridgeRef.current?.bootFirmware(ctx, targetFw, targetMhz, syxOverride ?? syxBankBytes);
        bridgeRef.current?.setGain(emuGain * masterVolume);
        bridgeRef.current?.setBypass(fm1Bypass);
        showToast(`Booting ${targetFw.name} @ ${Math.max(targetMhz, targetFw.minMhz || 0)} MHz`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Falha ao iniciar firmware';
        setEmuStatus('error');
        setEmuDetail(msg);
        showToast(`Modo híbrido ativo (${msg})`);
      }
    },
    [currentFw, mhz, syxBankBytes, emuGain, masterVolume, fm1Bypass, showToast],
  );

  const handlePowerOn = useCallback(() => {
    void bootSelectedFirmware();
  }, [bootSelectedFirmware]);

  // Record helper when pressing notes on piano / QWERTY / MIDI while Looper REC is armed
  const recordNoteIntoArmedTracks = useCallback(
    (midi: number, yVal: number) => {
      if (!loopPlayingRef.current || kaossBypass) return;
      const snap = clonePatch(currentPatch);
      setTracks((prev) =>
        prev.map((tr) =>
          tr.recording
            ? {
                ...tr,
                sourceMode: tr.audioBuffer ? 'hybrid' : 'kaoss',
                events: [
                  ...tr.events.filter((ev) => ev.step !== stepRef.current),
                  {
                    step: stepRef.current,
                    midi,
                    y: yVal,
                    patchSnapshot: snap,
                    yTargetSnapshot: currentYTarget,
                  },
                ],
              }
            : tr,
        ),
      );
    },
    [kaossBypass, currentPatch, currentYTarget],
  );

  // Handle FM-1 Hardware Buttons (0..13) and 27 Piano Keys (14..40)
  const handleFm1Key = useCallback(
    (matrixId: number, down: boolean) => {
      downMatrixRef.current[matrixId] = down ? 1 : 0;

      // Navigation/Panel buttons 0..13 always reach FM-1 CPU; musical keys 14..40 only reach FM-1 if not bypassed
      if (matrixId < 14 || !fm1Bypass) {
        bridgeRef.current?.setKey(matrixId, down);
      }

      if (matrixId >= 14 && matrixId <= 40) {
        setActiveMiniKeys((prev) =>
          down ? (prev.includes(matrixId) ? prev : [...prev, matrixId]) : prev.filter((k) => k !== matrixId),
        );
      }

      stageRef.current?.updateState({
        down: downMatrixRef.current,
        leds: ledsMatrixRef.current,
        encClicks: encClicksRef.current,
        pot: potRef.current,
        xyActive,
        xyX,
        xyY,
        fm1Bypassed: fm1Bypass,
        kaossBypassed: kaossBypass,
      });

      // Trigger Kaoss FM Synth ONLY if Kaoss is NOT bypassed
      if (matrixId >= 14 && matrixId <= 40 && !kaossBypass) {
        if (!poweredOn) {
          synthRef.current?.init();
          setPoweredOn(true);
        }
        const midi = (baseOctave + 1) * 12 + (matrixId - 14);
        if (down) {
          setCurrentNoteLabel(midiToNoteName(midi));
          synthRef.current?.triggerVoice(
            midi,
            0.85,
            xyY,
            currentPatch,
            { yAxisTarget: currentYTarget, masterVolume, synthMix },
            {
              active: false,
              pressure: 1,
              tiltX: 0,
              tiltY: 0,
              pressureTarget: currentPenPressDest,
              tiltTarget: currentPenTiltDest,
            },
            0.45,
          );
          recordNoteIntoArmedTracks(midi, xyY);
        }
      } else if (matrixId >= 14 && matrixId <= 40 && down) {
        const midi = (baseOctave + 1) * 12 + (matrixId - 14);
        setCurrentNoteLabel(midiToNoteName(midi));
      }
    },
    [
      poweredOn,
      baseOctave,
      xyActive,
      xyX,
      xyY,
      fm1Bypass,
      kaossBypass,
      currentPatch,
      currentYTarget,
      masterVolume,
      synthMix,
      currentPenPressDest,
      currentPenTiltDest,
      recordNoteIntoArmedTracks,
    ],
  );

  const handleFm1Encoder = useCallback(
    (encIndex: number, deltaClicks: number) => {
      encClicksRef.current[encIndex] += deltaClicks;
      bridgeRef.current?.turnEncoder(encIndex, deltaClicks);
      stageRef.current?.updateState({
        down: downMatrixRef.current,
        leds: ledsMatrixRef.current,
        encClicks: encClicksRef.current,
        pot: potRef.current,
        xyActive,
        xyX,
        xyY,
        fm1Bypassed: fm1Bypass,
        kaossBypassed: kaossBypass,
      });
    },
    [xyActive, xyX, xyY, fm1Bypass, kaossBypass],
  );

  const handleFm1Pot = useCallback(
    (val: number) => {
      potRef.current = Math.max(0, Math.min(1023, Math.round(val)));
      bridgeRef.current?.setPot(potRef.current);
      setMasterVolume(potRef.current / 1023);
      stageRef.current?.updateState({
        down: downMatrixRef.current,
        leds: ledsMatrixRef.current,
        encClicks: encClicksRef.current,
        pot: potRef.current,
        xyActive,
        xyX,
        xyY,
        fm1Bypassed: fm1Bypass,
        kaossBypassed: kaossBypass,
      });
    },
    [xyActive, xyX, xyY, fm1Bypass, kaossBypass],
  );

  const handleFm1ButtonPulse = useCallback(
    (matrixId: number) => {
      handleFm1Key(matrixId, true);
      setTimeout(() => handleFm1Key(matrixId, false), 140);
    },
    [handleFm1Key],
  );

  // Release held XY note cleanly
  const releasePadVoice = useCallback(() => {
    if (activePadVoiceRef.current) {
      activePadVoiceRef.current.release();
      activePadVoiceRef.current = null;
    }
    if (activePadMidiRef.current !== null) {
      sendMidiEverywhere([0x80, activePadMidiRef.current, 0]);
      activePadMidiRef.current = null;
    }
  }, [sendMidiEverywhere]);

  // Kaossilator XY Pad Event (respects Bypass separation + records snapshots to Looper)
  const handleXyPadEvent = useCallback(
    (
      phase: 'start' | 'move' | 'end',
      x: number,
      y: number,
      meta: { pointerType: string; pressure: number; tiltX: number; tiltY: number; buttons: number },
    ) => {
      if (!poweredOn) {
        synthRef.current?.init();
        setPoweredOn(true);
      }

      const isPen = meta.pointerType === 'pen';
      const pen: PenTelemetry = {
        active: isPen,
        pressure: meta.pressure,
        tiltX: meta.tiltX,
        tiltY: meta.tiltY,
        pressureTarget: currentPenPressDest,
        tiltTarget: currentPenTiltDest,
      };

      setPenTelemetry({
        active: phase !== 'end' && isPen,
        x,
        y,
        pressure: meta.pressure,
        tiltX: meta.tiltX,
        tiltY: meta.tiltY,
        buttons: meta.buttons,
        pointerType: meta.pointerType,
      });

      if (phase === 'end') {
        if (!noteHold) {
          setXyActive(false);
          releasePadVoice();
        }
        return;
      }

      setXyActive(true);
      setXyX(x);
      setXyY(y);

      const midi = quantizeXToMidi(x, keyIndex, currentScale.id, baseOctave, octaveSpan);
      setCurrentNoteLabel(midiToNoteName(midi));

      // Send MIDI CC74 & CC1 (FM-1 WASM only receives if !fm1Bypass)
      sendMidiEverywhere([0xb0, 74, Math.round(y * 127)]);
      if (isPen) {
        sendMidiEverywhere([0xb0, 1, Math.round(meta.pressure * 127)]);
      }

      if (arpEnabled) {
        return;
      }

      if (phase === 'start' || (!activePadVoiceRef.current && !kaossBypass) || activePadMidiRef.current === null) {
        releasePadVoice();
        activePadMidiRef.current = midi;
        sendMidiEverywhere([0x90, midi, Math.max(40, Math.round((isPen ? meta.pressure : 0.85) * 127))]);
        if (!kaossBypass) {
          activePadVoiceRef.current =
            synthRef.current?.triggerVoice(
              midi,
              0.88,
              y,
              currentPatch,
              { yAxisTarget: currentYTarget, masterVolume, synthMix },
              pen,
              null,
            ) || null;
        }
      } else {
        if (activePadMidiRef.current !== midi) {
          if (activePadMidiRef.current !== null) {
            sendMidiEverywhere([0x80, activePadMidiRef.current, 0]);
          }
          activePadMidiRef.current = midi;
          sendMidiEverywhere([0x90, midi, 108]);
        }
        if (!kaossBypass) {
          activePadVoiceRef.current?.updatePitchAndY(midi, y, pen);
        }
      }

      recordNoteIntoArmedTracks(midi, y);
    },
    [
      poweredOn,
      noteHold,
      keyIndex,
      currentScale.id,
      baseOctave,
      octaveSpan,
      arpEnabled,
      kaossBypass,
      currentPatch,
      currentYTarget,
      masterVolume,
      synthMix,
      currentPenPressDest,
      currentPenTiltDest,
      releasePadVoice,
      sendMidiEverywhere,
      recordNoteIntoArmedTracks,
    ],
  );

  // Toggle REC on Looper track (captures FM-1 PCM audio AND/OR frozen Kaoss snapshot)
  const toggleTrackRecord = useCallback(
    (trackId: 'A' | 'B' | 'C' | 'D') => {
      const ctx = synthRef.current?.init();
      setPoweredOn(true);
      const existing = tracksRef.current.find((t) => t.id === trackId);
      const willRecord = !existing?.recording;

      if (!willRecord) {
        // Stopping recording early
        bridgeRef.current?.stopAudioCapture(false);
        setTracks((prev) =>
          prev.map((tr) => (tr.id === trackId ? { ...tr, recording: false } : tr)),
        );
        return;
      }

      // Starting fresh recording on this track
      synthRef.current?.stopAudioLoop(trackId);
      setLoopPlaying(true);

      const loopDurationSec = (60 / bpm / 4) * totalSteps;
      const snapPatch = clonePatch(currentPatch);
      const activeMode: LoopTrack['sourceMode'] =
        !fm1Bypass && !kaossBypass
          ? 'hybrid'
          : !fm1Bypass
            ? 'fm1-audio'
            : !kaossBypass
              ? 'kaoss'
              : 'empty';

      const profileLabel =
        activeMode === 'hybrid'
          ? `${currentFw.name.slice(0, 8)}+${currentPatch.name.slice(0, 8)}`
          : activeMode === 'fm1-audio'
            ? `${currentFw.name.slice(0, 12)} (ÁUDIO)`
            : activeMode === 'kaoss'
              ? `${currentPatch.name.slice(0, 14)}`
              : 'SILENCIADO';

      setTracks((prev) =>
        prev.map((tr) =>
          tr.id === trackId
            ? {
                ...tr,
                recording: true,
                muted: false,
                sourceMode: activeMode,
                profileLabel,
                frozenPatch: snapPatch,
                frozenYTarget: currentYTarget,
                events: [],
                audioBuffer: null,
              }
            : tr,
        ),
      );

      if (!fm1Bypass && ctx) {
        bridgeRef.current?.startAudioCapture(trackId, loopDurationSec);
        showToast(`Gravando áudio FM-1 (${currentFw.name}) na Pista ${trackId}`);
      } else if (!kaossBypass) {
        showToast(`Gravando preset Kaoss (${currentPatch.name}) na Pista ${trackId}`);
      } else {
        showToast('Ative FM-1 ou Kaoss para gravar timbre na pista');
      }
    },
    [bpm, totalSteps, currentPatch, fm1Bypass, kaossBypass, currentFw.name, currentYTarget, showToast],
  );

  // Master Clock: Gate Arpeggiator + 4-Track Loop Playback (preserving per-track frozen snapshot & PCM buffers)
  useEffect(() => {
    if (!poweredOn || (!arpEnabled && !loopPlaying)) return;

    const stepMs = (60 / bpm / 4) * 1000;
    const timer = setInterval(() => {
      const step = (stepRef.current + 1) % totalSteps;
      stepRef.current = step;
      setCurrentStep(step);

      // Re-sync any unmuted PCM audio tracks seamlessly at bar boundary step 0 if needed
      if (loopPlaying && step === 0) {
        for (const tr of tracksRef.current) {
          if (tr.audioBuffer && !tr.recording && !tr.muted) {
            synthRef.current?.playAudioLoopBuffer(tr.id, tr.audioBuffer, 0.92, 0);
          }
        }
      }

      // Gate Arpeggiator
      if (arpEnabled && xyActive) {
        const rootMidi = quantizeXToMidi(xyX, keyIndex, currentScale.id, baseOctave, octaveSpan);
        const intervals = currentScale.intervals;
        const pat = currentArpPattern;
        const idx = arpStepRef.current++;
        let offset = 0;

        if (pat === 'up16') {
          offset = intervals[idx % intervals.length] + Math.floor((idx % (intervals.length * 2)) / intervals.length) * 12;
        } else if (pat === 'down16') {
          const rev = intervals.length - 1 - (idx % intervals.length);
          offset = intervals[rev];
        } else if (pat === 'updown') {
          const seq = [...intervals, ...intervals.slice(0, -1).reverse()];
          offset = seq[idx % Math.max(1, seq.length)];
        } else if (pat === 'acid') {
          offset = idx % 4 === 0 ? 0 : idx % 4 === 2 ? 12 : intervals[idx % intervals.length];
        } else if (pat === 'chordPulse') {
          offset = [0, 4, 7, 12][idx % 4];
        } else if (pat === 'euclid') {
          if (idx % 3 === 0 || idx % 5 === 0) offset = intervals[idx % intervals.length];
          else return;
        } else if (pat === 'random') {
          offset = intervals[Math.floor(Math.random() * intervals.length)] + (Math.random() > 0.65 ? 12 : 0);
        } else {
          offset = intervals[idx % intervals.length];
        }

        const arpMidi = Math.max(24, Math.min(108, rootMidi + offset));
        const durSec = Math.max(0.04, (stepMs / 1000) * arpGate);
        setCurrentNoteLabel(midiToNoteName(arpMidi));
        sendMidiEverywhere([0x90, arpMidi, 105]);
        setTimeout(() => sendMidiEverywhere([0x80, arpMidi, 0]), durSec * 1000);

        if (!kaossBypass) {
          synthRef.current?.triggerVoice(
            arpMidi,
            0.86,
            xyY,
            currentPatch,
            { yAxisTarget: currentYTarget, masterVolume, synthMix },
            {
              active: penTelemetry.active,
              pressure: penTelemetry.pressure,
              tiltX: penTelemetry.tiltX,
              tiltY: penTelemetry.tiltY,
              pressureTarget: currentPenPressDest,
              tiltTarget: currentPenTiltDest,
            },
            durSec,
          );
        }
      }

      // 4-Track Loop Snapshot Playback (completely immune to live preset changes or Kaoss Bypass!)
      if (loopPlaying) {
        for (const tr of tracksRef.current) {
          if (tr.muted) continue;
          for (const ev of tr.events) {
            if (ev.step === step) {
              const dur = Math.max(0.08, (stepMs / 1000) * 0.85);
              const patchToPlay = ev.patchSnapshot || tr.frozenPatch || currentPatch;
              const yDestToPlay = ev.yTargetSnapshot || tr.frozenYTarget || currentYTarget;
              synthRef.current?.triggerVoice(
                ev.midi,
                0.78,
                ev.y,
                patchToPlay,
                {
                  yAxisTarget: yDestToPlay,
                  masterVolume,
                  synthMix: 0.85,
                  isolatedSnapshot: true,
                },
                {
                  active: false,
                  pressure: 1,
                  tiltX: 0,
                  tiltY: 0,
                  pressureTarget: currentPenPressDest,
                  tiltTarget: currentPenTiltDest,
                },
                dur,
              );
            }
          }
        }
      }
    }, stepMs);

    return () => clearInterval(timer);
  }, [
    poweredOn,
    arpEnabled,
    loopPlaying,
    bpm,
    totalSteps,
    xyActive,
    xyX,
    xyY,
    keyIndex,
    currentScale,
    baseOctave,
    octaveSpan,
    currentArpPattern,
    arpGate,
    kaossBypass,
    currentPatch,
    currentYTarget,
    masterVolume,
    synthMix,
    penTelemetry,
    currentPenPressDest,
    currentPenTiltDest,
    sendMidiEverywhere,
  ]);

  // Panic (All Sound Off)
  const handlePanic = useCallback(() => {
    synthRef.current?.panic();
    synthRef.current?.stopAllAudioLoops();
    setLoopPlaying(false);
    releasePadVoice();
    setXyActive(false);
    setNoteHold(false);
    for (let n = 0; n < 128; n++) {
      if (midiVoicesRef.current.has(n)) {
        midiVoicesRef.current.get(n)?.release();
      }
    }
    midiVoicesRef.current.clear();
    sendMidiEverywhere([0xb0, 123, 0]);
    showToast('MIDI Panic: Todas as notas e loops silenciados');
  }, [releasePadVoice, sendMidiEverywhere, showToast]);

  // Apply quick source preset ('emu' = Só FM-1, 'hybrid' = Híbrido, 'kaoss' = Só Kaoss)
  const handleSetEnginePreset = useCallback(
    (preset: 'hybrid' | 'emu' | 'kaoss') => {
      if (preset === 'emu') {
        setFm1Bypass(false);
        setKaossBypass(true);
        setEmuGain(1.0);
        showToast('Modo SÓ FM-1 ativado (Kaoss em Bypass)');
      } else if (preset === 'kaoss') {
        setFm1Bypass(true);
        setKaossBypass(false);
        setSynthMix(1.0);
        showToast('Modo SÓ KAOSS ativado (FM-1 em Bypass)');
      } else {
        setFm1Bypass(false);
        setKaossBypass(false);
        setEmuGain(0.85);
        setSynthMix(0.82);
        showToast('Modo HÍBRIDO ativado (FM-1 + Kaoss ativos)');
      }
    },
    [showToast],
  );

  // Action Dispatcher (used by Gaomon 1060 Pro buttons + Touch Screen)
  const handleAction = useCallback(
    (actionId: string) => {
      switch (actionId) {
        case 'bootFw':
          void bootSelectedFirmware();
          break;
        case 'prevFw': {
          const i = firmwares.findIndex((f) => f.id === currentFw.id);
          const next = firmwares[(i - 1 + firmwares.length) % firmwares.length];
          if (next) setCurrentFwId(next.id);
          break;
        }
        case 'nextFw': {
          const i = firmwares.findIndex((f) => f.id === currentFw.id);
          const next = firmwares[(i + 1) % firmwares.length];
          if (next) setCurrentFwId(next.id);
          break;
        }
        case 'prevPatch':
          setPatchIndex((i) => (i - 1 + patches.length) % patches.length);
          break;
        case 'nextPatch':
          setPatchIndex((i) => (i + 1) % patches.length);
          break;
        case 'toggleHold':
          setNoteHold((h) => {
            if (h) {
              setXyActive(false);
              releasePadVoice();
            }
            return !h;
          });
          break;
        case 'toggleArp':
          setArpEnabled((a) => !a);
          break;
        case 'tapTempo': {
          const now = performance.now();
          const hist = tapHistoryRef.current.filter((t) => now - t < 2200);
          hist.push(now);
          tapHistoryRef.current = hist;
          if (hist.length >= 2) {
            let sum = 0;
            for (let i = 1; i < hist.length; i++) sum += hist[i] - hist[i - 1];
            const avg = sum / (hist.length - 1);
            setBpm(Math.max(60, Math.min(200, Math.round(60000 / avg))));
          }
          break;
        }
        case 'octDown':
          setBaseOctave((o) => Math.max(1, o - 1));
          break;
        case 'octUp':
          setBaseOctave((o) => Math.min(5, o + 1));
          break;
        case 'prevScale':
          setScaleIndex((i) => (i - 1 + KO1_SCALES.length) % KO1_SCALES.length);
          break;
        case 'nextScale':
          setScaleIndex((i) => (i + 1) % KO1_SCALES.length);
          break;
        case 'prevKey':
          setKeyIndex((i) => (i + 11) % 12);
          break;
        case 'nextKey':
          setKeyIndex((i) => (i + 1) % 12);
          break;
        case 'loopPlayStop':
          setLoopPlaying((p) => !p);
          break;
        case 'loopRecA':
        case 'loopRecB':
        case 'loopRecC':
        case 'loopRecD': {
          const targetId = actionId.slice(-1) as 'A' | 'B' | 'C' | 'D';
          toggleTrackRecord(targetId);
          break;
        }
        case 'fm1Home':
          handleFm1ButtonPulse(8);
          break;
        case 'fm1Edit':
          handleFm1ButtonPulse(6);
          break;
        case 'fm1Arp':
          handleFm1ButtonPulse(10);
          break;
        case 'fm1Seq':
          handleFm1ButtonPulse(11);
          break;
        case 'fm1Play':
          handleFm1ButtonPulse(12);
          break;
        case 'fm1Rec':
          handleFm1ButtonPulse(13);
          break;
        case 'bypassFm1':
          setFm1Bypass((b) => !b);
          break;
        case 'bypassKaoss':
          setKaossBypass((b) => !b);
          break;
        case 'panic':
          handlePanic();
          break;
        default:
          break;
      }
    },
    [
      bootSelectedFirmware,
      firmwares,
      currentFw.id,
      patches.length,
      releasePadVoice,
      toggleTrackRecord,
      handleFm1ButtonPulse,
      handlePanic,
    ],
  );

  // Web MIDI Setup & Live Port Scanning
  const refreshMidi = useCallback(async () => {
    if (!navigator.requestMIDIAccess) {
      setMidiLastMsg('Web MIDI não suportado neste navegador');
      return;
    }
    try {
      const access = await navigator.requestMIDIAccess({ sysex: false });
      midiAccessRef.current = access;

      const syncPorts = () => {
        const list: MidiDeviceInfo[] = [];
        midiOutputsRef.current.clear();

        access.inputs.forEach((input) => {
          if (!enabledMidiInIdsRef.current.has(input.id)) {
            enabledMidiInIdsRef.current.add(input.id);
          }
          input.onmidimessage = (ev: MIDIMessageEvent) => {
            if (!enabledMidiInIdsRef.current.has(input.id) || !ev.data) return;
            const bytes = Array.from(ev.data);
            const status = bytes[0];
            const cmd = status & 0xf0;
            const ch = (status & 0x0f) + 1;
            if (midiChannelFilter > 0 && ch !== midiChannelFilter) return;

            if (!fm1Bypass) {
              bridgeRef.current?.sendMidi(bytes);
            }

            const d1 = bytes[1] ?? 0;
            const d2 = bytes[2] ?? 0;
            if (cmd === 0x90 && d2 > 0) {
              setMidiLastMsg(`NOTE ON ${midiToNoteName(d1)} (CH ${ch}, VEL ${d2})`);
              setCurrentNoteLabel(midiToNoteName(d1));
              if (!kaossBypass) {
                const prev = midiVoicesRef.current.get(d1);
                prev?.release();
                const v = synthRef.current?.triggerVoice(
                  d1,
                  d2 / 127,
                  xyY,
                  currentPatch,
                  { yAxisTarget: currentYTarget, masterVolume, synthMix },
                  {
                    active: false,
                    pressure: 1,
                    tiltX: 0,
                    tiltY: 0,
                    pressureTarget: currentPenPressDest,
                    tiltTarget: currentPenTiltDest,
                  },
                  null,
                );
                midiVoicesRef.current.set(d1, v || null);
              }
              recordNoteIntoArmedTracks(d1, xyY);
            } else if (cmd === 0x80 || (cmd === 0x90 && d2 === 0)) {
              setMidiLastMsg(`NOTE OFF ${midiToNoteName(d1)} (CH ${ch})`);
              midiVoicesRef.current.get(d1)?.release();
              midiVoicesRef.current.delete(d1);
            } else if (cmd === 0xb0) {
              setMidiLastMsg(`CC#${d1} = ${d2} (CH ${ch})`);
              if (d1 === 74 || d1 === 1) {
                setXyY(d2 / 127);
              }
            }
          };
          list.push({
            id: input.id,
            name: input.name || 'MIDI Input',
            type: 'input',
            enabled: enabledMidiInIdsRef.current.has(input.id),
          });
        });

        access.outputs.forEach((output) => {
          midiOutputsRef.current.set(output.id, output);
          list.push({
            id: output.id,
            name: output.name || 'MIDI Output',
            type: 'output',
            enabled: enabledMidiOutIdsRef.current.has(output.id),
          });
        });

        setMidiDevices(list);
      };

      syncPorts();
      access.onstatechange = syncPorts;
    } catch {
      setMidiLastMsg('Permissão Web MIDI negada ou indisponível');
    }
  }, [
    midiChannelFilter,
    fm1Bypass,
    kaossBypass,
    xyY,
    currentPatch,
    currentYTarget,
    masterVolume,
    synthMix,
    currentPenPressDest,
    currentPenTiltDest,
    recordNoteIntoArmedTracks,
  ]);

  useEffect(() => {
    void refreshMidi();
  }, [refreshMidi]);

  // Global Keyboard + Gaomon 1060 Pro Express Key Listener
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const keyName = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      setLastRawSignal(`KEY: "${e.key}" (CODE: ${e.code})`);

      if (learnActive) {
        e.preventDefault();
        setMappings((prev) =>
          prev.map((m) => (m.id === selectedTabletKeyId ? { ...m, hotkey: e.key } : m)),
        );
        setLearnActive(false);
        showToast(`${selectedTabletKeyId} mapeado para "${e.key}"`);
        return;
      }

      // Check Gaomon Express/Soft Key mappings
      const matched = mappings.find(
        (m) => m.action !== 'none' && m.hotkey && m.hotkey.toLowerCase() === e.key.toLowerCase(),
      );
      if (matched && !e.repeat) {
        e.preventDefault();
        handleAction(matched.action);
        return;
      }

      // QWERTY Piano
      if (!e.repeat && QWERTY_MAP[keyName] !== undefined) {
        if (!poweredOn) {
          synthRef.current?.init();
          setPoweredOn(true);
        }
        const midi = (baseOctave + 1) * 12 + QWERTY_MAP[keyName];
        setCurrentNoteLabel(midiToNoteName(midi));
        sendMidiEverywhere([0x90, midi, 105]);

        let v: ActiveVoice | null = null;
        if (!kaossBypass) {
          v =
            synthRef.current?.triggerVoice(
              midi,
              0.85,
              xyY,
              currentPatch,
              { yAxisTarget: currentYTarget, masterVolume, synthMix },
              {
                active: false,
                pressure: 1,
                tiltX: 0,
                tiltY: 0,
                pressureTarget: currentPenPressDest,
                tiltTarget: currentPenTiltDest,
              },
              null,
            ) || null;
        }
        recordNoteIntoArmedTracks(midi, xyY);
        qwertyVoicesRef.current.set(e.code, { midi, voice: v });
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      const held = qwertyVoicesRef.current.get(e.code);
      if (held) {
        held.voice?.release();
        sendMidiEverywhere([0x80, held.midi, 0]);
        qwertyVoicesRef.current.delete(e.code);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [
    learnActive,
    selectedTabletKeyId,
    mappings,
    handleAction,
    poweredOn,
    baseOctave,
    kaossBypass,
    xyY,
    currentPatch,
    currentYTarget,
    masterVolume,
    synthMix,
    currentPenPressDest,
    currentPenTiltDest,
    sendMidiEverywhere,
    recordNoteIntoArmedTracks,
    showToast,
  ]);

  // Handle local .fwsc / .syx / .json cartridge upload
  const handleFileUpload = useCallback(
    async (file: File) => {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const lower = file.name.toLowerCase();

      if (lower.endsWith('.syx')) {
        const parsed = parseDx7Sysex(bytes, file.name.replace(/\.syx$/i, ''));
        setSyxBankBytes(bytes);
        if (parsed.length > 0) {
          setPatches((prev) => [...parsed, ...prev]);
          setPatchIndex(0);
          showToast(`${parsed.length} presets DX7 importados de ${file.name}`);
        }
        if (poweredOn) {
          void bootSelectedFirmware(currentFw, mhz, bytes);
        }
        return;
      }

      if (lower.endsWith('.fwsc') || lower.endsWith('.bin')) {
        let infoText = `Arquivo local (${Math.round(bytes.length / 1024)} KB)`;
        try {
          const info = inspectFwscPackage(bytes);
          infoText = `Flash ${Math.round(info.flashSize / 1024)}KB · Key ${info.chipKeyHex}`;
        } catch {
          // keep generic info
        }
        const localEntry: Fm1FirmwareEntry = {
          id: `local_${Date.now()}`,
          name: file.name.replace(/\.(fwsc|bin)$/i, ''),
          version: 'LOCAL',
          author: 'User Cartridge',
          about: infoText,
          localBytes: bytes,
        };
        setFirmwares((prev) => [localEntry, ...prev]);
        setCurrentFwId(localEntry.id);
        showToast(`Cartucho ${localEntry.name} carregado`);
        void bootSelectedFirmware(localEntry, mhz, syxBankBytes);
        return;
      }

      if (lower.endsWith('.json')) {
        try {
          const json = JSON.parse(new TextDecoder().decode(bytes));
          if (Array.isArray(json)) {
            setMappings(json);
            showToast('Perfil Gaomon 1060 Pro importado');
          }
        } catch {
          showToast('JSON inválido');
        }
      }
    },
    [bootSelectedFirmware, currentFw, mhz, poweredOn, showToast, syxBankBytes],
  );

  const fwIdx = Math.max(
    0,
    firmwares.findIndex((f) => f.id === currentFw.id),
  );
  const mhzIdx = Math.max(0, CLOCKS.indexOf(mhz));

  const whiteKeys = FM1_MINI_KEYS.filter((k) => !k.isBlack);
  const blackKeys = FM1_MINI_KEYS.filter((k) => k.isBlack);

  return (
    <div className="min-h-screen bg-[#0a0b0e] text-slate-100 p-2 sm:p-4 flex flex-col items-center">
      {/* Power-On Boot Overlay */}
      {!poweredOn && (
        <div className="fixed inset-0 z-50 bg-black/90 flex items-center justify-center p-4">
          <div className="hw-chassis max-w-xl w-full rounded-2xl p-6 sm:p-8 text-center relative overflow-hidden">
            <div className="kaoss-stripe h-1.5 w-full absolute top-0 left-0" />
            <div className="text-xs font-mono-tech text-amber-400 mb-2">
              UNIDADE HÍBRIDA INTEGRADA · M-VAVE FM-1 + KORG KAOSSILATOR XY
            </div>
            <h1 className="font-display text-3xl sm:text-4xl font-extrabold tracking-wider text-white mb-2">
              KAOSS<span className="text-amber-400">-FM1</span> STUDIO
            </h1>
            <p className="text-xs font-mono-tech text-slate-400 mb-5">
              {currentFw.name.toUpperCase()} ({mhz} MHz) · CHASSI ÚNICO 3D · LOOPER MULTITIMBRE
            </p>

            <div className="bg-[#0b0d12] border border-slate-800 rounded-xl p-4 text-left text-xs sm:text-sm text-slate-300 space-y-2.5 mb-6">
              <div>
                <strong className="text-amber-400">01. Hardware Unificado (FM-1 + Pad XY + Tecladinho):</strong> Chassi
                único 3D com as 27 teclas do FM-1, visor 240×240 ampliável (ZOOM) e Pad XY integrado.
              </div>
              <div>
                <strong className="text-red-400">02. Bypass Independente (Zero Conflito):</strong> Separe as
                bibliotecas tocando Só FM-1, Só Kaoss ou Híbrido, mais trava de mouse no Pad XY (ESC sai).
              </div>
              <div>
                <strong className="text-emerald-400">03. Looper com Timbre Preso por Pista:</strong> Cada pista grava o
                áudio real do FM-1 ou snapshot do Kaossilator mantendo o timbre original ao trocar de perfil.
              </div>
            </div>

            <button
              type="button"
              onClick={handlePowerOn}
              className="w-full py-4 rounded-xl font-display font-bold text-base tracking-wider bg-gradient-to-r from-red-700 via-red-600 to-amber-500 text-white shadow-lg shadow-red-600/30 hover:brightness-110 active:scale-[0.99] transition cursor-pointer"
            >
              LIGAR WORKSTATION / BOOT {currentFw.name.toUpperCase()}
            </button>
          </div>
        </div>
      )}

      {/* Toast Feedback */}
      {toastMsg && (
        <div className="fixed bottom-4 right-4 z-50 bg-[#0e1017] border border-amber-500/70 text-amber-300 px-4 py-2.5 rounded-xl shadow-2xl font-mono-tech text-xs">
          {toastMsg}
        </div>
      )}

      {/* Main Unified Hardware Chassis */}
      <main className="hw-chassis w-full max-w-[1440px] rounded-3xl overflow-hidden">
        <div className="kaoss-stripe h-1.5 w-full" />

        {/* Clean Top Header with Quick Bypass & Source Routing */}
        <header className="px-4 sm:px-6 py-3 bg-[#0c0d12] border-b border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="font-display font-extrabold text-lg sm:text-xl tracking-wider text-white whitespace-nowrap shrink-0">
              KAOSS<span className="text-amber-400">-FM1</span>
            </span>

            {/* Individual Engine Bypass & Quick Source Bar */}
            <div className="flex flex-wrap items-center gap-1.5 bg-[#08090d] p-1 rounded-xl border border-slate-800">
              <button
                type="button"
                onClick={() => setFm1Bypass((b) => !b)}
                className={`px-2.5 py-1 rounded-lg text-[10px] font-mono-tech font-bold cursor-pointer ${
                  fm1Bypass ? 'hw-btn-red text-red-200' : 'hw-btn-amber text-amber-200'
                }`}
              >
                {fm1Bypass ? 'FM-1 BYPASS' : 'FM-1 ON'}
              </button>
              <button
                type="button"
                onClick={() => setKaossBypass((b) => !b)}
                className={`px-2.5 py-1 rounded-lg text-[10px] font-mono-tech font-bold cursor-pointer ${
                  kaossBypass ? 'hw-btn-red text-red-200' : 'hw-btn-emerald text-emerald-200'
                }`}
              >
                {kaossBypass ? 'KAOSS BYPASS' : 'KAOSS ON'}
              </button>
              <span className="text-slate-700 px-0.5 hidden sm:inline">|</span>
              <button
                type="button"
                onClick={() => handleSetEnginePreset('emu')}
                className={`px-2 py-1 rounded-lg text-[10px] font-mono-tech font-bold cursor-pointer ${
                  !fm1Bypass && kaossBypass ? 'bg-amber-500 text-black' : 'text-slate-400 hover:text-white'
                }`}
              >
                SÓ FM-1
              </button>
              <button
                type="button"
                onClick={() => handleSetEnginePreset('hybrid')}
                className={`px-2 py-1 rounded-lg text-[10px] font-mono-tech font-bold cursor-pointer ${
                  !fm1Bypass && !kaossBypass ? 'bg-red-600 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                HÍBRIDO
              </button>
              <button
                type="button"
                onClick={() => handleSetEnginePreset('kaoss')}
                className={`px-2 py-1 rounded-lg text-[10px] font-mono-tech font-bold cursor-pointer ${
                  fm1Bypass && !kaossBypass ? 'bg-emerald-500 text-black' : 'text-slate-400 hover:text-white'
                }`}
              >
                SÓ KAOSS
              </button>
            </div>
          </div>

          <nav className="flex items-center gap-3 sm:gap-4 text-xs font-mono-tech text-slate-300">
            <button
              type="button"
              onClick={() => setScreenTab('fm1')}
              className={`hover:text-white cursor-pointer whitespace-nowrap shrink-0 ${screenTab === 'fm1' ? 'text-amber-400 underline underline-offset-4' : ''}`}
            >
              Tela FM-1
            </button>
            <button
              type="button"
              onClick={() => setScreenTab('library')}
              className={`hover:text-white cursor-pointer whitespace-nowrap shrink-0 ${screenTab === 'library' ? 'text-amber-400 underline underline-offset-4' : ''}`}
            >
              Biblioteca ({firmwares.length})
            </button>
            <button
              type="button"
              onClick={() => setStudioOpen(true)}
              className="hover:text-white cursor-pointer whitespace-nowrap shrink-0"
            >
              Gaomon &amp; MIDI
            </button>
            <button
              type="button"
              onClick={handlePanic}
              className="hover:text-red-400 cursor-pointer whitespace-nowrap shrink-0"
            >
              Panic
            </button>
            <button
              type="button"
              onClick={() => void bootSelectedFirmware()}
              className="hw-btn-red px-3 py-1.5 rounded-lg text-[11px] font-display font-bold whitespace-nowrap shrink-0 cursor-pointer"
            >
              {emuStatus === 'loading' ? 'BOOTING...' : 'BOOT FW'}
            </button>
          </nav>
        </header>

        {/* TOP HARDWARE STAGE: Unified 3D Workstation + Interactive 27-Key FM-1 Mini Keyboard (Left) + Touch Screen (Right) */}
        <section className="p-3 sm:p-5 grid grid-cols-1 lg:grid-cols-12 gap-4 border-b border-slate-800/80">
          {/* 3D Three.js Unified Hardware Stage + 27-Key Strip */}
          <div className="lg:col-span-6 flex flex-col gap-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 px-1">
              <span className="text-xs font-display font-bold tracking-wider text-slate-300">
                UNIDADE ÚNICA 3D (FM-1 + TECLADO + PAD XY)
              </span>
              <div className="flex items-center gap-1 bg-[#101218] p-1 rounded-lg border border-slate-800">
                {(
                  [
                    ['studio', 'STUDIO'],
                    ['fm1', 'FM-1'],
                    ['lcd', 'ZOOM LCD'],
                    ['kaoss', 'PAD XY'],
                    ['top', 'TOPO'],
                  ] as [CameraPreset, string][]
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setCameraPreset(id)}
                    className={`px-2 py-1 rounded text-[10px] font-mono-tech font-bold cursor-pointer ${
                      cameraPreset === id ? 'bg-amber-500 text-black' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="w-full h-[290px] sm:h-[330px] rounded-2xl overflow-hidden border border-slate-800 bg-[#090a0d] relative">
              <Fm1ThreeStage
                cameraPreset={cameraPreset}
                fm1Bypassed={fm1Bypass}
                kaossBypassed={kaossBypass}
                onFm1Key={handleFm1Key}
                onFm1Encoder={handleFm1Encoder}
                onFm1Pot={handleFm1Pot}
                onLcdTouch={() => setCameraPreset((p) => (p === 'lcd' ? 'studio' : 'lcd'))}
                onXyPad={(phase, x, y, pressure) =>
                  handleXyPadEvent(phase, x, y, {
                    pointerType: 'mouse',
                    pressure,
                    tiltX: 0,
                    tiltY: 0,
                    buttons: 1,
                  })
                }
                stageRef={stageRef}
              />
            </div>

            {/* Hardware Quick Buttons Row matching FM-1 Panel */}
            <div className="grid grid-cols-7 gap-1.5">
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
                  onPointerDown={() => handleFm1Key(Number(id), true)}
                  onPointerUp={() => handleFm1Key(Number(id), false)}
                  onPointerLeave={() => handleFm1Key(Number(id), false)}
                  className={`py-1.5 rounded text-[10px] font-mono-tech font-bold cursor-pointer ${
                    lbl === 'PLAY'
                      ? 'hw-btn-emerald'
                      : lbl === 'REC'
                        ? 'hw-btn-red'
                        : 'hw-btn text-slate-300'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>

            {/* Integrated 27-Key FM-1 Silicone Mini Keyboard */}
            <div className="bg-[#0a0c11] border border-slate-800 rounded-xl p-2">
              <div className="flex items-center justify-between text-[9px] font-mono-tech text-slate-400 mb-1.5 px-1">
                <span>TECLADINHO FM-1 (27 TECLAS · C{baseOctave}–D{baseOctave + 2})</span>
                <span className="text-amber-400">
                  {fm1Bypass && kaossBypass
                    ? 'SILENCIADO (BYPASS)'
                    : !fm1Bypass && !kaossBypass
                      ? 'FM-1 + KAOSS'
                      : !fm1Bypass
                        ? 'SÓ FM-1'
                        : 'SÓ KAOSS'}
                </span>
              </div>
              <div className="relative h-14 select-none">
                {/* 16 White Lower Keys */}
                <div className="grid grid-cols-16 gap-0.5 h-full">
                  {whiteKeys.map((k) => {
                    const active = activeMiniKeys.includes(k.matrixId);
                    return (
                      <button
                        key={k.matrixId}
                        type="button"
                        onPointerDown={(e) => {
                          e.preventDefault();
                          handleFm1Key(k.matrixId, true);
                        }}
                        onPointerUp={() => handleFm1Key(k.matrixId, false)}
                        onPointerLeave={() => {
                          if (activeMiniKeys.includes(k.matrixId)) handleFm1Key(k.matrixId, false);
                        }}
                        className={`rounded-b-md border text-[8px] font-mono-tech flex flex-col justify-end items-center pb-1 cursor-pointer transition-colors ${
                          active
                            ? 'bg-amber-400 border-amber-200 text-black font-bold'
                            : 'bg-slate-200 hover:bg-white border-slate-400 text-slate-700'
                        }`}
                      >
                        {k.label}
                      </button>
                    );
                  })}
                </div>
                {/* 11 Black Upper Keys positioned accurately above the white keys */}
                {blackKeys.map((k) => {
                  const whiteBeforeCount = whiteKeys.filter((w) => w.semi < k.semi).length;
                  const leftPct = (whiteBeforeCount / 16) * 100 - 2.3;
                  const active = activeMiniKeys.includes(k.matrixId);
                  return (
                    <button
                      key={k.matrixId}
                      type="button"
                      style={{ left: `${leftPct}%`, width: '4.6%' }}
                      onPointerDown={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        handleFm1Key(k.matrixId, true);
                      }}
                      onPointerUp={(e) => {
                        e.stopPropagation();
                        handleFm1Key(k.matrixId, false);
                      }}
                      onPointerLeave={() => {
                        if (activeMiniKeys.includes(k.matrixId)) handleFm1Key(k.matrixId, false);
                      }}
                      className={`absolute top-0 h-8 rounded-b border z-10 cursor-pointer transition-colors ${
                        active
                          ? 'bg-red-500 border-amber-300'
                          : 'bg-[#171a22] hover:bg-slate-700 border-slate-600'
                      }`}
                      aria-label={k.label}
                    />
                  );
                })}
              </div>
            </div>
          </div>

          {/* Interactive Touch Emulated Screen (with Zoom & Bypass Separation) */}
          <div className="lg:col-span-6 flex flex-col justify-between">
            <TouchEmulatedScreen
              activeTab={screenTab}
              onChangeTab={setScreenTab}
              lcdFrame={lcdFrame}
              lcdScheme={lcdScheme}
              onCycleLcdScheme={() =>
                setLcdScheme((s) =>
                  s === 'native' ? 'amber' : s === 'amber' ? 'white' : s === 'white' ? 'paper' : 'native',
                )
              }
              emuStatus={emuStatus}
              emuDetail={emuDetail}
              firmwares={firmwares}
              catalogFromRemote={catalogFromRemote}
              currentFw={currentFw}
              mhz={mhz}
              currentPatch={currentPatch}
              keyIndex={keyIndex}
              scaleId={currentScale.id}
              baseOctave={baseOctave}
              octaveSpan={octaveSpan}
              bpm={bpm}
              arpEnabled={arpEnabled}
              arpPattern={currentArpPattern}
              noteHold={noteHold}
              yAxisTarget={currentYTarget}
              penPressureTarget={currentPenPressDest}
              penTiltTarget={currentPenTiltDest}
              synthMix={synthMix}
              emuGain={emuGain}
              fm1Bypassed={fm1Bypass}
              kaossBypassed={kaossBypass}
              currentNoteLabel={currentNoteLabel}
              vuLevel={vuLevel}
              onSelectFirmware={(fw, bootNow) => {
                setCurrentFwId(fw.id);
                if (bootNow) {
                  setScreenTab('fm1');
                  void bootSelectedFirmware(fw, mhz, syxBankBytes);
                }
              }}
              onStepFirmware={(delta) => {
                const next = firmwares[(fwIdx + delta + firmwares.length) % firmwares.length];
                if (next) setCurrentFwId(next.id);
              }}
              onBootFirmware={() => void bootSelectedFirmware()}
              onStepPatch={(delta) => setPatchIndex((i) => (i + delta + patches.length) % patches.length)}
              onStepKey={(delta) => setKeyIndex((i) => (i + delta + 12) % 12)}
              onStepScale={(delta) => setScaleIndex((i) => (i + delta + KO1_SCALES.length) % KO1_SCALES.length)}
              onStepOctave={(delta) => setBaseOctave((o) => Math.max(1, Math.min(5, o + delta)))}
              onCycleSpan={() => setOctaveSpan((s) => (s % 3) + 1)}
              onToggleHold={() => handleAction('toggleHold')}
              onToggleArp={() => setArpEnabled((a) => !a)}
              onStepArpPattern={(delta) =>
                setArpPatternIndex((i) => (i + delta + ARP_PATTERNS.length) % ARP_PATTERNS.length)
              }
              onStepYTarget={(delta) => setYTargetIndex((i) => (i + delta + Y_TARGETS.length) % Y_TARGETS.length)}
              onStepPenPressureTarget={(delta) =>
                setPenPressureTargetIndex((i) => (i + delta + PEN_PRESSURE_TARGETS.length) % PEN_PRESSURE_TARGETS.length)
              }
              onStepPenTiltTarget={(delta) =>
                setPenTiltTargetIndex((i) => (i + delta + PEN_TILT_TARGETS.length) % PEN_TILT_TARGETS.length)
              }
              onSetMhz={(nextMhz) => {
                setMhz(nextMhz);
                if (poweredOn) void bootSelectedFirmware(currentFw, nextMhz, syxBankBytes);
              }}
              onSetEnginePreset={handleSetEnginePreset}
              onToggleFm1Bypass={() => setFm1Bypass((b) => !b)}
              onToggleKaossBypass={() => setKaossBypass((b) => !b)}
              onUploadFile={(f) => void handleFileUpload(f)}
              onFm1ButtonPulse={handleFm1ButtonPulse}
              onFm1EncoderStep={handleFm1Encoder}
              onZoom3dLcd={() => setCameraPreset('lcd')}
            />
          </div>
        </section>

        {/* BOTTOM CONSOLE: KNOBS BANK (4 cols) + KAOSSILATOR XY PAD WITH LOCK (4 cols) + HYBRID LOOPER (4 cols) */}
        <section className="p-3 sm:p-5 grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* LEFT: ALL ROTARY KNOBS (Zero Dropdown Lists!) */}
          <div className="lg:col-span-4 hw-subpanel rounded-2xl p-4 flex flex-col justify-between gap-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2">
              <span className="text-xs font-display font-bold tracking-wider text-amber-400">
                BANCO DE KNOBS (FM-1 &amp; KAOSS)
              </span>
              <span className="text-[10px] font-mono-tech text-slate-400">ARRASTE / SCROLL</span>
            </div>

            <div className="grid grid-cols-3 gap-x-2 gap-y-4">
              <RotaryKnob
                label="FW FM-1"
                displayValue={currentFw.name.slice(0, 10)}
                normalized={fwIdx / Math.max(1, firmwares.length - 1)}
                accent="red"
                onStep={(d) => {
                  const next = firmwares[(fwIdx + d + firmwares.length) % firmwares.length];
                  if (next) setCurrentFwId(next.id);
                }}
              />
              <RotaryKnob
                label="PRESET KAOSS"
                displayValue={currentPatch.name.slice(0, 10)}
                normalized={patchIndex / Math.max(1, patches.length - 1)}
                accent="amber"
                onStep={(d) => setPatchIndex((i) => (i + d + patches.length) % patches.length)}
              />
              <RotaryKnob
                label="CLOCK MHz"
                displayValue={`${mhz} MHz`}
                normalized={mhzIdx / Math.max(1, CLOCKS.length - 1)}
                accent="red"
                onStep={(d) => {
                  const next = CLOCKS[(mhzIdx + d + CLOCKS.length) % CLOCKS.length];
                  setMhz(next);
                }}
              />

              <RotaryKnob
                label="KEY (TOM)"
                displayValue={KEY_NAMES[keyIndex]}
                normalized={keyIndex / 11}
                accent="amber"
                onStep={(d) => setKeyIndex((i) => (i + d + 12) % 12)}
              />
              <RotaryKnob
                label="ESCALA KO-1"
                displayValue={currentScale.id.slice(0, 9)}
                normalized={scaleIndex / Math.max(1, KO1_SCALES.length - 1)}
                accent="amber"
                onStep={(d) => setScaleIndex((i) => (i + d + KO1_SCALES.length) % KO1_SCALES.length)}
              />
              <RotaryKnob
                label="OITAVA / SPAN"
                displayValue={`C${baseOctave} · ${octaveSpan}O`}
                normalized={(baseOctave - 1) / 4}
                accent="cyan"
                onStep={(d) => setBaseOctave((o) => Math.max(1, Math.min(5, o + d)))}
              />

              <RotaryKnob
                label="EIXO Y DEST"
                displayValue={Y_TARGETS[yTargetIndex].label.slice(0, 10)}
                normalized={yTargetIndex / Math.max(1, Y_TARGETS.length - 1)}
                accent="cyan"
                onStep={(d) => setYTargetIndex((i) => (i + d + Y_TARGETS.length) % Y_TARGETS.length)}
              />
              <RotaryKnob
                label="FM-1 LEVEL"
                displayValue={fm1Bypass ? 'BYPASS' : `${Math.round(emuGain * 100)}%`}
                normalized={fm1Bypass ? 0 : emuGain}
                accent="red"
                onChangeNormalized={(v) => {
                  setFm1Bypass(false);
                  setEmuGain(v);
                }}
                onDoubleClick={() => setEmuGain(0.85)}
              />
              <RotaryKnob
                label="KAOSS LEVEL"
                displayValue={kaossBypass ? 'BYPASS' : `${Math.round(synthMix * 100)}%`}
                normalized={kaossBypass ? 0 : synthMix}
                accent="emerald"
                onChangeNormalized={(v) => {
                  setKaossBypass(false);
                  setSynthMix(v);
                }}
                onDoubleClick={() => setSynthMix(0.82)}
              />
            </div>

            <div className="pt-2 border-t border-slate-800 flex items-center justify-around gap-2">
              <RotaryKnob
                label="STYLUS PRESS"
                displayValue={PEN_PRESSURE_TARGETS[penPressureTargetIndex].label.slice(0, 9)}
                normalized={penPressureTargetIndex / Math.max(1, PEN_PRESSURE_TARGETS.length - 1)}
                accent="amber"
                size="sm"
                onStep={(d) =>
                  setPenPressureTargetIndex((i) => (i + d + PEN_PRESSURE_TARGETS.length) % PEN_PRESSURE_TARGETS.length)
                }
              />
              <RotaryKnob
                label="STYLUS TILT"
                displayValue={PEN_TILT_TARGETS[penTiltTargetIndex].label.slice(0, 9)}
                normalized={penTiltTargetIndex / Math.max(1, PEN_TILT_TARGETS.length - 1)}
                accent="cyan"
                size="sm"
                onStep={(d) =>
                  setPenTiltTargetIndex((i) => (i + d + PEN_TILT_TARGETS.length) % PEN_TILT_TARGETS.length)
                }
              />
              <RotaryKnob
                label="MASTER VOL"
                displayValue={`${Math.round(masterVolume * 100)}%`}
                normalized={masterVolume}
                accent="red"
                size="sm"
                onChangeNormalized={(v) => {
                  setMasterVolume(v);
                  potRef.current = Math.round(v * 1023);
                  bridgeRef.current?.setPot(potRef.current);
                }}
              />
            </div>
          </div>

          {/* CENTER: ILLUMINATED KAOSSILATOR XY PAD + POINTER LOCK */}
          <div className="lg:col-span-4 hw-subpanel rounded-2xl p-4 flex flex-col justify-between gap-3">
            <KaossXyPad
              keyIndex={keyIndex}
              scaleId={currentScale.id}
              baseOctave={baseOctave}
              octaveSpan={octaveSpan}
              noteHold={noteHold}
              xyActive={xyActive}
              xyX={xyX}
              xyY={xyY}
              penPressure={penTelemetry.pressure}
              penType={penTelemetry.pointerType}
              kaossBypassed={kaossBypass}
              fm1Bypassed={fm1Bypass}
              onPadEvent={handleXyPadEvent}
            />

            {/* Quick Hold / Span / Gaomon Trigger Strip */}
            <div className="grid grid-cols-4 gap-2">
              <button
                type="button"
                onClick={() => handleAction('toggleHold')}
                className={`py-2 rounded-lg text-xs font-mono-tech font-bold cursor-pointer ${
                  noteHold ? 'hw-btn-amber' : 'hw-btn text-slate-300'
                }`}
              >
                HOLD {noteHold ? 'ON' : 'OFF'}
              </button>
              <button
                type="button"
                onClick={() => setOctaveSpan((s) => (s % 3) + 1)}
                className="hw-btn py-2 rounded-lg text-xs font-mono-tech font-bold text-slate-200 cursor-pointer"
              >
                SPAN {octaveSpan} OCT
              </button>
              <button
                type="button"
                onClick={() => setStudioOpen(true)}
                className="hw-btn-amber col-span-2 py-2 rounded-lg text-xs font-mono-tech font-bold cursor-pointer"
              >
                GAOMON / MIDI ({mappings.filter((m) => m.action !== 'none').length})
              </button>
            </div>
          </div>

          {/* RIGHT: GATE ARPEGGIATOR & MULTI-TIMBRE 4-TRACK LOOP RECORDER */}
          <div className="lg:col-span-4 hw-subpanel rounded-2xl p-4 flex flex-col justify-between gap-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2">
              <span className="text-xs font-display font-bold tracking-wider text-emerald-400">
                LOOPER MULTITIMBRE &amp; ARP
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleAction('tapTempo')}
                  className="hw-btn px-2.5 py-1 rounded text-[10px] font-mono-tech font-bold text-amber-300 cursor-pointer"
                >
                  TAP
                </button>
                <button
                  type="button"
                  onClick={() => setArpEnabled((a) => !a)}
                  className={`px-2.5 py-1 rounded text-[10px] font-mono-tech font-bold cursor-pointer ${
                    arpEnabled ? 'hw-btn-emerald' : 'hw-btn text-slate-400'
                  }`}
                >
                  ARP {arpEnabled ? 'ON' : 'OFF'}
                </button>
              </div>
            </div>

            {/* Arp & Tempo Knobs */}
            <div className="grid grid-cols-4 gap-2">
              <RotaryKnob
                label="BPM"
                displayValue={String(bpm)}
                normalized={(bpm - 60) / 140}
                accent="amber"
                size="sm"
                onChangeNormalized={(v) => setBpm(Math.round(60 + v * 140))}
              />
              <RotaryKnob
                label="ARP PAT"
                displayValue={ARP_PATTERNS[arpPatternIndex].label.slice(0, 8)}
                normalized={arpPatternIndex / Math.max(1, ARP_PATTERNS.length - 1)}
                accent="emerald"
                size="sm"
                onStep={(d) => setArpPatternIndex((i) => (i + d + ARP_PATTERNS.length) % ARP_PATTERNS.length)}
              />
              <RotaryKnob
                label="GATE"
                displayValue={`${Math.round(arpGate * 100)}%`}
                normalized={(arpGate - 0.15) / 0.85}
                accent="emerald"
                size="sm"
                onChangeNormalized={(v) => setArpGate(0.15 + v * 0.85)}
              />
              <RotaryKnob
                label="BARS"
                displayValue={`${loopBars} BAR`}
                normalized={loopBarsIndex / Math.max(1, BAR_OPTIONS.length - 1)}
                accent="red"
                size="sm"
                onStep={(d) => setLoopBarsIndex((i) => (i + d + BAR_OPTIONS.length) % BAR_OPTIONS.length)}
              />
            </div>

            {/* 16-Step Beat Progress Bar */}
            <div className="grid grid-cols-16 gap-0.5 bg-black/70 p-1 rounded-lg border border-slate-800">
              {Array.from({ length: 16 }, (_, i) => {
                const active = loopPlaying && currentStep % 16 === i;
                const isBeat = i % 4 === 0;
                return (
                  <div
                    key={i}
                    className={`h-2 rounded-sm ${
                      active ? 'bg-amber-400' : isBeat ? 'bg-slate-600' : 'bg-slate-800'
                    }`}
                  />
                );
              })}
            </div>

            {/* 4 Loop Tracks A/B/C/D with Frozen Timbre Profile */}
            <div className="space-y-1.5">
              {tracks.map((tr) => (
                <div
                  key={tr.id}
                  className="bg-[#0b0d12] border border-slate-800 rounded-xl px-2.5 py-2 flex items-center justify-between gap-2"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-display font-bold text-xs text-amber-400 w-4 shrink-0">{tr.id}</span>
                    <div className="min-w-0">
                      <div className="text-[10px] font-mono-tech font-bold text-slate-200 truncate">
                        {tr.profileLabel}
                      </div>
                      <div className="text-[9px] font-mono-tech text-slate-500 truncate">
                        {tr.audioBuffer
                          ? `Áudio FM-1 (${tr.audioBuffer.duration.toFixed(1)}s)`
                          : tr.recording
                            ? 'GRAVANDO...'
                            : `${tr.events.length} notas`}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => toggleTrackRecord(tr.id)}
                      className={`px-2 py-1 rounded text-[10px] font-mono-tech font-bold cursor-pointer ${
                        tr.recording ? 'hw-btn-red' : 'hw-btn text-slate-300'
                      }`}
                    >
                      {tr.recording ? 'REC ●' : 'REC'}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setTracks((prev) => prev.map((x) => (x.id === tr.id ? { ...x, muted: !x.muted } : x)))
                      }
                      className={`px-2 py-1 rounded text-[10px] font-mono-tech font-bold cursor-pointer ${
                        tr.muted ? 'hw-btn-amber' : 'hw-btn text-slate-300'
                      }`}
                    >
                      {tr.muted ? 'MUTE' : 'ON'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        synthRef.current?.stopAudioLoop(tr.id);
                        setTracks((prev) => prev.map((x) => (x.id === tr.id ? createEmptyTrack(tr.id) : x)));
                      }}
                      className="hw-btn px-2 py-1 rounded text-[10px] font-mono-tech text-slate-400 hover:text-red-400 cursor-pointer"
                    >
                      CLR
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setLoopPlaying((p) => !p)}
                className={`flex-1 py-2.5 rounded-xl text-xs font-display font-bold cursor-pointer ${
                  loopPlaying ? 'hw-btn-emerald' : 'hw-btn text-slate-200'
                }`}
              >
                {loopPlaying ? 'STOP LOOPER' : 'PLAY LOOPER'}
              </button>
              <button
                type="button"
                onClick={() => {
                  bridgeRef.current?.stopAudioCapture(true);
                  synthRef.current?.stopAllAudioLoops();
                  setLoopPlaying(false);
                  setTracks([
                    createEmptyTrack('A'),
                    createEmptyTrack('B'),
                    createEmptyTrack('C'),
                    createEmptyTrack('D'),
                  ]);
                }}
                className="hw-btn px-3 py-2.5 rounded-xl text-[11px] font-mono-tech text-slate-400 hover:text-red-400 cursor-pointer"
              >
                LIMPAR TUDO
              </button>
            </div>
          </div>
        </section>
      </main>

      {/* Gaomon 1060 Pro & Web MIDI Studio Modal */}
      <GaomonMidiStudio
        open={studioOpen}
        onClose={() => setStudioOpen(false)}
        mappings={mappings}
        selectedKeyId={selectedTabletKeyId}
        learnActive={learnActive}
        lastRawSignal={lastRawSignal}
        penTelemetry={penTelemetry}
        midiDevices={midiDevices}
        midiChannelFilter={midiChannelFilter}
        midiLastMsg={midiLastMsg}
        onSelectKey={setSelectedTabletKeyId}
        onToggleLearn={setLearnActive}
        onUpdateMapping={(id, patch) =>
          setMappings((prev) => prev.map((m) => (m.id === id ? { ...m, ...patch } : m)))
        }
        onResetMappings={() => {
          setMappings(DEFAULT_GAOMON_MAPPINGS);
          showToast('Perfil Gaomon 1060 Pro restaurado');
        }}
        onExportMappings={() => {
          const blob = new Blob([JSON.stringify(mappings, null, 2)], { type: 'application/json' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = 'gaomon-1060-pro-kaoss-fm1.json';
          a.click();
          URL.revokeObjectURL(url);
        }}
        onToggleMidiDevice={(id, type) => {
          if (type === 'input') {
            if (enabledMidiInIdsRef.current.has(id)) enabledMidiInIdsRef.current.delete(id);
            else enabledMidiInIdsRef.current.add(id);
          } else {
            if (enabledMidiOutIdsRef.current.has(id)) enabledMidiOutIdsRef.current.delete(id);
            else enabledMidiOutIdsRef.current.add(id);
          }
          setMidiDevices((prev) =>
            prev.map((d) =>
              d.id === id && d.type === type
                ? {
                    ...d,
                    enabled:
                      type === 'input'
                        ? enabledMidiInIdsRef.current.has(id)
                        : enabledMidiOutIdsRef.current.has(id),
                  }
                : d,
            ),
          );
        }}
        onStepMidiChannel={(delta) => setMidiChannelFilter((c) => (c + delta + 17) % 17)}
        onRefreshMidi={() => void refreshMidi()}
        onTriggerAction={handleAction}
      />
    </div>
  );
}
