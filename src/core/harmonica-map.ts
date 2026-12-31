import { BreathAction, HarmonicaType, TabNotationStyle, TabOption } from '../types/music';

const PITCH_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

/**
 * Standard C-tuned Solo Chromatic Harmonica 4-hole octave pattern (semitone offsets from octave C)
 * Hole +0: Blow C (0),  Blow+Slide C# (1),  Draw D (2),  Draw+Slide D# (3)
 * Hole +1: Blow E (4),  Blow+Slide F (5),   Draw F (5),  Draw+Slide F# (6)
 * Hole +2: Blow G (7),  Blow+Slide G# (8),  Draw A (9),  Draw+Slide A# (10)
 * Hole +3: Blow C'(12), Blow+Slide C#'(13), Draw B (11), Draw+Slide C'(12)
 */
const SOLO_OCTAVE_PATTERN: Array<{
  blow: number;
  blowSlide: number;
  draw: number;
  drawSlide: number;
}> = [
  { blow: 0, blowSlide: 1, draw: 2, drawSlide: 3 },
  { blow: 4, blowSlide: 5, draw: 5, drawSlide: 6 },
  { blow: 7, blowSlide: 8, draw: 9, drawSlide: 10 },
  { blow: 12, blowSlide: 13, draw: 11, drawSlide: 12 },
];

export function formatTabLabel(
  hole: number,
  action: BreathAction,
  slide: boolean,
  isLowOctave: boolean,
  style: TabNotationStyle = 'paren'
): string {
  const holeStr = isLowOctave ? `·${hole}` : `${hole}`;
  const slideStr = slide ? '*' : '';
  if (action === 'blow') {
    return `${holeStr}${slideStr}`;
  }
  if (style === 'minus') {
    return `(-${holeStr})${slideStr}`;
  }
  return `(${holeStr})${slideStr}`;
}

export function createTabOption(
  hole: number,
  action: BreathAction,
  slide: boolean,
  isLowOctave: boolean
): TabOption {
  return {
    hole,
    action,
    slide,
    isLowOctave,
    label: formatTabLabel(hole, action, slide, isLowOctave, 'paren'),
    minusLabel: formatTabLabel(hole, action, slide, isLowOctave, 'minus'),
    key: `${hole}-${action}-${slide ? '1' : '0'}`,
  };
}

/**
 * Generates MIDI -> TabOption[] lookup map for 12-hole (C4–C#7) or 16-hole (C3–C#7) Solo C chromatic harmonica.
 */
export function buildHarmonicaMap(type: HarmonicaType): Map<number, TabOption[]> {
  const map = new Map<number, TabOption[]>();
  const octaveCount = type === '16-hole' ? 4 : 3;
  const startBaseMidi = type === '16-hole' ? 48 : 60; // C3=48, C4=60

  const addEntry = (midi: number, opt: TabOption) => {
    const list = map.get(midi) || [];
    if (!list.some((item) => item.key === opt.key)) {
      list.push(opt);
    }
    map.set(midi, list);
  };

  for (let oct = 0; oct < octaveCount; oct++) {
    const baseMidi = startBaseMidi + oct * 12;
    const isLowOctave = type === '16-hole' && oct === 0;

    for (let h = 0; h < 4; h++) {
      const hole = oct * 4 + h + 1;
      const pattern = SOLO_OCTAVE_PATTERN[h];

      addEntry(baseMidi + pattern.blow, createTabOption(hole, 'blow', false, isLowOctave));
      addEntry(baseMidi + pattern.blowSlide, createTabOption(hole, 'blow', true, isLowOctave));
      addEntry(baseMidi + pattern.draw, createTabOption(hole, 'draw', false, isLowOctave));
      addEntry(baseMidi + pattern.drawSlide, createTabOption(hole, 'draw', true, isLowOctave));
    }
  }

  // Sort each MIDI's options so natural/no-slide fingerings appear first
  for (const [, opts] of map.entries()) {
    opts.sort((a, b) => {
      if (a.slide !== b.slide) return a.slide ? 1 : -1;
      return a.hole - b.hole;
    });
  }

  return map;
}

export function getHarmonicaRange(type: HarmonicaType): { minMidi: number; maxMidi: number } {
  return type === '16-hole'
    ? { minMidi: 48, maxMidi: 97 } // C3 .. C#7
    : { minMidi: 60, maxMidi: 97 }; // C4 .. C#7
}

export function getHarmonicaHoleCount(type: HarmonicaType): number {
  return type === '16-hole' ? 16 : 12;
}

export function getHoleNotes(
  type: HarmonicaType,
  hole: number
): { blow: number; blowSlide: number; draw: number; drawSlide: number; isLowOctave: boolean } {
  const startBaseMidi = type === '16-hole' ? 48 : 60;
  const zeroBased = Math.max(0, hole - 1);
  const oct = Math.floor(zeroBased / 4);
  const h = zeroBased % 4;
  const baseMidi = startBaseMidi + oct * 12;
  const pattern = SOLO_OCTAVE_PATTERN[h];
  return {
    blow: baseMidi + pattern.blow,
    blowSlide: baseMidi + pattern.blowSlide,
    draw: baseMidi + pattern.draw,
    drawSlide: baseMidi + pattern.drawSlide,
    isLowOctave: type === '16-hole' && oct === 0,
  };
}

export function midiToPitchName(midi: number): string {
  const rounded = Math.round(midi);
  const name = PITCH_NAMES[((rounded % 12) + 12) % 12];
  const octave = Math.floor(rounded / 12) - 1;
  return `${name}${octave}`;
}

export function midiToFreq(midi: number, refA4 = 440): number {
  return refA4 * Math.pow(2, (midi - 69) / 12);
}

export function freqToMidi(freq: number, refA4 = 440): number {
  if (freq <= 0) return 0;
  return 69 + 12 * Math.log2(freq / refA4);
}
