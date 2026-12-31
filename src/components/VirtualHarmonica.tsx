import React from 'react';
import { HarmonicaType, TabOption } from '../types/music';
import { getHarmonicaHoleCount } from '../core/harmonica-map';
import './VirtualHarmonica.css';

interface VirtualHarmonicaProps {
  harmonicaType: HarmonicaType;
  activeTab: TabOption | null;
  nextTab: TabOption | null;
  holdProgress?: number; // 0..1 in Wait Mode
  isWaitingReattack?: boolean;
  pitchName?: string;
  onHoleClick?: (hole: number) => void;
}

export const VirtualHarmonica: React.FC<VirtualHarmonicaProps> = ({
  harmonicaType,
  activeTab,
  nextTab,
  holdProgress = 0,
  isWaitingReattack = false,
  pitchName,
  onHoleClick,
}) => {
  const holeCount = getHarmonicaHoleCount(harmonicaType);
  const holes = Array.from({ length: holeCount }, (_, i) => i + 1);
  const slidePressed = Boolean(activeTab?.slide);
  const nextNeedsSlide = Boolean(nextTab?.slide);

  const moveDirection =
    activeTab && nextTab && activeTab.hole !== nextTab.hole
      ? nextTab.hole > activeTab.hole
        ? 'right'
        : 'left'
      : null;

  return (
    <div className="vh-wrapper">
      <div className="vh-header">
        <div className="vh-status-pill">
          {activeTab ? (
            <>
              <span className={`vh-action-badge vh-action-${activeTab.action}`}>
                {activeTab.action === 'blow' ? '吹 Blow' : '吸 Draw'}
              </span>
              {activeTab.slide && <span className="vh-slide-badge">推键 Slide ●</span>}
              <span className="vh-current-label">
                {activeTab.label}
                {pitchName ? ` · ${pitchName}` : ''}
              </span>
              {isWaitingReattack && (
                <span className="vh-reattack-hint">同音连奏 · 请轻吐/换气</span>
              )}
            </>
          ) : (
            <span className="vh-idle-text">等待乐谱音符</span>
          )}
        </div>

        <div className="vh-legend">
          <span className="vh-legend-item">
            <i className="vh-dot vh-dot-blow" /> 吹气
          </span>
          <span className="vh-legend-item">
            <i className="vh-dot vh-dot-draw" /> 吸气
          </span>
          <span className="vh-legend-item">
            <i className="vh-dot vh-dot-slide" /> 推键 (*)
          </span>
          {nextTab && (
            <span className="vh-next-chip">
              下一音: <strong>{nextTab.label}</strong>
              {moveDirection === 'right' && ' →'}
              {moveDirection === 'left' && ' ←'}
            </span>
          )}
        </div>
      </div>

      <div className="vh-body-row">
        <div className={`vh-comb ${harmonicaType === '16-hole' ? 'vh-comb-16' : 'vh-comb-12'}`}>
          <div className="vh-cover-plate vh-cover-top" />

          <div className="vh-holes-grid">
            {holes.map((hole) => {
              const isLowOctave = harmonicaType === '16-hole' && hole <= 4;
              const isActive = activeTab?.hole === hole;
              const isNextSameHole = isActive && nextTab?.hole === hole;
              const isNextOtherHole = !isActive && nextTab?.hole === hole;

              const holeClasses = ['vh-hole'];
              if (isLowOctave) holeClasses.push('vh-hole-low');
              if (isActive && activeTab) {
                holeClasses.push('vh-hole-active', `vh-hole-${activeTab.action}`);
                if (activeTab.slide) holeClasses.push('vh-hole-slide');
              }
              if (isNextOtherHole && nextTab) {
                holeClasses.push('vh-hole-next', `vh-hole-next-${nextTab.action}`);
                if (nextTab.slide) holeClasses.push('vh-hole-next-slide');
              }

              return (
                <button
                  key={hole}
                  type="button"
                  className={holeClasses.join(' ')}
                  onClick={() => onHoleClick?.(hole)}
                  title={`第 ${hole} 孔（点击试听参考音）`}
                >
                  {/* Same-hole next-note top preview dot */}
                  {isNextSameHole && nextTab && (
                    <span
                      className={`vh-same-hole-dot vh-same-hole-${nextTab.action} ${
                        nextTab.slide ? 'vh-same-hole-slide' : ''
                      }`}
                      title={`下一音同孔: ${nextTab.label}`}
                    />
                  )}

                  {/* Direction arrow on active hole pointing toward next hole */}
                  {isActive && moveDirection && (
                    <span className={`vh-dir-arrow vh-dir-${moveDirection}`}>
                      {moveDirection === 'right' ? '→' : '←'}
                    </span>
                  )}

                  {/* Hold progress fill bar in Wait Mode */}
                  {isActive && holdProgress > 0 && (
                    <span
                      className="vh-hold-fill"
                      style={{ transform: `scaleY(${Math.min(1, holdProgress)})` }}
                    />
                  )}

                  <span className="vh-hole-num">{isLowOctave ? `·${hole}` : hole}</span>

                  {isActive && activeTab && (
                    <span className="vh-hole-action-icon">
                      {activeTab.action === 'blow' ? '▲' : '▼'}
                    </span>
                  )}

                  {isNextOtherHole && nextTab && (
                    <span className="vh-hole-next-tag">
                      {nextTab.action === 'blow' ? '吹' : '吸'}
                      {nextTab.slide ? '*' : ''}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="vh-cover-plate vh-cover-bottom" />
        </div>

        {/* Chromatic Slide Button on the right */}
        <div className="vh-slide-assembly" title="半音阶推键 (Slide Button)">
          <div className="vh-slide-stem" />
          <div
            className={`vh-slide-button ${slidePressed ? 'vh-slide-pressed' : ''} ${
              !slidePressed && nextNeedsSlide ? 'vh-slide-preview' : ''
            }`}
          >
            <span className="vh-slide-text">{slidePressed ? '推' : '键'}</span>
          </div>
        </div>
      </div>
    </div>
  );
};
