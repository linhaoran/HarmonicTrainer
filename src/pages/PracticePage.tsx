import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ABLoopRange,
  HarmonicaType,
  ParsedNote,
  PitchFrame,
  PlayAlongReport,
  PracticeMode,
  ReferencePitch,
  TabNotationStyle,
  TabOption,
} from '../types/music';
import { SAMPLE_SCORES } from '../core/sample-scores';
import { loadMusicXMLFile } from '../core/mxl-loader';
import { parseMusicXML } from '../core/musicxml-parser';
import { optimizeHarmonicaTabs } from '../core/tab-optimizer';
import { injectTabsIntoMusicXML } from '../core/tab-lyric-injector';
import { analyzeScoreRange, transposeMusicXML } from '../core/score-transposer';
import { getHoleNotes } from '../core/harmonica-map';
import { HarmonicaAudioEngine } from '../core/audio-engine';
import { NoiseCalibrationResult, NoiseCalibrator } from '../core/noise-calibrator';
import { WaitModeFSM, WaitModeSnapshot } from '../core/wait-mode-fsm';
import { PlayAlongEngine, PlayAlongTickState } from '../core/play-along-engine';
import { SheetMusicView } from '../components/SheetMusicView';
import { VirtualHarmonica } from '../components/VirtualHarmonica';
import { HarmonicaTuner } from '../components/HarmonicaTuner';
import { TabOverridePopover } from '../components/TabOverridePopover';
import { VisualMetronome } from '../components/VisualMetronome';
import { PlayAlongReportModal } from '../components/PlayAlongReportModal';
import { ABLoopBar } from '../components/ABLoopBar';
import './PracticePage.css';

const TUNER_THROTTLE_MS = 33; // ~30fps UI throttle while FSM gets full ~188Hz frames

