import { HarmonicaType, PitchFrame, ReferencePitch } from '../types/music';
import { midiToFreq } from './harmonica-map';
import { HarmonicaSampler } from './harmonica-sampler';

export type PitchFrameListener = (frame: PitchFrame) => void;

/**
 * Real-time Microphone Audio Engine + Real Harmonica SoundFont Sampler (with Reed Synth Fallback)
 *
 * Critical hardware settings (verified in design review):
 * - Disables echoCancellation, noiseSuppression, and autoGainControl so sustained pure harmonica
 *   tones are NOT suppressed as feedback/howling by the browser.
 * - Bandpass filtering via BiquadFilterNode:
 *   - 12-hole: 240Hz ~ 2600Hz
 *   - 16-hole: 120Hz ~ 2600Hz
 * - Runs YIN fundamental frequency estimator inside AudioWorklet thread (/pitch-processor.js).
 */
export class HarmonicaAudioEngine {
  private audioCtx: AudioContext | null = null;
  private mediaStream: MediaStream | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private highpassNode: BiquadFilterNode | null = null;
  private lowpassNode: BiquadFilterNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private listeners = new Set<PitchFrameListener>();
  private running = false;
  private harmonicaType: HarmonicaType = '12-hole';
  private synthMuteUntilMs = 0;
  private workletLoadedCtx: AudioContext | null = null;
  private sampler = new HarmonicaSampler();

  public setInstrument(instrumentId: string): void {
    this.sampler.setInstrument(instrumentId);
  }

  public evictInstrument(instrumentId: string): void {
    this.sampler.evictInstrument(instrumentId);
  }

  public clearSamplerCache(): void {
    this.sampler.clearCache();
  }

  public isRunning(): boolean {
    return this.running;
  }

