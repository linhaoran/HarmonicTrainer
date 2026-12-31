import { ABLoopRange, ParsedNote, PitchFrame, ReferencePitch } from '../types/music';
import { freqToMidi } from './harmonica-map';

export type WaitModeState = 'IDLE' | 'TRACKING' | 'WAIT_REATTACK';

export interface WaitModeConfig {
  rmsGate: number;
  clarityThreshold: number;
  centsTolerance: number;
  holdDurationMs: number;
  reattackDipRatio: number;
  refA4: ReferencePitch;
  /** Optional score tempo used to dynamically shorten holdDurationMs on fast short notes (e.g., 16th @ >=120 BPM) */
  tempoBpm?: number;
  /** Enable dynamic holdDurationMs scaling for rapid passages (default true) */
  dynamicHoldDuration?: boolean;
  /** Automatically skip notes marked outOfRange for current harmonica (default false) */
  autoSkipOutOfRange?: boolean;
}

export interface WaitModeSnapshot {
  state: WaitModeState;
  currentNoteIndex: number;
  holdProgress: number; // 0..1
  isCompleted: boolean;
  lastCentsError: number | null;
  lastDetectedMidi: number | null;
}

const DEFAULT_CONFIG: WaitModeConfig = {
  rmsGate: 0.012,
  clarityThreshold: 0.85,
  centsTolerance: 35,
  holdDurationMs: 60,
  reattackDipRatio: 0.45,
  refA4: 440,
  tempoBpm: 90,
  dynamicHoldDuration: true,
  autoSkipOutOfRange: false,
};

function median3(a: number, b: number, c: number): number {
  if (a > b) {
    if (b > c) return b;
    return a > c ? c : a;
  }
  if (a > c) return a;
  return b > c ? c : b;
}

/**
 * Wait Mode Finite State Machine (跟音状态机)
 *
 * States:
 * - IDLE: Waiting for valid pitch input on current target note.
 * - TRACKING: Pitch matches target note within centsTolerance; accumulating holdDurationMs.
 * - WAIT_REATTACK: Next note has the exact same MIDI pitch; waits for either breath silence dip
 *   (RMS < peak * reattackDipRatio) or tongue-articulation onset (dip < 65% peak, then rise > 1.5x trough).
 */
export class WaitModeFSM {
  private notes: ParsedNote[];
  private config: WaitModeConfig;
  private abLoop: ABLoopRange | null = null;

  private state: WaitModeState = 'IDLE';
  private currentNoteIndex = 0;
  private isCompleted = false;

  // 3-frame median filter buffer for MIDI pitch
  private midiHistory: number[] = [];

  // Hold tracking
  private holdStartMs: number | null = null;
  private holdProgress = 0;
  private lastCentsError: number | null = null;
  private lastDetectedMidi: number | null = null;

  // Reattack detection for repeated same-pitch notes
  private reattackPeakRms = 0;
  private reattackTroughRms = Infinity;
  private reattackDipped = false;

  constructor(notes: ParsedNote[], config: Partial<WaitModeConfig> = {}) {
    this.notes = notes;
    this.config = { ...DEFAULT_CONFIG, ...config };
    this.seekToFirstPlayable(0);
  }

  public updateRmsGate(newGate: number): void {
    this.config.rmsGate = newGate;
  }

  public updateConfig(partial: Partial<WaitModeConfig>): void {
    this.config = { ...this.config, ...partial };
  }

  public setABLoop(loop: ABLoopRange | null): void {
    this.abLoop = loop;
    if (loop && loop.enabled) {
      const bounds = this.getLoopIndexBounds();
      if (bounds && (this.currentNoteIndex < bounds.startIdx || this.currentNoteIndex > bounds.endIdx)) {
        this.jumpToNote(bounds.startIdx);
      }
    }
  }

  public reset(): WaitModeSnapshot {
    const bounds = this.getLoopIndexBounds();
    const startIdx = bounds ? bounds.startIdx : 0;
    this.state = 'IDLE';
    this.isCompleted = false;
    this.midiHistory = [];
    this.holdStartMs = null;
    this.holdProgress = 0;
    this.lastCentsError = null;
    this.lastDetectedMidi = null;
    this.seekToFirstPlayable(startIdx);
    return this.getSnapshot();
  }

