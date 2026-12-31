/**
 * Pure TypeScript Standard MIDI File (SMF Format 0 & 1) Parser & MusicXML 3.1 Converter
 *
 * - Zero external dependencies
 * - Extracts Tempo (0xFF 0x51), Time Signature (0xFF 0x58), Key Signature (0xFF 0x59), Track Names
 * - Filters out MIDI percussion channel 10 (index 9) and empty tracks
 * - Quantizes to 16th-note grid (divisions = 4), extracts top melody note on simultaneous chords,
 *   and splits cross-barline notes with <tie type="start/stop"/> so OSMD & Wait Mode handle them cleanly.
 */

interface RawMidiNote {
  midi: number;
  startTick: number;
  endTick: number;
  velocity: number;
  channel: number;
}

interface ParsedMidiTrack {
  name: string;
  notes: RawMidiNote[];
}

interface ParsedMidiFile {
  ticksPerQuarter: number;
  tempoBpm: number;
  beatsPerMeasure: number;
  beatType: number;
  keyFifths: number;
  tracks: ParsedMidiTrack[];
}

const SHARP_SPELLING: Array<{ step: string; alter: number }> = [
  { step: 'C', alter: 0 },
  { step: 'C', alter: 1 },
  { step: 'D', alter: 0 },
  { step: 'D', alter: 1 },
  { step: 'E', alter: 0 },
  { step: 'F', alter: 0 },
  { step: 'F', alter: 1 },
  { step: 'G', alter: 0 },
  { step: 'G', alter: 1 },
  { step: 'A', alter: 0 },
  { step: 'A', alter: 1 },
  { step: 'B', alter: 0 },
];

const FLAT_SPELLING: Array<{ step: string; alter: number }> = [
  { step: 'C', alter: 0 },
  { step: 'D', alter: -1 },
  { step: 'D', alter: 0 },
  { step: 'E', alter: -1 },
  { step: 'E', alter: 0 },
  { step: 'F', alter: 0 },
  { step: 'G', alter: -1 },
  { step: 'G', alter: 0 },
  { step: 'A', alter: -1 },
  { step: 'A', alter: 0 },
  { step: 'B', alter: -1 },
  { step: 'B', alter: 0 },
];

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function readUint16BE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] << 8) | bytes[offset + 1];
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] << 24) |
      (bytes[offset + 1] << 16) |
      (bytes[offset + 2] << 8) |
      bytes[offset + 3]) >>>
    0
  );
}

function readVLQ(bytes: Uint8Array, pos: { offset: number }, end: number): number {
  let value = 0;
  for (let i = 0; i < 4 && pos.offset < end; i++) {
    const b = bytes[pos.offset++];
    value = (value << 7) | (b & 0x7f);
    if ((b & 0x80) === 0) break;
  }
  return value;
}

