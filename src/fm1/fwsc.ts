// JieLi UFW/JLFS (.fwsc) unpacker and DX7 SysEx (.syx) patch parser

function unmask(buf: Uint8Array, off: number, len: number, key = 0xffff) {
  for (let i = 0; i < len; i++) {
    buf[off + i] ^= key & 0xff;
    key = ((key << 1) ^ (key & 0x8000 ? 0x1021 : 0)) & 0xffff;
  }
}

function crc16(buf: Uint8Array, off: number, len: number): number {
  let crc = 0;
  for (let i = 0; i < len; i++) {
    crc ^= buf[off + i] << 8;
    for (let b = 0; b < 8; b++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc;
}

const u16 = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8);
const u32 = (b: Uint8Array, o: number) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

function readStr(b: Uint8Array, o: number, n: number): string {
  let s = '';
  for (let i = 0; i < n && b[o + i]; i++) {
    s += String.fromCharCode(b[o + i]);
  }
  return s;
}

function chipKey(blob: Uint8Array): number {
  let sum = 0;
  for (let i = 0; i < 16; i++) sum += blob[i];
  sum &= 0xff;
  if (sum >= 0xe0) sum = 0xaa;
  else if (sum <= 0x10) sum = 0x55;
  let key = 0;
  for (let i = 0; i < 16; i++) {
    if ((blob[16 + i] ^ blob[15 - i]) < sum) key |= 1 << i;
  }
  return key;
}

export interface FwscInspection {
  valid: boolean;
  flashSize: number;
  appSize: number;
  chipKeyHex: string;
  entries: string[];
}

export function inspectFwscPackage(file: Uint8Array): FwscInspection {
  if (file.length < 20 * 0x30) {
    throw new Error('Arquivo muito pequeno para ser um pacote .fwsc');
  }
  const hdr = new Uint8Array(20 * 0x2f);
  for (let i = 0; i < 20; i++) {
    hdr.set(file.subarray(i * 0x30, i * 0x30 + 0x2f), i * 0x2f);
  }
  unmask(hdr, 0, 0x40);
  if (crc16(hdr, 2, 0x3e) !== u16(hdr, 0)) {
    throw new Error('CRC inválido: não é um pacote .fwsc do M-VAVE FM-1');
  }
  const entryCount = u16(hdr, 8);
  let flashOffset = -1;
  let flashSize = 0;
  for (let k = 0; k < entryCount; k++) {
    const e = hdr.slice(0x40 + k * 0x50, 0x90 + k * 0x50);
    unmask(e, 0, 0x50);
    if (u16(e, 0) === 0) {
      flashOffset = u32(e, 8) + 20 * (0x30 - 0x2f);
      flashSize = u32(e, 12);
      break;
    }
  }
  if (flashOffset < 0 || flashOffset + flashSize > file.length) {
    throw new Error('Imagem flash não encontrada no pacote .fwsc');
  }

  const flash = file.slice(flashOffset, flashOffset + flashSize);
  unmask(flash, 0, 32);
  let key: number | null = null;
  let area: number | null = null;
  const entries: string[] = [];

  for (let o = 32; o + 32 <= flash.length; o += 32) {
    unmask(flash, o, 32);
    const offset = u32(flash, o + 4);
    const size = u32(flash, o + 8);
    const flags = flash[o + 12];
    const last = u16(flash, o + 14);
    const name = readStr(flash, o + 16, 16);
    if (name) entries.push(name);
    if (name === 'isd_config.ini' && offset + 34 <= flash.length && crc16(flash, offset, 32) === u16(flash, offset + 32)) {
      key = chipKey(flash.subarray(offset, offset + 32));
    }
    if (name === 'app_dir_head' && flags === 0x81 && area === null) {
      area = offset;
    }
    void size;
    if (last) break;
  }

  let appSize = 0;
  if (key !== null && area !== null && area + 32 <= flash.length) {
    for (let i = 0; i < 512 && area + i + 32 <= flash.length; i += 32) {
      unmask(flash, area + i, 32, key ^ (i >> 2));
      const name = readStr(flash, area + i + 16, 16);
      const size = u32(flash, area + i + 8);
      const flags = flash[area + i + 12];
      const last = u16(flash, area + i + 14);
      if (name === 'app.bin' && flags === 0x82) {
        appSize = size;
        break;
      }
      if (last) break;
    }
  }

  return {
    valid: true,
    flashSize,
    appSize,
    chipKeyHex: key !== null ? `0x${key.toString(16).padStart(4, '0').toUpperCase()}` : 'N/A',
    entries,
  };
}

export interface FmOpConfig {
  ratio: number;
  level: number;
  a: number;
  d: number;
  s: number;
  r: number;
  wave: OscillatorType;
  detune: number;
}

export interface KaossPatch {
  id: string;
  name: string;
  category: 'Lead' | 'Acid/Bass' | 'Keys/EP' | 'Pads' | 'Bell/Perc' | 'Brass/Pluck' | 'SFX' | 'Drum';
  algorithm: number;
  feedback: number;
  cutoff: number;
  resonance: number;
  lfoRate: number;
  lfoDepth: number;
  delay: number;
  reverb: number;
  drive: number;
  ops: [FmOpConfig, FmOpConfig, FmOpConfig, FmOpConfig];
}

export function createOp(
  ratio: number,
  level: number,
  a: number,
  d: number,
  s: number,
  r: number,
  wave: OscillatorType = 'sine',
  detune = 0,
): FmOpConfig {
  return { ratio, level, a, d, s, r, wave, detune };
}

export function parseDx7Sysex(bytes: Uint8Array, prefix = 'DX7'): KaossPatch[] {
  const patches: KaossPatch[] = [];
  let startOffset = -1;
  for (let i = 0; i < bytes.length - 10; i++) {
    if (bytes[i] === 0xf0 && bytes[i + 1] === 0x43 && (bytes[i + 3] === 0x09 || bytes[i + 3] === 0x00)) {
      startOffset = i + 6;
      break;
    }
  }
  if (startOffset < 0 && bytes.length >= 4096) startOffset = 0;
  if (startOffset < 0) return patches;

  const voiceCount = Math.min(32, Math.floor((bytes.length - startOffset) / 128));
  const coarseRatios = [0.5, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31];

  for (let v = 0; v < voiceCount; v++) {
    const base = startOffset + v * 128;
    if (base + 128 > bytes.length) break;
    let rawName = '';
    for (let c = 0; c < 10; c++) {
      const ch = bytes[base + 118 + c] & 0x7f;
      rawName += ch >= 32 && ch <= 126 ? String.fromCharCode(ch) : ' ';
    }
    const cleanName = rawName.trim() || `${prefix} ${String(v + 1).padStart(2, '0')}`;
    const alg = (bytes[base + 110] & 0x1f) % 6;
    const fb = ((bytes[base + 111] & 0x07) / 7) * 0.85;

    const ops: FmOpConfig[] = [];
    for (let opIdx = 0; opIdx < 4; opIdx++) {
      const o = base + opIdx * 17;
      const r1 = bytes[o] & 0x7f;
      const r4 = bytes[o + 3] & 0x7f;
      const l3 = bytes[o + 6] & 0x7f;
      const outLvl = bytes[o + 14] & 0x7f;
      const coarse = (bytes[o + 15] >> 1) & 0x1f;
      const det = (bytes[o + 16] & 0x0f) - 7;
      ops.push(
        createOp(
          coarseRatios[coarse] || 1,
          Math.max(0.15, outLvl / 99),
          Math.max(0.002, (99 - r1) * 0.004),
          0.35,
          Math.max(0.05, l3 / 99),
          Math.max(0.05, (99 - r4) * 0.012),
          'sine',
          det * 2,
        ),
      );
    }

    patches.push({
      id: `syx_${v}_${cleanName.replace(/\W+/g, '_')}`,
      name: cleanName,
      category: 'Keys/EP',
      algorithm: alg,
      feedback: fb,
      cutoff: 7200,
      resonance: 1.8,
      lfoRate: 4.5,
      lfoDepth: 0.12,
      delay: 0.28,
      reverb: 0.38,
      drive: 0.1,
      ops: [ops[0], ops[1], ops[2], ops[3]],
    });
  }
  return patches;
}
