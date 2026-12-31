import { describe, expect, it } from 'vitest';
import {
  buildHarmonicaMap,
  freqToMidi,
  getHarmonicaRange,
  midiToFreq,
  midiToPitchName,
} from '../harmonica-map';

describe('harmonica-map', () => {
  it('maps 12-hole Solo C range C4 (60) to C#7 (97)', () => {
    const map12 = buildHarmonicaMap('12-hole');
    const range = getHarmonicaRange('12-hole');
    expect(range).toEqual({ minMidi: 60, maxMidi: 97 });
    expect(map12.has(59)).toBe(false);
    expect(map12.has(60)).toBe(true);
    expect(map12.has(97)).toBe(true);
    expect(map12.has(98)).toBe(false);
  });

  it('maps 16-hole Solo C range C3 (48) to C#7 (97) with low-octave dot markers on holes 1..4', () => {
    const map16 = buildHarmonicaMap('16-hole');
    expect(map16.has(48)).toBe(true);
    const c3Opts = map16.get(48)!;
    expect(c3Opts[0].hole).toBe(1);
    expect(c3Opts[0].isLowOctave).toBe(true);
    expect(c3Opts[0].label).toBe('·1');

    // Hole 5 Blow is C4 (60), not low octave
    const c4Opts = map16.get(60)!;
    expect(c4Opts.some((o) => o.hole === 5 && o.action === 'blow' && !o.isLowOctave)).toBe(true);
  });

  it('exposes enharmonic alternatives for F4 (65) and C5 (72) on 12-hole', () => {
    const map12 = buildHarmonicaMap('12-hole');

    const f4Keys = map12.get(65)!.map((o) => o.key);
    expect(f4Keys).toContain('2-draw-0'); // (2)
    expect(f4Keys).toContain('2-blow-1'); // 2*

    const c5Keys = map12.get(72)!.map((o) => o.key);
    expect(c5Keys).toContain('4-blow-0'); // 4
    expect(c5Keys).toContain('5-blow-0'); // 5
    expect(c5Keys).toContain('4-draw-1'); // (4)*
  });

  it('converts MIDI <-> frequency accurately across reference pitches (440 / 442 / 443 Hz)', () => {
    expect(midiToFreq(69, 440)).toBeCloseTo(440, 6);
    expect(midiToFreq(69, 442)).toBeCloseTo(442, 6);
    expect(midiToFreq(69, 443)).toBeCloseTo(443, 6);
    expect(freqToMidi(midiToFreq(60, 442), 442)).toBeCloseTo(60, 6);
    expect(midiToPitchName(60)).toBe('C4');
    expect(midiToPitchName(73)).toBe('C#5');
  });
});