export function parseMidiBuffer(buffer: ArrayBuffer): ParsedMidiFile {
  const bytes = new Uint8Array(buffer);
  if (bytes.length < 14) {
    throw new Error('MIDI 文件过短或已损坏。');
  }

  const headerTag = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  if (headerTag !== 'MThd') {
    throw new Error('无效的 MIDI 文件头（缺少 MThd 标识）。');
  }

  const headerLen = readUint32BE(bytes, 4);
  const numTracks = readUint16BE(bytes, 10);
  const divisionRaw = readUint16BE(bytes, 12);

  if ((divisionRaw & 0x8000) !== 0) {
    throw new Error('暂不支持 SMPTE 时间码格式的 MIDI 文件。');
  }
  const ticksPerQuarter = Math.max(1, divisionRaw);

  let tempoBpm = 100;
  let tempoFound = false;
  let beatsPerMeasure = 4;
  let beatType = 4;
  let timeSigFound = false;
  let keyFifths = 0;
  let keySigFound = false;

  const tracks: ParsedMidiTrack[] = [];
  let offset = 8 + headerLen;

  for (let t = 0; t < numTracks && offset + 8 <= bytes.length; t++) {
    const chunkTag = String.fromCharCode(
      bytes[offset],
      bytes[offset + 1],
      bytes[offset + 2],
      bytes[offset + 3]
    );
    const chunkLen = readUint32BE(bytes, offset + 4);
    offset += 8;
    const chunkEnd = Math.min(bytes.length, offset + chunkLen);

    if (chunkTag !== 'MTrk') {
      offset = chunkEnd;
      continue;
    }

    const pos = { offset };
    let tick = 0;
    let runningStatus = 0;
    let trackName = `Track ${t + 1}`;
    const notes: RawMidiNote[] = [];
    // Active notes keyed by `${channel}:${midi}`
    const activeNotes = new Map<string, { startTick: number; velocity: number; channel: number }>();

    while (pos.offset < chunkEnd) {
      const delta = readVLQ(bytes, pos, chunkEnd);
      tick += delta;
      if (pos.offset >= chunkEnd) break;

      let status = bytes[pos.offset];
      if (status < 0x80) {
        status = runningStatus;
      } else {
        pos.offset++;
        if (status < 0xf0) {
          runningStatus = status;
        }
      }

      if (status === 0xff) {
        // Meta event
        if (pos.offset >= chunkEnd) break;
        const metaType = bytes[pos.offset++];
        const len = readVLQ(bytes, pos, chunkEnd);
        const dataStart = pos.offset;
        const dataEnd = Math.min(chunkEnd, dataStart + len);

        if (metaType === 0x03 && len > 0) {
          // Track name
          const decoded = new TextDecoder('utf-8', { fatal: false })
            .decode(bytes.subarray(dataStart, dataEnd))
            .trim();
          if (decoded) trackName = decoded;
        } else if (metaType === 0x51 && len === 3 && !tempoFound) {
          // Set tempo (microseconds per quarter note)
          const usPerQuarter =
            (bytes[dataStart] << 16) | (bytes[dataStart + 1] << 8) | bytes[dataStart + 2];
          if (usPerQuarter > 0) {
            tempoBpm = Math.max(30, Math.min(260, Math.round(60_000_000 / usPerQuarter)));
            tempoFound = true;
          }
        } else if (metaType === 0x58 && len >= 2 && !timeSigFound) {
          beatsPerMeasure = Math.max(1, bytes[dataStart]);
          beatType = Math.pow(2, bytes[dataStart + 1]);
          timeSigFound = true;
        } else if (metaType === 0x59 && len >= 1 && !keySigFound) {
          const sf = bytes[dataStart] > 127 ? bytes[dataStart] - 256 : bytes[dataStart];
          keyFifths = Math.max(-6, Math.min(6, sf));
          keySigFound = true;
        }

        pos.offset = dataEnd;
        continue;
      }

      if (status === 0xf0 || status === 0xf7) {
        // SysEx event
        const len = readVLQ(bytes, pos, chunkEnd);
        pos.offset = Math.min(chunkEnd, pos.offset + len);
        continue;
      }

      const eventType = status & 0xf0;
      const channel = status & 0x0f;

      if (eventType === 0x80 || eventType === 0x90) {
        if (pos.offset + 2 > chunkEnd) break;
        const midi = bytes[pos.offset++];
        const velocity = bytes[pos.offset++];
        const key = `${channel}:${midi}`;

        if (eventType === 0x90 && velocity > 0) {
          // Close any overlapping identical note first
          const prev = activeNotes.get(key);
          if (prev && tick > prev.startTick) {
            notes.push({
              midi,
              startTick: prev.startTick,
              endTick: tick,
              velocity: prev.velocity,
              channel: prev.channel,
            });
          }
          activeNotes.set(key, { startTick: tick, velocity, channel });
        } else {
          const prev = activeNotes.get(key);
          if (prev) {
            notes.push({
              midi,
              startTick: prev.startTick,
              endTick: Math.max(prev.startTick + 1, tick),
              velocity: prev.velocity,
              channel: prev.channel,
            });
            activeNotes.delete(key);
          }
        }
      } else if (eventType === 0xa0 || eventType === 0xb0 || eventType === 0xe0) {
        pos.offset = Math.min(chunkEnd, pos.offset + 2);
      } else if (eventType === 0xc0 || eventType === 0xd0) {
        pos.offset = Math.min(chunkEnd, pos.offset + 1);
      } else {
        break;
      }
    }

    // Close any unclosed notes at track end
    for (const [key, prev] of activeNotes.entries()) {
      const midi = parseInt(key.split(':')[1], 10);
      notes.push({
        midi,
        startTick: prev.startTick,
        endTick: Math.max(prev.startTick + Math.round(ticksPerQuarter / 2), tick),
        velocity: prev.velocity,
        channel: prev.channel,
      });
    }

    // Filter out percussion channel 10 (index 9)
    const melodicNotes = notes
      .filter((n) => n.channel !== 9)
      .sort((a, b) => a.startTick - b.startTick || b.midi - a.midi);

    if (melodicNotes.length > 0) {
      tracks.push({ name: trackName, notes: melodicNotes });
    }

    offset = chunkEnd;
  }

  if (tracks.length === 0) {
    throw new Error('MIDI 文件中未找到可演奏的旋律音轨（已自动过滤打击乐通道）。');
  }

  return {
    ticksPerQuarter,
    tempoBpm,
    beatsPerMeasure,
    beatType,
    keyFifths,
    tracks,
  };
}

