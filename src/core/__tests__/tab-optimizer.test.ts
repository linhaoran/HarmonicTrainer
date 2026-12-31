import { describe, expect, it } from 'vitest';
import { buildHarmonicaMap, midiToPitchName } from '../harmonica-map';
import { optimizeHarmonicaTabs } from '../tab-optimizer';
import { ParsedNote, TabOption } from '../../types/music';

function makeNotes(midis: number[], durBeats = 2, gapBeats = 0): ParsedNote[] {
  const map = buildHarmonicaMap('12-hole');
  let beat = 0;
  return midis.map((midi, idx) => {
    const options = map.get(midi) || [];
    const note: ParsedNote = {
      index: idx,
      midi,
      pitchName: midiToPitchName(midi),
      startBeat: beat,
      durationBeats: durBeats,
      writtenBeat: beat,
      measureNumber: Math.floor(beat / 4) + 1,
      expandedMeasureIndex: Math.floor(beat / 4),
      options,
      activeTab: options[0] || null,
      autoTab: options[0] || null,
      outOfRange: options.length === 0,
    };
    beat += durBeats + gapBeats;
    return note;
  });
}

describe('tab-optimizer (breath-balanced Viterbi DP)', () => {
  it('switches to enharmonic opposite-breath fingering on long all-blow runs', () => {
    // Long sequence of blow-heavy notes: E4(64), G4(67), C5(72), E5(76), C5(72), G4(67)
    // Each 2 beats => 12 consecutive blow beats unless C5 uses (4)* draw+slide to break breath streak
    const notes = makeNotes([64, 67, 72, 76, 72, 67], 2, 0);
    const optimized = optimizeHarmonicaTabs(notes);

    const hasDrawBreak = optimized.some((n) => n.activeTab?.action === 'draw');
    expect(hasDrawBreak).toBe(true);
  });

  it('respects non-destructive writtenBeat overrides without mutating autoTab', () => {
    const notes = makeNotes([65, 65], 1, 0); // Two F4 notes
    const f4BlowSlide: TabOption = notes[0].options.find((o) => o.key === '2-blow-1')!;
    const key = notes[0].writtenBeat.toFixed(4);

    const optimized = optimizeHarmonicaTabs(notes, { [key]: f4BlowSlide });
    expect(optimized[0].activeTab?.key).toBe('2-blow-1');
    expect(optimized[0].autoTab).not.toBeNull();
  });
});
