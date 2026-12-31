import { ParsedNote, TabNotationStyle } from '../types/music';
import { prescanPhysicalMeasures } from './measure-expander';

export interface LyricInjectOptions {
  partId?: string;
  mode?: 'replace' | 'append';
  style?: TabNotationStyle;
}

/**
 * Injects computed harmonica hole/breath/slide annotations into MusicXML as <lyric> tags
 * so OpenSheetMusicDisplay automatically aligns them beneath each note without overlaps.
 *
 * - Matches notes by exact `writtenBeat` (rather than brittle sequential cursor counting),
 *   preventing misalignment on pickup measures (number="0"), chords, rests, or repeats.
 * - Attaches lyric only to the first non-chord primary-voice attack at each writtenBeat.
 * - Uses first-pass fingering for repeated physical measures.
 * - Supports replacing existing lyrics or appending as lyric number="2".
 */
export function injectTabsIntoMusicXML(
  xmlString: string,
  notes: ParsedNote[],
  options: LyricInjectOptions = {}
): string {
  const { partId, mode = 'replace', style = 'paren' } = options;

  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlString, 'application/xml');
  if (doc.querySelector('parsererror')) {
    return xmlString;
  }

  const partEls = Array.from(doc.querySelectorAll('score-partwise > part'));
  const targetPart =
    (partId ? partEls.find((p) => p.getAttribute('id') === partId) : undefined) || partEls[0];
  if (!targetPart) return xmlString;

  // Build map: writtenBeat (4-decimal key) -> first-pass tab label
  const tabByWrittenBeat = new Map<string, string>();
  for (const n of notes) {
    const key = n.writtenBeat.toFixed(4);
    if (tabByWrittenBeat.has(key)) continue; // Preserve first-pass fingering on repeats
    const label = n.activeTab
      ? style === 'minus'
        ? n.activeTab.minusLabel
        : n.activeTab.label
      : '×';
    tabByWrittenBeat.set(key, label);
  }

  const physicalMetas = prescanPhysicalMeasures(targetPart);

  for (const meta of physicalMetas) {
    const { measureEl, divisions, writtenStartBeat } = meta;

    const noteChildren = Array.from(measureEl.children).filter(
      (c) => c.tagName.toLowerCase() === 'note' && !c.querySelector('grace')
    );
    const hasVoice1 = noteChildren.some(
      (n) => (n.querySelector('voice')?.textContent?.trim() || '1') === '1'
    );
    const primaryVoice = hasVoice1
      ? '1'
      : noteChildren[0]?.querySelector('voice')?.textContent?.trim() || '1';

    let cursorDiv = 0;
    let lastNonChordStartDiv = 0;
    const injectedBeats = new Set<string>();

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
      if (isChord) continue; // Attach lyric only to first main note of chord

      const beatKey = (writtenStartBeat + noteStartDiv / divisions).toFixed(4);
      if (injectedBeats.has(beatKey)) continue;

      const tabText = tabByWrittenBeat.get(beatKey);
      if (!tabText) continue;

      injectedBeats.add(beatKey);

      if (mode === 'replace') {
        const oldLyrics = Array.from(child.children).filter(
          (c) => c.tagName.toLowerCase() === 'lyric'
        );
        for (const ol of oldLyrics) {
          child.removeChild(ol);
        }
      }

      const lyricEl = doc.createElement('lyric');
      lyricEl.setAttribute('number', mode === 'append' ? '2' : '1');
      lyricEl.setAttribute('placement', 'below');

      const syllabicEl = doc.createElement('syllabic');
      syllabicEl.textContent = 'single';

      const textEl = doc.createElement('text');
      textEl.textContent = tabText;

      lyricEl.appendChild(syllabicEl);
      lyricEl.appendChild(textEl);
      child.appendChild(lyricEl);
    }
  }

  return new XMLSerializer().serializeToString(doc);
}