export const PracticePage: React.FC = () => {
  // Score & Harmonica state
  const [selectedSampleId, setSelectedSampleId] = useState<string>(SAMPLE_SCORES[0].id);
  const [originalXml, setOriginalXml] = useState<string>(SAMPLE_SCORES[0].xml);
  const [selectedPartId, setSelectedPartId] = useState<string | undefined>(undefined);
  const [harmonicaType, setHarmonicaType] = useState<HarmonicaType>('12-hole');
  const [transposeSemitones, setTransposeSemitones] = useState<number>(0);
  const [tabStyle, setTabStyle] = useState<TabNotationStyle>('paren');
  const [overrides, setOverrides] = useState<Record<string, TabOption>>({});

  // Practice mode & parameters
  const [mode, setMode] = useState<PracticeMode>('wait');
  const [refA4, setRefA4] = useState<ReferencePitch>(440);
  const [centsTolerance, setCentsTolerance] = useState<number>(35);
  const [rmsGate, setRmsGate] = useState<number>(0.012);
  const [clarityThreshold, setClarityThreshold] = useState<number>(0.85);
  const [speedRate, setSpeedRate] = useState<number>(1.0);
  const [abLoop, setAbLoop] = useState<ABLoopRange>({
    enabled: false,
    startMeasure: 1,
    endMeasure: 4,
  });

  // Audio & Calibration state
  const [micActive, setMicActive] = useState<boolean>(false);
  const [micError, setMicError] = useState<string | null>(null);
  const [calibrating, setCalibrating] = useState<boolean>(false);
  const [calibProgress, setCalibProgress] = useState<number>(0);
  const [calibResult, setCalibResult] = useState<NoiseCalibrationResult | null>(null);
  const [tunerFrame, setTunerFrame] = useState<PitchFrame | null>(null);
  const [tunerCollapsed, setTunerCollapsed] = useState<boolean>(false);

  // Wait Mode UI snapshot
  const [waitSnapshot, setWaitSnapshot] = useState<WaitModeSnapshot>({
    state: 'IDLE',
    currentNoteIndex: 0,
    holdProgress: 0,
    isCompleted: false,
    lastCentsError: null,
    lastDetectedMidi: null,
  });

  // Play-Along UI state
  const [playAlongState, setPlayAlongState] = useState<PlayAlongTickState>({
    phase: 'idle',
    countInRemaining: 0,
    currentBeatInMeasure: 1,
    isDownbeat: true,
    beatPulseToken: 0,
    activeNoteIndex: 0,
    progressRatio: 0,
    liveResults: [],
  });
  const [playAlongReport, setPlayAlongReport] = useState<PlayAlongReport | null>(null);

  // Popover for enharmonic fingering override
  const [popoverNote, setPopoverNote] = useState<ParsedNote | null>(null);
  const [popoverPos, setPopoverPos] = useState<{ x: number; y: number } | null>(null);

  // Engine refs
  const audioEngineRef = useRef<HarmonicaAudioEngine | null>(null);
  const calibratorRef = useRef<NoiseCalibrator>(new NoiseCalibrator());
  const waitFsmRef = useRef<WaitModeFSM | null>(null);
  const playAlongRef = useRef<PlayAlongEngine | null>(null);
  const modeRef = useRef<PracticeMode>(mode);
  const lastTunerEmitRef = useRef<number>(0);
  const rafIdRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  modeRef.current = mode;

  // 1. Transposed XML (lossless octave shift or semitone transposition)
  const activeXml = useMemo(
    () => transposeMusicXML(originalXml, transposeSemitones),
    [originalXml, transposeSemitones]
  );

  // 2. Parse MusicXML into clean monophonic timeline
  const parsedScore = useMemo(() => {
    try {
      return parseMusicXML(activeXml, harmonicaType, selectedPartId);
    } catch {
      return null;
    }
  }, [activeXml, harmonicaType, selectedPartId]);

  // 3. Optimize tabs via breath-balanced Viterbi DP + apply non-destructive writtenBeat overrides
  const optimizedNotes = useMemo(() => {
    if (!parsedScore) return [];
    return optimizeHarmonicaTabs(parsedScore.notes, overrides);
  }, [parsedScore, overrides]);

  // 4. Range diagnostic for current harmonica type
  const rangeAnalysis = useMemo(
    () => analyzeScoreRange(optimizedNotes, harmonicaType),
    [optimizedNotes, harmonicaType]
  );

  // 5. Inject tab annotations into MusicXML for OSMD rendering
  const renderedXml = useMemo(() => {
    if (!parsedScore) return activeXml;
    return injectTabsIntoMusicXML(activeXml, optimizedNotes, {
      partId: parsedScore.selectedPartId,
      mode: 'replace',
      style: tabStyle,
    });
  }, [activeXml, optimizedNotes, parsedScore, tabStyle]);

  // Keep AB loop bounds valid when totalMeasures changes
  useEffect(() => {
    if (!parsedScore) return;
    setAbLoop((prev) => ({
      enabled: prev.enabled,
      startMeasure: Math.min(prev.startMeasure, parsedScore.totalMeasures),
      endMeasure: Math.min(Math.max(prev.endMeasure, prev.startMeasure), parsedScore.totalMeasures),
    }));
  }, [parsedScore?.totalMeasures]);

  // Rebuild WaitModeFSM ONLY when actual note pitches/structure change (NOT on tab overrides!)
  const pitchStructureKey = useMemo(
    () => `${selectedSampleId}|${transposeSemitones}|${harmonicaType}|${selectedPartId || ''}|${parsedScore?.notes.length || 0}`,
    [selectedSampleId, transposeSemitones, harmonicaType, selectedPartId, parsedScore?.notes.length]
  );

  useEffect(() => {
    if (!parsedScore) return;
    const fsm = new WaitModeFSM(parsedScore.notes, {
      rmsGate,
      clarityThreshold,
      centsTolerance,
      holdDurationMs: 60,
      reattackDipRatio: 0.45,
      refA4,
      tempoBpm: parsedScore.tempoBpm,
      dynamicHoldDuration: true,
    });
    fsm.setABLoop(abLoop);
    waitFsmRef.current = fsm;
    setWaitSnapshot(fsm.getSnapshot());

    // Also stop any running Play-Along session when score/transposition changes
    if (playAlongRef.current) {
      playAlongRef.current.stop();
      setPlayAlongState((prev) => ({ ...prev, phase: 'idle' }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pitchStructureKey]);

  // Hot-update WaitModeFSM & PlayAlongEngine parameters without losing progress
  useEffect(() => {
    waitFsmRef.current?.updateConfig({
      rmsGate,
      clarityThreshold,
      centsTolerance,
      refA4,
    });
    playAlongRef.current?.updateConfig({
      rmsGate,
      clarityThreshold,
      centsTolerance,
      refA4,
    });
  }, [rmsGate, clarityThreshold, centsTolerance, refA4]);

  useEffect(() => {
    waitFsmRef.current?.setABLoop(abLoop);
    playAlongRef.current?.setABLoop(abLoop);
    if (waitFsmRef.current) {
      setWaitSnapshot(waitFsmRef.current.getSnapshot());
    }
  }, [abLoop]);

  // Initialize AudioEngine singleton once
  useEffect(() => {
    const engine = new HarmonicaAudioEngine();
    audioEngineRef.current = engine;

    const unsubscribe = engine.addListener((frame) => {
      // 1. Ambient Noise Calibration
      if (calibratorRef.current.isActive()) {
        const { progress, result } = calibratorRef.current.feed(frame.rms, frame.timestampMs);
        setCalibProgress(progress);
        if (result) {
          setCalibrating(false);
          setCalibResult(result);
          setRmsGate(result.rmsGate);
          waitFsmRef.current?.updateRmsGate(result.rmsGate);
        }
      }

      // 2. Full ~188Hz feed to active practice engine
      if (modeRef.current === 'wait' && waitFsmRef.current) {
        const { snapshot } = waitFsmRef.current.processFrame(frame);
        setWaitSnapshot(snapshot);
      } else if (modeRef.current === 'play-along' && playAlongRef.current) {
        playAlongRef.current.processPitchFrame(frame);
      }

      // 3. 30fps throttled feed to HarmonicaTuner UI
      const nowPerf = performance.now();
      if (nowPerf - lastTunerEmitRef.current >= TUNER_THROTTLE_MS) {
        lastTunerEmitRef.current = nowPerf;
        setTunerFrame(frame);
      }
    });

    return () => {
      unsubscribe();
      engine.stop();
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
      }
    };
  }, []);

  // Update AudioEngine bandpass filter when switching 12/16-hole
  useEffect(() => {
    audioEngineRef.current?.setHarmonicaType(harmonicaType);
  }, [harmonicaType]);

  // Play-Along RAF loop using unified audioCtx.currentTime * 1000 clock
  const startPlayAlongLoop = useCallback(() => {
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current);
    }
    const step = () => {
      const engine = playAlongRef.current;
      const audio = audioEngineRef.current;
      if (!engine || !audio) return;

      const phase = engine.getPhase();
      if (phase === 'idle' || phase === 'finished') {
        rafIdRef.current = null;
        return;
      }

      const { state, report } = engine.tick(audio.getAudioTimeMs());
      setPlayAlongState(state);

      if (report) {
        setPlayAlongReport(report);
        rafIdRef.current = null;
        return;
      }

      rafIdRef.current = requestAnimationFrame(step);
    };
    rafIdRef.current = requestAnimationFrame(step);
  }, []);

  // Handlers
  const handleToggleMic = async () => {
    const engine = audioEngineRef.current;
    if (!engine) return;
    setMicError(null);

    if (micActive) {
      engine.stop();
      setMicActive(false);
      calibratorRef.current.cancel();
      setCalibrating(false);
    } else {
      try {
        await engine.start(harmonicaType);
        setMicActive(true);
      } catch (err) {
        setMicError(err instanceof Error ? err.message : '无法开启麦克风，请检查浏览器权限。');
      }
    }
  };

  const handleStartCalibration = async () => {
    const engine = audioEngineRef.current;
    if (!engine) return;
    setMicError(null);

    if (!micActive) {
      try {
        await engine.start(harmonicaType);
        setMicActive(true);
      } catch (err) {
        setMicError(err instanceof Error ? err.message : '请先允许麦克风权限后再校准底噪。');
        return;
      }
    }

    setCalibResult(null);
    setCalibProgress(0);
    setCalibrating(true);
    calibratorRef.current.start(engine.getAudioTimeMs());
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const xml = await loadMusicXMLFile(file);
      setSelectedSampleId(`file:${file.name}:${Date.now()}`);
      setOriginalXml(xml);
      setSelectedPartId(undefined);
      setTransposeSemitones(0);
      setOverrides({});
      setPopoverNote(null);
      setPlayAlongReport(null);
    } catch (err) {
      setMicError(err instanceof Error ? err.message : '读取乐谱文件失败。');
    } finally {
      e.target.value = '';
    }
  };

  const handleSampleChange = (sampleId: string) => {
    const found = SAMPLE_SCORES.find((s) => s.id === sampleId);
    if (!found) return;
    setSelectedSampleId(found.id);
    setOriginalXml(found.xml);
    setSelectedPartId(undefined);
    setTransposeSemitones(0);
    setOverrides({});
    setPopoverNote(null);
    setPlayAlongReport(null);
  };

  // Transposing changes pitches -> clear overrides and rebuild WaitModeFSM (via pitchStructureKey)
  const handleApplyTranspose = (deltaSemitones: number, absolute = false) => {
    const next = absolute ? deltaSemitones : transposeSemitones + deltaSemitones;
    setTransposeSemitones(Math.max(-24, Math.min(24, next)));
    setOverrides({});
    setPopoverNote(null);
  };

  const handleStartPlayAlong = async () => {
    if (!parsedScore || optimizedNotes.length === 0) return;
    const audio = audioEngineRef.current;
    if (!audio) return;

    if (!micActive) {
      try {
        await audio.start(harmonicaType);
        setMicActive(true);
      } catch (err) {
        setMicError(err instanceof Error ? err.message : '开启麦克风失败');
        return;
      }
    }

    setPlayAlongReport(null);
    const pa = new PlayAlongEngine(
      optimizedNotes,
      {
        baseBpm: parsedScore.tempoBpm,
        speedRate,
        beatsPerMeasure: parsedScore.beatsPerMeasure,
        countInBeats: parsedScore.beatsPerMeasure,
        rmsGate,
        clarityThreshold,
        centsTolerance,
        refA4,
      },
      abLoop
    );
    playAlongRef.current = pa;
    const initialState = pa.start(audio.getAudioTimeMs());
    setPlayAlongState(initialState);
    startPlayAlongLoop();
  };

  const handleStopPlayAlong = () => {
    playAlongRef.current?.stop();
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    setPlayAlongState((prev) => ({ ...prev, phase: 'idle', countInRemaining: 0 }));
  };

  // Active note index across both modes
  const activeNoteIndex =
    mode === 'play-along' && playAlongState.phase !== 'idle'
      ? playAlongState.activeNoteIndex
      : waitSnapshot.currentNoteIndex;

  const currentNote = optimizedNotes[activeNoteIndex] || null;
  const nextNote = optimizedNotes[activeNoteIndex + 1] || null;

  // Non-destructive fingering override keyed by writtenBeat
  const handleSelectOverride = (note: ParsedNote, opt: TabOption) => {
    const key = note.writtenBeat.toFixed(4);
    setOverrides((prev) => ({ ...prev, [key]: opt }));
    setPopoverNote((prev) => (prev ? { ...prev, activeTab: opt } : null));
  };

  const handleRestoreAutoTab = (note: ParsedNote) => {
    const key = note.writtenBeat.toFixed(4);
    setOverrides((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
    setPopoverNote((prev) => (prev ? { ...prev, activeTab: prev.autoTab } : null));
  };

  const handleJumpToNote = (note: ParsedNote) => {
    if (waitFsmRef.current) {
      setWaitSnapshot(waitFsmRef.current.jumpToNote(note.index));
    }
  };

  const handleVirtualHoleClick = (hole: number) => {
    const holeInfo = getHoleNotes(harmonicaType, hole);
    // If clicked hole matches current active note, play its exact pitch; otherwise play natural blow
    const midiToPlay =
      currentNote && currentNote.activeTab?.hole === hole ? currentNote.midi : holeInfo.blow;
    audioEngineRef.current?.playReferenceNote(midiToPlay, refA4, 0.45);
  };

  const handleSimulateCorrectNote = () => {
    if (!currentNote || !audioEngineRef.current) return;
    audioEngineRef.current.playReferenceNote(currentNote.midi, refA4, 0.28);
    audioEngineRef.current.emitSimulatedNote(currentNote.midi, refA4);
  };

  const effectiveBpm = parsedScore ? Math.round(parsedScore.tempoBpm * speedRate) : 90;

  return (
    <div className="practice-page">
      {/* Top Toolbar */}
      <header className="top-bar">
        <div className="brand-group">
          <span className="brand-logo">♪</span>
          <div>
            <h1 className="brand-title">HarmonicTrainer</h1>
            <span className="brand-sub">半音阶口琴端侧实时跟练</span>
          </div>
        </div>

        <div className="toolbar-controls">
          {/* Sample selector + MusicXML upload */}
          <select
            className="ctrl-select"
            value={SAMPLE_SCORES.some((s) => s.id === selectedSampleId) ? selectedSampleId : ''}
            onChange={(e) => handleSampleChange(e.target.value)}
            aria-label="选择示例乐谱"
          >
            {!SAMPLE_SCORES.some((s) => s.id === selectedSampleId) && (
              <option value="">已导入自定义乐谱</option>
            )}
            {SAMPLE_SCORES.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}（{s.subtitle}）
              </option>
            ))}
          </select>

          <button
            type="button"
            className="ctrl-btn"
            onClick={() => fileInputRef.current?.click()}
          >
            导入 .xml / .mxl / .mid
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".xml,.musicxml,.mxl,.mid,.midi"
            style={{ display: 'none' }}
            onChange={handleFileUpload}
          />

          {/* Part selector when score has multiple parts */}
          {parsedScore && parsedScore.parts.length > 1 && (
            <select
              className="ctrl-select"
              value={parsedScore.selectedPartId}
              onChange={(e) => {
                setSelectedPartId(e.target.value);
                setOverrides({});
              }}
              aria-label="选择乐谱声部"
            >
              {parsedScore.parts.map((p) => (
                <option key={p.id} value={p.id}>
                  声部: {p.name}
                </option>
              ))}
            </select>
          )}

          {/* 12/16-hole toggle */}
          <div className="segmented-ctrl" role="group" aria-label="口琴孔数切换">
            <button
              type="button"
              className={harmonicaType === '12-hole' ? 'active' : ''}
              onClick={() => setHarmonicaType('12-hole')}
            >
              12 孔
            </button>
            <button
              type="button"
              className={harmonicaType === '16-hole' ? 'active' : ''}
              onClick={() => setHarmonicaType('16-hole')}
            >
              16 孔
            </button>
          </div>

          {/* Wait Mode vs Play-Along toggle */}
          <div className="segmented-ctrl" role="group" aria-label="练习模式切换">
            <button
              type="button"
              className={mode === 'wait' ? 'active' : ''}
              onClick={() => {
                handleStopPlayAlong();
                setMode('wait');
              }}
            >
              跟音模式
            </button>
            <button
              type="button"
              className={mode === 'play-along' ? 'active' : ''}
              onClick={() => setMode('play-along')}
            >
              跟节奏模式
            </button>
          </div>

          {/* Mic + Noise Calibration */}
          <button
            type="button"
            className={`ctrl-btn ${micActive ? 'ctrl-btn-live' : 'ctrl-btn-primary'}`}
            onClick={handleToggleMic}
          >
            {micActive ? '● 麦克风监听中' : '开启麦克风识音'}
          </button>

          <button
            type="button"
            className="ctrl-btn"
            disabled={calibrating}
            onClick={handleStartCalibration}
            title="采集1秒环境底噪，自动计算抗干扰 rmsGate"
          >
            {calibrating ? `校准中 ${Math.round(calibProgress * 100)}%` : '环境底噪校准'}
          </button>
        </div>
      </header>

      {/* Alert & Range Diagnostic Banners */}
      {micError && (
        <div className="banner banner-error">
          <span>{micError}</span>
          <button type="button" onClick={() => setMicError(null)}>
            关闭
          </button>
        </div>
      )}

      {calibResult && (
        <div className={`banner ${calibResult.isTooNoisy ? 'banner-warn' : 'banner-info'}`}>
          <span>
            {calibResult.isTooNoisy
              ? `环境底噪偏高 (P90=${calibResult.p90})，建议移至安静环境或佩戴耳机。已自适应设置 rmsGate = ${calibResult.rmsGate}。`
              : `底噪校准完成（样本 ${calibResult.sampleCount} 帧，P50=${calibResult.p50}，P90=${calibResult.p90}），已热更新 rmsGate = ${calibResult.rmsGate}。`}
          </span>
          <button type="button" onClick={() => setCalibResult(null)}>
            知道了
          </button>
        </div>
      )}

      {!rangeAnalysis.isFullyPlayable && (
        <div className="banner banner-warn">
          <span>
            当前乐谱有 <strong>{rangeAnalysis.outOfRangeCount}</strong> 个音超出{' '}
            {harmonicaType === '12-hole' ? '12 孔 (C4–C#7)' : '16 孔 (C3–C#7)'} 音域。
            {rangeAnalysis.canFitByOctaveOnly
              ? ` 建议无损平移 ${rangeAnalysis.suggestedOctaveShift > 0 ? '+' : ''}${
                  rangeAnalysis.suggestedOctaveShift
                } 半音（整八度，保留原调号）。`
              : ` 建议移调 ${rangeAnalysis.suggestedSemitones > 0 ? '+' : ''}${
                  rangeAnalysis.suggestedSemitones
                } 半音。`}
          </span>
          <button
            type="button"
            className="banner-action-btn"
            onClick={() => handleApplyTranspose(rangeAnalysis.suggestedSemitones)}
          >
            一键移调 ({rangeAnalysis.suggestedSemitones > 0 ? '+' : ''}
            {rangeAnalysis.suggestedSemitones})
          </button>
        </div>
      )}

      {/* Secondary Control Strip: Mode Controls, Tolerance, Transposer, AB Loop */}
      <section className="sub-toolbar">
        <div className="sub-group">
          {mode === 'wait' ? (
            <>
              <button
                type="button"
                className="ctrl-btn-sm"
                onClick={() => {
                  if (waitFsmRef.current) {
                    setWaitSnapshot(waitFsmRef.current.reset());
                  }
                }}
              >
                重头开始
              </button>
              <button
                type="button"
                className="ctrl-btn-sm"
                onClick={() => {
                  if (waitFsmRef.current) {
                    setWaitSnapshot(waitFsmRef.current.skipCurrentNote());
                  }
                }}
              >
                跳过当前音
              </button>
              <button
                type="button"
                className="ctrl-btn-sm"
                onClick={() => {
                  if (currentNote) {
                    audioEngineRef.current?.playReferenceNote(currentNote.midi, refA4, 0.5);
                  }
                }}
              >
                听参考音
              </button>
              <button
                type="button"
                className="ctrl-btn-sm ctrl-btn-accent"
                onClick={handleSimulateCorrectNote}
                title="无口琴时可点击模拟吹对当前音符，验证状态机与游标推进"
              >
                模拟吹对
              </button>
              {waitSnapshot.isCompleted && (
                <span className="done-badge">✓ 全曲跟音完成！</span>
              )}
            </>
          ) : (
            <>
              {playAlongState.phase === 'idle' || playAlongState.phase === 'finished' ? (
                <button
                  type="button"
                  className="ctrl-btn-sm ctrl-btn-primary"
                  onClick={handleStartPlayAlong}
                >
                  ▶ 开始跟节奏（1小节预备拍）
                </button>
              ) : (
                <button
                  type="button"
                  className="ctrl-btn-sm ctrl-btn-danger"
                  onClick={handleStopPlayAlong}
                >
                  ■ 停止跟节奏
                </button>
              )}

              <label className="speed-slider">
                <span>
                  速度 {speedRate.toFixed(1)}x ({effectiveBpm} BPM)
                </span>
                <input
                  type="range"
                  min={0.5}
                  max={1.2}
                  step={0.1}
                  value={speedRate}
                  disabled={playAlongState.phase === 'playing' || playAlongState.phase === 'count-in'}
                  onChange={(e) => setSpeedRate(parseFloat(e.target.value))}
                />
              </label>

              <VisualMetronome
                active={
                  mode === 'play-along' &&
                  (playAlongState.phase === 'count-in' || playAlongState.phase === 'playing')
                }
                phase={playAlongState.phase}
                beatsPerMeasure={parsedScore?.beatsPerMeasure || 4}
                currentBeatInMeasure={playAlongState.currentBeatInMeasure}
                isDownbeat={playAlongState.isDownbeat}
                beatPulseToken={playAlongState.beatPulseToken}
                countInRemaining={playAlongState.countInRemaining}
              />
            </>
          )}
        </div>

        <div className="sub-group">
          <ABLoopBar
            totalMeasures={parsedScore?.totalMeasures || 1}
            currentMeasure={currentNote?.measureNumber || 1}
            loop={abLoop}
            onChange={setAbLoop}
          />

          {/* Transpose mini controls */}
          <div className="transpose-box" title="移调控制（±12 为无损八度平移）">
            <span className="transpose-label">移调 {transposeSemitones >= 0 ? `+${transposeSemitones}` : transposeSemitones}</span>
            <button type="button" onClick={() => handleApplyTranspose(-12)}>-8度</button>
            <button type="button" onClick={() => handleApplyTranspose(-1)}>-1</button>
            <button type="button" onClick={() => handleApplyTranspose(0, true)}>原调</button>
            <button type="button" onClick={() => handleApplyTranspose(1)}>+1</button>
            <button type="button" onClick={() => handleApplyTranspose(12)}>+8度</button>
          </div>

          {/* Tolerance & notation style */}
          <select
            className="ctrl-select-sm"
            value={centsTolerance}
            onChange={(e) => setCentsTolerance(parseInt(e.target.value, 10))}
            title="音准容差"
          >
            <option value={45}>容差: 新手 ±45¢</option>
            <option value={35}>容差: 默认 ±35¢</option>
            <option value={30}>容差: 标准 ±30¢</option>
            <option value={15}>容差: 严格 ±15¢</option>
          </select>

          <select
            className="ctrl-select-sm"
            value={clarityThreshold}
            onChange={(e) => setClarityThreshold(parseFloat(e.target.value))}
            title="Clarity 纯净度门限（高音难识别可调至 0.78）"
          >
            <option value={0.85}>纯净度 ≥ 0.85</option>
            <option value={0.88}>严格抗噪 ≥ 0.88</option>
            <option value={0.78}>高音宽松 ≥ 0.78</option>
          </select>

          <select
            className="ctrl-select-sm"
            value={tabStyle}
            onChange={(e) => setTabStyle(e.target.value as TabNotationStyle)}
            title="谱面吸气标注风格"
          >
            <option value="paren">吸气: (4)</option>
            <option value="minus">吸气: (-4)</option>
          </select>
        </div>
      </section>

      {/* Collapsible Real-Time Tuner */}
      <section className="tuner-section">
        <HarmonicaTuner
          latestFrame={tunerFrame}
          rmsGate={rmsGate}
          clarityThreshold={clarityThreshold}
          refA4={refA4}
          onRefA4Change={setRefA4}
          collapsed={tunerCollapsed}
          onToggleCollapse={() => setTunerCollapsed((c) => !c)}
        />
      </section>

      {/* Main Sheet Music Viewport */}
      <main className="sheet-main">
        <SheetMusicView
          musicXml={renderedXml}
          notes={optimizedNotes}
          activeNoteIndex={activeNoteIndex}
          onNoteClick={(note, pos) => {
            setPopoverNote(note);
            setPopoverPos(pos);
          }}
        />
      </main>

      {/* Bottom Fixed Virtual Chromatic Harmonica */}
      <footer className="bottom-dock">
        <VirtualHarmonica
          harmonicaType={harmonicaType}
          activeTab={currentNote?.activeTab || null}
          nextTab={nextNote?.activeTab || null}
          holdProgress={mode === 'wait' ? waitSnapshot.holdProgress : 0}
          isWaitingReattack={mode === 'wait' && waitSnapshot.state === 'WAIT_REATTACK'}
          pitchName={currentNote?.pitchName}
          onHoleClick={handleVirtualHoleClick}
        />
      </footer>

      {/* Enharmonic Tab Override Popover */}
      <TabOverridePopover
        note={popoverNote}
        anchorPos={popoverPos}
        hasOverride={Boolean(popoverNote && overrides[popoverNote.writtenBeat.toFixed(4)])}
        onSelect={handleSelectOverride}
        onRestoreAuto={handleRestoreAutoTab}
        onJumpToNote={handleJumpToNote}
        onClose={() => {
          setPopoverNote(null);
          setPopoverPos(null);
        }}
      />

      {/* Play-Along Post-Run Report Modal */}
      <PlayAlongReportModal
        report={playAlongReport}
        onClose={() => setPlayAlongReport(null)}
        onRetry={() => {
          setPlayAlongReport(null);
          handleStartPlayAlong();
        }}
        onPracticeWeakMeasures={(startM, endM) => {
          setPlayAlongReport(null);
          setAbLoop({ enabled: true, startMeasure: startM, endMeasure: endM });
        }}
      />
    </div>
  );
};
