import React, { useEffect, useRef, useState } from 'react';
import { ParsedNote } from '../types/music';
import { freqToMidi, midiToPitchName } from '../core/harmonica-map';
import { SCORE_FONT_ZOOM, TEMPO_TIER_CONFIG, useTrainer } from '../context/TrainerContext';
import { SheetMusicView } from '../components/SheetMusicView';
import { VirtualHarmonica } from '../components/VirtualHarmonica';
import { TabOverridePopover } from '../components/TabOverridePopover';
import { VisualMetronome } from '../components/VisualMetronome';
import { ABLoopBar } from '../components/ABLoopBar';
import './PlayPage.css';

export const PlayPage: React.FC = () => {
  const {
    setPage,
    settings,
    parsedScore,
    optimizedNotes,
    rangeAnalysis,
    renderedXml,
    transposeSemitones,
    applyTranspose,
    overrides,
    selectTabOverride,
    restoreAutoTab,
    mode,
    setMode,
    tempoTier,
    setTempoTier,
    tempoBpm,
    effectiveTempoBpm,
    setTempoBpm,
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
  const [showReplayModal, setShowReplayModal] = useState(false);

  const prevWaitCompletedRef = useRef(false);
  const prevPlayAlongFinishedRef = useRef(false);

  // Long-press continuous simulated playback refs
  const simHoldingRef = useRef(false);
  const simTimerRef = useRef<number | null>(null);
  const simLatestRef = useRef({
    simulateCorrectNote,
    currentNote,
    tempoBpm: effectiveTempoBpm,
    isCompleted: waitSnapshot.isCompleted,
  });
  simLatestRef.current = {
    simulateCorrectNote,
    currentNote,
    tempoBpm: effectiveTempoBpm,
    isCompleted: waitSnapshot.isCompleted,
  };

  const stopSimHold = () => {
    simHoldingRef.current = false;
    if (simTimerRef.current !== null) {
      window.clearTimeout(simTimerRef.current);
      simTimerRef.current = null;
    }
  };

  const scheduleNextSimNote = (delayMs: number) => {
    if (simTimerRef.current !== null) {
      window.clearTimeout(simTimerRef.current);
    }
    simTimerRef.current = window.setTimeout(() => {
      if (!simHoldingRef.current) return;
      const latest = simLatestRef.current;
      if (latest.isCompleted || !latest.currentNote) {
        stopSimHold();
        return;
      }
      const beatMs = 60000 / Math.max(24, Math.min(240, latest.tempoBpm));
      const nextDelay = Math.max(140, Math.round(latest.currentNote.durationBeats * beatMs));
      latest.simulateCorrectNote();
      scheduleNextSimNote(nextDelay);
    }, delayMs);
  };

  const handleSimPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    const latest = simLatestRef.current;
    if (latest.isCompleted || !latest.currentNote) return;

    stopSimHold();
    simHoldingRef.current = true;
    const beatMs = 60000 / Math.max(24, Math.min(240, latest.tempoBpm));
    const firstDelay = Math.max(140, Math.round(latest.currentNote.durationBeats * beatMs));
    latest.simulateCorrectNote();
    scheduleNextSimNote(firstDelay);
  };

  useEffect(() => stopSimHold, []);

  // Keep screen awake while on PlayPage (Android native FLAG_KEEP_SCREEN_ON + Web WakeLock fallback)
  useEffect(() => {
    const keepOn = settings.keepScreenOnInPlay;
    let wakeLock: { release: () => Promise<void> } | null = null;
    let cancelled = false;

    const bridge = window.HarmonicUpdater;
    if (bridge && typeof bridge.setKeepScreenOn === 'function') {
      bridge.setKeepScreenOn(keepOn);
    } else if (keepOn && 'wakeLock' in navigator) {
      const nav = navigator as Navigator & {
        wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
      };
      nav.wakeLock
        ?.request('screen')
        .then((sentinel) => {
          if (cancelled) {
            sentinel.release().catch(() => {});
          } else {
            wakeLock = sentinel;
          }
        })
        .catch(() => {
          // Ignore wakeLock errors on unsupported browsers / low battery
        });
    }

    return () => {
      cancelled = true;
      if (bridge && typeof bridge.setKeepScreenOn === 'function') {
        bridge.setKeepScreenOn(false);
      }
      if (wakeLock) {
        wakeLock.release().catch(() => {});
      }
    };
  }, [settings.keepScreenOnInPlay]);

  // Trigger "再来一次？" prompt when Wait mode finishes
  useEffect(() => {
    const isDone = mode === 'wait' && waitSnapshot.isCompleted && optimizedNotes.length > 0;
    if (isDone && !prevWaitCompletedRef.current) {
      setShowReplayModal(true);
    }
    prevWaitCompletedRef.current = isDone;
  }, [mode, waitSnapshot.isCompleted, optimizedNotes.length]);

  // Trigger "再来一次？" prompt when Play-Along mode finishes
  useEffect(() => {
    const isDone = mode === 'play-along' && playAlongState.phase === 'finished';
    if (isDone && !prevPlayAlongFinishedRef.current) {
      setShowReplayModal(true);
    }
    prevPlayAlongFinishedRef.current = isDone;
  }, [mode, playAlongState.phase]);

  const handleReplayConfirm = () => {
    setShowReplayModal(false);
    clearPlayAlongReport();
    if (mode === 'play-along') {
      stopPlayAlong();
    }
    resetWaitMode();
  };

  const handleReplayCancel = () => {
    setShowReplayModal(false);
    clearPlayAlongReport();
  };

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
    <div className="play-page" data-handed={settings.handedness}>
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
            第 {currentNote?.measureNumber || 1} / {parsedScore?.totalMeasures || 1} 小节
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
                  onPointerDown={handleSimPointerDown}
                  onPointerUp={stopSimHold}
                  onPointerLeave={stopSimHold}
                  onPointerCancel={stopSimHold}
                  onContextMenu={(e) => e.preventDefault()}
                  style={{ touchAction: 'none', userSelect: 'none', WebkitUserSelect: 'none' }}
                  title="短按吹奏当前音；长按连续播放直到松手"
                >
                  模拟吹奏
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

      {/* Center: Unified compact strip (Tempo | Mini Tuner | Key/Octave) + single-line staff */}
      <main className="play-sheet-area">
        <div className="play-sheet-toolbar" onClick={(e) => e.stopPropagation()}>
          <div className="play-tempo-bar" role="group" aria-label="曲谱速度与档位 Tempo">
            <button
              type="button"
              className="pkb-btn"
              disabled={tempoBpm <= 40}
              onClick={() => setTempoBpm(tempoBpm - 5)}
              title="降低基础速度 (-5 BPM)"
            >
              -
            </button>
            <button
              type="button"
              className={`pkb-status ${
                parsedScore && tempoBpm !== Math.round(parsedScore.tempoBpm) ? 'shifted' : ''
              }`}
              onClick={() => parsedScore && setTempoBpm(parsedScore.tempoBpm)}
              disabled={!parsedScore || tempoBpm === Math.round(parsedScore.tempoBpm)}
              title={
                parsedScore
                  ? `基础速度 ${tempoBpm} BPM，当前实际 ${effectiveTempoBpm} BPM（点击恢复原速 ${Math.round(
                      parsedScore.tempoBpm
                    )}）`
                  : '基础速度'
              }
            >
              {tempoBpm}
            </button>
            <button
              type="button"
              className="pkb-btn"
              disabled={tempoBpm >= 240}
              onClick={() => setTempoBpm(tempoBpm + 5)}
              title="提高基础速度 (+5 BPM)"
            >
              +
            </button>
            {(['beginner', 'practice', 'performance'] as const).map((tier) => (
              <button
                key={tier}
                type="button"
                className={`ptb-tier-btn ${tempoTier === tier ? 'active' : ''}`}
                onClick={() => setTempoTier(tier)}
                title={`${TEMPO_TIER_CONFIG[tier].label} (${Math.round(
                  TEMPO_TIER_CONFIG[tier].ratio * 100
                )}% → ${Math.round(tempoBpm * TEMPO_TIER_CONFIG[tier].ratio)} BPM)`}
              >
                {TEMPO_TIER_CONFIG[tier].label}
              </button>
            ))}
            <span className="ptb-bpm" title="当前实际演奏速度">
              {effectiveTempoBpm}
            </span>
          </div>

          {settings.showMiniTunerInPlay && (
            <div className="play-inline-tuner" aria-label="实时迷你调音条">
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
                目标 {currentNote?.pitchName || '--'} · {activeNoteIndex + 1}/
                {optimizedNotes.length}
              </span>
            </div>
          )}

          <div
            className="play-key-bar"
            role="group"
            aria-label="曲谱升降调与八度移位"
          >
          <button
            type="button"
            className="pkb-btn pkb-oct"
            disabled={transposeSemitones <= -24}
            onClick={() => applyTranspose(-12)}
            title="降一个八度 (-12 半音)"
          >
            -8度
          </button>
          <button
            type="button"
            className="pkb-btn"
            disabled={transposeSemitones <= -24}
            onClick={() => applyTranspose(-1)}
            title="降半音 (-1 Key)"
          >
            Key-
          </button>
          <button
            type="button"
            className={`pkb-status ${transposeSemitones !== 0 ? 'shifted' : ''}`}
            onClick={() => applyTranspose(0, true)}
            disabled={transposeSemitones === 0}
            title={transposeSemitones === 0 ? '当前为原调' : '点击还原原调'}
          >
            {transposeSemitones === 0
              ? '原调'
              : `${transposeSemitones > 0 ? '+' : ''}${transposeSemitones}`}
          </button>
          <button
            type="button"
            className="pkb-btn"
            disabled={transposeSemitones >= 24}
            onClick={() => applyTranspose(1)}
            title="升半音 (+1 Key)"
          >
            Key+
          </button>
          <button
            type="button"
            className="pkb-btn pkb-oct"
            disabled={transposeSemitones >= 24}
            onClick={() => applyTranspose(12)}
            title="升一个八度 (+12 半音)"
          >
            +8度
          </button>
          {!rangeAnalysis.isFullyPlayable && (
            <span className="pkb-warn" title="部分音符超出当前口琴音域">
              超音域 {rangeAnalysis.outOfRangeCount}
            </span>
          )}
        </div>
        </div>

        <SheetMusicView
          musicXml={renderedXml}
          notes={optimizedNotes}
          activeNoteIndex={activeNoteIndex}
          windowStartBeat={0}
          compactMode={true}
          singleLine={true}
          keepCursorAtLeftThird={true}
          zoom={SCORE_FONT_ZOOM[settings.scoreFontSize]}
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

      {/* Auto Replay Prompt Modal when finished */}
      {showReplayModal && (
        <div className="play-replay-backdrop" role="dialog" aria-modal="true">
          <div className="play-replay-card">
            <h3>再来一次？</h3>
            <p>
              {playAlongReport
                ? `本轮跟节奏综合得分 ${playAlongReport.totalScore} 分（命中 ${
                    playAlongReport.perfectCount + playAlongReport.goodCount
                  }/${playAlongReport.results.length} 音符），确认将返回曲谱开头。`
                : '曲目已演奏完成，确认将返回曲谱开头。'}
            </p>
            <div className="play-replay-actions">
              <button type="button" className="play-replay-cancel" onClick={handleReplayCancel}>
                取消
              </button>
              <button type="button" className="play-replay-confirm" onClick={handleReplayConfirm}>
                确认
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
