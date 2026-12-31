import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ABLoopRange,
  HarmonicaType,
  ParsedNote,
  ParsedScore,
  PitchFrame,
  PlayAlongReport,
  PracticeMode,
  RangeAnalysis,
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
import {
  applyScreenOrientation,
  loadSavedOrientationMode,
  ScreenOrientationMode,
} from '../core/orientation';

export type AppPage = 'select' | 'play' | 'settings';
export type ScoreFontSize = 'small' | 'medium' | 'large';
export type Handedness = 'right' | 'left';
export type TempoTier = 'beginner' | 'practice' | 'performance';

export const TEMPO_TIER_CONFIG: Record<TempoTier, { label: string; ratio: number }> = {
  beginner: { label: '初学', ratio: 0.6 },
  practice: { label: '练习', ratio: 0.8 },
  performance: { label: '演奏', ratio: 1.0 },
};

export const SCORE_FONT_ZOOM: Record<ScoreFontSize, number> = {
  small: 0.72,
  medium: 0.92,
  large: 1.16,
};

export interface PersistedSettings {
  harmonicaType: HarmonicaType;
  refA4: ReferencePitch;
  centsTolerance: number;
  rmsGate: number;
  clarityThreshold: number;
  tabStyle: TabNotationStyle;
  /** Sheet music zoom preset: small / medium / large */
  scoreFontSize: ScoreFontSize;
  /** Dominant hand layout preset: right (default) / left */
  handedness: Handedness;
  speedRate: number;
  dynamicHoldDuration: boolean;
  autoSkipOutOfRange: boolean;
  showMiniTunerInPlay: boolean;
  showSimButtonInPlay: boolean;
  keepScreenOnInPlay: boolean;
  orientationMode: ScreenOrientationMode;
  /** Active GM soundfont instrument id (or 'synth' for built-in Web Audio synth) */
  activeInstrumentId: string;
  /** User-configurable FluidR3_GM directory URL for on-demand offline download */
  soundfontBaseUrl: string;
}

const SETTINGS_STORAGE_KEY = 'harmonic_trainer_settings_v1';
const TUNER_THROTTLE_MS = 33;

function loadSettings(): PersistedSettings {
  const defaults: PersistedSettings = {
    harmonicaType: '12-hole',
    refA4: 440,
    centsTolerance: 18,
    rmsGate: 0.012,
    clarityThreshold: 0.92,
    tabStyle: 'paren',
    scoreFontSize: 'medium',
    handedness: 'right',
    speedRate: 1.0,
    dynamicHoldDuration: true,
    autoSkipOutOfRange: false,
    showMiniTunerInPlay: true,
    showSimButtonInPlay: true,
    keepScreenOnInPlay: true,
    orientationMode: loadSavedOrientationMode(),
    activeInstrumentId: 'harmonica',
    soundfontBaseUrl: 'https://gleitz.github.io/midi-js-soundfonts/FluidR3_GM',
  };

  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<PersistedSettings>;
    return { ...defaults, ...parsed };
  } catch {
    return defaults;
  }
}

export interface TrainerContextValue {
  // Navigation
  page: AppPage;
  setPage: (p: AppPage) => void;

  // Settings
  settings: PersistedSettings;
  updateSettings: (partial: Partial<PersistedSettings>) => void;

  // Score & Optimization
  selectedSampleId: string;
  customFileName: string | null;
  parsedScore: ParsedScore | null;
  optimizedNotes: ParsedNote[];
  rangeAnalysis: RangeAnalysis;
  renderedXml: string;
  transposeSemitones: number;
  overrides: Record<string, TabOption>;
  selectSample: (sampleId: string) => void;
  importScoreFile: (file: File) => Promise<void>;
  setSelectedPartId: (partId: string) => void;
  applyTranspose: (delta: number, absolute?: boolean) => void;
  selectTabOverride: (note: ParsedNote, opt: TabOption) => void;
  restoreAutoTab: (note: ParsedNote) => void;

  // Practice Mode & Controls
  mode: PracticeMode;
  setMode: (m: PracticeMode) => void;
  tempoTier: TempoTier;
  setTempoTier: (tier: TempoTier) => void;
  tempoBpm: number;
  effectiveTempoBpm: number;
  setTempoBpm: (bpm: number) => void;
  abLoop: ABLoopRange;
  setAbLoop: (loop: ABLoopRange) => void;
  activeNoteIndex: number;
  currentNote: ParsedNote | null;
  nextNote: ParsedNote | null;

