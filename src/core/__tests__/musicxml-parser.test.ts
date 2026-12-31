import { describe, expect, it } from 'vitest';
import { parseMusicXML } from '../musicxml-parser';
import { injectTabsIntoMusicXML } from '../tab-lyric-injector';
import { optimizeHarmonicaTabs } from '../tab-optimizer';
import { SAMPLE_SCORES } from '../sample-scores';

describe('musicxml-parser & measure-expander', () => {
  it('expands single-measure 1st/2nd volta repeats accurately (CR-03 regression)', () => {
    const etude = SAMPLE_SCORES.find((s) => s.id === 'chromatic-etude')!;
    const parsed = parseMusicXML(etude.xml, '12-hole');

    // Pass 1: M1 -> M2 -> M3 (1st ending)
    // Pass 2: M1 -> M2 -> M4 (2nd ending, skipping M3)
    const measureSeq = parsed.notes.map((n) => n.measureNumber);
    expect(measureSeq).toContain(1);
    expect(measureSeq).toContain(2);
    expect(measureSeq).toContain(3);
    expect(measureSeq).toContain(4);

    // Measure 3 should appear only on pass 1; measure 4 only on pass 2
    const lastM3Idx = measureSeq.lastIndexOf(3);
    const firstM4Idx = measureSeq.indexOf(4);
    expect(lastM3Idx).toBeLessThan(firstM4Idx);

    // Tie from M2 last note (G5) into M3 first note (G5) must merge into a 2-beat note
    const tiedG5 = parsed.notes.find((n) => n.measureNumber === 2 && n.midi === 79);
    expect(tiedG5).toBeDefined();
    expect(tiedG5!.durationBeats).toBeCloseTo(2, 4);
    expect(tiedG5!.isTied).toBe(true);

    // Dual coordinates: pass 2 M1 has startBeat > writtenBeat (writtenBeat resets to 0)
    const secondPassM1 = parsed.notes.find(
      (n) => n.measureNumber === 1 && n.startBeat >= 12
    );
    expect(secondPassM1).toBeDefined();
    expect(secondPassM1!.writtenBeat).toBeCloseTo(0, 4);
  });

  it('extracts top note of chords, skips grace notes, and merges 3-note chained ties', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
    <score-partwise version="3.1">
      <part-list><score-part id="P1"><part-name>Lead</part-name></score-part></part-list>
      <part id="P1">
        <measure number="1">
          <attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>
          <note><grace/><pitch><step>B</step><octave>4</octave></pitch><voice>1</voice></note>
          <note><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration><voice>1</voice></note>
          <note><chord/><pitch><step>G</step><octave>4</octave></pitch><duration>1</duration><voice>1</voice></note>
          <note><pitch><step>E</step><octave>4</octave></pitch><duration>1</duration><voice>1</voice><tie type="start"/></note>
          <note><pitch><step>E</step><octave>4</octave></pitch><duration>1</duration><voice>1</voice><tie type="stop"/><tie type="start"/></note>
          <note><pitch><step>E</step><octave>4</octave></pitch><duration>1</duration><voice>1</voice><tie type="stop"/></note>
        </measure>
      </part>
    </score-partwise>`;

    const parsed = parseMusicXML(xml, '12-hole');
    expect(parsed.notes).toHaveLength(2);
    // Chord C4 + G4 => keeps top note G4 (MIDI 67), grace note B4 skipped
    expect(parsed.notes[0].midi).toBe(67);
    expect(parsed.notes[0].durationBeats).toBe(1);
    // 3 chained tied E4 quarter notes => single 3-beat E4 (MIDI 64)
    expect(parsed.notes[1].midi).toBe(64);
    expect(parsed.notes[1].durationBeats).toBe(3);
  });

  it('injects harmonica tab lyrics cleanly by writtenBeat without misalignment (CR-04)', () => {
    const ode = SAMPLE_SCORES.find((s) => s.id === 'ode-to-joy')!;
    const parsed = parseMusicXML(ode.xml, '12-hole');
    const optimized = optimizeHarmonicaTabs(parsed.notes);
    const injectedXml = injectTabsIntoMusicXML(ode.xml, optimized, { style: 'paren' });

    const doc = new DOMParser().parseFromString(injectedXml, 'application/xml');
    const lyricTexts = Array.from(doc.querySelectorAll('lyric > text')).map((el) =>
      el.textContent?.trim()
    );
    expect(lyricTexts.length).toBe(optimized.length);
    expect(lyricTexts[0]).toBe(optimized[0].activeTab?.label);
  });
});
