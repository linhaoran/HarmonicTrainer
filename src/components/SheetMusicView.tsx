import React, { useEffect, useRef, useState } from 'react';
import { OpenSheetMusicDisplay, PointF2D } from 'opensheetmusicdisplay';
import { ParsedNote } from '../types/music';
import './SheetMusicView.css';

interface SheetMusicViewProps {
  musicXml: string;
  notes: ParsedNote[];
  activeNoteIndex: number;
  /** Physical writtenStartBeat of the first measure in `musicXml` when using rolling window mode */
  windowStartBeat?: number;
  /** Compact performance mode: hides title/composer & renders crisp horizontal sight-reading strip */
  compactMode?: boolean;
  /** Single horizontal staffline layout with continuous horizontal scrolling */
  singleLine?: boolean;
  /** Keep active cursor anchored at left 1/3 of viewport (except start/end clamping) */
  keepCursorAtLeftThird?: boolean;
  zoom?: number;
  onNoteClick?: (note: ParsedNote, anchorPos: { x: number; y: number }) => void;
}

/**
 * OpenSheetMusicDisplay (OSMD) Sheet Music Renderer
 * - React 18 StrictMode safe (render token guard)
 * - Supports rolling measure window via `windowStartBeat` offset
 * - Syncs cursor by relative writtenBeat with automatic reset() on repeat jump-back
 * - Restores outer container scrollTop on re-render
 * - Supports GetNearestNote() click picking mapped back to full-score writtenBeat
 */
