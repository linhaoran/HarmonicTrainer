import React, { useEffect, useRef, useState } from 'react';
import { PitchFrame, ReferencePitch } from '../types/music';
import { freqToMidi, midiToPitchName } from '../core/harmonica-map';
import './HarmonicaTuner.css';

interface HarmonicaTunerProps {
  latestFrame: PitchFrame | null;
  rmsGate: number;
  clarityThreshold: number;
  refA4: ReferencePitch;
  onRefA4Change: (ref: ReferencePitch) => void;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
}

interface TunerDisplay {
  pitchName: string;
  frequency: number;
  cents: number;
  clarity: number;
  rms: number;
  isHolding: boolean;
  isActive: boolean;
}

const REFERENCE_OPTIONS: ReferencePitch[] = [440, 442, 443];
const HOLD_TIMEOUT_MS = 800;
const EMA_ALPHA = 0.28;

/**
 * Real-time Chromatic Harmonica Tuner (实时调音表)
 * - Supports 440 / 442 / 443 Hz tuning standard (Suzuki / Hohner factory tunings)
 * - EMA needle smoothing with instant reset on pitch jump
 * - Holds last reading for 800ms after stopping before fading out
 * - Clarity purity meter + RMS level vs gate
 */
export const HarmonicaTuner: React.FC<HarmonicaTunerProps> = ({
  latestFrame,
  rmsGate,
  clarityThreshold,
  refA4,
  onRefA4Change,
  collapsed = false,
  onToggleCollapse,
}) => {
  const emaCentsRef = useRef<number | null>(null);
  const lastMidiRef = useRef<number | null>(null);
  const lastValidTimeRef = useRef<number>(0);

  const [display, setDisplay] = useState<TunerDisplay>({
    pitchName: '--',
    frequency: 0,
    cents: 0,
    clarity: 0,
    rms: 0,
    isHolding: false,
    isActive: false,
  });

  useEffect(() => {
    if (!latestFrame) return;
    const now = performance.now();
    const { frequency, clarity, rms } = latestFrame;

    const valid = rms >= rmsGate && clarity >= clarityThreshold && frequency > 0;
    if (valid) {
      const exactMidi = freqToMidi(frequency, refA4);
      const nearestMidi = Math.round(exactMidi);
      const rawCents = (exactMidi - nearestMidi) * 100;

      // Reset EMA immediately on pitch jump
      if (lastMidiRef.current !== nearestMidi || emaCentsRef.current === null) {
        emaCentsRef.current = rawCents;
        lastMidiRef.current = nearestMidi;
      } else {
        emaCentsRef.current = EMA_ALPHA * rawCents + (1 - EMA_ALPHA) * emaCentsRef.current;
      }

      lastValidTimeRef.current = now;
      setDisplay({
        pitchName: midiToPitchName(nearestMidi),
        frequency,
        cents: Math.max(-50, Math.min(50, emaCentsRef.current)),
        clarity,
        rms,
        isHolding: false,
        isActive: true,
      });
    } else {
      const elapsed = now - lastValidTimeRef.current;
      if (elapsed <= HOLD_TIMEOUT_MS && lastMidiRef.current !== null) {
        setDisplay((prev) => ({
          ...prev,
          rms,
          clarity,
          isHolding: true,
          isActive: false,
        }));
      } else {
        emaCentsRef.current = null;
        lastMidiRef.current = null;
        setDisplay((prev) => ({
          ...prev,
          pitchName: '--',
          frequency: 0,
          cents: 0,
          clarity,
          rms,
          isHolding: false,
          isActive: false,
        }));
      }
    }
  }, [latestFrame, rmsGate, clarityThreshold, refA4]);

  const absCents = Math.abs(display.cents);
  const tuneState = !display.isActive && !display.isHolding
    ? 'idle'
    : absCents <= 10
    ? 'in-tune'
    : absCents <= 25
    ? 'close'
    : 'off';

  const needlePercent = 50 + (display.cents / 50) * 46; // 4%..96%
  const clarityPct = Math.round(Math.max(0, Math.min(1, display.clarity)) * 100);
  const rmsPct = Math.min(100, Math.round((display.rms / 0.12) * 100));
  const gatePct = Math.min(100, Math.round((rmsGate / 0.12) * 100));

  return (
    <div className={`tuner-card ${collapsed ? 'tuner-collapsed' : ''}`}>
      <div className="tuner-top-row">
        <div className="tuner-title-group">
          <span className="tuner-title">实时调音诊断</span>
          <div className="tuner-ref-switch" role="group" aria-label="标准音高切换">
            {REFERENCE_OPTIONS.map((hz) => (
              <button
                key={hz}
                type="button"
                className={`tuner-ref-btn ${refA4 === hz ? 'active' : ''}`}
                onClick={() => onRefA4Change(hz)}
              >
                {hz}Hz
              </button>
            ))}
          </div>
        </div>

        <div className="tuner-compact-readout">
          <span className={`tuner-note-name tuner-${tuneState} ${display.isHolding ? 'fading' : ''}`}>
            {display.pitchName}
          </span>
          <span className="tuner-freq">
            {display.frequency > 0 ? `${display.frequency.toFixed(1)} Hz` : '静音'}
          </span>
          <span className={`tuner-cents tuner-${tuneState}`}>
            {display.frequency > 0
              ? `${display.cents >= 0 ? '+' : ''}${Math.round(display.cents)}¢`
              : '--'}
          </span>
          {onToggleCollapse && (
            <button
              type="button"
              className="tuner-collapse-btn"
              onClick={onToggleCollapse}
              title={collapsed ? '展开调音表' : '收回调音表'}
            >
              {collapsed ? '展开' : '收起'}
            </button>
          )}
        </div>
      </div>

      {!collapsed && (
        <div className="tuner-body">
          {/* Cents Scale & EMA Needle */}
          <div className="tuner-scale-wrap">
            <div className="tuner-scale-labels">
              <span>-50¢ 偏低</span>
              <span>0¢ 准</span>
              <span>+50¢ 偏高</span>
            </div>
            <div className="tuner-track">
              <div className="tuner-center-zone" />
              <div className="tuner-center-line" />
              <div
                className={`tuner-needle tuner-needle-${tuneState} ${
                  display.isHolding ? 'fading' : ''
                }`}
                style={{ left: `${needlePercent}%` }}
              />
            </div>
          </div>

          {/* Clarity & RMS Meters */}
          <div className="tuner-meters">
            <div className="tuner-meter-row">
              <span className="tuner-meter-label">纯净度 Clarity</span>
              <div className="tuner-bar-bg">
                <div
                  className={`tuner-bar-fill ${
                    display.clarity >= clarityThreshold ? 'bar-ok' : 'bar-low'
                  }`}
                  style={{ width: `${clarityPct}%` }}
                />
                <div
                  className="tuner-bar-threshold"
                  style={{ left: `${Math.round(clarityThreshold * 100)}%` }}
                  title={`Clarity 门限: ${clarityThreshold}`}
                />
              </div>
              <span className="tuner-meter-val">{clarityPct}%</span>
            </div>

            <div className="tuner-meter-row">
              <span className="tuner-meter-label">音量 RMS</span>
              <div className="tuner-bar-bg">
                <div
                  className={`tuner-bar-fill ${display.rms >= rmsGate ? 'bar-rms-ok' : 'bar-low'}`}
                  style={{ width: `${rmsPct}%` }}
                />
                <div
                  className="tuner-bar-threshold"
                  style={{ left: `${gatePct}%` }}
                  title={`底噪门限 rmsGate: ${rmsGate}`}
                />
              </div>
              <span className="tuner-meter-val">{display.rms.toFixed(3)}</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
