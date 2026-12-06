// FM-1 WebAssembly AudioWorklet Processor (compatible with joakimeriksson/fm1-emu fm1_web.wasm)
// Includes sample-accurate stereo PCM capture for Looper tracks.
const AHEAD_FRAMES = 1024;

function jitImports(exports, stats) {
  let next;
  return {
    fm1_jit_compile(ptr, len, hRead, hWrite, hOp) {
      const start = now();
      try {
        const x = exports();
        const bytes = new Uint8Array(x.memory.buffer, ptr, len).slice();
        const table = x.__indirect_function_table;
        const env = {
          memory: x.memory,
          h_read: table.get(hRead),
          h_write: table.get(hWrite),
          h_op: table.get(hOp),
        };
        const run = new WebAssembly.Instance(new WebAssembly.Module(bytes), { env }).exports.run;
        if (next === undefined || next >= table.length) {
          next = table.length;
          table.grow(256);
        }
        const slot = next++;
        table.set(slot, run);
        stats.regions++;
        stats.bytes += len;
        stats.tableSlots = table.length;
        return slot;
      } catch (e) {
        stats.failed++;
        stats.error = String(e);
        return 0;
      } finally {
        const elapsed = now() - start;
        stats.compileMs += elapsed;
        stats.compileMaxMs = Math.max(stats.compileMaxMs, elapsed);
      }
    },
  };
}

function budgets(mhz, frames) {
  return {
    boot: mhz * 1e6 * 0.02,
    play: (mhz * 1e6 * 1.5 * frames) / sampleRate,
  };
}

const now = globalThis.performance?.now ? () => performance.now() : () => Date.now();

