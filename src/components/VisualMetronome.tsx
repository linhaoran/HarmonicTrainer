import React, { useEffect, useState } from 'react';
import './VisualMetronome.css';

interface VisualMetronomeProps {
  active: boolean;
  phase: 'idle' | 'count-in' | 'playing' | 'finished';
  beatsPerMeasure: number;
  currentBeatInMeasure: number; // 1..beatsPerMeasure
  isDownbeat: boolean;
  beatPulseToken: number;
  countInRemaining: number;
}

/**
 * Pure Visual Metronome (纯视觉节拍器 — 避免外放节拍声串音自激)
 * - Amber pulse on beat 1 (downbeat), Blue pulse on offbeats
 * - 120ms subtle screen-edge breathing glow
 * - Large centered countdown number during count-in phase
 */
export const VisualMetronome: React.FC<VisualMetronomeProps> = ({
  active,
  phase,
  beatsPerMeasure,
  currentBeatInMeasure,
  isDownbeat,
  beatPulseToken,
  countInRemaining,
}) => {
  const [edgeGlow, setEdgeGlow] = useState<'none' | 'amber' | 'blue'>('none');

  useEffect(() => {
    if (!active || beatPulseToken <= 0) {
      setEdgeGlow('none');
      return;
    }
    setEdgeGlow(isDownbeat ? 'amber' : 'blue');
    const timer = window.setTimeout(() => {
      setEdgeGlow('none');
    }, 120);
    return () => window.clearTimeout(timer);
  }, [active, beatPulseToken, isDownbeat]);

  if (!active) return null;

  const dots = Array.from({ length: Math.max(1, beatsPerMeasure) }, (_, i) => i + 1);

  return (
    <>
      {/* 120ms Screen-edge breathing glow */}
      <div
        className={`vm-edge-glow ${
          edgeGlow === 'amber'
            ? 'vm-edge-amber'
            : edgeGlow === 'blue'
            ? 'vm-edge-blue'
            : ''
        }`}
        aria-hidden="true"
      />

      {/* Top beat dots indicator */}
      <div className="vm-bar" aria-label="纯视觉节拍器">
        <span className="vm-label">视觉节拍</span>
        <div className="vm-dots">
          {dots.map((b) => {
            const isCurr = b === currentBeatInMeasure;
            const dotClass = [
              'vm-dot',
              b === 1 ? 'vm-dot-strong' : 'vm-dot-weak',
              isCurr ? 'vm-dot-active' : '',
            ].join(' ');
            return <span key={b} className={dotClass} />;
          })}
        </div>
        <span className="vm-beat-text">
          {phase === 'count-in' ? `预备拍 ${countInRemaining}` : `第 ${currentBeatInMeasure} 拍`}
        </span>
      </div>

      {/* Large Count-In Countdown Overlay */}
      {phase === 'count-in' && countInRemaining > 0 && (
        <div className="vm-countin-overlay" aria-live="polite">
          <div className="vm-countin-box">
            <div className="vm-countin-caption">预备拍 · 准备吹奏</div>
            <div className="vm-countin-num">{countInRemaining}</div>
          </div>
        </div>
      )}
    </>
  );
};
