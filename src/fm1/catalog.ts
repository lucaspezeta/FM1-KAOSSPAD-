import { createOp, type KaossPatch } from './fwsc';

export interface Fm1FirmwareEntry {
  id: string;
  name: string;
  version: string;
  author: string;
  license?: string;
  about: string;
  repo?: string;
  package?: string;
  hub?: string;
  minMhz?: number;
  untested?: boolean;
  byo?: boolean;
  download?: string;
  localBytes?: Uint8Array;
}

export const FM1_EMU_BASE = 'https://joakimeriksson.github.io/fm1-emu/';
export const FM1_CATALOG_URL = `${FM1_EMU_BASE}firmwares.json`;
export const FM1_WASM_URL = `${FM1_EMU_BASE}fm1_web.wasm`;
export const FM1_GLB_URL = `${FM1_EMU_BASE}fm1.glb`;

export function proxyAssetUrl(targetUrl: string): string {
  return `/api/fm1-proxy?url=${encodeURIComponent(targetUrl)}`;
}

// Curated fallback entries so the app is immediately playable offline or before remote sync
export const FALLBACK_FIRMWARES: Fm1FirmwareEntry[] = [
  {
    id: 'loom',
    name: 'LOOM-8',
    version: '0.23',
    author: 'Charles Vestal',
    license: 'MPL-2.0',
    about: 'A groovebox inspired by the OP-XY: eight tracks on nine engines, step tricks and locks, weave, a conductor and throws.',
    repo: 'https://github.com/charlesvestal/fm1-loom',
    package: 'https://thefirmwarehub.com/fw/loom-0.23.fwsc',
    hub: 'loom',
    minMhz: 100,
  },
  {
    id: 'felucca',
    name: 'Felucca',
    version: '1.8.4',
    author: 'hugelton',
    license: 'GPL-3.0',
    about: 'The original open firmware: a four-operator FM synth with sequencer, arpeggiator and effects.',
    repo: 'https://github.com/hugelton/Felucca',
    package: 'https://thefirmwarehub.com/fw/felucca-1.8.4.fwsc',
    hub: 'felucca',
  },
  {
    id: 'sloop',
    name: 'SLOOP',
    version: '1.0',
    author: 'FM-1 Community',
    license: 'GPL-3.0',
    about: 'Groovebox otimizado para sequências rítmicas, plucks, baixos FM e loops de performance.',
    package: 'https://thefirmwarehub.com/fw/sloop-1.0.fwsc',
    hub: 'sloop',
  },
  {
    id: 'a22',
    name: 'A22',
    version: '1.0.0',
    author: 'A22',
    license: 'MIT',
    about: 'FM workstation with 14 engines, 8 algorithms, 4-track tape with knob automation, mixer and vector graphics.',
    repo: 'https://github.com/abektes/a22',
    package: 'https://thefirmwarehub.com/fw/a22-1.0.0.fwsc',
    hub: 'a22',
  },
  {
    id: 'loomfm1',
    name: 'Loom FM-1',
    version: '0.1.0',
    author: 'Co-oscillator',
    license: 'GPL-3.0',
    about: 'Four synth/sampler tracks and drum track on 14 engines: wavetable, 6-op FM, granular, tape scrub and slicer.',
    repo: 'https://github.com/Co-oscillator/Loom-FM-1',
    package: 'https://thefirmwarehub.com/fw/loomfm1-0.1.0.fwsc',
    hub: 'loomfm1',
  },
  {
    id: 'melodee',
    name: 'Melodee',
    version: '1.0',
    author: 'FM-1 Community',
    license: 'GPL-3.0',
    about: '8-bit / 16-bit arcade FM synth inspired by Yamaha YM2612 and OPL3.',
    package: 'https://thefirmwarehub.com/fw/melodee-1.0.fwsc',
    hub: 'melodee',
  },
  {
    id: 'afterimages',
    name: 'After Images',
    version: '3.10',
    author: 'TheGrizard',
    license: 'MPL-2.0',
    about: 'Endless ambient machine with 4 layers, 11 generative sequencers and 25 sound engines with shimmer and tape.',
    repo: 'https://github.com/TheGrizard/After-Images',
    package: 'https://thefirmwarehub.com/fw/afterimages-3.10.fwsc',
    hub: 'afterimages',
    minMhz: 120,
  },
  {
    id: 'abyss',
    name: 'ABYSS',
    version: '1.2',
    author: 'Tentacle',
    license: 'GPL-3.0',
    about: 'Experimental noise & cross-modulating FM/ring/sync synth with resonant filter and PT2399 delays.',
    repo: 'https://github.com/Tentacletunes/abyss',
    package: 'https://thefirmwarehub.com/fw/abyss-1.2.fwsc',
    hub: 'abyss',
    minMhz: 80,
  },
  {
    id: 'adrift',
    name: 'Adrift',
    version: '0.4.0',
    author: 'Romain Guy',
    license: 'MPL-2.0',
    about: '16-voice 6-part Bucket-Brigade Resonator synth for plucked guitars, cellos, sitars and granular clouds.',
    repo: 'https://github.com/romainguy/adrift',
    package: 'https://thefirmwarehub.com/fw/adrift-0.4.0.fwsc',
    hub: 'adrift',
    minMhz: 200,
  },
  {
    id: 'x0x',
    name: 'X0X',
    version: '1.0',
    author: 'FM-1 Community',
    license: 'GPL-3.0',
    about: 'Classic acid & TR-style drum groovebox firmware for the M-VAVE FM-1.',
    package: 'https://thefirmwarehub.com/fw/x0x-1.0.fwsc',
    hub: 'x0x',
  },
];