  public jumpToNote(index: number): WaitModeSnapshot {
    if (this.notes.length === 0) return this.getSnapshot();
    const clamped = Math.max(0, Math.min(this.notes.length - 1, index));
    this.state = 'IDLE';
    this.isCompleted = false;
    this.midiHistory = [];
    this.holdStartMs = null;
    this.holdProgress = 0;
    this.reattackPeakRms = 0;
    this.reattackTroughRms = Infinity;
    this.reattackDipped = false;
    this.currentNoteIndex = clamped;
    return this.getSnapshot();
  }

  public skipCurrentNote(): WaitModeSnapshot {
    if (this.notes.length === 0) return this.getSnapshot();
    this.advanceNote(0);
    return this.getSnapshot();
  }

  public getSnapshot(): WaitModeSnapshot {
    return {
      state: this.state,
      currentNoteIndex: this.currentNoteIndex,
      holdProgress: this.holdProgress,
      isCompleted: this.isCompleted,
      lastCentsError: this.lastCentsError,
      lastDetectedMidi: this.lastDetectedMidi,
    };
  }

  /**
   * Processes one ~188Hz pitch frame from AudioWorklet.
   * Returns { advanced, snapshot }.
   */
  public processFrame(frame: PitchFrame): { advanced: boolean; snapshot: WaitModeSnapshot } {
    if (this.isCompleted || this.notes.length === 0) {
      return { advanced: false, snapshot: this.getSnapshot() };
    }

    const target = this.notes[this.currentNoteIndex];
    if (!target) {
      this.isCompleted = true;
      return { advanced: false, snapshot: this.getSnapshot() };
    }

    const { rms, clarity, frequency, timestampMs } = frame;

    // Handle WAIT_REATTACK state before tracking repeated same-pitch note
    if (this.state === 'WAIT_REATTACK') {
      if (rms > this.reattackPeakRms && !this.reattackDipped) {
        this.reattackPeakRms = rms;
      }

      // Path A: Volume drops below rmsGate or below peak * reattackDipRatio (breath break)
      if (rms < this.config.rmsGate || rms < this.reattackPeakRms * this.config.reattackDipRatio) {
        this.state = 'IDLE';
        this.midiHistory = [];
        this.holdStartMs = null;
        this.holdProgress = 0;
        return { advanced: false, snapshot: this.getSnapshot() };
      }

      // Path B: Tongue articulation onset (dip below 65% peak, then rise > 1.5x trough)
      if (rms < this.reattackPeakRms * 0.65) {
        this.reattackDipped = true;
        if (rms < this.reattackTroughRms) {
          this.reattackTroughRms = rms;
        }
      } else if (this.reattackDipped && rms > this.reattackTroughRms * 1.5) {
        this.state = 'IDLE';
        this.midiHistory = [];
        this.holdStartMs = null;
        this.holdProgress = 0;
        // Fall through to track this new attack immediately
      } else {
        return { advanced: false, snapshot: this.getSnapshot() };
      }
    }

    // Clarity + RMS dual gate (filters breath hiss and slide click transients)
    const isValidFrame =
      rms >= this.config.rmsGate &&
      clarity >= this.config.clarityThreshold &&
      frequency > 0;

    if (!isValidFrame) {
      this.holdStartMs = null;
      this.holdProgress = 0;
      if (this.state === 'TRACKING') {
        this.state = 'IDLE';
      }
      return { advanced: false, snapshot: this.getSnapshot() };
    }

    // Convert frequency to fractional MIDI and apply 3-frame median filter
    const rawMidi = freqToMidi(frequency, this.config.refA4);
    this.midiHistory.push(rawMidi);
    if (this.midiHistory.length > 3) {
      this.midiHistory.shift();
    }
    const filteredMidi =
      this.midiHistory.length === 3
        ? median3(this.midiHistory[0], this.midiHistory[1], this.midiHistory[2])
        : rawMidi;

    const centsError = (filteredMidi - target.midi) * 100;
    this.lastDetectedMidi = filteredMidi;
    this.lastCentsError = centsError;

    if (Math.abs(centsError) <= this.config.centsTolerance) {
      if (this.state !== 'TRACKING') {
        this.state = 'TRACKING';
        this.holdStartMs = timestampMs;
        this.holdProgress = 0;
      }

      const requiredHoldMs = this.getEffectiveHoldDurationMs(target);
      const elapsed = this.holdStartMs !== null ? Math.max(0, timestampMs - this.holdStartMs) : 0;
      this.holdProgress = Math.min(1, elapsed / Math.max(10, requiredHoldMs));

      if (elapsed >= requiredHoldMs) {
        this.advanceNote(rms);
        return { advanced: true, snapshot: this.getSnapshot() };
      }
    } else {
      // Pitch drifted outside tolerance
      this.state = 'IDLE';
      this.holdStartMs = null;
      this.holdProgress = 0;
    }

    return { advanced: false, snapshot: this.getSnapshot() };
  }