interface DurationChunk {
  divs: number;
  type: string;
  dotted: boolean;
}

const VALID_CHUNKS: DurationChunk[] = [
  { divs: 16, type: 'whole', dotted: false },
  { divs: 12, type: 'half', dotted: true },
  { divs: 8, type: 'half', dotted: false },
  { divs: 6, type: 'quarter', dotted: true },
  { divs: 4, type: 'quarter', dotted: false },
  { divs: 3, type: 'eighth', dotted: true },
  { divs: 2, type: 'eighth', dotted: false },
  { divs: 1, type: '16th', dotted: false },
];

function splitDurationIntoStandardChunks(totalDivs: number): DurationChunk[] {
  const result: DurationChunk[] = [];
  let rem = totalDivs;
  while (rem > 0) {
    const match = VALID_CHUNKS.find((c) => c.divs <= rem) || VALID_CHUNKS[VALID_CHUNKS.length - 1];
    result.push(match);
    rem -= match.divs;
  }
  return result;
}

function renderPitchXml(midi: number, preferFlats: boolean): string {
  const table = preferFlats ? FLAT_SPELLING : SHARP_SPELLING;
  const pc = ((midi % 12) + 12) % 12;
  const octave = Math.floor(midi / 12) - 1;
  const { step, alter } = table[pc];
  const alterTag = alter !== 0 ? `<alter>${alter}</alter>` : '';
  return `<pitch><step>${step}</step>${alterTag}<octave>${octave}</octave></pitch>`;
}

/**
 * Converts a Standard MIDI File ArrayBuffer into a clean MusicXML 3.1 string
 * compatible with OpenSheetMusicDisplay, Wait Mode, Play-Along, and Transposer.
 */
