import { KEY_NAMES, KO1_SCALES } from '../fm1/catalog';
import type { KaossPatch } from '../fm1/fwsc';

export interface ActiveVoice {
  midiNote: number;
  updatePitchAndY: (newMidi: number, newY: number, penState: PenTelemetry) => void;
  release: () => void;
}

export interface PenTelemetry {
  active: boolean;
  pressure: number;
  tiltX: number;
  tiltY: number;
  pressureTarget: string;
  tiltTarget: string;
}

export interface SynthModConfig {
  yAxisTarget: string;
  masterVolume: number;
  synthMix: number; // 0 = mute synth voice, 1 = full synth voice
  isolatedSnapshot?: boolean; // True when playing back a frozen looper snapshot
}

export function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function midiToNoteName(midi: number): string {
  const name = KEY_NAMES[((midi % 12) + 12) % 12];
  const oct = Math.floor(midi / 12) - 1;
  return `${name}${oct}`;
}

export function quantizeXToMidi(
  xNorm: number,
  keyIndex: number,
  scaleId: string,
  baseOctave: number,
  octaveSpan: number,
): number {
  const scale = KO1_SCALES.find((s) => s.id === scaleId) || KO1_SCALES[0];
  const intervals = scale.intervals;
  const totalNotes = intervals.length * octaveSpan + 1;
  const idx = Math.max(0, Math.min(totalNotes - 1, Math.floor(Math.max(0, Math.min(0.9999, xNorm)) * totalNotes)));
  const octOffset = Math.floor(idx / intervals.length);
  const degree = intervals[idx % intervals.length];
  const rootMidi = (baseOctave + 1) * 12 + keyIndex;
  return Math.max(24, Math.min(108, rootMidi + octOffset * 12 + degree));
}

export function getScaleNotesCount(scaleId: string, octaveSpan: number): number {
  const scale = KO1_SCALES.find((s) => s.id === scaleId) || KO1_SCALES[0];
  return scale.intervals.length * octaveSpan + 1;
}

function makeDistortionCurve(amount: number): Float32Array<ArrayBuffer> {
  const k = amount * 65;
  const nSamples = 1024;
  const buf = new ArrayBuffer(nSamples * 4);
  const curve = new Float32Array(buf);
  for (let i = 0; i < nSamples; i++) {
    const x = (i * 2) / nSamples - 1;
    curve[i] = k <= 0.1 ? x : ((3 + k) * x * 20 * (Math.PI / 180)) / (Math.PI + k * Math.abs(x));
  }
  return curve;
}

function createReverbIR(ctx: AudioContext, seconds = 2.0, decay = 2.8): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * seconds);
  const impulse = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = impulse.getChannelData(ch);
    for (let i = 0; i < len; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
    }
  }
  return impulse;
}

export class KaossSynthEngine {
  public audioCtx: AudioContext | null = null;
  public analyser: AnalyserNode | null = null;
  private driveNode: WaveShaperNode | null = null;
  private masterFilter: BiquadFilterNode | null = null;
  private masterGain: GainNode | null = null;
  private loopBusGain: GainNode | null = null;
  private delayNode: DelayNode | null = null;
  private delayFb: GainNode | null = null;
  private delayWet: GainNode | null = null;
  private reverbNode: ConvolverNode | null = null;
  private reverbWet: GainNode | null = null;

  private activeVoices = new Set<{ release: () => void }>();
  private loopSources = new Map<string, { src: AudioBufferSourceNode; gain: GainNode }>();

