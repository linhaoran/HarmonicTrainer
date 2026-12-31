export type HarmonicaType = '12-hole' | '16-hole';

export type BreathAction = 'blow' | 'draw';

export type PracticeMode = 'wait' | 'play-along';

export type ReferencePitch = 440 | 442 | 443;

export type TabNotationStyle = 'paren' | 'minus';

export interface TabOption {
  /** Physical hole number: 1..12 for 12-hole, 1..16 for 16-hole */
  hole: number;
  /** Breath direction */
  action: BreathAction;
  /** Whether the slide button is pressed */
  slide: boolean;
  /** Whether this hole belongs to the low-octave bass section (holes 1..4 on 16-hole) */
  isLowOctave: boolean;
  /** Display label such as "4", "(4)", "4*", "(4)*", "·1" */
  label: string;
  /** Alternative minus-style label such as "4", "(-4)", "4*", "(-4)*" */
  minusLabel: string;
  /** Stable unique key for comparisons, e.g. "4-blow-0" */
  key: string;
}

export interface ParsedNote {
  /** Unique sequential index in expanded playback timeline */
  index: number;
  /** MIDI note number (e.g. C4 = 60) */
  midi: number;
  /** Pitch name such as "C4", "F#5" */
  pitchName: string;
  /** Playback timeline start beat (quarter-note units, monotonically increasing across repeats) */
  startBeat: number;
  /** Duration in quarter-note beats (merged across ties) */
  durationBeats: number;
  /** Physical score written start beat (used to sync OSMD cursor across repeats) */
  writtenBeat: number;
  /** Physical measure number (1-indexed) */
  measureNumber: number;
  /** Expanded playback pass measure index (0-indexed) */
  expandedMeasureIndex: number;
  /** Whether this note was merged from tied notes */
  isTied?: boolean;
  /** All valid fingering options on the current harmonica */
  options: TabOption[];
  /** Currently active fingering (either optimizer default or user override) */
  activeTab: TabOption | null;
  /** Optimizer default fingering */
  autoTab: TabOption | null;
  /** Whether the note is out of range for the selected harmonica */
  outOfRange: boolean;
}

export interface ScorePartInfo {
  id: string;
  name: string;
}

export interface ParsedScore {
  title: string;
  composer: string;
  parts: ScorePartInfo[];
  selectedPartId: string;
  tempoBpm: number;
  beatsPerMeasure: number;
  beatType: number;
  totalMeasures: number;
  notes: ParsedNote[];
}

export interface PitchFrame {
  frequency: number;
  clarity: number;
  rms: number;
  timestampMs: number;
}

export interface RangeAnalysis {
  minMidi: number;
  maxMidi: number;
  supportedMinMidi: number;
  supportedMaxMidi: number;
  outOfRangeCount: number;
  outOfRangeLowCount: number;
  outOfRangeHighCount: number;
  suggestedSemitones: number;
  suggestedOctaveShift: number;
  canFitByOctaveOnly: boolean;
  isFullyPlayable: boolean;
}

export type NoteEvalStatus = 'pending' | 'perfect' | 'good' | 'wrong_pitch' | 'missed';

export interface PlayAlongNoteResult {
  noteIndex: number;
  measureNumber: number;
  expectedMidi: number;
  expectedPitchName: string;
  detectedMidi: number | null;
  centsError: number | null;
  timingOffsetMs: number | null;
  status: NoteEvalStatus;
}

export interface PlayAlongReport {
  totalNotes: number;
  perfectCount: number;
  goodCount: number;
  wrongPitchCount: number;
  missedCount: number;
  pitchScore: number;   // 0..100
  rhythmScore: number;  // 0..100
  totalScore: number;   // 0..100 (70% pitch + 30% rhythm)
  avgTimingOffsetMs: number;
  avgAbsCentsError: number;
  results: PlayAlongNoteResult[];
  weakMeasures: number[];
}

export interface ABLoopRange {
  enabled: boolean;
  startMeasure: number; // 1-indexed inclusive
  endMeasure: number;   // 1-indexed inclusive
}
