import React, { useState } from 'react';
import { ParsedNote } from '../types/music';
import { freqToMidi, midiToPitchName } from '../core/harmonica-map';
import { useTrainer } from '../context/TrainerContext';
import { SheetMusicView } from '../components/SheetMusicView';
import { VirtualHarmonica } from '../components/VirtualHarmonica';
import { TabOverridePopover } from '../components/TabOverridePopover';
import { VisualMetronome } from '../components/VisualMetronome';
import { PlayAlongReportModal } from '../components/PlayAlongReportModal';
import { ABLoopBar } from '../components/ABLoopBar';
import './PlayPage.css';

export const PlayPage: React.FC = () => {
  const {
    setPage,
    settings,
    parsedScore,
    optimizedNotes,
    windowSlice,
    overrides,
    selectTabOverride,
    restoreAutoTab,
    mode,
    setMode,
    abLoop,
    setAbLoop,
    activeNoteIndex,
    currentNote,
    nextNote,
    waitSnapshot,
    resetWaitMode,
    skipCurrentNote,
    jumpToNote,
    playAlongState,
    playAlongReport,
    clearPlayAlongReport,
    startPlayAlong,
    stopPlayAlong,
    micActive,
    micError,
    clearMicError,
    toggleMic,
    tunerFrame,
    previewHole,
    playCurrentReferenceNote,
    simulateCorrectNote,
  } = useTrainer();

  const [showAbPopover, setShowAbPopover] = useState(false);
  const [popoverNote, setPopoverNote] = useState<ParsedNote | null>(null);
  const [popoverPos, setPopoverPos] = useState<{ x: number; y: number } | null>(null);

  // Compute slim 1-line mini tuner readout
  const miniTuner = (() => {
    if (!tunerFrame) return null;
    const valid =
      tunerFrame.rms >= settings.rmsGate &&
      tunerFrame.clarity >= settings.clarityThreshold &&
      tunerFrame.frequency > 0;
    if (!valid) return null;
    const exactMidi = freqToMidi(tunerFrame.frequency, settings.refA4);
    const nearest = Math.round(exactMidi);
    const cents = Math.max(-50, Math.min(50, Math.round((exactMidi - nearest) * 100)));
    return {
      pitchName: midiToPitchName(nearest),
      cents,
      clarityPct: Math.round(tunerFrame.clarity * 100),
    };
  })();

  const isPlayAlongRunning =
    mode === 'play-along' &&
    (playAlongState.phase === 'count-in' || playAlongState.phase === 'playing');

  return (
    <div className="play-page">
      {/* Ultra-slim single-row performance top bar */}
      <header className="play-topbar">
        <div className="play-top-left">
          <button type="button" className="play-icon-btn" onClick={() => setPage('select')}>
            ← 选曲
          </button>
          <span className="play-title" title={parsedScore?.title}>
            {parsedScore?.title || '未命名乐谱'}
          </span>
          <span className="play-window-badge">
            第 {windowSlice.startMeasureNumber}–{windowSlice.endMeasureNumber} /{' '}
            {windowSlice.totalPhysicalMeasures} 小节
          </span>
        </div>

        <div className="play-top-center">
          <div className="play-mode-pill" role="group" aria-label="练习模式">
            <button
              type="button"
              className={mode === 'wait' ? 'active' : ''}
              onClick={() => setMode('wait')}
            >
              跟音
            </button>
            <button
              type="button"
              className={mode === 'play-along' ? 'active' : ''}
              onClick={() => setMode('play-along')}
            >
              跟节奏
            </button>
          </div>

          {mode === 'wait' ? (
            <div className="play-quick-btns">
              <button type="button" className="play-mini-btn" onClick={resetWaitMode} title="重头开始">
                ↺
              </button>
              <button type="button" className="play-mini-btn" onClick={skipCurrentNote} title="跳过当前音">
                ⏭
              </button>
              <button type="button" className="play-mini-btn" onClick={playCurrentReferenceNote} title="听参考音">
                🔊
              </button>
              {settings.showSimButtonInPlay && (
                <button
                  type="button"
                  className="play-mini-btn play-mini-accent"
                  onClick={simulateCorrectNote}
                  title="模拟吹对当前音符"
                >
                  模拟吹对
                </button>
              )}
              {waitSnapshot.isCompleted && <span className="play-done-tag">✓ 完成</span>}
            </div>
          ) : (
            <div className="play-quick-btns">
              {!isPlayAlongRunning ? (
                <button
                  type="button"
                  className="play-mini-btn play-mini-primary"
                  onClick={startPlayAlong}
                >
                  ▶ 开始 ({settings.speedRate.toFixed(1)}x)
                </button>
              ) : (
                <button
                  type="button"
                  className="play-mini-btn play-mini-danger"
                  onClick={stopPlayAlong}
                >
                  ■ 停止
                </button>
              )}

              <VisualMetronome
                active={isPlayAlongRunning}
                phase={playAlongState.phase}
                beatsPerMeasure={parsedScore?.beatsPerMeasure || 4}
                currentBeatInMeasure={playAlongState.currentBeatInMeasure}
                isDownbeat={playAlongState.isDownbeat}
                beatPulseToken={playAlongState.beatPulseToken}
                countInRemaining={playAlongState.countInRemaining}
              />
            </div>
          )}
        </div>

        <div className="play-top-right">
          <button
            type="button"
            className={`play-icon-btn ${abLoop.enabled ? 'play-ab-on' : ''}`}
            onClick={() => setShowAbPopover((v) => !v)}
          >
            AB{abLoop.enabled ? ` ${abLoop.startMeasure}-${abLoop.endMeasure}` : ''}
          </button>

          <button
            type="button"
            className={`play-mic-btn ${micActive ? 'live' : ''}`}
            onClick={toggleMic}
          >
            {micActive ? '● 监听中' : '🎤 识音'}
          </button>

          <button type="button" className="play-icon-btn" onClick={() => setPage('settings')}>
            ⚙
          </button>
        </div>
      </header>

      {/* Compact AB Loop Floating Strip */}
      {showAbPopover && (
        <div className="play-ab-drawer">
          <ABLoopBar
            totalMeasures={parsedScore?.totalMeasures || 1}
            currentMeasure={currentNote?.measureNumber || 1}
            loop={abLoop}
            onChange={setAbLoop}
          />
          <button type="button" className="play-ab-close" onClick={() => setShowAbPopover(false)}>
            收起
          </button>
        </div>
      )}

      {micError && (
        <div className="play-error-strip">
          <span>{micError}</span>
          <button type="button" onClick={clearMicError}>
            ✕
          </button>
        </div>
      )}

      {/* Optional 1-line Slim Mini Tuner Strip */}
      {settings.showMiniTunerInPlay && (
        <div className="play-mini-tuner">
          <span className="pmt-pitch">{miniTuner ? miniTuner.pitchName : '--'}</span>
          <div className="pmt-track">
            <div className="pmt-center" />
            {miniTuner && (
              <div
                className={`pmt-dot ${
                  Math.abs(miniTuner.cents) <= 12
                    ? 'ok'
                    : Math.abs(miniTuner.cents) <= 28
                    ? 'close'
                    : 'off'
                }`}
                style={{ left: `${50 + (miniTuner.cents / 50) * 46}%` }}
              />
            )}
          </div>
          <span className="pmt-cents">
            {miniTuner ? `${miniTuner.cents >= 0 ? '+' : ''}${miniTuner.cents}¢` : '静音'}
          </span>
          <span className="pmt-meta">
            目标 {currentNote?.pitchName || '--'} · 音符 {activeNoteIndex + 1}/
            {optimizedNotes.length}
          </span>
        </div>
      )}

      {/* Center: Rolling Local Measure Window (only recent 2-4 measures!) */}
      <main className="play-sheet-area">
        <SheetMusicView
          musicXml={windowSlice.xml}
          notes={optimizedNotes}
          activeNoteIndex={activeNoteIndex}
          windowStartBeat={windowSlice.windowStartBeat}
          compactMode={true}
          singleLine={settings.measuresPerWindow > 0}
          zoom={settings.measuresPerWindow > 0 ? 1.05 : 0.9}
          onNoteClick={(note, pos) => {
            setPopoverNote(note);
            setPopoverPos(pos);
          }}
        />
      </main>

      {/* Bottom: Full-width Virtual Harmonica */}
      <footer className="play-harmonica-dock">
        <VirtualHarmonica
          harmonicaType={settings.harmonicaType}
          activeTab={currentNote?.activeTab || null}
          nextTab={nextNote?.activeTab || null}
          holdProgress={mode === 'wait' ? waitSnapshot.holdProgress : 0}
          isWaitingReattack={mode === 'wait' && waitSnapshot.state === 'WAIT_REATTACK'}
          pitchName={currentNote?.pitchName}
          onHoleClick={previewHole}
        />
      </footer>

      {/* Enharmonic Tab Override Popover */}
      <TabOverridePopover
        note={popoverNote}
        anchorPos={popoverPos}
        hasOverride={Boolean(popoverNote && overrides[popoverNote.writtenBeat.toFixed(4)])}
        onSelect={(note, opt) => {
          selectTabOverride(note, opt);
          setPopoverNote((prev) => (prev ? { ...prev, activeTab: opt } : null));
        }}
        onRestoreAuto={(note) => {
          restoreAutoTab(note);
          setPopoverNote((prev) => (prev ? { ...prev, activeTab: prev.autoTab } : null));
        }}
        onJumpToNote={jumpToNote}
        onClose={() => {
          setPopoverNote(null);
          setPopoverPos(null);
        }}
      />

      {/* Play-Along Post-Run Report Modal */}
      <PlayAlongReportModal
        report={playAlongReport}
        onClose={clearPlayAlongReport}
        onRetry={() => {
          clearPlayAlongReport();
          startPlayAlong();
        }}
        onPracticeWeakMeasures={(startM, endM) => {
          clearPlayAlongReport();
          setAbLoop({ enabled: true, startMeasure: startM, endMeasure: endM });
        }}
      />
    </div>
  );
};