export function convertMidiBufferToMusicXML(buffer: ArrayBuffer, fileName = 'MIDI 乐谱'): string {
  const parsed = parseMidiBuffer(buffer);
  const divisions = 4; // 16th-note grid (4 divisions per quarter note)
  const ticksPerDiv = parsed.ticksPerQuarter / divisions;
  const measureDivs = Math.max(4, Math.round(parsed.beatsPerMeasure * (4 / parsed.beatType) * divisions));
  const preferFlats = parsed.keyFifths < 0;
  const title = fileName.replace(/\.(mid|midi)$/i, '');

  const partListXml = parsed.tracks
    .map(
      (tr, idx) =>
        `    <score-part id="P${idx + 1}"><part-name>${escapeXml(tr.name)}</part-name></score-part>`
    )
    .join('\n');

  const partsXml = parsed.tracks
    .map((tr, partIdx) => {
      // Quantize to 16th-note slots and keep highest melody pitch per start slot
      const slotMap = new Map<number, { startDiv: number; endDiv: number; midi: number }>();
      for (const n of tr.notes) {
        const startDiv = Math.max(0, Math.round(n.startTick / ticksPerDiv));
        const rawDurDivs = Math.max(1, Math.round((n.endTick - n.startTick) / ticksPerDiv));
        const endDiv = startDiv + rawDurDivs;
        const existing = slotMap.get(startDiv);
        if (!existing || n.midi > existing.midi) {
          slotMap.set(startDiv, { startDiv, endDiv, midi: n.midi });
        }
      }

      const sorted = Array.from(slotMap.values()).sort((a, b) => a.startDiv - b.startDiv);

      // Trim overlaps so monophonic timeline is strictly non-overlapping
      for (let i = 0; i < sorted.length - 1; i++) {
        if (sorted[i].endDiv > sorted[i + 1].startDiv) {
          sorted[i].endDiv = Math.max(sorted[i].startDiv + 1, sorted[i + 1].startDiv);
        }
      }

      const lastEndDiv = sorted.length > 0 ? sorted[sorted.length - 1].endDiv : measureDivs;
      const totalMeasures = Math.max(1, Math.ceil(lastEndDiv / measureDivs));

      // Build flat sequence of note/rest segments split strictly at measure boundaries
      interface MeasureItem {
        midi: number | null; // null = rest
        divs: number;
        tieStart: boolean;
        tieStop: boolean;
      }

      const measures: MeasureItem[][] = Array.from({ length: totalMeasures }, () => []);
      let cursor = 0;

      const pushSpan = (midi: number | null, startDiv: number, endDiv: number) => {
        let cur = startDiv;
        let isFirstPiece = true;
        while (cur < endDiv) {
          const mIdx = Math.floor(cur / measureDivs);
          if (mIdx >= totalMeasures) break;
          const mEnd = (mIdx + 1) * measureDivs;
          const segEnd = Math.min(endDiv, mEnd);
          const segLen = segEnd - cur;
          const hasMoreAfter = segEnd < endDiv;

          const subChunks = splitDurationIntoStandardChunks(segLen);
          subChunks.forEach((chunk, ci) => {
            const chunkIsFirst = isFirstPiece && ci === 0;
            const chunkIsLast = !hasMoreAfter && ci === subChunks.length - 1;
            measures[mIdx].push({
              midi,
              divs: chunk.divs,
              tieStart: midi !== null && !chunkIsLast,
              tieStop: midi !== null && !chunkIsFirst,
            });
          });

          isFirstPiece = false;
          cur = segEnd;
        }
      };

      for (const n of sorted) {
        if (n.startDiv > cursor) {
          pushSpan(null, cursor, n.startDiv);
        }
        pushSpan(n.midi, Math.max(cursor, n.startDiv), n.endDiv);
        cursor = Math.max(cursor, n.endDiv);
      }

      const totalTimelineDivs = totalMeasures * measureDivs;
      if (cursor < totalTimelineDivs) {
        pushSpan(null, cursor, totalTimelineDivs);
      }

      const measuresXml = measures
        .map((items, mIdx) => {
          const attrXml =
            mIdx === 0
              ? `      <attributes>
        <divisions>${divisions}</divisions>
        <key><fifths>${parsed.keyFifths}</fifths></key>
        <time><beats>${parsed.beatsPerMeasure}</beats><beat-type>${parsed.beatType}</beat-type></time>
        <clef><sign>G</sign><line>2</line></clef>
      </attributes>
      <direction placement="above">
        <direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${parsed.tempoBpm}</per-minute></metronome></direction-type>
        <sound tempo="${parsed.tempoBpm}"/>
      </direction>\n`
              : '';

          const notesXml = items
            .map((it) => {
              const chunkMeta =
                VALID_CHUNKS.find((c) => c.divs === it.divs) || VALID_CHUNKS[VALID_CHUNKS.length - 1];
              const dotTag = chunkMeta.dotted ? '<dot/>' : '';
              if (it.midi === null) {
                return `      <note><rest/><duration>${it.divs}</duration><voice>1</voice><type>${chunkMeta.type}</type>${dotTag}</note>`;
              }
              const tieTags = `${it.tieStop ? '<tie type="stop"/>' : ''}${
                it.tieStart ? '<tie type="start"/>' : ''
              }`;
              const tiedNotations =
                it.tieStart || it.tieStop
                  ? `<notations>${it.tieStop ? '<tied type="stop"/>' : ''}${
                      it.tieStart ? '<tied type="start"/>' : ''
                    }</notations>`
                  : '';
              return `      <note>${renderPitchXml(it.midi, preferFlats)}<duration>${
                it.divs
              }</duration>${tieTags}<voice>1</voice><type>${chunkMeta.type}</type>${dotTag}${tiedNotations}</note>`;
            })
            .join('\n');

          const endBar =
            mIdx === measures.length - 1
              ? '\n      <barline location="right"><bar-style>light-heavy</bar-style></barline>'
              : '';

          return `    <measure number="${mIdx + 1}">\n${attrXml}${notesXml}${endBar}\n    </measure>`;
        })
        .join('\n');

      return `  <part id="P${partIdx + 1}">\n${measuresXml}\n  </part>`;
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 3.1 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">
<score-partwise version="3.1">
  <work>
    <work-title>${escapeXml(title)}</work-title>
  </work>
  <part-list>
${partListXml}
  </part-list>
${partsXml}
</score-partwise>`;
}
