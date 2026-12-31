import { describe, expect, it } from 'vitest';
import { convertMidiBufferToMusicXML, parseMidiBuffer } from '../midi-loader';
import { parseMusicXML } from '../musicxml-parser';
import { optimizeHarmonicaTabs } from '../tab-optimizer';

function writeUint32BE(arr: number[], val: number) {
  arr.push((val >>> 24) & 0xff, (val >>> 16) & 0xff, (val >>> 8) & 0xff, val & 0xff);
}

function writeUint16BE(arr: number[], val: number) {
  arr.push((val >>> 8) & 0xff, val & 0xff);
}

function writeVLQ(arr: number[], val: number) {
  const stack = [val & 0x7f];
  let v = val >>> 7;
  while (v > 0) {
    stack.push((v & 0x7f) | 0x80);
    v >>>= 7;
  }
  while (stack.length > 0) arr.push(stack.pop()!);
}

/**
 * Builds a minimal valid SMF Format 1 MIDI buffer with:
 * - Track 0: Tempo 120 BPM, 4/4 time, melody C4 (1 beat) -> E4 (1 beat) -> G4 (3 beats, crosses barline!)
 * - Track 1: Percussion on MIDI channel 10 (0x99) which must be filtered out
 */
function buildSyntheticMidiBuffer(): ArrayBuffer {
  const ticksPerQuarter = 480;
  const bytes: number[] = [];

  // MThd header
  bytes.push(0x4d, 0x54, 0x68, 0x64);
  writeUint32BE(bytes, 6);
  writeUint16BE(bytes, 1); // Format 1
  writeUint16BE(bytes, 2); // 2 tracks
  writeUint16BE(bytes, ticksPerQuarter);

  // Track 0: Melody
  const trk0: number[] = [];
  // Meta Tempo: 500,000 us/quarter = 120 BPM
  writeVLQ(trk0, 0);
  trk0.push(0xff, 0x51, 0x03, 0x07, 0xa1, 0x20);
  // Meta Time Sig: 4/4
  writeVLQ(trk0, 0);
  trk0.push(0xff, 0x58, 0x04, 0x04, 0x02, 0x18, 0x08);
  // Note C4 (60) for 480 ticks
  writeVLQ(trk0, 0);
  trk0.push(0x90, 60, 100);
  writeVLQ(trk0, 480);
  trk0.push(0x80, 60, 0);
  // Note E4 (64) for 480 ticks
  writeVLQ(trk0, 0);
  trk0.push(0x90, 64, 100);
  writeVLQ(trk0, 480);
  trk0.push(0x80, 64, 0);
  // Note G4 (67) for 1440 ticks (3 beats => starts on beat 3, crosses barline into Measure 2!)
  writeVLQ(trk0, 0);
  trk0.push(0x90, 67, 100);
  writeVLQ(trk0, 1440);
  trk0.push(0x80, 67, 0);
  // End of track
  writeVLQ(trk0, 0);
  trk0.push(0xff, 0x2f, 0x00);

  bytes.push(0x4d, 0x54, 0x72, 0x6b);
  writeUint32BE(bytes, trk0.length);
  bytes.push(...trk0);

  // Track 1: Drums on channel 9 (MIDI channel 10)
  const trk1: number[] = [];
  writeVLQ(trk1, 0);
  trk1.push(0x99, 36, 100);
  writeVLQ(trk1, 480);
  trk1.push(0x89, 36, 0);
  writeVLQ(trk1, 0);
  trk1.push(0xff, 0x2f, 0x00);

  bytes.push(0x4d, 0x54, 0x72, 0x6b);
  writeUint32BE(bytes, trk1.length);
  bytes.push(...trk1);

  return new Uint8Array(bytes).buffer;
}

describe('midi-loader', () => {
  it('parses SMF Format 1, extracts tempo/time sig, and filters percussion channel 10', () => {
    const buf = buildSyntheticMidiBuffer();
    const parsed = parseMidiBuffer(buf);
    expect(parsed.tempoBpm).toBe(120);
    expect(parsed.beatsPerMeasure).toBe(4);
    expect(parsed.beatType).toBe(4);
    expect(parsed.tracks).toHaveLength(1); // Drum track filtered out
    expect(parsed.tracks[0].notes.map((n) => n.midi)).toEqual([60, 64, 67]);
  });

  it('converts MIDI to valid MusicXML with cross-barline ties that round-trip cleanly', () => {
    const buf = buildSyntheticMidiBuffer();
    const xml = convertMidiBufferToMusicXML(buf, 'TestSong.mid');
    const score = parseMusicXML(xml, '12-hole');
    const optimized = optimizeHarmonicaTabs(score.notes);

    expect(score.title).toBe('TestSong');
    expect(score.tempoBpm).toBe(120);
    // Cross-barline G4 was split with <tie> in MusicXML and merged back cleanly to 3 beats!
    expect(optimized).toHaveLength(3);
    expect(optimized[0].midi).toBe(60);
    expect(optimized[1].midi).toBe(64);
    expect(optimized[2].midi).toBe(67);
    expect(optimized[2].durationBeats).toBeCloseTo(3, 4);
    expect(optimized[2].isTied).toBe(true);
    expect(optimized.every((n) => n.activeTab !== null)).toBe(true);
  });
});