  private getEffectiveHoldDurationMs(note: ParsedNote): number {
    const base = this.config.holdDurationMs;
    if (!this.config.dynamicHoldDuration) return base;
    const bpm = this.config.tempoBpm ?? 90;
    const noteMs = note.durationBeats * (60000 / Math.max(30, bpm));
    // For rapid passages (e.g., 16th note at >= 120 BPM => <= 125ms), tighten hold to 35~40ms
    if (noteMs <= 160) {
      return Math.min(base, Math.max(35, Math.round(noteMs * 0.3)));
    }
    return base;
  }

  private advanceNote(currentRms: number): void {
    const prevMidi = this.notes[this.currentNoteIndex]?.midi;
    const bounds = this.getLoopIndexBounds();
    const minIdx = bounds ? bounds.startIdx : 0;
    const maxIdx = bounds ? bounds.endIdx : this.notes.length - 1;

    let nextIdx = this.currentNoteIndex + 1;
    let wrapped = false;

    const stepForward = () => {
      if (nextIdx > maxIdx) {
        if (bounds) {
          nextIdx = minIdx;
          wrapped = true;
        } else {
          this.isCompleted = true;
          this.state = 'IDLE';
          this.holdStartMs = null;
          this.holdProgress = 1;
          return false;
        }
      }
      return true;
    };

    if (!stepForward()) return;

    // Optionally skip out-of-range notes so Wait Mode never stalls
    if (this.config.autoSkipOutOfRange) {
      let guard = 0;
      const span = maxIdx - minIdx + 1;
      while (this.notes[nextIdx]?.outOfRange && guard < span) {
        nextIdx++;
        guard++;
        if (!stepForward()) return;
        if (wrapped && guard >= span) break;
      }
    }

    this.currentNoteIndex = nextIdx;
    this.holdStartMs = null;
    this.holdProgress = 0;
    this.midiHistory = [];

    const nextMidi = this.notes[nextIdx]?.midi;
    if (prevMidi !== undefined && nextMidi === prevMidi && currentRms > this.config.rmsGate) {
      this.state = 'WAIT_REATTACK';
      this.reattackPeakRms = currentRms;
      this.reattackTroughRms = currentRms;
      this.reattackDipped = false;
    } else {
      this.state = 'IDLE';
    }
  }

  private seekToFirstPlayable(startIdx: number): void {
    if (this.notes.length === 0) {
      this.currentNoteIndex = 0;
      return;
    }
    let idx = Math.max(0, Math.min(this.notes.length - 1, startIdx));
    if (this.config.autoSkipOutOfRange) {
      while (idx < this.notes.length - 1 && this.notes[idx]?.outOfRange) {
        idx++;
      }
    }
    this.currentNoteIndex = idx;
  }

  private getLoopIndexBounds(): { startIdx: number; endIdx: number } | null {
    if (!this.abLoop || !this.abLoop.enabled || this.notes.length === 0) return null;
    const minM = Math.min(this.abLoop.startMeasure, this.abLoop.endMeasure);
    const maxM = Math.max(this.abLoop.startMeasure, this.abLoop.endMeasure);

    let startIdx = -1;
    let endIdx = -1;
    for (let i = 0; i < this.notes.length; i++) {
      const m = this.notes[i].measureNumber;
      if (m >= minM && m <= maxM) {
        if (startIdx === -1) startIdx = i;
        endIdx = i;
      }
    }

    if (startIdx === -1 || endIdx === -1) return null;
    return { startIdx, endIdx };
  }
}
