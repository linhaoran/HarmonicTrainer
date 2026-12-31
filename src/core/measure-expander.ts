export interface PhysicalMeasureMeta {
  measureEl: Element;
  physicalIndex: number;
  measureNumber: number;
  divisions: number;
  writtenStartBeat: number;
  durationBeats: number;
  beatsPerMeasure: number;
  beatType: number;
  hasForwardRepeat: boolean;
  hasBackwardRepeat: boolean;
  repeatTimes: number;
  endingStartNumbers: number[];
  hasEndingStop: boolean;
}

export interface ExpandedMeasure {
  measureEl: Element;
  physicalIndex: number;
  measureNumber: number;
  divisions: number;
  writtenStartBeat: number;
  durationBeats: number;
  beatsPerMeasure: number;
  beatType: number;
  passIndex: number;
  expandedIndex: number;
}

function parseEndingNumbers(attr: string | null): number[] {
  if (!attr) return [];
  return attr
    .split(/[,\s]+/)
    .map((s) => parseInt(s.trim(), 10))
    .filter((n) => !Number.isNaN(n) && n > 0);
}

/**
 * Pre-scans all physical measures to lock writtenStartBeat, durationBeats, and divisions
 * before expanding forward/backward repeats and voltas (<ending>).
 */
export function prescanPhysicalMeasures(partEl: Element): PhysicalMeasureMeta[] {
  const measureEls = Array.from(partEl.children).filter(
    (el) => el.tagName.toLowerCase() === 'measure'
  );

  const metas: PhysicalMeasureMeta[] = [];
  let currentDivisions = 1;
  let currentBeats = 4;
  let currentBeatType = 4;
  let writtenCursorBeats = 0;

  for (let i = 0; i < measureEls.length; i++) {
    const mEl = measureEls[i];
    const numAttr = parseInt(mEl.getAttribute('number') || '', 10);
    const measureNumber = Number.isNaN(numAttr) ? i + 1 : numAttr;

    // Update divisions & time signature if present
    const attrEls = Array.from(mEl.children).filter(
      (c) => c.tagName.toLowerCase() === 'attributes'
    );
    for (const attr of attrEls) {
      const divEl = attr.querySelector('divisions');
      if (divEl && divEl.textContent) {
        const parsed = parseInt(divEl.textContent.trim(), 10);
        if (!Number.isNaN(parsed) && parsed > 0) {
          currentDivisions = parsed;
        }
      }
      const beatsEl = attr.querySelector('time > beats');
      const beatTypeEl = attr.querySelector('time > beat-type');
      if (beatsEl?.textContent) {
        const b = parseInt(beatsEl.textContent.trim(), 10);
        if (!Number.isNaN(b) && b > 0) currentBeats = b;
      }
      if (beatTypeEl?.textContent) {
        const bt = parseInt(beatTypeEl.textContent.trim(), 10);
        if (!Number.isNaN(bt) && bt > 0) currentBeatType = bt;
      }
    }

    // Measure actual duration in divisions by scanning voice cursor
    let cursorDiv = 0;
    let maxDiv = 0;
    for (const child of Array.from(mEl.children)) {
      const tag = child.tagName.toLowerCase();
      if (tag === 'note') {
        if (child.querySelector('grace')) continue;
        const isChord = Boolean(child.querySelector('chord'));
        const durEl = child.querySelector('duration');
        const dur = durEl?.textContent ? parseInt(durEl.textContent.trim(), 10) : 0;
        if (!isChord && dur > 0) {
          cursorDiv += dur;
          if (cursorDiv > maxDiv) maxDiv = cursorDiv;
        }
      } else if (tag === 'forward') {
        const durEl = child.querySelector('duration');
        const dur = durEl?.textContent ? parseInt(durEl.textContent.trim(), 10) : 0;
        if (dur > 0) {
          cursorDiv += dur;
          if (cursorDiv > maxDiv) maxDiv = cursorDiv;
        }
      } else if (tag === 'backup') {
        const durEl = child.querySelector('duration');
        const dur = durEl?.textContent ? parseInt(durEl.textContent.trim(), 10) : 0;
        if (dur > 0) {
          cursorDiv = Math.max(0, cursorDiv - dur);
        }
      }
    }

    const expectedBeats = currentBeats * (4 / currentBeatType);
    const durationBeats = maxDiv > 0 ? maxDiv / currentDivisions : expectedBeats;

    // Detect barline repeat & ending markers
    let hasForwardRepeat = false;
    let hasBackwardRepeat = false;
    let repeatTimes = 2;
    let endingStartNumbers: number[] = [];
    let hasEndingStop = false;

    const barlines = Array.from(mEl.children).filter(
      (c) => c.tagName.toLowerCase() === 'barline'
    );
    for (const bl of barlines) {
      const repeatEl = bl.querySelector('repeat');
      if (repeatEl) {
        const dir = repeatEl.getAttribute('direction');
        if (dir === 'forward') {
          hasForwardRepeat = true;
        } else if (dir === 'backward') {
          hasBackwardRepeat = true;
          const timesAttr = parseInt(repeatEl.getAttribute('times') || '', 10);
          if (!Number.isNaN(timesAttr) && timesAttr >= 2) {
            repeatTimes = timesAttr;
          }
        }
      }
      const endingEl = bl.querySelector('ending');
      if (endingEl) {
        const typeAttr = endingEl.getAttribute('type');
        if (typeAttr === 'start') {
          endingStartNumbers = parseEndingNumbers(endingEl.getAttribute('number'));
        } else if (typeAttr === 'stop' || typeAttr === 'discontinue') {
          hasEndingStop = true;
        }
      }
    }

    metas.push({
      measureEl: mEl,
      physicalIndex: i,
      measureNumber,
      divisions: currentDivisions,
      writtenStartBeat: writtenCursorBeats,
      durationBeats,
      beatsPerMeasure: currentBeats,
      beatType: currentBeatType,
      hasForwardRepeat,
      hasBackwardRepeat,
      repeatTimes,
      endingStartNumbers,
      hasEndingStop,
    });

    writtenCursorBeats += durationBeats;
  }

  return metas;
}

