import { prescanPhysicalMeasures } from './measure-expander';

export interface ScoreWindowSlice {
  /** Sliced MusicXML containing only the active measure window (or full XML when windowSize <= 0) */
  xml: string;
  /** Physical writtenStartBeat of the first measure in this window (0 when full score) */
  windowStartBeat: number;
  /** First physical measure number shown (1-indexed) */
  startMeasureNumber: number;
  /** Last physical measure number shown (1-indexed) */
  endMeasureNumber: number;
  /** Total physical measures in the score */
  totalPhysicalMeasures: number;
  /** Zero-based page index */
  pageIndex: number;
  /** Total number of pages */
  totalPages: number;
}

/**
 * Slices a MusicXML document to contain ONLY a rolling window of `windowSize` measures
 * around `activeMeasureNumber`, carrying forward the active <divisions>, <key>, <time>, and <clef>
 * into the first measure of the window so OSMD renders a crisp, single-row sight-reading strip.
 *
 * When `windowSize <= 0`, returns the full score untouched.
 */
export function sliceMusicXMLWindow(
  xmlString: string,
  partId: string | undefined,
  activeMeasureNumber: number,
  windowSize: number
): ScoreWindowSlice {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlString, 'application/xml');
  if (doc.querySelector('parsererror')) {
    return {
      xml: xmlString,
      windowStartBeat: 0,
      startMeasureNumber: 1,
      endMeasureNumber: 1,
      totalPhysicalMeasures: 1,
      pageIndex: 0,
      totalPages: 1,
    };
  }

  const partEls = Array.from(doc.querySelectorAll('score-partwise > part'));
  const targetPart =
    (partId ? partEls.find((p) => p.getAttribute('id') === partId) : undefined) || partEls[0];

  if (!targetPart) {
    return {
      xml: xmlString,
      windowStartBeat: 0,
      startMeasureNumber: 1,
      endMeasureNumber: 1,
      totalPhysicalMeasures: 1,
      pageIndex: 0,
      totalPages: 1,
    };
  }

  const metas = prescanPhysicalMeasures(targetPart);
  const totalPhysicalMeasures = metas.length;
  if (totalPhysicalMeasures === 0 || windowSize <= 0 || windowSize >= totalPhysicalMeasures) {
    return {
      xml: xmlString,
      windowStartBeat: 0,
      startMeasureNumber: metas[0]?.measureNumber ?? 1,
      endMeasureNumber: metas[totalPhysicalMeasures - 1]?.measureNumber ?? 1,
      totalPhysicalMeasures: Math.max(1, totalPhysicalMeasures),
      pageIndex: 0,
      totalPages: 1,
    };
  }

  // Locate active physical measure index
  let activePhysicalIdx = metas.findIndex((m) => m.measureNumber === activeMeasureNumber);
  if (activePhysicalIdx < 0) activePhysicalIdx = 0;

  const pageIndex = Math.floor(activePhysicalIdx / windowSize);
  const totalPages = Math.ceil(totalPhysicalMeasures / windowSize);
  const startIdx = pageIndex * windowSize;
  const endIdx = Math.min(totalPhysicalMeasures - 1, startIdx + windowSize - 1);

  // Collect inherited <attributes> (divisions, key, time, clef) up to startIdx
  let inheritedDivisions: Element | null = null;
  let inheritedKey: Element | null = null;
  let inheritedTime: Element | null = null;
  let inheritedClef: Element | null = null;

  for (let i = 0; i <= startIdx; i++) {
    const mEl = metas[i].measureEl;
    const attrs = Array.from(mEl.children).filter((c) => c.tagName.toLowerCase() === 'attributes');
    for (const attr of attrs) {
      const div = attr.querySelector('divisions');
      const key = attr.querySelector('key');
      const time = attr.querySelector('time');
      const clef = attr.querySelector('clef');
      if (div) inheritedDivisions = div;
      if (key) inheritedKey = key;
      if (time) inheritedTime = time;
      if (clef) inheritedClef = clef;
    }
  }

  // Ensure the first measure in the slice has complete attributes (divisions, key, time, clef)
  const firstMeasureEl = metas[startIdx].measureEl;
  let firstAttrEl = Array.from(firstMeasureEl.children).find(
    (c) => c.tagName.toLowerCase() === 'attributes'
  );
  if (!firstAttrEl) {
    firstAttrEl = doc.createElement('attributes');
    firstMeasureEl.insertBefore(firstAttrEl, firstMeasureEl.firstChild);
  }

  if (!firstAttrEl.querySelector('divisions') && inheritedDivisions) {
    firstAttrEl.appendChild(inheritedDivisions.cloneNode(true));
  }
  if (!firstAttrEl.querySelector('key') && inheritedKey) {
    firstAttrEl.appendChild(inheritedKey.cloneNode(true));
  }
  if (!firstAttrEl.querySelector('time') && inheritedTime) {
    firstAttrEl.appendChild(inheritedTime.cloneNode(true));
  }
  if (!firstAttrEl.querySelector('clef') && inheritedClef) {
    firstAttrEl.appendChild(inheritedClef.cloneNode(true));
  }

  // Keep only measures in [startIdx..endIdx] across all parts (so multi-part XML stays valid)
  for (const pEl of partEls) {
    const mEls = Array.from(pEl.children).filter((c) => c.tagName.toLowerCase() === 'measure');
    mEls.forEach((mEl, idx) => {
      if (idx < startIdx || idx > endIdx) {
        pEl.removeChild(mEl);
      }
    });
  }

  return {
    xml: new XMLSerializer().serializeToString(doc),
    windowStartBeat: metas[startIdx].writtenStartBeat,
    startMeasureNumber: metas[startIdx].measureNumber,
    endMeasureNumber: metas[endIdx].measureNumber,
    totalPhysicalMeasures,
    pageIndex,
    totalPages,
  };
}