// Korg Kaossilator KO-1 Scales
export interface ScaleDef {
  id: string;
  label: string;
  intervals: number[];
}

export const KO1_SCALES: ScaleDef[] = [
  { id: 'Minor', label: 'Natural Minor', intervals: [0, 2, 3, 5, 7, 8, 10] },
  { id: 'Major', label: 'Major (Ionian)', intervals: [0, 2, 4, 5, 7, 9, 11] },
  { id: 'MinorPentatonic', label: 'Minor Pentatonic', intervals: [0, 3, 5, 7, 10] },
  { id: 'MajorPentatonic', label: 'Major Pentatonic', intervals: [0, 2, 4, 7, 9] },
  { id: 'Blues', label: 'Blues Scale', intervals: [0, 3, 5, 6, 7, 10] },
  { id: 'Dorian', label: 'Dorian', intervals: [0, 2, 3, 5, 7, 9, 10] },
  { id: 'Mixolydian', label: 'Mixolydian', intervals: [0, 2, 4, 5, 7, 9, 10] },
  { id: 'Phrygian', label: 'Phrygian Dominant', intervals: [0, 1, 4, 5, 7, 8, 10] },
  { id: 'Hirajoshi', label: 'Hirajoshi (KO-1)', intervals: [0, 2, 3, 7, 8] },
  { id: 'Arabic', label: 'Arabic / Hijaz', intervals: [0, 1, 4, 5, 7, 8, 11] },
  { id: 'WholeTone', label: 'Whole Tone', intervals: [0, 2, 4, 6, 8, 10] },
  { id: 'Chromatic', label: 'Chromatic (All)', intervals: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] },
];

export const KEY_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export const ARP_PATTERNS: { id: string; label: string }[] = [
  { id: 'up16', label: 'UP 1/16' },
  { id: 'down16', label: 'DOWN 1/16' },
  { id: 'updown', label: 'UP/DN 1/16' },
  { id: 'acid', label: 'ACID GATE' },
  { id: 'chordPulse', label: 'CHORD PULSE' },
  { id: 'triplet', label: 'TRIPLET 1/8T' },
  { id: 'euclid', label: 'EUCLIDEAN 5/16' },
  { id: 'random', label: 'RANDOM ARP' },
];