/**
 * Expands MusicXML repeats and volta endings into a flat playback measure timeline
 * while preserving each measure's original writtenStartBeat and divisions.
 */
export function expandMeasuresWithWrittenBeats(partEl: Element): ExpandedMeasure[] {
  const metas = prescanPhysicalMeasures(partEl);
  if (metas.length === 0) return [];

  const maxExpanded = Math.max(12, metas.length * 6);
  const expanded: ExpandedMeasure[] = [];

  let idx = 0;
  let repeatStartIdx = 0;
  let currentPass = 1;
  const backwardCounts = new Map<number, number>();
  let activeEndingNumbers: number[] | null = null;

  while (idx < metas.length && expanded.length < maxExpanded) {
    const meta = metas[idx];

    if (meta.hasForwardRepeat && idx !== repeatStartIdx) {
      repeatStartIdx = idx;
      currentPass = 1;
    }

    // Track entering a volta bracket
    if (meta.endingStartNumbers.length > 0) {
      activeEndingNumbers = meta.endingStartNumbers;
    }

    // Skip measures inside an ending that does not match the current pass
    if (activeEndingNumbers && !activeEndingNumbers.includes(currentPass)) {
      if (meta.hasEndingStop) {
        activeEndingNumbers = null;
      }
      idx++;
      continue;
    }

    expanded.push({
      measureEl: meta.measureEl,
      physicalIndex: meta.physicalIndex,
      measureNumber: meta.measureNumber,
      divisions: meta.divisions,
      writtenStartBeat: meta.writtenStartBeat,
      durationBeats: meta.durationBeats,
      beatsPerMeasure: meta.beatsPerMeasure,
      beatType: meta.beatType,
      passIndex: currentPass,
      expandedIndex: expanded.length,
    });

    // Clear ending scope after leaving stop/discontinue barline
    if (meta.hasEndingStop) {
      activeEndingNumbers = null;
    }

    if (meta.hasBackwardRepeat) {
      const doneCount = (backwardCounts.get(idx) || 0) + 1;
      if (doneCount < meta.repeatTimes) {
        backwardCounts.set(idx, doneCount);
        currentPass = doneCount + 1;
        idx = repeatStartIdx;
        activeEndingNumbers = null;
        continue;
      } else {
        // Finished this repeat block
        currentPass = 1;
        repeatStartIdx = idx + 1;
      }
    }

    idx++;
  }

  return expanded;
}
