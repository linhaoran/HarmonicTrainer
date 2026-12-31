import {
  ABLoopRange,
  NoteEvalStatus,
  ParsedNote,
  PitchFrame,
  PlayAlongNoteResult,
  PlayAlongReport,
  ReferencePitch,
} from '../types/music';
import { freqToMidi } from './harmonica-map';

export interface PlayAlongConfig {
  baseBpm: number;
  speedRate: number; // 0.5 .. 1.2
  beatsPerMeasure: number;
  countInBeats: number; // default 1 measure (4 beats)
  rmsGate: number;
  clarityThreshold: number;
  centsTolerance: number;
  refA4: ReferencePitch;
}

export interface PlayAlongTickState {
  phase: 'idle' | 'count-in' | 'playing' | 'finished';
  countInRemaining: number; // 4, 3, 2, 1
  currentBeatInMeasure: number; // 1..beatsPerMeasure
  isDownbeat: boolean;
  beatPulseToken: number; // Increments every beat for visual metronome pulse
  activeNoteIndex: number;
  progressRatio: number; // 0..1
  liveResults: PlayAlongNoteResult[];
}

interface ScheduledNote {
  note: ParsedNote;
  expectedStartMs: number;
  expectedEndMs: number;
  evaluated: boolean;
  result: PlayAlongNoteResult;
}

/**
 * Play-Along Rhythm Engine & Scoring Evaluator (跟节奏模式引擎)
 *
 * - Unified clock source: audioCtx.currentTime * 1000 (zero drift vs setInterval/Date.now)
 * - Supports 0.5x ~ 1.2x speed scaling & 1-measure count-in
 * - Early-arrival capture window: min(140ms, halfBeatMs)
 * - Weighted scoring: Pitch (70%) + Rhythm (30%)
 * - Supports A-B measure loop
 */
export class PlayAlongEngine {
  private notes: ParsedNote[];
  private config: PlayAlongConfig;
  private abLoop: ABLoopRange | null = null;

  private phase: 'idle' | 'count-in' | 'playing' | 'finished' = 'idle';
  private startAudioMs = 0;
  private countInDurationMs = 0;
  private songStartAudioMs = 0;
  private totalSongDurationMs = 0;
  private beatDurationMs = 666.67;
  private earlyWindowMs = 140;

  private scheduled: ScheduledNote[] = [];
  private activeScheduleCursor = 0;
  private lastBeatIndex = -1;
  private beatPulseToken = 0;
  private lastMatchedMidi: number | null = null;
  private lastMatchedAtMs = -Infinity;
  private sawSilenceSinceMatch = true;
  private midiHistory: number[] = [];
  private holdNoteIndex: number | null = null;
  private holdStartMs: number | null = null;
  private holdFirstTimingOffsetMs: number | null = null;

  constructor(notes: ParsedNote[], config: PlayAlongConfig, abLoop: ABLoopRange | null = null) {
    this.notes = notes;
    this.config = { ...config };
    this.abLoop = abLoop;
  }

  public updateConfig(partial: Partial<PlayAlongConfig>): void {
    this.config = { ...this.config, ...partial };
  }

  public setABLoop(loop: ABLoopRange | null): void {
    this.abLoop = loop;
  }

