import { describe, expect, it } from 'vitest';
import { sliceMusicXMLWindow } from '../score-window';
import { SAMPLE_SCORES } from '../sample-scores';

describe('score-window', () => {
  it('slices a 16-measure score into 4-measure pages and carries forward attributes', () => {
    const ode = SAMPLE_SCORES.find((s) => s.id === 'ode-to-joy')!;

    // Page 0: measures 1..4
    const p0 = sliceMusicXMLWindow(ode.xml, 'P1', 2, 4);
    expect(p0.pageIndex).toBe(0);
    expect(p0.totalPages).toBe(4);
    expect(p0.startMeasureNumber).toBe(1);
    expect(p0.endMeasureNumber).toBe(4);
    expect(p0.windowStartBeat).toBe(0);

    // Page 1: measures 5..8
    const p1 = sliceMusicXMLWindow(ode.xml, 'P1', 6, 4);
    expect(p1.pageIndex).toBe(1);
    expect(p1.startMeasureNumber).toBe(5);
    expect(p1.endMeasureNumber).toBe(8);
    expect(p1.windowStartBeat).toBe(16); // 4 measures * 4 beats

    const doc = new DOMParser().parseFromString(p1.xml, 'application/xml');
    const measures = doc.querySelectorAll('measure');
    expect(measures.length).toBe(4);
    // Carried-forward clef/time/divisions must exist on measure 5
    expect(measures[0].querySelector('attributes > divisions')).not.toBeNull();
    expect(measures[0].querySelector('attributes > clef')).not.toBeNull();
    expect(measures[0].querySelector('attributes > time')).not.toBeNull();
  });

  it('returns full score untouched when windowSize <= 0', () => {
    const ode = SAMPLE_SCORES.find((s) => s.id === 'ode-to-joy')!;
    const full = sliceMusicXMLWindow(ode.xml, 'P1', 5, 0);
    expect(full.startMeasureNumber).toBe(1);
    expect(full.endMeasureNumber).toBe(16);
    expect(full.windowStartBeat).toBe(0);
  });
});
