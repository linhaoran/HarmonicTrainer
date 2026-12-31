import { loadStoredSoundFontScript } from './soundfont-store';

/**
 * On-demand General MIDI SoundFont Sampler (backed by IndexedDB offline cache).
 *
 * - Zero audio files are bundled inside the APK installer.
 * - Reads the active instrument (`harmonica`, `acoustic_grand_piano`, etc.) from IndexedDB.
 * - Supports A4 reference pitch tuning (440 / 442 / 443 Hz) via Web Audio `detune`.
 * - Gracefully returns `false` if the selected instrument is `'synth'` or not yet downloaded,
 *   so AudioEngine falls back smoothly to the built-in reed synthesizer.
 */

const FLAT_NOTE_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

function midiToSoundFontKey(midi: number): string {
  const octave = Math.floor(midi / 12) - 1;
  const noteName = FLAT_NOTE_NAMES[((midi % 12) + 12) % 12];
  return `${noteName}${octave}`;
}

function base64DataUrlToArrayBuffer(dataUrl: string): ArrayBuffer {
  const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
  const binary = window.atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

function parseMidiJsSoundFont(scriptText: string): Record<string, string> | null {
  // MIDI.js soundfont files start with:
  //   if (typeof(MIDI) === 'undefined') var MIDI = {};
  //   if (typeof(MIDI.Soundfont) === 'undefined') MIDI.Soundfont = {};
  //   MIDI.Soundfont.<name> = { "A0": "data:audio/mp3;base64,...", ... };
  // Using scriptText.indexOf('{') would mistakenly match `var MIDI = {};`!
  const assignMatch = scriptText.match(
    /MIDI\.Soundfont(?:\.[A-Za-z0-9_]+|\[['"][^'"]+['"]\])\s*=\s*(\{[\s\S]*\})/
  );

  let jsonSlice: string | null = null;
  if (assignMatch && assignMatch[1]) {
    jsonSlice = assignMatch[1];
  } else {
    // Fallback: locate the `{` immediately preceding the first `"data:audio` entry
    const dataIdx = scriptText.indexOf('data:audio');
    if (dataIdx === -1) return null;
    const startIdx = scriptText.lastIndexOf('{', dataIdx);
    const endIdx = scriptText.lastIndexOf('}');
    if (startIdx === -1 || endIdx <= startIdx) return null;
    jsonSlice = scriptText.slice(startIdx, endIdx + 1);
  }

  try {
    const cleaned = jsonSlice.replace(/,\s*}/g, '}');
    return JSON.parse(cleaned) as Record<string, string>;
  } catch {
    return null;
  }
}

export class HarmonicaSampler {
  private activeInstrumentId = 'harmonica';
  private rawMaps = new Map<string, Record<string, string>>();
  private decodedCache = new Map<string, AudioBuffer>();

  public setInstrument(instrumentId: string): void {
    this.activeInstrumentId = instrumentId;
  }

  public getInstrument(): string {
    return this.activeInstrumentId;
  }

  public evictInstrument(instrumentId: string): void {
    this.rawMaps.delete(instrumentId);
    for (const key of Array.from(this.decodedCache.keys())) {
      if (key.startsWith(`${instrumentId}:`)) {
        this.decodedCache.delete(key);
      }
    }
  }

  public clearCache(): void {
    this.rawMaps.clear();
    this.decodedCache.clear();
  }

  private async ensureInstrumentMap(instrumentId: string): Promise<Record<string, string> | null> {
    const existing = this.rawMaps.get(instrumentId);
    if (existing) return existing;

    const scriptText = await loadStoredSoundFontScript(instrumentId);
    if (!scriptText) return null;

    const parsed = parseMidiJsSoundFont(scriptText);
    if (!parsed || Object.keys(parsed).length === 0) return null;

    this.rawMaps.set(instrumentId, parsed);
    return parsed;
  }

  private async getBufferForMidi(
    ctx: AudioContext,
    instrumentId: string,
    midi: number
  ): Promise<AudioBuffer | null> {
    const cacheKey = `${instrumentId}:${midi}`;
    const cached = this.decodedCache.get(cacheKey);
    if (cached) return cached;

    const map = await this.ensureInstrumentMap(instrumentId);
    if (!map) return null;

    const noteKey = midiToSoundFontKey(midi);
    const dataUrl = map[noteKey];
    if (!dataUrl) return null;

    try {
      const arrayBuf = base64DataUrlToArrayBuffer(dataUrl);
      const audioBuf = await ctx.decodeAudioData(arrayBuf.slice(0));
      this.decodedCache.set(cacheKey, audioBuf);
      return audioBuf;
    } catch {
      return null;
    }
  }

  /**
   * Plays a sampled note from the currently selected downloaded instrument.
   * Returns `false` if `'synth'` is selected or not downloaded yet.
   */
  public async play(
    ctx: AudioContext,
    midi: number,
    refA4: number,
    durationSec: number
  ): Promise<boolean> {
    const inst = this.activeInstrumentId;
    if (!inst || inst === 'synth') return false;

    const buffer = await this.getBufferForMidi(ctx, inst, midi);
    if (!buffer) return false;

    const now = ctx.currentTime;
    const source = ctx.createBufferSource();
    source.buffer = buffer;

    if (refA4 !== 440) {
      source.detune.setValueAtTime(1200 * Math.log2(refA4 / 440), now);
    }

    const gain = ctx.createGain();
    const safeDuration = Math.max(0.12, durationSec);
    const attack = Math.min(0.02, safeDuration * 0.15);
    const release = Math.min(0.09, safeDuration * 0.25);
    const releaseStart = Math.max(attack + 0.01, safeDuration - release);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.9, now + attack);
    gain.gain.setValueAtTime(0.88, now + releaseStart);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + safeDuration);

    source.connect(gain);
    gain.connect(ctx.destination);

    source.start(now);
    source.stop(now + safeDuration + 0.04);
    return true;
  }
}
