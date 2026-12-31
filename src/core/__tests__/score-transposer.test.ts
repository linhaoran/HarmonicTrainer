import { describe, expect, it } from 'vitest';
import { analyzeScoreRange, transposeMusicXML } from '../score-transposer';
import { parseMusicXML } from '../musicxml-parser';
import { SAMPLE_SCORES } from '../sample-scores';

describe('score-transposer', () => {
  it('detects out-of-range low notes on 12-hole and suggests lossless +12 octave shift', () => {
    const lowPiece = SAMPLE_SCORES.find((s) => s.id === 'low-octave-test')!;
    const parsed12 = parseMusicXML(lowPiece.xml, '12-hole');
    const analysis12 = analyzeScoreRange(parsed12.notes, '12-hole');

    expect(analysis12.isFullyPlayable).toBe(false);
    expect(analysis12.outOfRangeLowCount).toBeGreaterThan(0);
    expect(analysis12.canFitByOctaveOnly).toBe(true);
    expect(analysis12.suggestedOctaveShift).toBe(12);

    // Same piece is 100% playable on 16-hole without transposition
    const parsed16 = parseMusicXML(lowPiece.xml, '16-hole');
    const analysis16 = analyzeScoreRange(parsed16.notes, '16-hole');
    expect(analysis16.isFullyPlayable).toBe(true);
  });

  it('performs lossless ±12 octave shift keeping key signature untouched', () => {
    const lowPiece = SAMPLE_SCORES.find((s) => s.id === 'low-octave-test')!;
    const shiftedXml = transposeMusicXML(lowPiece.xml, 12);
    const parsedShifted = parseMusicXML(shiftedXml, '12-hole');

    expect(parsedShifted.notes[0].midi).toBe(60); // C3 (48) -> C4 (60)
    expect(analyzeScoreRange(parsedShifted.notes, '12-hole').isFullyPlayable).toBe(true);
  });

  it('updates key signatures per measure and preserves <step> -> <alter> -> <octave> DTD order (CR-06)', () => {
    const multiKeyXml = `<?xml version="1.0" encoding="UTF-8"?>
    <score-partwise version="3.1">
      <part-list><score-part id="P1"><part-name>Lead</part-name></score-part></part-list>
      <part id="P1">
        <measure number="1">
          <attributes><divisions>1</divisions><key><fifths>0</fifths></key><time><beats>2</beats><beat-type>4</beat-type></time></attributes>
          <note><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration><voice>1</voice></note>
          <note><pitch><step>F</step><alter>1</alter><octave>4</octave></pitch><duration>1</duration><voice>1</voice><accidental>sharp</accidental></note>
        </measure>
        <measure number="2">
          <attributes><key><fifths>-1</fifths></key></attributes>
          <note><pitch><step>B</step><alter>-1</alter><octave>4</octave></pitch><duration>2</duration><voice>1</voice></note>
        </measure>
      </part>
    </score-partwise>`;

    // Shift up +2 semitones: M1 C major (0) -> D major (+2 sharps), M2 F major (-1) -> G major (+1 sharp)
    const transposed = transposeMusicXML(multiKeyXml, 2);
    const doc = new DOMParser().parseFromString(transposed, 'application/xml');
    const fifths = Array.from(doc.querySelectorAll('key > fifths')).map((e) => e.textContent);
    expect(fifths).toEqual(['2', '1']);

    // Stale <accidental> removed
    expect(doc.querySelectorAll('accidental').length).toBe(0);

    // Verify DTD child order inside every <pitch>
    const pitches = Array.from(doc.querySelectorAll('pitch'));
    for (const p of pitches) {
      const tags = Array.from(p.children).map((c) => c.tagName.toLowerCase());
      expect(tags[0]).toBe('step');
      expect(tags[tags.length - 1]).toBe('octave');
      if (tags.length === 3) {
        expect(tags[1]).toBe('alter');
      }
    }
  });
});
