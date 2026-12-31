import { HarmonicaType, ParsedNote, ParsedScore, ScorePartInfo } from '../types/music';
import { buildHarmonicaMap, midiToPitchName } from './harmonica-map';
import { expandMeasuresWithWrittenBeats } from './measure-expander';

const STEP_TO_SEMITONE: Record<string, number> = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11,
};

function pitchElementToMidi(pitchEl: Element): number | null {
  const step = pitchEl.querySelector('step')?.textContent?.trim().toUpperCase();
  const octaveStr = pitchEl.querySelector('octave')?.textContent?.trim();
  const alterStr = pitchEl.querySelector('alter')?.textContent?.trim();

  if (!step || !(step in STEP_TO_SEMITONE) || !octaveStr) return null;
  const octave = parseInt(octaveStr, 10);
  if (Number.isNaN(octave)) return null;
  const alter = alterStr ? Math.round(parseFloat(alterStr)) : 0;

  return (octave + 1) * 12 + STEP_TO_SEMITONE[step] + alter;
}

function getNoteTieFlags(noteEl: Element): { hasStart: boolean; hasStop: boolean } {
  let hasStart = false;
  let hasStop = false;
  const ties = Array.from(noteEl.querySelectorAll('tie'));
  for (const t of ties) {
    const type = t.getAttribute('type');
    if (type === 'start') hasStart = true;
    if (type === 'stop') hasStop = true;
  }
  return { hasStart, hasStop };
}

function extractTempoBpm(doc: Document): number {
  const soundEl = doc.querySelector('sound[tempo]');
  if (soundEl) {
    const t = parseFloat(soundEl.getAttribute('tempo') || '');
    if (!Number.isNaN(t) && t >= 20 && t <= 320) return Math.round(t);
  }
  const perMinuteEl = doc.querySelector('metronome > per-minute');
  if (perMinuteEl?.textContent) {
    const t = parseFloat(perMinuteEl.textContent.trim());
    if (!Number.isNaN(t) && t >= 20 && t <= 320) return Math.round(t);
  }
  return 90;
}

/**
 * Parses MusicXML string into a clean monophonic note timeline for chromatic harmonica practice.
 * - Native DOMParser (zero third-party XML parser dependencies)
 * - Part selection + primary Voice 1 lock
 * - Chord top-note extraction
 * - Grace note skipping
 * - Multi-note tie merging (including 3+ chained ties)
 * - <backup> / <forward> cursor tracking
 * - Dual beat coordinates: startBeat (playback) & writtenBeat (OSMD cursor sync)
 */