  public addListener(fn: PitchFrameListener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  public getAudioTimeMs(): number {
    if (this.audioCtx) {
      return this.audioCtx.currentTime * 1000;
    }
    return performance.now();
  }

  public setHarmonicaType(type: HarmonicaType): void {
    this.harmonicaType = type;
    const minFreq = type === '16-hole' ? 120 : 240;
    if (this.highpassNode && this.audioCtx) {
      this.highpassNode.frequency.setValueAtTime(minFreq, this.audioCtx.currentTime);
    }
    if (this.workletNode) {
      this.workletNode.port.postMessage({
        type: 'config',
        minFreq: 120,
        maxFreq: 2600,
      });
    }
  }

  public async start(harmonicaType: HarmonicaType): Promise<void> {
    this.harmonicaType = harmonicaType;
    if (this.running) return;

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('当前浏览器不支持麦克风采集，请使用最新版 Chrome / Edge / Safari。');
    }

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
      video: false,
    });

    const AudioCtxCtor =
      window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = this.audioCtx || new AudioCtxCtor({ latencyHint: 'interactive' });
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }

    if (this.workletLoadedCtx !== ctx) {
      const workletUrl = new URL('pitch-processor.js', document.baseURI).href;
      await ctx.audioWorklet.addModule(workletUrl);
      this.workletLoadedCtx = ctx;
    }

    const source = ctx.createMediaStreamSource(stream);

    const highpass = ctx.createBiquadFilter();
    highpass.type = 'highpass';
    highpass.frequency.value = harmonicaType === '16-hole' ? 120 : 240;
    highpass.Q.value = 0.707;

    const lowpass = ctx.createBiquadFilter();
    lowpass.type = 'lowpass';
    lowpass.frequency.value = 2600;
    lowpass.Q.value = 0.707;

    const worklet = new AudioWorkletNode(ctx, 'yin-pitch-processor', {
      numberOfInputs: 1,
      numberOfOutputs: 0,
      processorOptions: {
        windowSize: 2048,
        hopSize: 512,
        minFreq: 120,
        maxFreq: 2600,
        yinThreshold: 0.15,
        silenceRms: 0.003,
      },
    });

    worklet.port.onmessage = (event: MessageEvent) => {
      const data = event.data;
      if (!data || data.type !== 'pitch') return;

      // Avoid self-triggering when user plays a reference preview tone
      if (this.getAudioTimeMs() < this.synthMuteUntilMs) {
        return;
      }

      const frame: PitchFrame = {
        frequency: data.frequency,
        clarity: data.clarity,
        rms: data.rms,
        timestampMs: data.timestampMs,
      };
      for (const listener of this.listeners) {
        listener(frame);
      }
    };

    source.connect(highpass);
    highpass.connect(lowpass);
    lowpass.connect(worklet);

    this.audioCtx = ctx;
    this.mediaStream = stream;
    this.sourceNode = source;
    this.highpassNode = highpass;
    this.lowpassNode = lowpass;
    this.workletNode = worklet;
    this.running = true;
  }

  public stop(): void {
    this.running = false;
    try {
      this.sourceNode?.disconnect();
      this.highpassNode?.disconnect();
      this.lowpassNode?.disconnect();
      this.workletNode?.disconnect();
    } catch {
      // Ignore disconnect errors on already-closed graph
    }

    if (this.mediaStream) {
      for (const track of this.mediaStream.getTracks()) {
        track.stop();
      }
    }

    this.sourceNode = null;
    this.highpassNode = null;
    this.lowpassNode = null;
    this.workletNode = null;
    this.mediaStream = null;
  }

  /**
   * Plays a gentle harmonica-like reference reed tone for ear training / hole preview.
   */
  public async playReferenceNote(
    midi: number,
    refA4: ReferencePitch = 440,
    durationSec = 0.45
  ): Promise<void> {
    const AudioCtxCtor =
      window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!this.audioCtx) {
      this.audioCtx = new AudioCtxCtor({ latencyHint: 'interactive' });
    }
    if (this.audioCtx.state === 'suspended') {
      await this.audioCtx.resume();
    }

    const ctx = this.audioCtx;
    const now = ctx.currentTime;
    const freq = midiToFreq(midi, refA4);

    // Briefly mute mic feedback while reference tone rings out
    this.synthMuteUntilMs = (now + durationSec + 0.08) * 1000;

    // Prefer real bundled General MIDI Harmonica (GM #22) SoundFont sample when available
    const playedRealSample = await this.sampler.play(ctx, midi, refA4, durationSec);
    if (playedRealSample) {
      return;
    }

    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    osc1.type = 'triangle';
    osc1.frequency.setValueAtTime(freq, now);

    osc2.type = 'sawtooth';
    osc2.frequency.setValueAtTime(freq, now);

    const osc2Gain = ctx.createGain();
    osc2Gain.gain.value = 0.18;

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(Math.min(3200, freq * 3.5), now);
    filter.Q.value = 1.2;

    const attack = Math.min(0.03, durationSec * 0.2);
    const releaseStart = Math.max(attack + 0.01, durationSec - Math.min(0.08, durationSec * 0.25));

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.18, now + attack);
    gain.gain.setValueAtTime(0.16, now + releaseStart);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

    osc1.connect(filter);
    osc2.connect(osc2Gain);
    osc2Gain.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);

    osc1.start(now);
    osc2.start(now);
    osc1.stop(now + durationSec + 0.02);
    osc2.stop(now + durationSec + 0.02);
  }

  /**
   * Injects synthetic pitch frames into listeners (for hands-free UI/algorithm testing without a mic).
   */
  public emitSimulatedNote(
    midi: number,
    refA4: ReferencePitch = 440,
    durationMs = 1300
  ): void {
    const freq = midiToFreq(midi, refA4);
    const baseMs = this.getAudioTimeMs();
    const stepMs = 12;
    const totalMs = Math.max(200, Math.round(durationMs));
    const frameCount = Math.ceil(totalMs / stepMs) + 2;
    for (let i = 0; i < frameCount; i++) {
      const frame: PitchFrame = {
        frequency: freq,
        clarity: 0.98,
        rms: 0.08,
        timestampMs: baseMs + i * stepMs,
      };
      for (const listener of this.listeners) {
        listener(frame);
      }
    }
    // Emit a silence frame afterward to allow immediate reattack on repeated notes
    const silenceFrame: PitchFrame = {
      frequency: 0,
      clarity: 0,
      rms: 0.001,
      timestampMs: baseMs + frameCount * stepMs + 20,
    };
    for (const listener of this.listeners) {
      listener(silenceFrame);
    }
  }
}
