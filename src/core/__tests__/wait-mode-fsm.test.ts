import { describe, expect, it } from 'vitest';
import { WaitModeFSM } from '../wait-mode-fsm';
import { midiToFreq, midiToPitchName } from '../harmonica-map';
import { ParsedNote, PitchFrame } from '../../types/music';

function makeTestNotes(midis: number[], durBeats = 1, outOfRangeIndices: number[] = []): ParsedNote[] {
  return midis.map((midi, i) => ({
    index: i,
    midi,
    pitchName: midiToPitchName(midi),
    startBeat: i * durBeats,
    durationBeats: durBeats,
    writtenBeat: i * durBeats,
    measureNumber: Math.floor((i * durBeats) / 4) + 1,
    expandedMeasureIndex: Math.floor((i * durBeats) / 4),
    options: [],
    activeTab: null,
    autoTab: null,
    outOfRange: outOfRangeIndices.includes(i),
  }));
}

function frame(midi: number, timestampMs: number, rms = 0.08, clarity = 0.95): PitchFrame {
  return {
    frequency: midi > 0 ? midiToFreq(midi, 440) : 0,
    clarity,
    rms,
    timestampMs,
  };
}

describe('wait-mode-fsm', () => {
  it('rejects breath hiss (low clarity) and advances after 60ms stable hold', () => {
    const fsm = new WaitModeFSM(makeTestNotes([60, 62]), {
      rmsGate: 0.015,
      clarityThreshold: 0.85,
      centsTolerance: 35,
      holdDurationMs: 60,
      dynamicHoldDuration: false,
    });

    // Low clarity breath noise should not trigger TRACKING
    const noisy = fsm.processFrame(frame(60, 0, 0.06, 0.5));
    expect(noisy.advanced).toBe(false);
    expect(noisy.snapshot.state).toBe('IDLE');

    // Feed valid C4 frames every 10ms
    let advanced = false;
    for (let t = 10; t <= 80; t += 10) {
      const res = fsm.processFrame(frame(60, t, 0.08, 0.95));
      if (res.advanced) {
        advanced = true;
        expect(t).toBeGreaterThanOrEqual(70); // holdStart=10ms + 60ms = 70ms
        break;
      }
    }
    expect(advanced).toBe(true);
    expect(fsm.getSnapshot().currentNoteIndex).toBe(1);
  });

  it('requires breath dip or tongue articulation onset on repeated same-pitch notes (WAIT_REATTACK)', () => {
    const fsm = new WaitModeFSM(makeTestNotes([64, 64, 67]), {
      rmsGate: 0.012,
      clarityThreshold: 0.85,
      holdDurationMs: 50,
      reattackDipRatio: 0.45,
      dynamicHoldDuration: false,
    });

    // Hold first E4 until it advances -> enters WAIT_REATTACK
    for (let t = 0; t <= 60; t += 10) {
      fsm.processFrame(frame(64, t, 0.1, 0.95));
    }
    expect(fsm.getSnapshot().currentNoteIndex).toBe(1);
    expect(fsm.getSnapshot().state).toBe('WAIT_REATTACK');

    // Continuing sustained E4 without dip must NOT unlock
    for (let t = 70; t <= 140; t += 10) {
      const res = fsm.processFrame(frame(64, t, 0.095, 0.95));
      expect(res.advanced).toBe(false);
    }
    expect(fsm.getSnapshot().state).toBe('WAIT_REATTACK');

    // Tongue articulation: dip below 65% peak (0.05) then rise > 1.5x trough (0.085)
    fsm.processFrame(frame(64, 150, 0.05, 0.95));
    const reattackRes = fsm.processFrame(frame(64, 160, 0.085, 0.95));
    expect(reattackRes.snapshot.state).toBe('TRACKING');

    // Hold another 50ms -> advances to G4 (index 2)
    for (let t = 170; t <= 220; t += 10) {
      fsm.processFrame(frame(64, t, 0.085, 0.95));
    }
    expect(fsm.getSnapshot().currentNoteIndex).toBe(2);
  });

  it('dynamically tightens holdDurationMs on fast 16th notes and supports autoSkipOutOfRange & AB loop', () => {
    // 16th notes (0.25 beats) at 120 BPM => 125ms per note => dynamic hold tightens to 90ms floor
    const fsm = new WaitModeFSM(makeTestNotes([60, 50, 64, 67], 0.25, [1]), {
      holdDurationMs: 150,
      tempoBpm: 120,
      dynamicHoldDuration: true,
      autoSkipOutOfRange: true,
    });

    // Enable AB loop on measure 1
    fsm.setABLoop({ enabled: true, startMeasure: 1, endMeasure: 1 });

    // 40ms should NOT advance yet (below 90ms floor); 90ms should advance (below 150ms base)
    let res = fsm.processFrame(frame(60, 0));
    expect(res.advanced).toBe(false);
    res = fsm.processFrame(frame(60, 40));
    expect(res.advanced).toBe(false);
    res = fsm.processFrame(frame(60, 90));
    expect(res.advanced).toBe(true);
    // Index 1 is outOfRange -> automatically skipped to index 2!
    expect(res.snapshot.currentNoteIndex).toBe(2);
  });
});