  public start(currentAudioTimeMs: number): PlayAlongTickState {
    const effectiveBpm = Math.max(25, this.config.baseBpm * this.config.speedRate);
    this.beatDurationMs = 60000 / effectiveBpm;
    this.earlyWindowMs = Math.min(140, this.beatDurationMs * 0.5);

    const activeNotes = this.getActiveNotes();
    if (activeNotes.length === 0) {
      this.phase = 'finished';
      return this.buildTickState(currentAudioTimeMs);
    }

    const baseBeat = activeNotes[0].startBeat;
    const countInBeats = Math.max(0, this.config.countInBeats);
    this.countInDurationMs = countInBeats * this.beatDurationMs;
    this.startAudioMs = currentAudioTimeMs;
    this.songStartAudioMs = currentAudioTimeMs + this.countInDurationMs;

    this.scheduled = activeNotes.map((note) => {
      const relStartMs = (note.startBeat - baseBeat) * this.beatDurationMs;
      const durMs = Math.max(120, note.durationBeats * this.beatDurationMs);
      return {
        note,
        expectedStartMs: this.songStartAudioMs + relStartMs,
        expectedEndMs: this.songStartAudioMs + relStartMs + durMs,
        evaluated: false,
        result: {
          noteIndex: note.index,
          measureNumber: note.measureNumber,
          expectedMidi: note.midi,
          expectedPitchName: note.pitchName,
          detectedMidi: null,
          centsError: null,
          timingOffsetMs: null,
          status: 'pending',
        },
      };
    });

    const last = this.scheduled[this.scheduled.length - 1];
    this.totalSongDurationMs = Math.max(1, last.expectedEndMs - this.songStartAudioMs);
    this.activeScheduleCursor = 0;
    this.lastBeatIndex = -1;
    this.beatPulseToken = 0;
    this.lastMatchedMidi = null;
    this.lastMatchedAtMs = -Infinity;
    this.sawSilenceSinceMatch = true;
    this.midiHistory = [];
    this.holdNoteIndex = null;
    this.holdStartMs = null;
    this.holdFirstTimingOffsetMs = null;
    this.phase = countInBeats > 0 ? 'count-in' : 'playing';

    return this.buildTickState(currentAudioTimeMs);
  }

  public stop(): void {
    this.phase = 'idle';
  }

  public getPhase(): 'idle' | 'count-in' | 'playing' | 'finished' {
    return this.phase;
  }

  /**
   * Called on every pitch frame (with AudioContext timestampMs) to capture attacks cleanly.
   */
  public processPitchFrame(frame: PitchFrame): void {
    if (this.phase !== 'playing' && this.phase !== 'count-in') return;
    if (this.scheduled.length === 0) return;

    const { rms, clarity, frequency, timestampMs } = frame;
    const isValid =
      rms >= this.config.rmsGate &&
      clarity >= this.config.clarityThreshold &&
      frequency > 0;

    if (!isValid) {
      this.sawSilenceSinceMatch = true;
      this.holdNoteIndex = null;
      this.holdStartMs = null;
      this.holdFirstTimingOffsetMs = null;
      this.midiHistory = [];
      return;
    }

    const rawMidi = freqToMidi(frequency, this.config.refA4);
    this.midiHistory.push(rawMidi);
    if (this.midiHistory.length > 5) {
      this.midiHistory.shift();
    }
    const sortedMidi = [...this.midiHistory].sort((a, b) => a - b);
    const detectedMidi = sortedMidi[Math.floor(sortedMidi.length / 2)];

    // Find the first unevaluated note whose [start - earlyWindowMs, end] window contains timestampMs
    for (let i = this.activeScheduleCursor; i < this.scheduled.length; i++) {
      const item = this.scheduled[i];
      if (item.evaluated) continue;

      const winStart = item.expectedStartMs - this.earlyWindowMs;
      const winEnd = item.expectedEndMs;

      if (timestampMs < winStart) {
        break; // Future note not yet in capture window
      }

      if (timestampMs <= winEnd) {
        // Prevent previous sustained same-pitch tail from triggering next note prematurely in earlyWindow
        const isSameAsLastMatched =
          this.lastMatchedMidi !== null && this.lastMatchedMidi === item.note.midi;
        if (
          isSameAsLastMatched &&
          !this.sawSilenceSinceMatch &&
          timestampMs < item.expectedStartMs - 30
        ) {
          break;
        }

        const centsError = (detectedMidi - item.note.midi) * 100;
        const absCents = Math.abs(centsError);
        const noteDurMs = item.expectedEndMs - item.expectedStartMs;
        const minHoldMs = Math.min(400, Math.max(80, Math.round(noteDurMs * 0.4)));

        let pitchOk = false;
        let status: NoteEvalStatus;
        if (absCents <= this.config.centsTolerance) {
          pitchOk = true;
          status = 'perfect';
        } else if (absCents <= this.config.centsTolerance + 12) {
          pitchOk = true;
          status = 'good';
        } else {
          status = 'wrong_pitch';
        }

        if (pitchOk) {
          if (this.holdNoteIndex !== i || this.holdStartMs === null) {
            this.holdNoteIndex = i;
            this.holdStartMs = timestampMs;
            this.holdFirstTimingOffsetMs = timestampMs - item.expectedStartMs;
          }
          const heldMs = Math.max(0, timestampMs - this.holdStartMs);
          if (heldMs >= minHoldMs) {
            const onsetOffsetMs = this.holdFirstTimingOffsetMs ?? timestampMs - item.expectedStartMs;
            const absTiming = Math.abs(onsetOffsetMs);
            if (status === 'perfect' && absTiming > Math.min(75, this.beatDurationMs * 0.2)) {
              status = 'good';
            }
            item.evaluated = true;
            this.lastMatchedMidi = item.note.midi;
            this.lastMatchedAtMs = timestampMs;
            this.sawSilenceSinceMatch = false;
            this.holdNoteIndex = null;
            this.holdStartMs = null;
            this.holdFirstTimingOffsetMs = null;
            this.midiHistory = [];
            item.result = {
              ...item.result,
              detectedMidi,
              centsError: Number(centsError.toFixed(1)),
              timingOffsetMs: Math.round(onsetOffsetMs),
              status,
            };
          }
          break;
        } else {
          this.holdNoteIndex = null;
          this.holdStartMs = null;
          this.holdFirstTimingOffsetMs = null;
          if (item.result.status === 'pending') {
            // Record wrong pitch provisionally; if never corrected before window closes, remains wrong_pitch
            item.result = {
              ...item.result,
              detectedMidi,
              centsError: Number(centsError.toFixed(1)),
              timingOffsetMs: Math.round(timestampMs - item.expectedStartMs),
              status: 'wrong_pitch',
            };
          }
        }
        break;
      }
    }
  }

