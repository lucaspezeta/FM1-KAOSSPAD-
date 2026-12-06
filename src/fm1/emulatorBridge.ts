import { FM1_WASM_URL, proxyAssetUrl, type Fm1FirmwareEntry } from './catalog';

export interface Fm1EmuFrame {
  lcd: Uint16Array | null;
  leds: Float32Array;
  ms: number;
  playing: boolean;
  halted: boolean;
  jitRegions: number;
}

export interface Fm1BridgeCallbacks {
  onStatus: (status: 'idle' | 'loading' | 'running' | 'error', detail: string) => void;
  onFrame: (frame: Fm1EmuFrame) => void;
  onAudioCaptured?: (captureId: string, buffer: AudioBuffer) => void;
}

export class Fm1EmulatorBridge {
  private ctx: AudioContext | null = null;
  private node: AudioWorkletNode | null = null;
  private outputGain: GainNode | null = null;
  private wasmBytes: ArrayBuffer | null = null;
  private packageCache = new Map<string, Uint8Array>();
  private bootSeq = 0;
  private callbacks: Fm1BridgeCallbacks;
  private workletReady = false;
  private gainValue = 0.85;
  private bypassed = false;

  constructor(callbacks: Fm1BridgeCallbacks) {
    this.callbacks = callbacks;
  }

  async ensureWorklet(audioCtx: AudioContext): Promise<void> {
    if (this.ctx !== audioCtx) {
      this.ctx = audioCtx;
      this.workletReady = false;
      this.node = null;
      this.outputGain = null;
    }
    if (!this.workletReady) {
      await audioCtx.audioWorklet.addModule('/fm1-worklet.js');
      this.workletReady = true;
    }
    if (!this.outputGain) {
      this.outputGain = audioCtx.createGain();
      this.outputGain.gain.value = this.bypassed ? 0 : this.gainValue;
      this.outputGain.connect(audioCtx.destination);
    }
    if (!this.node) {
      this.node = new AudioWorkletNode(audioCtx, 'fm1', {
        numberOfInputs: 0,
        numberOfOutputs: 1,
        outputChannelCount: [2],
      });
      this.node.connect(this.outputGain);
      this.node.port.onmessage = (e) => {
        const m = e.data;
        if (m.type === 'booted') {
          this.callbacks.onStatus('running', 'FM-1 WASM CPU emulado em tempo real');
        } else if (m.type === 'error') {
          this.callbacks.onStatus('error', m.message || 'Erro no emulador FM-1');
        } else if (m.type === 'frame') {
          this.callbacks.onFrame({
            lcd: m.lcd || null,
            leds: m.leds,
            ms: m.ms || 0,
            playing: Boolean(m.playing),
            halted: Boolean(m.halted),
            jitRegions: m.jitRegions || 0,
          });
        } else if (m.type === 'captured' && this.ctx) {
          const left = m.left as Float32Array;
          const right = m.right as Float32Array;
          const sr = Number(m.sampleRate) || this.ctx.sampleRate;
          const buf = this.ctx.createBuffer(2, left.length, sr);
          buf.copyToChannel(new Float32Array(left), 0);
          buf.copyToChannel(new Float32Array(right), 1);
          this.callbacks.onAudioCaptured?.(String(m.captureId), buf);
        }
      };
    }
  }

  private async fetchBinary(url: string): Promise<Uint8Array> {
    const candidates = [proxyAssetUrl(url), url];
    let lastError = 'Falha de rede';
    for (const u of candidates) {
      try {
        const res = await fetch(u);
        if (!res.ok) {
          lastError = `HTTP ${res.status}`;
          continue;
        }
        return new Uint8Array(await res.arrayBuffer());
      } catch (err) {
        lastError = err instanceof Error ? err.message : 'Erro ao baixar binário';
      }
    }
    throw new Error(lastError);
  }

  async bootFirmware(audioCtx: AudioContext, fw: Fm1FirmwareEntry, mhz: number, syx?: Uint8Array | null): Promise<void> {
    const seq = ++this.bootSeq;
    this.callbacks.onStatus('loading', `Carregando ${fw.name} (${mhz} MHz)...`);
    await this.ensureWorklet(audioCtx);
    if (seq !== this.bootSeq) return;

    if (!this.wasmBytes) {
      const wasmU8 = await this.fetchBinary(FM1_WASM_URL);
      this.wasmBytes = wasmU8.buffer.slice(wasmU8.byteOffset, wasmU8.byteOffset + wasmU8.byteLength) as ArrayBuffer;
    }
    if (seq !== this.bootSeq) return;

    let pkgBytes: Uint8Array | undefined = fw.localBytes || this.packageCache.get(fw.id);
    if (!pkgBytes) {
      if (!fw.package) {
        throw new Error(`Firmware ${fw.name} não possui pacote .fwsc público`);
      }
      pkgBytes = await this.fetchBinary(fw.package);
      this.packageCache.set(fw.id, pkgBytes);
    }
    if (seq !== this.bootSeq) return;

    const effMhz = Math.max(mhz, fw.minMhz || 0);
    const pkgCopy = pkgBytes.slice();
    const syxCopy = syx ? syx.slice() : null;

    const transfer: Transferable[] = [pkgCopy.buffer];
    if (syxCopy) transfer.push(syxCopy.buffer);

    this.node?.port.postMessage(
      {
        type: 'boot',
        seq,
        wasm: this.wasmBytes,
        package: pkgCopy,
        syx: syxCopy,
        mhz: effMhz,
        jit: true,
        chip: 'p25q80',
      },
      transfer,
    );
  }

  setKey(id: number, down: boolean) {
    this.node?.port.postMessage({ type: 'key', id, down });
  }

  turnEncoder(enc: number, clicks: number) {
    if (!clicks) return;
    this.node?.port.postMessage({ type: 'enc', enc, clicks });
  }

  setPot(value: number) {
    this.node?.port.postMessage({ type: 'pot', value: Math.max(0, Math.min(1023, Math.round(value))) });
  }

  sendMidi(bytes: number[]) {
    if (this.bypassed) return;
    this.node?.port.postMessage({ type: 'midi', bytes });
  }

  setGain(value: number) {
    this.gainValue = Math.max(0, Math.min(1.5, value));
    if (this.outputGain && this.ctx) {
      this.outputGain.gain.setTargetAtTime(this.bypassed ? 0 : this.gainValue, this.ctx.currentTime, 0.015);
    }
  }

  setBypass(bypass: boolean) {
    this.bypassed = bypass;
    if (this.outputGain && this.ctx) {
      this.outputGain.gain.setTargetAtTime(bypass ? 0 : this.gainValue, this.ctx.currentTime, 0.015);
    }
  }

  startAudioCapture(captureId: string, durationSec: number) {
    if (!this.ctx || !this.node) return;
    const targetFrames = Math.round(durationSec * this.ctx.sampleRate);
    this.node.port.postMessage({ type: 'start-capture', captureId, targetFrames });
  }

  stopAudioCapture(discard = false) {
    this.node?.port.postMessage({ type: 'stop-capture', discard });
  }

  dispose() {
    this.node?.port.postMessage({ type: 'cancel-boot' });
    this.node?.disconnect();
    this.outputGain?.disconnect();
    this.node = null;
    this.outputGain = null;
  }
}