export const SheetMusicView: React.FC<SheetMusicViewProps> = ({
  musicXml,
  notes,
  activeNoteIndex,
  windowStartBeat = 0,
  compactMode = false,
  singleLine = false,
  keepCursorAtLeftThird = false,
  zoom = 1.0,
  onNoteClick,
}) => {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const osmdHostRef = useRef<HTMLDivElement | null>(null);
  const osmdRef = useRef<OpenSheetMusicDisplay | null>(null);
  const renderTokenRef = useRef<number>(0);
  const prevRelBeatRef = useRef<number>(-1);
  const isReadyRef = useRef<boolean>(false);

  const [loading, setLoading] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const syncCursorToBeat = (absWrittenBeat: number, forceReset = false) => {
    const osmd = osmdRef.current;
    if (!osmd || !isReadyRef.current || !osmd.cursor) return;

    const targetRelBeat = Math.max(0, absWrittenBeat - windowStartBeat);

    try {
      const cursor = osmd.cursor;
      cursor.show();

      const needReset =
        forceReset ||
        prevRelBeatRef.current < 0 ||
        targetRelBeat < prevRelBeatRef.current - 0.005;

      if (needReset) {
        cursor.reset();
      }

      let guard = 0;
      const MAX_STEPS = 4000;
      while (!cursor.iterator.EndReached && guard < MAX_STEPS) {
        const currentBeat = cursor.iterator.currentTimeStamp.RealValue * 4;
        if (currentBeat >= targetRelBeat - 0.015) {
          break;
        }
        cursor.next();
        guard++;
      }

      prevRelBeatRef.current = targetRelBeat;

      // Keep cursor at left 1/3 in single-line horizontal mode (clamped at start & end),
      // or gently keep visible vertically in multi-line mode
      const container = scrollContainerRef.current;
      const cursorEl = cursor.cursorElement;
      if (container && cursorEl) {
        const cRect = container.getBoundingClientRect();
        const eRect = cursorEl.getBoundingClientRect();
        if (singleLine && keepCursorAtLeftThird) {
          const cursorContentX =
            container.scrollLeft + (eRect.left - cRect.left) + eRect.width / 2;
          const maxScroll = Math.max(0, container.scrollWidth - container.clientWidth);
          const targetScrollLeft = Math.max(
            0,
            Math.min(maxScroll, cursorContentX - container.clientWidth / 3)
          );
          if (forceReset) {
            container.scrollLeft = targetScrollLeft;
          } else {
            container.scrollTo({ left: targetScrollLeft, behavior: 'smooth' });
          }
        } else if (eRect.top < cRect.top + 24 || eRect.bottom > cRect.bottom - 24) {
          const offset = eRect.top - cRect.top - cRect.height * 0.35;
          container.scrollTop += offset;
        }
      }
    } catch {
      // Ignore transient cursor errors during reload
    }
  };

  // Load & render MusicXML with scrollTop preservation and StrictMode cancellation guard
  useEffect(() => {
    if (!musicXml || !osmdHostRef.current) return;

    const token = ++renderTokenRef.current;
    const savedScrollTop = scrollContainerRef.current?.scrollTop ?? 0;

    setLoading(true);
    setErrorMsg(null);
    isReadyRef.current = false;

    const host = osmdHostRef.current;
    host.innerHTML = '';

    const osmd = new OpenSheetMusicDisplay(host, {
      autoResize: true,
      backend: 'svg',
      drawTitle: !compactMode,
      drawSubtitle: false,
      drawComposer: !compactMode,
      drawCredits: false,
      drawPartNames: false,
      drawLyrics: true,
      followCursor: false,
      renderSingleHorizontalStaffline: singleLine,
      cursorsOptions: [
        {
          type: 0,
          color: '#38bdf8',
          alpha: 0.42,
          follow: false,
        },
      ],
    });
    osmdRef.current = osmd;

    osmd
      .load(musicXml)
      .then(() => {
        if (token !== renderTokenRef.current) return;
        osmd.zoom = zoom;
        osmd.render();
        isReadyRef.current = true;
        prevRelBeatRef.current = -1;

        if (scrollContainerRef.current && !singleLine) {
          scrollContainerRef.current.scrollTop = savedScrollTop;
        }

        const activeNote = notes[activeNoteIndex];
        if (activeNote) {
          syncCursorToBeat(activeNote.writtenBeat, true);
        }
        setLoading(false);
      })
      .catch((err) => {
        if (token !== renderTokenRef.current) return;
        setErrorMsg(err instanceof Error ? err.message : '五线谱渲染失败');
        setLoading(false);
      });

    return () => {
      renderTokenRef.current++;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [musicXml, zoom, compactMode, singleLine]);

  // Sync OSMD cursor whenever activeNoteIndex or windowStartBeat changes
  useEffect(() => {
    const activeNote = notes[activeNoteIndex];
    if (!activeNote) return;
    syncCursorToBeat(activeNote.writtenBeat);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeNoteIndex, notes, windowStartBeat]);

  // Click note picking via OSMD GraphicSheet.GetNearestNote()
  const handleContainerClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!onNoteClick || !osmdRef.current || !isReadyRef.current || !osmdHostRef.current) return;
    const osmd = osmdRef.current;
    const graphicSheet = osmd.GraphicSheet;
    if (!graphicSheet) return;

    const svgEl = osmdHostRef.current.querySelector('svg');
    if (!svgEl) return;

    const svgRect = svgEl.getBoundingClientRect();
    const clickX = e.clientX - svgRect.left;
    const clickY = e.clientY - svgRect.top;

    const unitPx = 10 * (osmd.zoom || 1);
    const osmdPoint = new PointF2D(clickX / unitPx, clickY / unitPx);

    try {
      const nearest = graphicSheet.GetNearestNote(osmdPoint, new PointF2D(6, 6));
      if (!nearest || !nearest.sourceNote) return;

      const absTs = nearest.sourceNote.getAbsoluteTimestamp?.();
      const clickedRelBeat = absTs ? absTs.RealValue * 4 : null;
      if (clickedRelBeat === null) return;

      const clickedWrittenBeat = clickedRelBeat + windowStartBeat;

      let bestNote: ParsedNote | null = null;
      let bestDiff = Infinity;
      for (const n of notes) {
        const diff = Math.abs(n.writtenBeat - clickedWrittenBeat);
        if (diff < bestDiff) {
          bestDiff = diff;
          bestNote = n;
        }
      }

      if (bestNote && bestDiff <= 0.6) {
        onNoteClick(bestNote, { x: e.clientX, y: e.clientY });
      }
    } catch {
      // Ignore clicks far from any note
    }
  };

  return (
    <div className={`sheet-shell ${compactMode ? 'sheet-shell-compact' : ''}`}>
      {!compactMode && (
        <div className="sheet-hint-bar">
          <span>点击谱面任意音符可切换同音异位指法或跳转起点</span>
          {notes[activeNoteIndex] && (
            <span className="sheet-progress-tag">
              第 {notes[activeNoteIndex].measureNumber} 小节 · 音符 {activeNoteIndex + 1} /{' '}
              {notes.length}
            </span>
          )}
        </div>
      )}

      <div
        ref={scrollContainerRef}
        className={`sheet-scroll-area ${compactMode ? 'sheet-scroll-compact' : ''} ${
          singleLine ? 'sheet-scroll-single' : ''
        }`}
        onClick={handleContainerClick}
      >
        {loading && <div className="sheet-overlay-msg">正在排版乐谱...</div>}
        {errorMsg && <div className="sheet-overlay-msg sheet-error">{errorMsg}</div>}
        <div
          ref={osmdHostRef}
          className={`sheet-osmd-host ${singleLine ? 'sheet-osmd-host-single' : ''}`}
        />
      </div>
    </div>
  );
};