export function parseMusicXML(
  xmlString: string,
  harmonicaType: HarmonicaType,
  preferredPartId?: string
): ParsedScore {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlString, 'application/xml');
  const parseErr = doc.querySelector('parsererror');
  if (parseErr) {
    throw new Error('MusicXML 文件格式无效，无法解析。');
  }

  const title =
    doc.querySelector('work > work-title')?.textContent?.trim() ||
    doc.querySelector('movement-title')?.textContent?.trim() ||
    '未命名乐谱';

  const composer =
    doc.querySelector('identification > creator[type="composer"]')?.textContent?.trim() ||
    doc.querySelector('identification > creator')?.textContent?.trim() ||
    '';

  const scoreParts = Array.from(doc.querySelectorAll('part-list > score-part'));
  const parts: ScorePartInfo[] = scoreParts.map((sp, idx) => ({
    id: sp.getAttribute('id') || `P${idx + 1}`,
    name: sp.querySelector('part-name')?.textContent?.trim() || `声部 ${idx + 1}`,
  }));

  const partEls = Array.from(doc.querySelectorAll('score-partwise > part'));
  if (partEls.length === 0) {
    throw new Error('未在 MusicXML 中找到有效的 <part> 乐谱轨道。');
  }

  const selectedPartEl =
    (preferredPartId ? partEls.find((p) => p.getAttribute('id') === preferredPartId) : undefined) ||
    partEls[0];
  const selectedPartId = selectedPartEl.getAttribute('id') || parts[0]?.id || 'P1';

  if (parts.length === 0) {
    parts.push({ id: selectedPartId, name: '主旋律' });
  }

  const tempoBpm = extractTempoBpm(doc);
  const harmonicaMap = buildHarmonicaMap(harmonicaType);
  const expandedMeasures = expandMeasuresWithWrittenBeats(selectedPartEl);

  const firstMeta = expandedMeasures[0];
  const beatsPerMeasure = firstMeta?.beatsPerMeasure || 4;
  const beatType = firstMeta?.beatType || 4;
  const totalMeasures = Math.max(
    1,
    ...expandedMeasures.map((m) => m.measureNumber)
  );

  interface RawEvent {
    midi: number;
    startBeat: number;
    durationBeats: number;
    writtenBeat: number;
    measureNumber: number;
    expandedMeasureIndex: number;
    hasTieStart: boolean;
    hasTieStop: boolean;
  }

  const rawEvents: RawEvent[] = [];
  let playbackMeasureStartBeat = 0;

  for (const expMeasure of expandedMeasures) {
    const { measureEl, divisions, writtenStartBeat, durationBeats, measureNumber, expandedIndex } =
      expMeasure;

    // Determine target primary voice in this measure (prefer '1', else first voice found)
    let primaryVoice = '1';
    const noteChildren = Array.from(measureEl.children).filter(
      (c) => c.tagName.toLowerCase() === 'note' && !c.querySelector('grace')
    );
    const hasVoice1 = noteChildren.some(
      (n) => (n.querySelector('voice')?.textContent?.trim() || '1') === '1'
    );
    if (!hasVoice1 && noteChildren.length > 0) {
      primaryVoice = noteChildren[0].querySelector('voice')?.textContent?.trim() || '1';
    }

    let cursorDiv = 0;
    let lastNonChordStartDiv = 0;

    // Group simultaneous chord notes by startBeat (in divisions)
    const beatBucket = new Map<number, RawEvent>();

    for (const child of Array.from(measureEl.children)) {
      const tag = child.tagName.toLowerCase();

      if (tag === 'backup') {
        const dur = parseInt(child.querySelector('duration')?.textContent?.trim() || '0', 10);
        if (dur > 0) cursorDiv = Math.max(0, cursorDiv - dur);
        continue;
      }

      if (tag === 'forward') {
        const dur = parseInt(child.querySelector('duration')?.textContent?.trim() || '0', 10);
        if (dur > 0) cursorDiv += dur;
        continue;
      }

      if (tag !== 'note') continue;

      // Skip grace notes so Wait Mode never stalls on zero-duration ornaments
      if (child.querySelector('grace')) continue;

      const isChord = Boolean(child.querySelector('chord'));
      const dur = parseInt(child.querySelector('duration')?.textContent?.trim() || '0', 10);
      const voice = child.querySelector('voice')?.textContent?.trim() || '1';

      const noteStartDiv = isChord ? lastNonChordStartDiv : cursorDiv;
      if (!isChord) {
        lastNonChordStartDiv = cursorDiv;
        cursorDiv += dur;
      }

      if (voice !== primaryVoice) continue;
      if (child.querySelector('rest')) continue;

      const pitchEl = child.querySelector('pitch');
      if (!pitchEl) continue;

      const midi = pitchElementToMidi(pitchEl);
      if (midi === null) continue;

      const noteDurBeats = dur > 0 ? dur / divisions : 0.25;
      const startBeat = playbackMeasureStartBeat + noteStartDiv / divisions;
      const writtenBeat = writtenStartBeat + noteStartDiv / divisions;
      const { hasStart, hasStop } = getNoteTieFlags(child);

      const existing = beatBucket.get(noteStartDiv);
      if (!existing) {
        beatBucket.set(noteStartDiv, {
          midi,
          startBeat,
          durationBeats: noteDurBeats,
          writtenBeat,
          measureNumber,
          expandedMeasureIndex: expandedIndex,
          hasTieStart: hasStart,
          hasTieStop: hasStop,
        });
      } else if (midi > existing.midi) {
        // Chord top-note extraction (keep highest melody note)
        beatBucket.set(noteStartDiv, {
          midi,
          startBeat,
          durationBeats: noteDurBeats,
          writtenBeat,
          measureNumber,
          expandedMeasureIndex: expandedIndex,
          hasTieStart: hasStart,
          hasTieStop: hasStop,
        });
      }
    }

    const sortedStarts = Array.from(beatBucket.keys()).sort((a, b) => a - b);
    for (const s of sortedStarts) {
      rawEvents.push(beatBucket.get(s)!);
    }

    playbackMeasureStartBeat += durationBeats;
  }

  // Merge tied notes (supports 2, 3, or more chained ties of the same pitch)
  const mergedNotes: ParsedNote[] = [];
  const activeTieByMidi = new Map<number, ParsedNote>();

  for (const ev of rawEvents) {
    if (ev.hasTieStop && activeTieByMidi.has(ev.midi)) {
      const target = activeTieByMidi.get(ev.midi)!;
      target.durationBeats += ev.durationBeats;
      target.isTied = true;
      if (!ev.hasTieStart) {
        activeTieByMidi.delete(ev.midi);
      }
      continue;
    }

    const options = harmonicaMap.get(ev.midi) || [];
    const note: ParsedNote = {
      index: mergedNotes.length,
      midi: ev.midi,
      pitchName: midiToPitchName(ev.midi),
      startBeat: ev.startBeat,
      durationBeats: ev.durationBeats,
      writtenBeat: ev.writtenBeat,
      measureNumber: ev.measureNumber,
      expandedMeasureIndex: ev.expandedMeasureIndex,
      isTied: ev.hasTieStart,
      options,
      activeTab: options[0] || null,
      autoTab: options[0] || null,
      outOfRange: options.length === 0,
    };

    mergedNotes.push(note);

    if (ev.hasTieStart) {
      activeTieByMidi.set(ev.midi, note);
    } else {
      activeTieByMidi.delete(ev.midi);
    }
  }

  return {
    title,
    composer,
    parts,
    selectedPartId,
    tempoBpm,
    beatsPerMeasure,
    beatType,
    totalMeasures,
    notes: mergedNotes,
  };
}
