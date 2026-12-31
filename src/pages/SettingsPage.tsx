import React from 'react';
import { ReferencePitch, TabNotationStyle } from '../types/music';
import { ScreenOrientationMode } from '../core/orientation';
import { Handedness, ScoreFontSize, useTrainer } from '../context/TrainerContext';
import { HarmonicaTuner } from '../components/HarmonicaTuner';
import { SoundFontManagerCard } from '../components/SoundFontManagerCard';
import { AppUpdateCard } from '../components/AppUpdateCard';
import './SettingsPage.css';

const ORIENTATION_OPTIONS: Array<{ value: ScreenOrientationMode; label: string }> = [
  { value: 'landscape', label: '横屏（推荐）' },
  { value: 'portrait', label: '竖屏' },
  { value: 'auto', label: '跟随系统' },
];

const HANDEDNESS_OPTIONS: Array<{ value: Handedness; label: string }> = [
  { value: 'right', label: '右手惯用（默认）' },
  { value: 'left', label: '左手惯用' },
];

const FONT_SIZE_OPTIONS: Array<{ value: ScoreFontSize; label: string }> = [
  { value: 'small', label: '小' },
  { value: 'medium', label: '中（默认）' },
  { value: 'large', label: '大' },
];

export const SettingsPage: React.FC = () => {
  const {
    setPage,
    settings,
    updateSettings,
    transposeSemitones,
    applyTranspose,
    tunerFrame,
    calibrating,
    calibProgress,
    calibResult,
    clearCalibResult,
    startCalibration,
    micActive,
    toggleMic,
    evictSoundFontCache,
    clearSoundFontCache,
  } = useTrainer();

  return (
    <div className="set-page" data-handed={settings.handedness}>
      <header className="set-header">
        <div className="set-header-left">
          <button type="button" className="set-back-btn" onClick={() => setPage('select')}>
            ← 选曲
          </button>
          <h1>设置</h1>
        </div>
        <button type="button" className="set-play-btn" onClick={() => setPage('play')}>
          返回演奏 →
        </button>
      </header>

      <main className="set-grid">
        {/* Card 1: Screen Orientation & Display */}
        <section className="set-card">
          <h2>屏幕方向与演奏显示</h2>

          <div className="set-item">
            <div>
              <strong>屏幕方向</strong>
              <small>安卓端默认横屏，适合横向乐谱与 12/16 孔口琴</small>
            </div>
            <div className="set-seg">
              {ORIENTATION_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  className={settings.orientationMode === opt.value ? 'active' : ''}
                  onClick={() => updateSettings({ orientationMode: opt.value })}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="set-item">
            <div>
              <strong>惯用手（左右手）</strong>
              <small>高频按钮（识音、升降调、开始演奏）自动靠向惯用手拇指区</small>
            </div>
            <div className="set-seg">
              {HANDEDNESS_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  className={settings.handedness === opt.value ? 'active' : ''}
                  onClick={() => updateSettings({ handedness: opt.value })}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="set-item">
            <div>
              <strong>曲谱字体大小</strong>
              <small>调节演奏页五线谱与吹吸标注的显示缩放</small>
            </div>
            <div className="set-seg">
              {FONT_SIZE_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  className={settings.scoreFontSize === opt.value ? 'active' : ''}
                  onClick={() => updateSettings({ scoreFontSize: opt.value })}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <label className="set-toggle-row">
            <span>
              <strong>演奏页显示顶部迷你调音条</strong>
              <small>单行显示实时音名与音分偏差</small>
            </span>
            <input
              type="checkbox"
              checked={settings.showMiniTunerInPlay}
              onChange={(e) => updateSettings({ showMiniTunerInPlay: e.target.checked })}
            />
          </label>

          <label className="set-toggle-row">
            <span>
              <strong>演奏页显示「模拟吹奏」按钮</strong>
              <small>手边无口琴时用于测试推进逻辑</small>
            </span>
            <input
              type="checkbox"
              checked={settings.showSimButtonInPlay}
              onChange={(e) => updateSettings({ showSimButtonInPlay: e.target.checked })}
            />
          </label>

          <label className="set-toggle-row">
            <span>
              <strong>演奏界面保持屏幕常亮</strong>
              <small>进入演奏页时不自动息屏（离开后恢复）</small>
            </span>
            <input
              type="checkbox"
              checked={settings.keepScreenOnInPlay}
              onChange={(e) => updateSettings({ keepScreenOnInPlay: e.target.checked })}
            />
          </label>
        </section>

        {/* Card 2: Harmonica & Transposition */}
        <section className="set-card">
          <h2>口琴规格与乐谱标注</h2>

          <div className="set-item">
            <div>
              <strong>半音阶口琴规格</strong>
              <small>自动切换音域映射与麦克风带通滤波频段</small>
            </div>
            <div className="set-seg">
              <button
                type="button"
                className={settings.harmonicaType === '12-hole' ? 'active' : ''}
                onClick={() => updateSettings({ harmonicaType: '12-hole' })}
              >
                12 孔 (C4–C#7)
              </button>
              <button
                type="button"
                className={settings.harmonicaType === '16-hole' ? 'active' : ''}
                onClick={() => updateSettings({ harmonicaType: '16-hole' })}
              >
                16 孔 (C3–C#7)
              </button>
            </div>
          </div>

          <div className="set-item">
            <div>
              <strong>标准音高 (A4)</strong>
              <small>适配 Hohner / Suzuki 等不同出厂定音</small>
            </div>
            <div className="set-seg">
              {([440, 442, 443] as ReferencePitch[]).map((hz) => (
                <button
                  key={hz}
                  type="button"
                  className={settings.refA4 === hz ? 'active' : ''}
                  onClick={() => updateSettings({ refA4: hz })}
                >
                  {hz} Hz
                </button>
              ))}
            </div>
          </div>

          <div className="set-item">
            <div>
              <strong>吸气谱面标注风格</strong>
            </div>
            <div className="set-seg">
              {(['paren', 'minus'] as TabNotationStyle[]).map((style) => (
                <button
                  key={style}
                  type="button"
                  className={settings.tabStyle === style ? 'active' : ''}
                  onClick={() => updateSettings({ tabStyle: style })}
                >
                  {style === 'paren' ? '(4) 括号' : '(-4) 负号'}
                </button>
              ))}
            </div>
          </div>

          <div className="set-item">
            <div>
              <strong>当前曲目移调 ({transposeSemitones >= 0 ? `+${transposeSemitones}` : transposeSemitones} 半音)</strong>
              <small>±8度为无损八度平移，保留原调号</small>
            </div>
            <div className="set-tr-btns">
              <button type="button" onClick={() => applyTranspose(-12)}>-8度</button>
              <button type="button" onClick={() => applyTranspose(-1)}>-1</button>
              <button type="button" onClick={() => applyTranspose(0, true)}>原调</button>
              <button type="button" onClick={() => applyTranspose(1)}>+1</button>
              <button type="button" onClick={() => applyTranspose(12)}>+8度</button>
            </div>
          </div>
        </section>

        {/* Card 3: Audio, Tuner & Noise Calibration */}
        <section className="set-card set-card-wide">
          <div className="set-card-head">
            <h2>麦克风识音、调音诊断与底噪校准</h2>
            <div className="set-head-btns">
              <button
                type="button"
                className={`set-action-btn ${micActive ? 'live' : ''}`}
                onClick={toggleMic}
              >
                {micActive ? '● 麦克风监听中' : '开启麦克风测试'}
              </button>
              <button
                type="button"
                className="set-action-btn primary"
                disabled={calibrating}
                onClick={startCalibration}
              >
                {calibrating ? `采集中 ${Math.round(calibProgress * 100)}%` : '一键环境底噪校准'}
              </button>
            </div>
          </div>

          {calibResult && (
            <div className={`set-calib-banner ${calibResult.isTooNoisy ? 'warn' : 'ok'}`}>
              <span>
                {calibResult.isTooNoisy
                  ? `环境偏吵 (P90=${calibResult.p90})，建议移至安静环境。已更新 rmsGate = ${calibResult.rmsGate}。`
                  : `校准完成（${calibResult.sampleCount} 帧，P50=${calibResult.p50}，P90=${calibResult.p90}），rmsGate = ${calibResult.rmsGate}。`}
              </span>
              <button type="button" onClick={clearCalibResult}>
                知道了
              </button>
            </div>
          )}

          <HarmonicaTuner
            latestFrame={tunerFrame}
            rmsGate={settings.rmsGate}
            clarityThreshold={settings.clarityThreshold}
            refA4={settings.refA4}
            onRefA4Change={(ref) => updateSettings({ refA4: ref })}
          />

          <div className="set-subgrid">
            <div className="set-item">
              <div>
                <strong>音准容差</strong>
              </div>
              <select
                value={settings.centsTolerance}
                onChange={(e) => updateSettings({ centsTolerance: parseInt(e.target.value, 10) })}
              >
                <option value={45}>新手 ±45¢</option>
                <option value={35}>宽松 ±35¢</option>
                <option value={25}>标准 ±25¢</option>
                <option value={18}>默认精确 ±18¢</option>
                <option value={12}>极严 ±12¢</option>
              </select>
            </div>

            <div className="set-item">
              <div>
                <strong>纯净度门限 Clarity</strong>
              </div>
              <select
                value={settings.clarityThreshold}
                onChange={(e) => updateSettings({ clarityThreshold: parseFloat(e.target.value) })}
              >
                <option value={0.78}>高音宽松 ≥ 0.78</option>
                <option value={0.85}>标准 ≥ 0.85</option>
                <option value={0.9}>较严 ≥ 0.90</option>
                <option value={0.92}>默认高精 ≥ 0.92</option>
                <option value={0.95}>极严抗噪 ≥ 0.95</option>
              </select>
            </div>

            <div className="set-item">
              <div>
                <strong>跟节奏默认倍速 ({settings.speedRate.toFixed(1)}x)</strong>
              </div>
              <input
                type="range"
                min={0.5}
                max={1.2}
                step={0.1}
                value={settings.speedRate}
                onChange={(e) => updateSettings({ speedRate: parseFloat(e.target.value) })}
              />
            </div>

            <label className="set-toggle-row">
              <span>
                <strong>按音长判定保持时长</strong>
                <small>按乐谱时值吹满约50%（短音最低 90ms）</small>
              </span>
              <input
                type="checkbox"
                checked={settings.dynamicHoldDuration}
                onChange={(e) => updateSettings({ dynamicHoldDuration: e.target.checked })}
              />
            </label>

            <label className="set-toggle-row">
              <span>
                <strong>超音域音符自动跳过</strong>
                <small>跟音模式遇到当前口琴吹不到的音自动跳过</small>
              </span>
              <input
                type="checkbox"
                checked={settings.autoSkipOutOfRange}
                onChange={(e) => updateSettings({ autoSkipOutOfRange: e.target.checked })}
              />
            </label>
          </div>
        </section>

        {/* Card 4: On-Demand Offline SoundFont Manager */}
        <SoundFontManagerCard
          activeInstrumentId={settings.activeInstrumentId}
          soundfontBaseUrl={settings.soundfontBaseUrl}
          onSelectInstrument={(id) => updateSettings({ activeInstrumentId: id })}
          onChangeBaseUrl={(url) => updateSettings({ soundfontBaseUrl: url })}
          onEvictInstrument={evictSoundFontCache}
          onClearSamplerCache={clearSoundFontCache}
        />

        {/* Card 5: In-App Auto-Update from GitHub Releases */}
        <AppUpdateCard />
      </main>
    </div>
  );
};