  /**
   * Advances timeline clock (called on animation frame with audioCtx.currentTime * 1000).
   */
  public tick(currentAudioTimeMs: number): {
    state: PlayAlongTickState;
    report: PlayAlongReport | null;
  } {
    if (this.phase === 'idle' || this.phase === 'finished') {
      return { state: this.buildTickState(currentAudioTimeMs), report: null };
    }

    // Beat pulse tracking across both count-in and playing
    const elapsedSinceStart = Math.max(0, currentAudioTimeMs - this.startAudioMs);
    const globalBeatIdx = Math.floor(elapsedSinceStart / this.beatDurationMs);
    if (globalBeatIdx !== this.lastBeatIndex) {
      this.lastBeatIndex = globalBeatIdx;
      this.beatPulseToken++;
    }

    if (currentAudioTimeMs < this.songStartAudioMs) {
      this.phase = 'count-in';
      return { state: this.buildTickState(currentAudioTimeMs), report: null };
    }

    this.phase = 'playing';

    // Close expired note windows
    for (let i = this.activeScheduleCursor; i < this.scheduled.length; i++) {
      const item = this.scheduled[i];
      if (currentAudioTimeMs > item.expectedEndMs) {
        if (!item.evaluated) {
          item.evaluated = true;
          if (item.result.status === 'pending') {
            item.result.status = 'missed';
          }
        }
        if (i === this.activeScheduleCursor) {
          this.activeScheduleCursor = i + 1;
        }
      } else {
        break;
      }
    }

    const last = this.scheduled[this.scheduled.length - 1];
    if (last && currentAudioTimeMs > last.expectedEndMs + 120) {
      // If AB Loop is enabled, seamlessly restart the loop!
      if (this.abLoop && this.abLoop.enabled) {
        const nextState = this.start(currentAudioTimeMs);
        return { state: nextState, report: null };
      }

      this.phase = 'finished';
      const report = this.generateReport();
      return { state: this.buildTickState(currentAudioTimeMs), report };
    }

    return { state: this.buildTickState(currentAudioTimeMs), report: null };
  }

