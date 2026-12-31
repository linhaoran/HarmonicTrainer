import React from 'react';
import { ABLoopRange } from '../types/music';
import './ABLoopBar.css';

interface ABLoopBarProps {
  totalMeasures: number;
  currentMeasure: number;
  loop: ABLoopRange;
  onChange: (next: ABLoopRange) => void;
}

export const ABLoopBar: React.FC<ABLoopBarProps> = ({
  totalMeasures,
  currentMeasure,
  loop,
  onChange,
}) => {
  const maxM = Math.max(1, totalMeasures);

  const handleStartChange = (val: number) => {
    const start = Math.max(1, Math.min(maxM, val));
    const end = Math.max(start, loop.endMeasure);
    onChange({ ...loop, startMeasure: start, endMeasure: end });
  };

  const handleEndChange = (val: number) => {
    const end = Math.max(1, Math.min(maxM, val));
    const start = Math.min(loop.startMeasure, end);
    onChange({ ...loop, startMeasure: start, endMeasure: end });
  };

  return (
    <div className={`ab-bar ${loop.enabled ? 'ab-bar-active' : ''}`}>
      <button
        type="button"
        className={`ab-toggle-btn ${loop.enabled ? 'active' : ''}`}
        onClick={() => onChange({ ...loop, enabled: !loop.enabled })}
      >
        AB 循环 {loop.enabled ? '开' : '关'}
      </button>

      <label className="ab-field">
        <span>A 小节</span>
        <input
          type="number"
          min={1}
          max={maxM}
          value={loop.startMeasure}
          onChange={(e) => handleStartChange(parseInt(e.target.value || '1', 10))}
        />
      </label>

      <span className="ab-sep">→</span>

      <label className="ab-field">
        <span>B 小节</span>
        <input
          type="number"
          min={1}
          max={maxM}
          value={loop.endMeasure}
          onChange={(e) => handleEndChange(parseInt(e.target.value || String(maxM), 10))}
        />
      </label>

      <button
        type="button"
        className="ab-quick-btn"
        title="将当前小节设为 A 点"
        onClick={() => handleStartChange(currentMeasure)}
      >
        设A
      </button>
      <button
        type="button"
        className="ab-quick-btn"
        title="将当前小节设为 B 点"
        onClick={() => handleEndChange(currentMeasure)}
      >
        设B
      </button>
    </div>
  );
};