  init(existingCtx?: AudioContext | null): AudioContext {
    if (this.audioCtx) {
      if (this.audioCtx.state === 'suspended') void this.audioCtx.resume();
      return this.audioCtx;
    }

    const ctx = existingCtx || new AudioContext({ latencyHint: 'interactive' });
    this.audioCtx = ctx;

    this.driveNode = ctx.createWaveShaper();
    this.driveNode.curve = makeDistortionCurve(0.2);
    this.driveNode.oversample = '2x';

    this.masterFilter = ctx.createBiquadFilter();
    this.masterFilter.type = 'lowpass';
    this.masterFilter.frequency.value = 7200;
    this.masterFilter.Q.value = 2.2;

    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = 0.72;

    this.loopBusGain = ctx.createGain();
    this.loopBusGain.gain.value = 0.85;

    this.delayNode = ctx.createDelay(1.5);
    this.delayNode.delayTime.value = 0.36;
    this.delayFb = ctx.createGain();
    this.delayFb.gain.value = 0.36;
    this.delayWet = ctx.createGain();
    this.delayWet.gain.value = 0.28;
    this.delayNode.connect(this.delayFb);
    this.delayFb.connect(this.delayNode);

    this.reverbNode = ctx.createConvolver();
    this.reverbNode.buffer = createReverbIR(ctx, 1.9, 2.6);
    this.reverbWet = ctx.createGain();
    this.reverbWet.gain.value = 0.32;

    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 256;

    this.driveNode.connect(this.masterFilter);
    this.masterFilter.connect(this.masterGain);
    this.masterFilter.connect(this.delayNode);
    this.delayNode.connect(this.delayWet);
    this.delayWet.connect(this.masterGain);
    this.masterFilter.connect(this.reverbNode);
    this.reverbNode.connect(this.reverbWet);
    this.reverbWet.connect(this.masterGain);

    this.masterGain.connect(this.analyser);
    this.loopBusGain.connect(this.analyser);
    this.analyser.connect(ctx.destination);

    return ctx;
  }

  applyPatchFx(patch: KaossPatch, modConfig: SynthModConfig, bpm: number) {
    if (!this.audioCtx || !this.masterFilter || !this.delayNode || !this.delayWet || !this.reverbWet || !this.driveNode || !this.masterGain || !this.loopBusGain) {
      return;
    }
    const t = this.audioCtx.currentTime;
    this.masterFilter.frequency.setTargetAtTime(patch.cutoff, t, 0.03);
    this.masterFilter.Q.setTargetAtTime(patch.resonance, t, 0.03);
    this.delayWet.gain.setTargetAtTime(patch.delay * 0.65, t, 0.03);
    this.reverbWet.gain.setTargetAtTime(patch.reverb * 0.55, t, 0.03);
    this.driveNode.curve = makeDistortionCurve(patch.drive);
    const eighthSec = Math.min(0.95, 30 / Math.max(60, bpm));
    this.delayNode.delayTime.setTargetAtTime(eighthSec, t, 0.04);
    this.masterGain.gain.setTargetAtTime(modConfig.masterVolume * 0.85, t, 0.02);
    this.loopBusGain.gain.setTargetAtTime(modConfig.masterVolume, t, 0.02);
  }

  setMasterAndMix(masterVolume: number, _synthMix: number) {
    if (!this.audioCtx || !this.masterGain || !this.loopBusGain) return;
    const t = this.audioCtx.currentTime;
    this.masterGain.gain.setTargetAtTime(masterVolume * 0.85, t, 0.02);
    this.loopBusGain.gain.setTargetAtTime(masterVolume, t, 0.02);
  }

  // Trigger a PCM AudioBuffer captured from the FM-1 WASM engine for loop playback
  playAudioLoopBuffer(trackId: string, buffer: AudioBuffer, gain = 1.0, offsetSec = 0) {
    if (!this.audioCtx || !this.loopBusGain) return;
    if (this.audioCtx.state === 'suspended') void this.audioCtx.resume();
    this.stopAudioLoop(trackId);

    const src = this.audioCtx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;

    const trackGain = this.audioCtx.createGain();
    trackGain.gain.value = Math.max(0, Math.min(1.5, gain));

    src.connect(trackGain);
    trackGain.connect(this.loopBusGain);
    const safeOffset = buffer.duration > 0 ? offsetSec % buffer.duration : 0;
    src.start(0, safeOffset);
    this.loopSources.set(trackId, { src, gain: trackGain });
  }