  public generateReport(): PlayAlongReport {
    const results = this.scheduled.map((s) => s.result);
    const totalNotes = results.length;

    let perfectCount = 0;
    let goodCount = 0;
    let wrongPitchCount = 0;
    let missedCount = 0;

    let pitchSum = 0;
    let rhythmSum = 0;
    let timingSum = 0;
    let timingCount = 0;
    let centsAbsSum = 0;
    let centsCount = 0;

    const measureErrorCounts = new Map<number, number>();

    for (const r of results) {
      if (r.status === 'perfect') {
        perfectCount++;
        pitchSum += 100;
        rhythmSum += 100;
      } else if (r.status === 'good') {
        goodCount++;
        pitchSum += 85;
        const absT = Math.abs(r.timingOffsetMs ?? 120);
        rhythmSum += Math.max(55, 100 - absT * 0.25);
      } else if (r.status === 'wrong_pitch') {
        wrongPitchCount++;
        pitchSum += 15;
        rhythmSum += 50;
        measureErrorCounts.set(r.measureNumber, (measureErrorCounts.get(r.measureNumber) || 0) + 1);
      } else {
        missedCount++;
        measureErrorCounts.set(r.measureNumber, (measureErrorCounts.get(r.measureNumber) || 0) + 1);
      }

      if (r.timingOffsetMs !== null) {
        timingSum += r.timingOffsetMs;
        timingCount++;
      }
      if (r.centsError !== null) {
        centsAbsSum += Math.abs(r.centsError);
        centsCount++;
      }
    }

    const pitchScore = totalNotes > 0 ? Math.round(pitchSum / totalNotes) : 0;
    const rhythmScore = totalNotes > 0 ? Math.round(rhythmSum / totalNotes) : 0;
    const totalScore = Math.round(pitchScore * 0.7 + rhythmScore * 0.3);

    const weakMeasures = Array.from(measureErrorCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([m]) => m)
      .sort((a, b) => a - b);

    return {
      totalNotes,
      perfectCount,
      goodCount,
      wrongPitchCount,
      missedCount,
      pitchScore,
      rhythmScore,
      totalScore,
      avgTimingOffsetMs: timingCount > 0 ? Math.round(timingSum / timingCount) : 0,
      avgAbsCentsError: centsCount > 0 ? Number((centsAbsSum / centsCount).toFixed(1)) : 0,
      results,
      weakMeasures,
    };
  }

  private buildTickState(currentAudioTimeMs: number): PlayAlongTickState {
    const beatsPerMeasure = Math.max(1, this.config.beatsPerMeasure);
    const elapsedSinceStart = Math.max(0, currentAudioTimeMs - this.startAudioMs);
    const globalBeatIdx = Math.floor(elapsedSinceStart / this.beatDurationMs);
    const currentBeatInMeasure = (globalBeatIdx % beatsPerMeasure) + 1;
    const isDownbeat = currentBeatInMeasure === 1;

    let countInRemaining = 0;
    if (this.phase === 'count-in') {
      const remainingMs = Math.max(0, this.songStartAudioMs - currentAudioTimeMs);
      countInRemaining = Math.max(1, Math.ceil(remainingMs / this.beatDurationMs));
    }

    let activeNoteIndex = this.scheduled[0]?.note.index ?? 0;
    for (let i = 0; i < this.scheduled.length; i++) {
      const s = this.scheduled[i];
      if (currentAudioTimeMs >= s.expectedStartMs && currentAudioTimeMs <= s.expectedEndMs) {
        activeNoteIndex = s.note.index;
        break;
      }
      if (currentAudioTimeMs < s.expectedStartMs) {
        activeNoteIndex = s.note.index;
        break;
      }
      activeNoteIndex = s.note.index;
    }

    const progressRatio =
      this.phase === 'playing'
        ? Math.max(0, Math.min(1, (currentAudioTimeMs - this.songStartAudioMs) / this.totalSongDurationMs))
        : this.phase === 'finished'
        ? 1
        : 0;

    return {
      phase: this.phase,
      countInRemaining,
      currentBeatInMeasure,
      isDownbeat,
      beatPulseToken: this.beatPulseToken,
      activeNoteIndex,
      progressRatio,
      liveResults: this.scheduled.map((s) => s.result),
    };
  }

  private getActiveNotes(): ParsedNote[] {
    if (!this.abLoop || !this.abLoop.enabled) return this.notes;
    const minM = Math.min(this.abLoop.startMeasure, this.abLoop.endMeasure);
    const maxM = Math.max(this.abLoop.startMeasure, this.abLoop.endMeasure);
    const filtered = this.notes.filter((n) => n.measureNumber >= minM && n.measureNumber <= maxM);
    return filtered.length > 0 ? filtered : this.notes;
  }
}