class Fm1Processor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.x = null;
    this.bootToken = 0;
    this.module = null;
    this.paused = false;
    this.gain = 0.85;

    // PCM loop capture state
    this.capturing = false;
    this.captureId = '';
    this.captureTargetFrames = 0;
    this.captureWritten = 0;
    this.captureL = null;
    this.captureR = null;

    this.port.onmessage = async (e) => {
      const m = e.data;
      if (m.type === 'boot') {
        const token = ++this.bootToken;
        try {
          await this.boot(m, token);
        } catch (err) {
          if (token !== this.bootToken) return;
          this.paused = false;
          this.port.postMessage({ type: 'error', seq: m.seq, message: `boot: ${err}` });
        }
      } else if (m.type === 'cancel-boot') {
        ++this.bootToken;
        this.x = null;
      } else if (m.type === 'gain') {
        this.gain = Math.max(0, Math.min(1.5, Number(m.value) || 0));
      } else if (m.type === 'pause') {
        this.paused = Boolean(m.paused);
      } else if (m.type === 'start-capture') {
        const maxFrames = Math.max(128, Math.min(sampleRate * 32, Math.round(m.targetFrames || sampleRate * 4)));
        this.captureId = String(m.captureId || 'A');
        this.captureTargetFrames = maxFrames;
        this.captureWritten = 0;
        this.captureL = new Float32Array(maxFrames);
        this.captureR = new Float32Array(maxFrames);
        this.capturing = true;
      } else if (m.type === 'stop-capture') {
        this.finishCapture(Boolean(m.discard));
      } else if (this.x) {
        if (m.type === 'key') this.x.fm1_key(m.id, m.down ? 1 : 0);
        else if (m.type === 'enc') this.x.fm1_enc(m.enc, m.clicks);
        else if (m.type === 'pot') this.x.fm1_pot(m.value);
        else if (m.type === 'midi') {
          for (const b of m.bytes) this.x.fm1_midi(b);
        }
      }
    };
  }

  finishCapture(discard = false) {
    if (!this.capturing) return;
    this.capturing = false;
    if (discard || this.captureWritten < 128 || !this.captureL || !this.captureR) {
      this.captureL = null;
      this.captureR = null;
      this.captureWritten = 0;
      return;
    }
    const left = this.captureL.slice(0, this.captureWritten);
    const right = this.captureR.slice(0, this.captureWritten);
    const captureId = this.captureId;
    this.captureL = null;
    this.captureR = null;
    this.captureWritten = 0;
    this.port.postMessage(
      {
        type: 'captured',
        captureId,
        sampleRate,
        left,
        right,
      },
      [left.buffer, right.buffer],
    );
  }

  async boot(m, token) {
    if (!this.module) {
      this.module = await WebAssembly.compile(m.wasm);
    }
    let x;
    this.jit = { regions: 0, failed: 0, error: '', bytes: 0, tableSlots: 0, compileMs: 0, compileMaxMs: 0 };
    x = (await WebAssembly.instantiate(this.module, { env: jitImports(() => x, this.jit) })).exports;
    if (token !== this.bootToken) return;

    x.fm1_jit(m.jit === false ? 0 : 1, 16);
    x.fm1_flash_part?.(m.chip === 'uc25hq80' ? 1 : 0);
    const ahead = x.fm1_ahead ? m.ahead ?? AHEAD_FRAMES : 0;
    x.fm1_ahead?.(ahead);

    const copy = (buf) => {
      const p = x.fm1_alloc(buf.byteLength);
      new Uint8Array(x.memory.buffer, p, buf.byteLength).set(new Uint8Array(buf));
      return p;
    };

    const pkg = copy(m.package);
    if (x.fm1_boot_fwsc(pkg, m.package.byteLength, 0, 0, m.mhz) !== 0) {
      throw new Error('Pacote .fwsc inválido ou incompatível');
    }
    if (m.syx && x.fm1_load_syx(copy(m.syx), m.syx.byteLength) === 1) {
      throw new Error('Este firmware não suporta banco DX7 .syx');
    }

    this.x = x;
    this.mhz = m.mhz;
    this.ahead = ahead;
    this.budget = budgets(m.mhz, 128).boot;
    this.playing = false;
    this.views = null;
    this.lcdRevision = null;
    this.reportFrames = 0;
    this.seq = m.seq;
    this.paused = false;
    this.board = x.fm1_board();

    this.port.postMessage({ type: 'booted', seq: m.seq, board: this.board });
  }

  process(_inputs, outputs) {
    const out = outputs[0];
    const x = this.x;
    if (!x || this.paused) return true;

    const n = out[0].length;
    let have = 0;
    try {
      have = x.fm1_render(n, this.budget);
    } catch (err) {
      this.x = null;
      this.port.postMessage({ type: 'error', seq: this.seq, fatal: true, message: `render: ${err}` });
      return true;
    }

    const buffer = x.memory.buffer;
    const lp = x.fm1_out_l();
    const rp = x.fm1_out_r();
    if (
      !this.views ||
      this.views.l.buffer !== buffer ||
      this.views.l.length !== n ||
      this.views.l.byteOffset !== lp ||
      this.views.r.byteOffset !== rp
    ) {
      this.views = {
        l: new Float32Array(buffer, lp, n),
        r: new Float32Array(buffer, rp, n),
      };
    }

    const { l, r } = this.views;
    const g = this.gain;
    for (let i = 0; i < n; i++) {
      out[0][i] = l[i] * g;
      if (out[1]) out[1][i] = r[i] * g;
    }

    // Record raw unattenuated FM-1 output while capturing loop track
    if (this.capturing && this.captureL && this.captureR) {
      const remaining = this.captureTargetFrames - this.captureWritten;
      const toCopy = Math.min(n, remaining);
      for (let i = 0; i < toCopy; i++) {
        this.captureL[this.captureWritten + i] = l[i];
        this.captureR[this.captureWritten + i] = r[i];
      }
      this.captureWritten += toCopy;
      if (this.captureWritten >= this.captureTargetFrames) {
        this.finishCapture(false);
      }
    }

    if (have > 0 && !this.playing) {
      this.playing = true;
      if (this.ahead > 0) this.budget = budgets(this.mhz, n).play;
    }

    this.reportFrames += n;
    if (this.reportFrames >= sampleRate / 30) {
      const revision = x.fm1_lcd_revision();
      const lcd = revision !== this.lcdRevision ? new Uint16Array(x.memory.buffer, x.fm1_lcd(), 240 * 240).slice() : null;
      this.lcdRevision = revision;
      const leds = new Float32Array(x.memory.buffer, x.fm1_leds(), 41).slice();
      const transfer = [leds.buffer];
      if (lcd) transfer.push(lcd.buffer);
      this.port.postMessage(
        {
          type: 'frame',
          seq: this.seq,
          lcd,
          leds,
          ms: x.fm1_ms(),
          halted: x.fm1_halted(),
          playing: this.playing,
          jitRegions: this.jit?.regions || 0,
        },
        transfer,
      );
      this.reportFrames = 0;
    }
    return true;
  }
}

registerProcessor('fm1', Fm1Processor);