  setAudioLoopGain(trackId: string, gain: number) {
    const entry = this.loopSources.get(trackId);
    if (!entry || !this.audioCtx) return;
    entry.gain.gain.setTargetAtTime(Math.max(0, Math.min(1.5, gain)), this.audioCtx.currentTime, 0.02);
  }

  stopAudioLoop(trackId: string) {
    const entry = this.loopSources.get(trackId);
    if (!entry) return;
    try {
      entry.src.stop();
      entry.src.disconnect();
      entry.gain.disconnect();
    } catch {
      // already stopped
    }
    this.loopSources.delete(trackId);
  }

  stopAllAudioLoops() {
    for (const id of [...this.loopSources.keys()]) {
      this.stopAudioLoop(id);
    }
  }

  triggerVoice(
    midiNote: number,
    velocity: number,
    yMod: number,
    patch: KaossPatch,
    modConfig: SynthModConfig,
    penState: PenTelemetry,
    autoReleaseSec: number | null = null,
  ): ActiveVoice | null {
    if (!this.audioCtx || !this.driveNode || !this.masterFilter || !this.delayWet || !this.masterGain) return null;
    if (this.audioCtx.state === 'suspended') void this.audioCtx.resume();
    if (modConfig.synthMix <= 0.01) return null;

    const ctx = this.audioCtx;
    const now = ctx.currentTime;
    const baseFreq = midiToFreq(midiNote);
    const yTarget = modConfig.yAxisTarget;
    const penPress = penState.active ? Math.max(0.15, penState.pressure) : 1.0;
    const pPressDest = penState.pressureTarget;

    let fmBoost = yTarget === 'fmIndex' ? 0.35 + yMod * 1.85 : 1.0;
    if (penState.active && (pPressDest === 'fmIndex' || pPressDest === 'fmAndVol')) {
      fmBoost *= 0.3 + penPress * 1.6;
    }

    let fbBoost = yTarget === 'feedback' ? 0.2 + yMod * 1.8 : 1.0;
    if (penState.active && pPressDest === 'feedback') {
      fbBoost *= 0.25 + penPress * 1.75;
    }

    let lfoBoost = yTarget === 'lfoDepth' ? yMod * 2.5 : 1.0;
    if (penState.active && penState.tiltTarget === 'lfoDepth') {
      const tiltMag = Math.min(1, (Math.abs(penState.tiltX) + Math.abs(penState.tiltY)) / 60);
      lfoBoost += tiltMag * 2.2;
    }

    const effVel =
      penState.active && pPressDest === 'fmAndVol' ? Math.max(0.2, velocity * (0.35 + penPress * 0.75)) : velocity;

    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.setValueAtTime(patch.lfoRate || 4.5, now);
    const lfoPitchGain = ctx.createGain();
    lfoPitchGain.gain.setValueAtTime((patch.lfoDepth || 0.1) * lfoBoost * 18, now);
    lfo.connect(lfoPitchGain);
    lfo.start(now);

    const oscs: OscillatorNode[] = [];
    const envGains: GainNode[] = [];
    const modGains: GainNode[] = [];

    for (let i = 0; i < 4; i++) {
      const op = patch.ops[i];
      const osc = ctx.createOscillator();
      osc.type = op.wave || 'sine';
      osc.frequency.setValueAtTime(baseFreq * op.ratio, now);
      osc.detune.setValueAtTime(op.detune || 0, now);
      lfoPitchGain.connect(osc.detune);

      const env = ctx.createGain();
      const peak = Math.max(0.0001, op.level * effVel);
      const sustainLvl = Math.max(0.0001, peak * op.s);
      env.gain.setValueAtTime(0.0001, now);
      env.gain.linearRampToValueAtTime(peak, now + Math.max(0.002, op.a));
      env.gain.exponentialRampToValueAtTime(sustainLvl, now + Math.max(0.005, op.a + op.d));

      const modScale = ctx.createGain();
      modScale.gain.setValueAtTime(baseFreq * 3.2 * fmBoost, now);

      osc.connect(env);
      env.connect(modScale);
      oscs.push(osc);
      envGains.push(env);
      modGains.push(modScale);
    }

    const fbGain = ctx.createGain();
    fbGain.gain.setValueAtTime((patch.feedback || 0) * fbBoost * baseFreq * 2.1, now);
    envGains[3].connect(fbGain);
    fbGain.connect(oscs[3].frequency);

    // Per-voice output & filter so frozen Looper snapshot voices retain their exact recorded patch timbre!
    const voiceOut = ctx.createGain();
    const baseVoiceLevel = 0.32 * Math.max(0.05, Math.min(1.2, modConfig.synthMix));
    voiceOut.gain.setValueAtTime(baseVoiceLevel, now);

    let voiceFilter: BiquadFilterNode | null = null;
    if (modConfig.isolatedSnapshot) {
      voiceFilter = ctx.createBiquadFilter();
      voiceFilter.type = 'lowpass';
      const minC = 220;
      const maxC = Math.max(1200, patch.cutoff * 1.55);
      const targetCutoff = yTarget === 'filter' || yTarget === 'fmIndex' ? minC + Math.pow(yMod, 1.5) * (maxC - minC) : patch.cutoff;
      voiceFilter.frequency.setValueAtTime(targetCutoff, now);
      voiceFilter.Q.setValueAtTime(patch.resonance || 2, now);
      voiceOut.connect(voiceFilter);
      voiceFilter.connect(this.masterGain);
      if (this.delayNode && patch.delay > 0.05) {
        const snapDelay = ctx.createGain();
        snapDelay.gain.value = patch.delay * 0.45;
        voiceFilter.connect(snapDelay);
        snapDelay.connect(this.delayNode);
      }
    } else {
      voiceOut.connect(this.driveNode);
    }

    const alg = patch.algorithm || 0;
    if (alg === 0) {
      modGains[3].connect(oscs[2].frequency);
      modGains[2].connect(oscs[1].frequency);
      modGains[1].connect(oscs[0].frequency);
      envGains[0].connect(voiceOut);
    } else if (alg === 1) {
      modGains[3].connect(oscs[1].frequency);
      modGains[2].connect(oscs[1].frequency);
      modGains[1].connect(oscs[0].frequency);
      envGains[0].connect(voiceOut);
    } else if (alg === 2) {
      modGains[3].connect(oscs[2].frequency);
      modGains[3].connect(oscs[1].frequency);
      modGains[2].connect(oscs[0].frequency);
      modGains[1].connect(oscs[0].frequency);
      envGains[0].connect(voiceOut);
    } else if (alg === 3) {
      modGains[3].connect(oscs[2].frequency);
      modGains[1].connect(oscs[0].frequency);
      envGains[2].connect(voiceOut);
      envGains[0].connect(voiceOut);
    } else if (alg === 4) {
      modGains[3].connect(oscs[2].frequency);
      modGains[3].connect(oscs[1].frequency);
      modGains[3].connect(oscs[0].frequency);
      envGains[2].connect(voiceOut);
      envGains[1].connect(voiceOut);
      envGains[0].connect(voiceOut);
    } else {
      envGains[3].connect(voiceOut);
      envGains[2].connect(voiceOut);
      envGains[1].connect(voiceOut);
      envGains[0].connect(voiceOut);
    }

    oscs.forEach((o) => o.start(now));

    let released = false;
    const masterFilterRef = this.masterFilter;
    const delayWetRef = this.delayWet;

    const voiceObj: ActiveVoice = {
      midiNote,
      updatePitchAndY: (newMidi: number, newY: number, livePen: PenTelemetry) => {
        if (released || !this.audioCtx) return;
        const t = this.audioCtx.currentTime;
        const f = midiToFreq(newMidi);
        voiceObj.midiNote = newMidi;
        const pressMod = livePen.active ? Math.max(0.15, livePen.pressure) : 1.0;
        const pressDest = livePen.pressureTarget;

        for (let i = 0; i < 4; i++) {
          oscs[i].frequency.setTargetAtTime(f * patch.ops[i].ratio, t, 0.012);
          let boost = modConfig.yAxisTarget === 'fmIndex' ? 0.35 + newY * 1.85 : 1.0;
          if (livePen.active && (pressDest === 'fmIndex' || pressDest === 'fmAndVol')) {
            boost *= 0.3 + pressMod * 1.6;
          }
          modGains[i].gain.setTargetAtTime(f * 3.2 * boost, t, 0.015);
        }

        if (livePen.active && pressDest === 'fmAndVol') {
          voiceOut.gain.setTargetAtTime((0.14 + pressMod * 0.34) * modConfig.synthMix, t, 0.015);
        }

        if (modConfig.yAxisTarget === 'filter' || modConfig.yAxisTarget === 'fmIndex' || (livePen.active && pressDest === 'cutoff')) {
          const minC = 220;
          const maxC = Math.max(1200, patch.cutoff * 1.55);
          const modFactor = livePen.active && pressDest === 'cutoff' ? pressMod : newY;
          const targetCutoff = minC + Math.pow(modFactor, 1.5) * (maxC - minC);
          (voiceFilter || masterFilterRef).frequency.setTargetAtTime(targetCutoff, t, 0.02);
        }

        if (!modConfig.isolatedSnapshot && livePen.active && livePen.tiltTarget !== 'off') {
          const tiltNorm = Math.min(1, (Math.abs(livePen.tiltX) + Math.abs(livePen.tiltY)) / 65);
          if (livePen.tiltTarget === 'resAndDrive') {
            masterFilterRef.Q.setTargetAtTime((patch.resonance || 2) + tiltNorm * 8.5, t, 0.02);
          } else if (livePen.tiltTarget === 'delaySend') {
            delayWetRef.gain.setTargetAtTime(Math.min(0.78, (patch.delay || 0.2) + tiltNorm * 0.55), t, 0.02);
          }
        }
      },
      release: () => {
        if (released || !this.audioCtx) return;
        released = true;
        this.activeVoices.delete(voiceObj);
        const t = this.audioCtx.currentTime;
        let maxRel = 0.05;
        for (let i = 0; i < 4; i++) {
          const rel = Math.max(0.03, patch.ops[i].r);
          if (rel > maxRel) maxRel = rel;
          envGains[i].gain.cancelScheduledValues(t);
          envGains[i].gain.setValueAtTime(Math.max(0.0001, envGains[i].gain.value), t);
          envGains[i].gain.exponentialRampToValueAtTime(0.0001, t + rel);
        }
        setTimeout(() => {
          try {
            oscs.forEach((o) => o.stop());
            lfo.stop();
            voiceOut.disconnect();
            voiceFilter?.disconnect();
          } catch {
            // already stopped
          }
        }, (maxRel + 0.08) * 1000);
      },
    };

    this.activeVoices.add(voiceObj);
    if (autoReleaseSec !== null) {
      setTimeout(() => voiceObj.release(), autoReleaseSec * 1000);
    }
    return voiceObj;
  }

  panic() {
    for (const v of [...this.activeVoices]) {
      v.release();
    }
    this.activeVoices.clear();
  }

  readPeakLevel(): number {
    if (!this.analyser) return 0;
    const data = new Uint8Array(this.analyser.frequencyBinCount);
    this.analyser.getByteTimeDomainData(data);
    let maxDev = 0;
    for (let i = 0; i < data.length; i++) {
      const dev = Math.abs(data[i] - 128) / 128;
      if (dev > maxDev) maxDev = dev;
    }
    return Math.min(1, maxDev * 2.1);
  }
}
