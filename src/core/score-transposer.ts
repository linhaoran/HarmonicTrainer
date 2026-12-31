import { HarmonicaType, ParsedNote, RangeAnalysis } from '../types/music';
import { getHarmonicaRange } from './harmonica-map';

const STEP_TO_SEMITONE: Record<string, number> = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11,
};

const SHARP_SPELLING: Array<{ step: string; alter: number }> = [
  { step: 'C', alter: 0 },
  { step: 'C', alter: 1 },
  { step: 'D', alter: 0 },
  { step: 'D', alter: 1 },
  { step: 'E', alter: 0 },
  { step: 'F', alter: 0 },
  { step: 'F', alter: 1 },
  { step: 'G', alter: 0 },
  { step: 'G', alter: 1 },
  { step: 'A', alter: 0 },
  { step: 'A', alter: 1 },
  { step: 'B', alter: 0 },
];

const FLAT_SPELLING: Array<{ step: string; alter: number }> = [
  { step: 'C', alter: 0 },
  { step: 'D', alter: -1 },
  { step: 'D', alter: 0 },
  { step: 'E', alter: -1 },
  { step: 'E', alter: 0 },
  { step: 'F', alter: 0 },
  { step: 'G', alter: -1 },
  { step: 'G', alter: 0 },
  { step: 'A', alter: -1 },
  { step: 'A', alter: 0 },
  { step: 'B', alter: -1 },
  { step: 'B', alter: 0 },
];

// Circle of fifths shift per semitone (+7 mod 12)
function transposeFifths(oldFifths: number, semitones: number): number {
  const semiMod = ((semitones % 12) + 12) % 12;
  const deltaFifths = (semiMod * 7) % 12;
  let next = oldFifths + deltaFifths;
  while (next > 6) next -= 12;
  while (next < -6) next += 12;
  return next;
}

/**
 * Analyzes whether the parsed score fits within the selected 12-hole or 16-hole range,
 * and suggests the optimal lossless octave shift or semitone transposition.
 */
export function analyzeScoreRange(
  notes: ParsedNote[],
  harmonicaType: HarmonicaType
): RangeAnalysis {
  const { minMidi: supportedMinMidi, maxMidi: supportedMaxMidi } = getHarmonicaRange(harmonicaType);

  if (notes.length === 0) {
    return {
      minMidi: supportedMinMidi,
      maxMidi: supportedMinMidi,
      supportedMinMidi,
      supportedMaxMidi,
      outOfRangeCount: 0,
      outOfRangeLowCount: 0,
      outOfRangeHighCount: 0,
      suggestedSemitones: 0,
      suggestedOctaveShift: 0,
      canFitByOctaveOnly: true,
      isFullyPlayable: true,
    };
  }

  let minMidi = Infinity;
  let maxMidi = -Infinity;
  let outOfRangeLowCount = 0;
  let outOfRangeHighCount = 0;

  for (const n of notes) {
    if (n.midi < minMidi) minMidi = n.midi;
    if (n.midi > maxMidi) maxMidi = n.midi;
    if (n.midi < supportedMinMidi) outOfRangeLowCount++;
    if (n.midi > supportedMaxMidi) outOfRangeHighCount++;
  }

  const outOfRangeCount = outOfRangeLowCount + outOfRangeHighCount;
  if (outOfRangeCount === 0) {
    return {
      minMidi,
      maxMidi,
      supportedMinMidi,
      supportedMaxMidi,
      outOfRangeCount: 0,
      outOfRangeLowCount: 0,
      outOfRangeHighCount: 0,
      suggestedSemitones: 0,
      suggestedOctaveShift: 0,
      canFitByOctaveOnly: true,
      isFullyPlayable: true,
    };
  }

  // Test integer octave shifts first (-24, -12, +12, +24)
  for (const octShift of [12, -12, 24, -24]) {
    if (minMidi + octShift >= supportedMinMidi && maxMidi + octShift <= supportedMaxMidi) {
      return {
        minMidi,
        maxMidi,
        supportedMinMidi,
        supportedMaxMidi,
        outOfRangeCount,
        outOfRangeLowCount,
        outOfRangeHighCount,
        suggestedSemitones: octShift,
        suggestedOctaveShift: octShift,
        canFitByOctaveOnly: true,
        isFullyPlayable: false,
      };
    }
  }

  // Otherwise search best semitone shift in [-24..24]
  let bestShift = 0;
  let bestOutCount = outOfRangeCount;
  for (let shift = -24; shift <= 24; shift++) {
    let count = 0;
    for (const n of notes) {
      const m = n.midi + shift;
      if (m < supportedMinMidi || m > supportedMaxMidi) count++;
    }
    if (
      count < bestOutCount ||
      (count === bestOutCount && Math.abs(shift) < Math.abs(bestShift))
    ) {
      bestOutCount = count;
      bestShift = shift;
    }
  }

  return {
    minMidi,
    maxMidi,
    supportedMinMidi,
    supportedMaxMidi,
    outOfRangeCount,
    outOfRangeLowCount,
    outOfRangeHighCount,
    suggestedSemitones: bestShift,
    suggestedOctaveShift: bestShift % 12 === 0 ? bestShift : 0,
    canFitByOctaveOnly: false,
    isFullyPlayable: false,
  };
}