  // Wait Mode
  waitSnapshot: WaitModeSnapshot;
  resetWaitMode: () => void;
  skipCurrentNote: () => void;
  jumpToNote: (note: ParsedNote) => void;

  // Play-Along Mode
  playAlongState: PlayAlongTickState;
  playAlongReport: PlayAlongReport | null;
  clearPlayAlongReport: () => void;
  startPlayAlong: () => Promise<void>;
  stopPlayAlong: () => void;

  // Audio & Calibration
  micActive: boolean;
  micError: string | null;
  clearMicError: () => void;
  toggleMic: () => Promise<void>;
  calibrating: boolean;
  calibProgress: number;
  calibResult: NoiseCalibrationResult | null;
  clearCalibResult: () => void;
  startCalibration: () => Promise<void>;
  tunerFrame: PitchFrame | null;
  previewHole: (hole: number) => void;
  playCurrentReferenceNote: () => void;
  simulateCorrectNote: () => void;
  evictSoundFontCache: (id: string) => void;
  clearSoundFontCache: () => void;
}

const TrainerContext = createContext<TrainerContextValue | null>(null);

export const TrainerProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  // Default to Select page on launch so user picks a piece cleanly, then enters Play page
  const [page, setPage] = useState<AppPage>('select');
  const [settings, setSettings] = useState<PersistedSettings>(loadSettings);

  // Score state
  const [selectedSampleId, setSelectedSampleId] = useState<string>(SAMPLE_SCORES[0].id);
  const [customFileName, setCustomFileName] = useState<string | null>(null);
  const [originalXml, setOriginalXml] = useState<string>(SAMPLE_SCORES[0].xml);
  const [selectedPartId, setSelectedPartIdState] = useState<string | undefined>(undefined);
  const [transposeSemitones, setTransposeSemitones] = useState<number>(0);
  const [overrides, setOverrides] = useState<Record<string, TabOption>>({});

  // Mode, Tempo & AB loop
  const [mode, setModeState] = useState<PracticeMode>('wait');
  const [tempoTier, setTempoTierState] = useState<TempoTier>('practice');
  const [tempoBpm, setTempoBpmState] = useState<number>(Math.round(96 * TEMPO_TIER_CONFIG.practice.ratio));
  const [abLoop, setAbLoop] = useState<ABLoopRange>({
    enabled: false,
    startMeasure: 1,
    endMeasure: 4,
  });

  // Audio & Calibration
  const [micActive, setMicActive] = useState<boolean>(false);
  const [micError, setMicError] = useState<string | null>(null);
  const [calibrating, setCalibrating] = useState<boolean>(false);
  const [calibProgress, setCalibProgress] = useState<number>(0);
  const [calibResult, setCalibResult] = useState<NoiseCalibrationResult | null>(null);
  const [tunerFrame, setTunerFrame] = useState<PitchFrame | null>(null);

  // Wait Mode snapshot
  const [waitSnapshot, setWaitSnapshot] = useState<WaitModeSnapshot>({
    state: 'IDLE',
    currentNoteIndex: 0,
    holdProgress: 0,
    isCompleted: false,
    lastCentsError: null,
    lastDetectedMidi: null,
  });

  // Play-Along state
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

  // Engine refs
  const audioEngineRef = useRef<HarmonicaAudioEngine | null>(null);
  const calibratorRef = useRef<NoiseCalibrator>(new NoiseCalibrator());
  const waitFsmRef = useRef<WaitModeFSM | null>(null);
  const playAlongRef = useRef<PlayAlongEngine | null>(null);
  const modeRef = useRef<PracticeMode>(mode);
  const lastTunerEmitRef = useRef<number>(0);
  const rafIdRef = useRef<number | null>(null);

  modeRef.current = mode;

  // Apply screen orientation on startup & whenever orientationMode changes
  useEffect(() => {
    applyScreenOrientation(settings.orientationMode);
  }, [settings.orientationMode]);

  // Persist settings to localStorage
  const updateSettings = useCallback((partial: Partial<PersistedSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...partial };
      try {
        window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }, []);

  // Score pipeline
  const activeXml = useMemo(
    () => transposeMusicXML(originalXml, transposeSemitones),
    [originalXml, transposeSemitones]
  );

  const parsedScore = useMemo(() => {
    try {
      return parseMusicXML(activeXml, settings.harmonicaType, selectedPartId);
    } catch {
      return null;
    }
  }, [activeXml, settings.harmonicaType, selectedPartId]);

  const optimizedNotes = useMemo(() => {
    if (!parsedScore) return [];
    return optimizeHarmonicaTabs(parsedScore.notes, overrides);
  }, [parsedScore, overrides]);

  const rangeAnalysis = useMemo(
    () => analyzeScoreRange(optimizedNotes, settings.harmonicaType),
    [optimizedNotes, settings.harmonicaType]
  );

  const renderedXml = useMemo(() => {
    if (!parsedScore) return activeXml;
    return injectTabsIntoMusicXML(activeXml, optimizedNotes, {
      partId: parsedScore.selectedPartId,
      mode: 'replace',
      style: settings.tabStyle,
    });
  }, [activeXml, optimizedNotes, parsedScore, settings.tabStyle]);

  const activeNoteIndex =
    mode === 'play-along' && playAlongState.phase !== 'idle'
      ? playAlongState.activeNoteIndex
      : waitSnapshot.currentNoteIndex;

  const currentNote = optimizedNotes[activeNoteIndex] || null;
  const nextNote = optimizedNotes[activeNoteIndex + 1] || null;

  // Sync base tempoBpm whenever a new score loads (never overwritten by tempoTier)
  useEffect(() => {
    if (!parsedScore?.tempoBpm) return;
    setTempoBpmState(Math.max(40, Math.min(240, Math.round(parsedScore.tempoBpm))));
  }, [selectedSampleId, parsedScore?.tempoBpm]);

  const effectiveTempoBpm = useMemo(
    () =>
      Math.max(
        24,
        Math.min(240, Math.round(tempoBpm * TEMPO_TIER_CONFIG[tempoTier].ratio))
      ),
    [tempoBpm, tempoTier]
  );

  const setTempoTier = useCallback((tier: TempoTier) => {
    setTempoTierState(tier);
  }, []);

  const setTempoBpm = useCallback((bpm: number) => {
    setTempoBpmState(Math.max(40, Math.min(240, Math.round(bpm))));
  }, []);

  // Keep AB loop bounds valid
  useEffect(() => {
    if (!parsedScore) return;
    setAbLoop((prev) => ({
      enabled: prev.enabled,
      startMeasure: Math.min(prev.startMeasure, parsedScore.totalMeasures),
      endMeasure: Math.min(Math.max(prev.endMeasure, prev.startMeasure), parsedScore.totalMeasures),
    }));
  }, [parsedScore?.totalMeasures]);

  // Rebuild WaitModeFSM only on structural pitch changes
  const pitchStructureKey = useMemo(
    () =>
      `${selectedSampleId}|${transposeSemitones}|${settings.harmonicaType}|${selectedPartId || ''}|${
        parsedScore?.notes.length || 0
      }`,
    [
      selectedSampleId,
      transposeSemitones,
      settings.harmonicaType,
      selectedPartId,
      parsedScore?.notes.length,
    ]
  );

  useEffect(() => {
    if (!parsedScore) return;
    const fsm = new WaitModeFSM(parsedScore.notes, {
      rmsGate: settings.rmsGate,
      clarityThreshold: settings.clarityThreshold,
      centsTolerance: settings.centsTolerance,
      holdDurationMs: 180,
      reattackDipRatio: 0.45,
      refA4: settings.refA4,
      tempoBpm: effectiveTempoBpm,
      dynamicHoldDuration: settings.dynamicHoldDuration,
      autoSkipOutOfRange: settings.autoSkipOutOfRange,
    });
    fsm.setABLoop(abLoop);
    waitFsmRef.current = fsm;
    setWaitSnapshot(fsm.getSnapshot());

    if (playAlongRef.current) {
      playAlongRef.current.stop();
      setPlayAlongState((prev) => ({ ...prev, phase: 'idle' }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pitchStructureKey]);

  // Hot-update FSM & Play-Along parameters
  useEffect(() => {
    waitFsmRef.current?.updateConfig({
      rmsGate: settings.rmsGate,
      clarityThreshold: settings.clarityThreshold,
      centsTolerance: settings.centsTolerance,
      refA4: settings.refA4,
      tempoBpm: effectiveTempoBpm,
      dynamicHoldDuration: settings.dynamicHoldDuration,
      autoSkipOutOfRange: settings.autoSkipOutOfRange,
    });
    playAlongRef.current?.updateConfig({
      rmsGate: settings.rmsGate,
      clarityThreshold: settings.clarityThreshold,
      centsTolerance: settings.centsTolerance,
      refA4: settings.refA4,
    });
  }, [
    settings.rmsGate,
    settings.clarityThreshold,
    settings.centsTolerance,
    settings.refA4,
    effectiveTempoBpm,
    settings.dynamicHoldDuration,
    settings.autoSkipOutOfRange,
  ]);

  useEffect(() => {
    waitFsmRef.current?.setABLoop(abLoop);
    playAlongRef.current?.setABLoop(abLoop);
    if (waitFsmRef.current) {
      setWaitSnapshot(waitFsmRef.current.getSnapshot());
    }
  }, [abLoop]);

  // Initialize AudioEngine singleton
  useEffect(() => {
    const engine = new HarmonicaAudioEngine();
    audioEngineRef.current = engine;

    const unsubscribe = engine.addListener((frame) => {
      if (calibratorRef.current.isActive()) {
        const { progress, result } = calibratorRef.current.feed(frame.rms, frame.timestampMs);
        setCalibProgress(progress);
        if (result) {
          setCalibrating(false);
          setCalibResult(result);
          updateSettings({ rmsGate: result.rmsGate });
          waitFsmRef.current?.updateRmsGate(result.rmsGate);
        }
      }

      if (modeRef.current === 'wait' && waitFsmRef.current) {
        const { snapshot } = waitFsmRef.current.processFrame(frame);
        setWaitSnapshot(snapshot);
      } else if (modeRef.current === 'play-along' && playAlongRef.current) {
        playAlongRef.current.processPitchFrame(frame);
      }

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
  }, [updateSettings]);

  useEffect(() => {
    audioEngineRef.current?.setHarmonicaType(settings.harmonicaType);
  }, [settings.harmonicaType]);

  useEffect(() => {
    audioEngineRef.current?.setInstrument(settings.activeInstrumentId);
  }, [settings.activeInstrumentId]);

  // Play-Along loop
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

  const stopPlayAlong = useCallback(() => {
    playAlongRef.current?.stop();
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    setPlayAlongState((prev) => ({ ...prev, phase: 'idle', countInRemaining: 0 }));
  }, []);

  const setMode = useCallback(
    (m: PracticeMode) => {
      if (m === 'wait') stopPlayAlong();
      setModeState(m);
    },
    [stopPlayAlong]
  );

  const toggleMic = useCallback(async () => {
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
        await engine.start(settings.harmonicaType);
        setMicActive(true);
      } catch (err) {
        setMicError(err instanceof Error ? err.message : '无法开启麦克风，请检查录音权限。');
      }
    }
  }, [micActive, settings.harmonicaType]);

  const startCalibration = useCallback(async () => {
    const engine = audioEngineRef.current;
    if (!engine) return;
    setMicError(null);

    if (!micActive) {
      try {
        await engine.start(settings.harmonicaType);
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
  }, [micActive, settings.harmonicaType]);

  const startPlayAlong = useCallback(async () => {
    if (!parsedScore || optimizedNotes.length === 0) return;
    const audio = audioEngineRef.current;
    if (!audio) return;

    if (!micActive) {
      try {
        await audio.start(settings.harmonicaType);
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
        baseBpm: effectiveTempoBpm,
        speedRate: 1.0,
        beatsPerMeasure: parsedScore.beatsPerMeasure,
        countInBeats: parsedScore.beatsPerMeasure,
        rmsGate: settings.rmsGate,
        clarityThreshold: settings.clarityThreshold,
        centsTolerance: settings.centsTolerance,
        refA4: settings.refA4,
      },
      abLoop
    );
    playAlongRef.current = pa;
    const initialState = pa.start(audio.getAudioTimeMs());
    setPlayAlongState(initialState);
    startPlayAlongLoop();
  }, [parsedScore, optimizedNotes, micActive, settings, tempoBpm, abLoop, startPlayAlongLoop]);

  const selectSample = useCallback((sampleId: string) => {
    const found = SAMPLE_SCORES.find((s) => s.id === sampleId);
    if (!found) return;
    setSelectedSampleId(found.id);
    setCustomFileName(null);
    setOriginalXml(found.xml);
    setSelectedPartIdState(undefined);
    setTransposeSemitones(0);
    setOverrides({});
    setPlayAlongReport(null);
  }, []);

  const importScoreFile = useCallback(async (file: File) => {
    const xml = await loadMusicXMLFile(file);
    setSelectedSampleId(`file:${file.name}:${Date.now()}`);
    setCustomFileName(file.name);
    setOriginalXml(xml);
    setSelectedPartIdState(undefined);
    setTransposeSemitones(0);
    setOverrides({});
    setPlayAlongReport(null);
  }, []);

  const setSelectedPartId = useCallback((partId: string) => {
    setSelectedPartIdState(partId);
    setOverrides({});
  }, []);

  const applyTranspose = useCallback(
    (delta: number, absolute = false) => {
      setTransposeSemitones((prev) => {
        const next = absolute ? delta : prev + delta;
        return Math.max(-24, Math.min(24, next));
      });
      setOverrides({});
    },
    []
  );

  const selectTabOverride = useCallback((note: ParsedNote, opt: TabOption) => {
    const key = note.writtenBeat.toFixed(4);
    setOverrides((prev) => ({ ...prev, [key]: opt }));
  }, []);

  const restoreAutoTab = useCallback((note: ParsedNote) => {
    const key = note.writtenBeat.toFixed(4);
    setOverrides((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }, []);

  const resetWaitMode = useCallback(() => {
    if (waitFsmRef.current) {
      setWaitSnapshot(waitFsmRef.current.reset());
    }
  }, []);

  const skipCurrentNote = useCallback(() => {
    if (waitFsmRef.current) {
      setWaitSnapshot(waitFsmRef.current.skipCurrentNote());
    }
  }, []);

  const jumpToNote = useCallback((note: ParsedNote) => {
    if (waitFsmRef.current) {
      setWaitSnapshot(waitFsmRef.current.jumpToNote(note.index));
    }
  }, []);

  const previewHole = useCallback(
    (hole: number) => {
      const holeInfo = getHoleNotes(settings.harmonicaType, hole);
      const midiToPlay =
        currentNote && currentNote.activeTab?.hole === hole ? currentNote.midi : holeInfo.blow;
      audioEngineRef.current?.playReferenceNote(midiToPlay, settings.refA4, 0.45);
    },
    [settings.harmonicaType, settings.refA4, currentNote]
  );

  const playCurrentReferenceNote = useCallback(() => {
    if (!currentNote) return;
    const beatSec = 60 / Math.max(24, Math.min(240, effectiveTempoBpm));
    const durationSec = Math.max(0.12, currentNote.durationBeats * beatSec * 0.94);
    audioEngineRef.current?.playReferenceNote(currentNote.midi, settings.refA4, durationSec);
  }, [currentNote, settings.refA4, effectiveTempoBpm]);

  const simulateCorrectNote = useCallback(() => {
    if (!currentNote || !audioEngineRef.current) return;
    const beatSec = 60 / Math.max(24, Math.min(240, effectiveTempoBpm));
    const durationSec = Math.max(0.12, currentNote.durationBeats * beatSec * 0.94);
    audioEngineRef.current.playReferenceNote(currentNote.midi, settings.refA4, durationSec);
    audioEngineRef.current.emitSimulatedNote(
      currentNote.midi,
      settings.refA4,
      durationSec * 1000
    );
  }, [currentNote, settings.refA4, effectiveTempoBpm]);

  const value: TrainerContextValue = {
    page,
    setPage,
    settings,
    updateSettings,
    selectedSampleId,
    customFileName,
    parsedScore,
    optimizedNotes,
    rangeAnalysis,
    renderedXml,
    transposeSemitones,
    overrides,
    selectSample,
    importScoreFile,
    setSelectedPartId,
    applyTranspose,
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
    clearPlayAlongReport: () => setPlayAlongReport(null),
    startPlayAlong,
    stopPlayAlong,
    micActive,
    micError,
    clearMicError: () => setMicError(null),
    toggleMic,
    calibrating,
    calibProgress,
    calibResult,
    clearCalibResult: () => setCalibResult(null),
    startCalibration,
    tunerFrame,
    previewHole,
    playCurrentReferenceNote,
    simulateCorrectNote,
    evictSoundFontCache: (id: string) => audioEngineRef.current?.evictInstrument(id),
    clearSoundFontCache: () => audioEngineRef.current?.clearSamplerCache(),
  };

  return <TrainerContext.Provider value={value}>{children}</TrainerContext.Provider>;
};

export function useTrainer(): TrainerContextValue {
  const ctx = useContext(TrainerContext);
  if (!ctx) throw new Error('useTrainer must be used inside TrainerProvider');
  return ctx;
}
