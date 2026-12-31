import { describe, expect, it } from 'vitest';
import { PlayAlongEngine } from '../play-along-engine';
import { midiToFreq, midiToPitchName } from '../harmonica-map';
import { ParsedNote } from '../../types/music';

function makeBeatNotes(midis: number[]): ParsedNote[] {
  return midis.map((midi, i) => ({
    index: i,
    midi,
    pitchName: midiToPitchName(midi),
    startBeat: i,
    durationBeats: 1,
    writtenBeat: i,
    measureNumber: Math.floor(i / 4) + 1,
    expandedMeasureIndex: Math.floor(i / 4),
    options: [],
    activeTab: null,
    autoTab: null,
    outOfRange: false,
  }));
}

describe('play-along-engine', () => {
  it('prevents previous sustained same-pitch tail from prematurely triggering next note (CR-05)', () => {
    // 120 BPM => 500ms per beat, no count-in for clean timing math
    const notes = makeBeatNotes([60, 60]);
    const engine = new PlayAlongEngine(notes, {
      baseBpm: 120,
      speedRate: 1.0,
      beatsPerMeasure: 4,
      countInBeats: 0,
      rmsGate: 0.012,
      clarityThreshold: 0.85,
      centsTolerance: 35,
      refA4: 440,
    });

    engine.start(1000);
    // Note 0 starts at 1000ms, Note 1 starts at 1500ms (earlyWindow starts at 1360ms)
    engine.tick(1005);

    // Hit Note 0 on time at 1010ms and sustain >= 200ms (40% of 500ms beat)
    engine.processPitchFrame({
      frequency: midiToFreq(60, 440),
      clarity: 0.96,
      rms: 0.08,
      timestampMs: 1010,
    });
    engine.processPitchFrame({
      frequency: midiToFreq(60, 440),
      clarity: 0.96,
      rms: 0.08,
      timestampMs: 1220,
    });

    // Sustained tail still ringing at 1380ms (inside Note 1's early window 1360..1500ms) with NO silence gap
    engine.processPitchFrame({
      frequency: midiToFreq(60, 440),
      clarity: 0.96,
      rms: 0.07,
      timestampMs: 1380,
    });

    const midState = engine.tick(1390).state;
    expect(midState.liveResults[0].status).toBe('perfect');
    expect(midState.liveResults[1].status).toBe('pending'); // Must NOT be prematurely triggered!

    // Now silence gap then clean re-attack at 1510ms and sustain >= 200ms
    engine.processPitchFrame({ frequency: 0, clarity: 0, rms: 0.001, timestampMs: 1450 });
    engine.processPitchFrame({
      frequency: midiToFreq(60, 440),
      clarity: 0.96,
      rms: 0.08,
      timestampMs: 1510,
    });
    engine.processPitchFrame({
      frequency: midiToFreq(60, 440),
      clarity: 0.96,
      rms: 0.08,
      timestampMs: 1720,
    });

    const finalTick = engine.tick(2200);
    expect(finalTick.report).not.toBeNull();
    expect(finalTick.report!.perfectCount).toBe(2);
    expect(finalTick.report!.totalScore).toBe(100);
  });

  it('computes 70% pitch + 30% rhythm score and identifies weak measures', () => {
    const notes = makeBeatNotes([60, 62, 64, 65]);
    const engine = new PlayAlongEngine(notes, {
      baseBpm: 120,
      speedRate: 1.0,
      beatsPerMeasure: 4,
      countInBeats: 0,
      rmsGate: 0.012,
      clarityThreshold: 0.85,
      centsTolerance: 35,
      refA4: 440,
    });

    engine.start(0);
    engine.tick(10);
    // Hit note 0 (perfect, sustained >= 200ms), miss note 1, wrong pitch on note 2, breath gap, hit note 3 (perfect, sustained >= 200ms)
    engine.processPitchFrame({ frequency: midiToFreq(60), clarity: 0.96, rms: 0.08, timestampMs: 10 });
    engine.processPitchFrame({ frequency: midiToFreq(60), clarity: 0.96, rms: 0.08, timestampMs: 220 });
    engine.processPitchFrame({ frequency: midiToFreq(70), clarity: 0.96, rms: 0.08, timestampMs: 1020 });
    engine.processPitchFrame({ frequency: 0, clarity: 0, rms: 0.001, timestampMs: 1400 });
    engine.processPitchFrame({ frequency: midiToFreq(65), clarity: 0.96, rms: 0.08, timestampMs: 1510 });
    engine.processPitchFrame({ frequency: midiToFreq(65), clarity: 0.96, rms: 0.08, timestampMs: 1720 });

    const { report } = engine.tick(2500);
    expect(report).not.toBeNull();
    expect(report!.perfectCount).toBe(2);
    expect(report!.wrongPitchCount).toBe(1);
    expect(report!.missedCount).toBe(1);
    expect(report!.weakMeasures).toEqual([1]);
    expect(report!.totalScore).toBe(Math.round(report!.pitchScore * 0.7 + report!.rhythmScore * 0.3));
  });
});