/**
 * Transposes MusicXML by `semitones`.
 * - Integer octave shifts (±12, ±24): modifies only <octave>, keeping key signature & accidentals 100% lossless.
 * - Non-octave shifts: updates <key><fifths> via circle of fifths, respells pitches strictly in
 *   <step> -> <alter> -> <octave> DTD order, and removes stale <accidental> elements for OSMD to recompute.
 */
export function transposeMusicXML(xmlString: string, semitones: number): string {
  if (!semitones) return xmlString;

  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlString, 'application/xml');
  if (doc.querySelector('parsererror')) return xmlString;

  // Fast lossless path for integer octave shifts
  if (semitones % 12 === 0) {
    const octDelta = semitones / 12;
    const octaveEls = Array.from(doc.querySelectorAll('pitch > octave'));
    for (const octEl of octaveEls) {
      const val = parseInt(octEl.textContent?.trim() || '', 10);
      if (!Number.isNaN(val)) {
        octEl.textContent = String(val + octDelta);
      }
    }
    return new XMLSerializer().serializeToString(doc);
  }

  // Non-octave shift: traverse measures in order so mid-piece key changes keep accurate sharp/flat spelling
  const measureEls = Array.from(doc.querySelectorAll('score-partwise > part > measure'));
  let preferFlats = false;

  for (const mEl of measureEls) {
    const fifthsEl = mEl.querySelector('attributes > key > fifths');
    if (fifthsEl?.textContent) {
      const oldFifths = parseInt(fifthsEl.textContent.trim(), 10);
      if (!Number.isNaN(oldFifths)) {
        const newFifths = transposeFifths(oldFifths, semitones);
        fifthsEl.textContent = String(newFifths);
        preferFlats = newFifths < 0;
      }
    }

    const spellingTable = preferFlats ? FLAT_SPELLING : SHARP_SPELLING;
    const noteEls = Array.from(mEl.children).filter(
      (c) => c.tagName.toLowerCase() === 'note'
    );

    for (const noteEl of noteEls) {
      const pitchEl = noteEl.querySelector('pitch');
      if (!pitchEl) continue;

      const step = pitchEl.querySelector('step')?.textContent?.trim().toUpperCase();
      const octaveStr = pitchEl.querySelector('octave')?.textContent?.trim();
      const alterStr = pitchEl.querySelector('alter')?.textContent?.trim();
      if (!step || !(step in STEP_TO_SEMITONE) || !octaveStr) continue;

      const octave = parseInt(octaveStr, 10);
      if (Number.isNaN(octave)) continue;
      const alter = alterStr ? Math.round(parseFloat(alterStr)) : 0;

      const oldMidi = (octave + 1) * 12 + STEP_TO_SEMITONE[step] + alter;
      const newMidi = oldMidi + semitones;
      const pc = ((newMidi % 12) + 12) % 12;
      const newOctave = Math.floor(newMidi / 12) - 1;
      const { step: newStep, alter: newAlter } = spellingTable[pc];

      // Rebuild <pitch> strictly in DTD order: <step> -> <alter> -> <octave>
      while (pitchEl.firstChild) {
        pitchEl.removeChild(pitchEl.firstChild);
      }

      const stepNode = doc.createElement('step');
      stepNode.textContent = newStep;
      pitchEl.appendChild(stepNode);

      if (newAlter !== 0) {
        const alterNode = doc.createElement('alter');
        alterNode.textContent = String(newAlter);
        pitchEl.appendChild(alterNode);
      }

      const octNode = doc.createElement('octave');
      octNode.textContent = String(newOctave);
      pitchEl.appendChild(octNode);

      // Remove stale <accidental> so OSMD recalculates clean notation
      const accEls = Array.from(noteEl.children).filter(
        (c) => c.tagName.toLowerCase() === 'accidental'
      );
      for (const acc of accEls) {
        noteEl.removeChild(acc);
      }
    }
  }

  return new XMLSerializer().serializeToString(doc);
}