export const Y_TARGETS: { id: string; label: string }[] = [
  { id: 'fmIndex', label: 'FM INDEX + CUT' },
  { id: 'filter', label: 'LPF CUT + RES' },
  { id: 'feedback', label: 'OP4 FEEDBACK' },
  { id: 'lfoDepth', label: 'LFO VIB / WAH' },
];

export const PEN_PRESSURE_TARGETS: { id: string; label: string }[] = [
  { id: 'fmAndVol', label: 'FM + VOLUME' },
  { id: 'fmIndex', label: 'FM INDEX' },
  { id: 'cutoff', label: 'FILTER CUTOFF' },
  { id: 'feedback', label: 'OP4 FEEDBACK' },
  { id: 'off', label: 'FIXED VEL' },
];

export const PEN_TILT_TARGETS: { id: string; label: string }[] = [
  { id: 'resAndDrive', label: 'RES + DRIVE' },
  { id: 'lfoDepth', label: 'LFO VIBRATO' },
  { id: 'delaySend', label: 'DELAY SEND' },
  { id: 'off', label: 'OFF' },
];

// Built-in Hybrid FM-1 + Korg Kaossilator KO-1 Patch Bank
export const KAOSS_PATCH_BANK: KaossPatch[] = [
  {
    id: 'loom_01',
    name: 'L.01 LOOM SUPERSAW',
    category: 'Lead',
    algorithm: 4,
    feedback: 0.42,
    cutoff: 7200,
    resonance: 2.8,
    lfoRate: 5.2,
    lfoDepth: 0.14,
    delay: 0.34,
    reverb: 0.42,
    drive: 0.25,
    ops: [
      createOp(1.0, 0.9, 0.008, 0.45, 0.72, 0.28, 'sawtooth', -9),
      createOp(1.0, 0.85, 0.008, 0.45, 0.72, 0.28, 'sawtooth', 9),
      createOp(2.0, 0.55, 0.005, 0.35, 0.45, 0.22, 'triangle', 0),
      createOp(0.5, 0.65, 0.004, 0.5, 0.6, 0.25, 'sine', 0),
    ],
  },
  {
    id: 'loom_02',
    name: 'B.02 ACID 303 SQUELCH',
    category: 'Acid/Bass',
    algorithm: 0,
    feedback: 0.78,
    cutoff: 2400,
    resonance: 8.5,
    lfoRate: 3.0,
    lfoDepth: 0.06,
    delay: 0.22,
    reverb: 0.18,
    drive: 0.52,
    ops: [
      createOp(1.0, 0.95, 0.002, 0.28, 0.2, 0.12, 'sawtooth', 0),
      createOp(1.0, 0.78, 0.002, 0.22, 0.12, 0.1, 'square', 4),
      createOp(2.0, 0.55, 0.001, 0.18, 0.05, 0.08, 'sine', -3),
      createOp(1.0, 0.65, 0.001, 0.15, 0.08, 0.08, 'sawtooth', 0),
    ],
  },
  {
    id: 'loom_03',
    name: 'L.03 KAOSS RAVE LEAD',
    category: 'Lead',
    algorithm: 3,
    feedback: 0.52,
    cutoff: 8800,
    resonance: 3.4,
    lfoRate: 6.4,
    lfoDepth: 0.18,
    delay: 0.38,
    reverb: 0.35,
    drive: 0.32,
    ops: [
      createOp(1.0, 0.92, 0.004, 0.4, 0.78, 0.22, 'square', -6),
      createOp(2.0, 0.62, 0.002, 0.25, 0.3, 0.15, 'sine', 5),
      createOp(1.0, 0.88, 0.004, 0.4, 0.75, 0.22, 'sawtooth', 6),
      createOp(4.0, 0.42, 0.002, 0.12, 0.1, 0.1, 'sine', 0),
    ],
  },
  {
    id: 'fel_01',
    name: 'A.04 FELUCCA DX TINE',
    category: 'Keys/EP',
    algorithm: 3,
    feedback: 0.24,
    cutoff: 7600,
    resonance: 1.5,
    lfoRate: 4.2,
    lfoDepth: 0.08,
    delay: 0.28,
    reverb: 0.45,
    drive: 0.08,
    ops: [
      createOp(1.0, 0.92, 0.002, 0.75, 0.32, 0.45, 'sine', 0),
      createOp(14.0, 0.48, 0.001, 0.055, 0.0, 0.05, 'sine', 0),
      createOp(1.0, 0.78, 0.003, 0.65, 0.28, 0.42, 'sine', 4),
      createOp(2.0, 0.45, 0.002, 0.32, 0.05, 0.2, 'sine', -3),
    ],
  },
  {
    id: 'slp_01',
    name: 'P.05 SLOOP KOTO PLUCK',
    category: 'Brass/Pluck',
    algorithm: 1,
    feedback: 0.46,
    cutoff: 6800,
    resonance: 2.6,
    lfoRate: 5.5,
    lfoDepth: 0.1,
    delay: 0.36,
    reverb: 0.42,
    drive: 0.12,
    ops: [
      createOp(1.0, 0.95, 0.002, 0.68, 0.04, 0.32, 'sine', 0),
      createOp(2.0, 0.68, 0.001, 0.22, 0.02, 0.14, 'sine', 3),
      createOp(3.0, 0.55, 0.001, 0.14, 0.0, 0.1, 'sine', -3),
      createOp(7.0, 0.35, 0.001, 0.05, 0.0, 0.04, 'sine', 0),
    ],
  },
  {
    id: 'dark_01',
    name: 'B.06 DARK FUNK FM BASS',
    category: 'Acid/Bass',
    algorithm: 0,
    feedback: 0.72,
    cutoff: 3400,
    resonance: 4.5,
    lfoRate: 3.8,
    lfoDepth: 0.05,
    delay: 0.18,
    reverb: 0.2,
    drive: 0.42,
    ops: [
      createOp(1.0, 0.96, 0.002, 0.38, 0.22, 0.14, 'sine', 0),
      createOp(2.0, 0.86, 0.001, 0.24, 0.08, 0.1, 'sine', 4),
      createOp(0.5, 0.72, 0.002, 0.3, 0.18, 0.12, 'triangle', -4),
      createOp(3.0, 0.52, 0.001, 0.12, 0.02, 0.08, 'sine', 0),
    ],
  },
  {
    id: 'amb_01',
    name: 'C.07 AFTER IMAGES SHIMMER',
    category: 'Pads',
    algorithm: 4,
    feedback: 0.28,
    cutoff: 5400,
    resonance: 2.0,
    lfoRate: 0.65,
    lfoDepth: 0.24,
    delay: 0.54,
    reverb: 0.78,
    drive: 0.05,
    ops: [
      createOp(1.0, 0.85, 0.38, 1.4, 0.76, 1.1, 'sine', -5),
      createOp(2.0, 0.68, 0.45, 1.2, 0.68, 1.0, 'sine', 5),
      createOp(3.0, 0.45, 0.52, 1.0, 0.52, 0.9, 'triangle', 0),
      createOp(0.5, 0.62, 0.4, 1.3, 0.7, 1.0, 'sine', 2),
    ],
  },
  {
    id: 'mel_01',
    name: 'L.08 MELODEE 8-BIT CHIP',
    category: 'Lead',
    algorithm: 4,
    feedback: 0.65,
    cutoff: 10500,
    resonance: 1.6,
    lfoRate: 8.2,
    lfoDepth: 0.14,
    delay: 0.22,
    reverb: 0.15,
    drive: 0.28,
    ops: [
      createOp(1.0, 0.9, 0.001, 0.25, 0.65, 0.08, 'square', 0),
      createOp(2.0, 0.7, 0.001, 0.2, 0.52, 0.08, 'square', 0),
      createOp(0.5, 0.6, 0.001, 0.3, 0.5, 0.08, 'triangle', 0),
      createOp(4.0, 0.35, 0.001, 0.1, 0.2, 0.05, 'sine', 0),
    ],
  },
  {
    id: 'gh_01',
    name: 'S.09 GHOUL METALLIC GONG',
    category: 'SFX',
    algorithm: 3,
    feedback: 0.88,
    cutoff: 8600,
    resonance: 4.2,
    lfoRate: 1.4,
    lfoDepth: 0.22,
    delay: 0.46,
    reverb: 0.74,
    drive: 0.35,
    ops: [
      createOp(1.0, 0.95, 0.005, 2.2, 0.05, 1.4, 'sine', 0),
      createOp(2.73, 0.85, 0.003, 1.8, 0.02, 1.1, 'sine', 8),
      createOp(1.618, 0.8, 0.004, 2.0, 0.04, 1.2, 'sine', -8),
      createOp(6.41, 0.75, 0.002, 1.4, 0.0, 0.9, 'sine', 0),
    ],
  },
  {
    id: 'chr_01',
    name: 'A.10 CHORAL ORGAN B3',
    category: 'Keys/EP',
    algorithm: 5,
    feedback: 0.22,
    cutoff: 5800,
    resonance: 1.5,
    lfoRate: 6.2,
    lfoDepth: 0.18,
    delay: 0.2,
    reverb: 0.32,
    drive: 0.26,
    ops: [
      createOp(0.5, 0.85, 0.01, 0.2, 0.85, 0.12, 'sine', 0),
      createOp(1.0, 0.9, 0.01, 0.2, 0.85, 0.12, 'sine', 3),
      createOp(2.0, 0.65, 0.008, 0.2, 0.75, 0.12, 'sine', -3),
      createOp(3.0, 0.45, 0.005, 0.08, 0.0, 0.08, 'sine', 0),
    ],
  },
  {
    id: 'ko_01',
    name: 'D.11 KO-1 KALIMBA BELL',
    category: 'Bell/Perc',
    algorithm: 2,
    feedback: 0.24,
    cutoff: 7000,
    resonance: 2.2,
    lfoRate: 3.0,
    lfoDepth: 0.05,
    delay: 0.34,
    reverb: 0.42,
    drive: 0.06,
    ops: [
      createOp(1.0, 0.95, 0.001, 0.55, 0.02, 0.3, 'sine', 0),
      createOp(6.0, 0.48, 0.001, 0.04, 0.0, 0.03, 'sine', 4),
      createOp(3.0, 0.35, 0.001, 0.18, 0.0, 0.1, 'sine', -3),
      createOp(1.0, 0.3, 0.002, 0.3, 0.0, 0.15, 'triangle', 0),
    ],
  },
  {
    id: 'ko_02',
    name: 'S.12 KO-1 LASER SCI-FI',
    category: 'SFX',
    algorithm: 0,
    feedback: 0.9,
    cutoff: 9200,
    resonance: 6.5,
    lfoRate: 11.5,
    lfoDepth: 0.62,
    delay: 0.48,
    reverb: 0.55,
    drive: 0.4,
    ops: [
      createOp(1.0, 0.9, 0.02, 0.6, 0.5, 0.4, 'sine', 0),
      createOp(3.14, 0.85, 0.02, 0.5, 0.45, 0.35, 'sine', 12),
      createOp(7.77, 0.7, 0.01, 0.4, 0.35, 0.3, 'sine', -12),
      createOp(0.33, 0.9, 0.01, 0.4, 0.6, 0.35, 'sine', 0),
    ],
  },
];

export async function fetchFm1Catalog(): Promise<{ firmwares: Fm1FirmwareEntry[]; fromRemote: boolean }> {
  const candidates = [proxyAssetUrl(FM1_CATALOG_URL), FM1_CATALOG_URL];
  for (const url of candidates) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 7000);
      const res = await fetch(url, { signal: controller.signal });
      clearTimeout(timer);
      if (!res.ok) continue;
      const data = await res.json();
      if (Array.isArray(data?.firmwares) && data.firmwares.length > 0) {
        const list: Fm1FirmwareEntry[] = data.firmwares.filter((f: Fm1FirmwareEntry) => !f.byo);
        return { firmwares: list, fromRemote: true };
      }
    } catch {
      // try next candidate
    }
  }
  return { firmwares: FALLBACK_FIRMWARES, fromRemote: false };
}
