import React, { useEffect, useRef } from 'react';
import { ParsedNote, TabOption } from '../types/music';
import './TabOverridePopover.css';

interface TabOverridePopoverProps {
  note: ParsedNote | null;
  anchorPos: { x: number; y: number } | null;
  hasOverride: boolean;
  onSelect: (note: ParsedNote, option: TabOption) => void;
  onRestoreAuto: (note: ParsedNote) => void;
  onJumpToNote: (note: ParsedNote) => void;
  onClose: () => void;
}

export const TabOverridePopover: React.FC<TabOverridePopoverProps> = ({
  note,
  anchorPos,
  hasOverride,
  onSelect,
  onRestoreAuto,
  onJumpToNote,
  onClose,
}) => {
  const popRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!note) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };

    const handleMouseDown = (e: MouseEvent) => {
      if (popRef.current && !popRef.current.contains(e.target as Node)) {
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('mousedown', handleMouseDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('mousedown', handleMouseDown);
    };
  }, [note, onClose]);

  if (!note || !anchorPos) return null;

  const left = Math.min(Math.max(12, anchorPos.x - 125), window.innerWidth - 270);
  const top = Math.min(Math.max(12, anchorPos.y + 14), window.innerHeight - 260);

  return (
    <div
      ref={popRef}
      className="tab-pop-card"
      style={{ left: `${left}px`, top: `${top}px` }}
      role="dialog"
      aria-label="同音异位指法选择"
    >
      <div className="tab-pop-header">
        <div>
          <strong>{note.pitchName}</strong>
          <span className="tab-pop-meta">第 {note.measureNumber} 小节</span>
        </div>
        <button type="button" className="tab-pop-close" onClick={onClose} aria-label="关闭">
          ✕
        </button>
      </div>

      {note.options.length > 0 ? (
        <div className="tab-pop-list">
          {note.options.map((opt) => {
            const isSelected = note.activeTab?.key === opt.key;
            const isAuto = note.autoTab?.key === opt.key;
            return (
              <button
                key={opt.key}
                type="button"
                className={`tab-pop-option ${isSelected ? 'selected' : ''}`}
                onClick={() => onSelect(note, opt)}
              >
                <span className={`tab-pop-tag tag-${opt.action}`}>
                  {opt.action === 'blow' ? '吹' : '吸'}
                </span>
                <span className="tab-pop-label">
                  {opt.label}
                  {opt.slide && <em className="tab-pop-slide">推键</em>}
                </span>
                <span className="tab-pop-badges">
                  {isAuto && <span className="tab-pop-auto-badge">推荐</span>}
                  {isSelected && <span className="tab-pop-check">✓</span>}
                </span>
              </button>
            );
          })}
        </div>
      ) : (
        <div className="tab-pop-empty">该音超出当前口琴音域，建议上方一键移调。</div>
      )}

      <div className="tab-pop-footer">
        <button
          type="button"
          className="tab-pop-btn"
          onClick={() => {
            onJumpToNote(note);
            onClose();
          }}
        >
          从此音开始练
        </button>
        {hasOverride && (
          <button
            type="button"
            className="tab-pop-btn tab-pop-btn-restore"
            onClick={() => onRestoreAuto(note)}
          >
            恢复算法推荐
          </button>
        )}
      </div>
    </div>
  );
};
