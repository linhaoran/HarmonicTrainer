import React, { useRef, useState } from 'react';
import { SAMPLE_SCORES } from '../core/sample-scores';
import { useTrainer } from '../context/TrainerContext';
import './SelectPage.css';

export const SelectPage: React.FC = () => {
  const {
    setPage,
    settings,
    updateSettings,
    selectedSampleId,
    customFileName,
    parsedScore,
    rangeAnalysis,
    transposeSemitones,
    selectSample,
    importScoreFile,
    setSelectedPartId,
    applyTranspose,
    mode,
    setMode,
  } = useTrainer();

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [importError, setImportError] = useState<string | null>(null);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportError(null);
    try {
      await importScoreFile(file);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : '乐谱文件解析失败');
    } finally {
      e.target.value = '';
    }
  };

  return (
    <div className="sel-page" data-handed={settings.handedness}>
      <header className="sel-header">
        <div className="sel-brand">
          <span className="sel-logo">♪</span>
          <div>
            <h1>HarmonicTrainer</h1>
            <p>半音阶口琴实时跟练</p>
          </div>
        </div>

        <div className="sel-header-actions">
          <div className="sel-seg" role="group" aria-label="口琴规格">
            <button
              type="button"
              className={settings.harmonicaType === '12-hole' ? 'active' : ''}
              onClick={() => updateSettings({ harmonicaType: '12-hole' })}
            >
              12 孔
            </button>
            <button
              type="button"
              className={settings.harmonicaType === '16-hole' ? 'active' : ''}
              onClick={() => updateSettings({ harmonicaType: '16-hole' })}
            >
              16 孔
            </button>
          </div>

          <button type="button" className="sel-nav-btn" onClick={() => setPage('settings')}>
            ⚙ 设置
          </button>

          <button type="button" className="sel-cta-sm" onClick={() => setPage('play')}>
            进入演奏 →
          </button>
        </div>
      </header>

      {importError && (
        <div className="sel-error">
          <span>{importError}</span>
          <button type="button" onClick={() => setImportError(null)}>
            关闭
          </button>
        </div>
      )}

      <main className="sel-grid">
        {/* Left: Built-in Library & Import */}
        <section className="sel-library">
          <div className="sel-section-title">选择练习曲目</div>

          <div className="sel-cards">
            {SAMPLE_SCORES.map((item) => {
              const active = selectedSampleId === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`sel-score-card ${active ? 'active' : ''}`}
                  onClick={() => selectSample(item.id)}
                >
                  <div className="sel-card-top">
                    <strong>{item.name}</strong>
                    {active && <span className="sel-card-check">已选中</span>}
                  </div>
                  <span className="sel-card-sub">{item.subtitle}</span>
                </button>
              );
            })}

            {customFileName && (
              <div className="sel-score-card active">
                <div className="sel-card-top">
                  <strong>{customFileName}</strong>
                  <span className="sel-card-check">已导入</span>
                </div>
                <span className="sel-card-sub">本地导入乐谱</span>
              </div>
            )}
          </div>

          <button
            type="button"
            className="sel-import-btn"
            onClick={() => fileInputRef.current?.click()}
          >
            <span className="sel-import-icon">＋</span>
            <span>
              <strong>导入本地乐谱</strong>
              <small>支持 MusicXML (.xml / .mxl) 与标准 MIDI (.mid)</small>
            </span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".xml,.musicxml,.mxl,.mid,.midi"
            style={{ display: 'none' }}
            onChange={handleFileChange}
          />
        </section>

        {/* Right: Current Score Preview & Start Performance */}
        <section className="sel-detail">
          <div className="sel-section-title">当前曲目配置</div>

          <div className="sel-detail-card">
            <div className="sel-detail-head">
              <h2>{parsedScore?.title || '未命名乐谱'}</h2>
              {parsedScore?.composer && <span className="sel-composer">{parsedScore.composer}</span>}
            </div>

            <div className="sel-meta-pills">
              <span>{parsedScore?.totalMeasures || 0} 小节</span>
              <span>{parsedScore?.notes.length || 0} 音符</span>
              <span>{parsedScore?.tempoBpm || 90} BPM</span>
              <span>
                {parsedScore?.beatsPerMeasure || 4}/{parsedScore?.beatType || 4} 拍
              </span>
              <span>
                字号{' '}
                {settings.scoreFontSize === 'small'
                  ? '小'
                  : settings.scoreFontSize === 'large'
                  ? '大'
                  : '中'}
              </span>
            </div>

            {/* Part selector when multi-track */}
            {parsedScore && parsedScore.parts.length > 1 && (
              <div className="sel-row">
                <label>选择声部轨道</label>
                <select
                  value={parsedScore.selectedPartId}
                  onChange={(e) => setSelectedPartId(e.target.value)}
                >
                  {parsedScore.parts.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Range check & quick transpose */}
            {!rangeAnalysis.isFullyPlayable ? (
              <div className="sel-range-warn">
                <div>
                  有 <strong>{rangeAnalysis.outOfRangeCount}</strong> 个音超出{' '}
                  {settings.harmonicaType === '12-hole' ? '12 孔' : '16 孔'} 音域
                </div>
                <button
                  type="button"
                  onClick={() => applyTranspose(rangeAnalysis.suggestedSemitones)}
                >
                  一键移调 ({rangeAnalysis.suggestedSemitones > 0 ? '+' : ''}
                  {rangeAnalysis.suggestedSemitones})
                </button>
              </div>
            ) : (
              <div className="sel-range-ok">
                ✓ 全部音符在 {settings.harmonicaType === '12-hole' ? '12 孔' : '16 孔'} 音域内
                {transposeSemitones !== 0 && (
                  <button
                    type="button"
                    className="sel-reset-tr"
                    onClick={() => applyTranspose(0, true)}
                  >
                    移调 {transposeSemitones > 0 ? `+${transposeSemitones}` : transposeSemitones} · 还原
                  </button>
                )}
              </div>
            )}

            {/* Always-visible Key & Octave transposition row */}
            <div className="sel-row">
              <label>
                升降 Key / 八度移位 (
                {transposeSemitones === 0
                  ? '原调'
                  : `${transposeSemitones > 0 ? '+' : ''}${transposeSemitones} 半音`}
                )
              </label>
              <div className="sel-tr-btns">
                <button
                  type="button"
                  disabled={transposeSemitones <= -24}
                  onClick={() => applyTranspose(-12)}
                >
                  -8度
                </button>
                <button
                  type="button"
                  disabled={transposeSemitones <= -24}
                  onClick={() => applyTranspose(-1)}
                >
                  Key-
                </button>
                <button
                  type="button"
                  className={transposeSemitones === 0 ? 'active' : ''}
                  onClick={() => applyTranspose(0, true)}
                >
                  原调
                </button>
                <button
                  type="button"
                  disabled={transposeSemitones >= 24}
                  onClick={() => applyTranspose(1)}
                >
                  Key+
                </button>
                <button
                  type="button"
                  disabled={transposeSemitones >= 24}
                  onClick={() => applyTranspose(12)}
                >
                  +8度
                </button>
              </div>
            </div>

            {/* Practice mode selection */}
            <div className="sel-row">
              <label>练习模式</label>
              <div className="sel-seg">
                <button
                  type="button"
                  className={mode === 'wait' ? 'active' : ''}
                  onClick={() => setMode('wait')}
                >
                  跟音模式 (Wait)
                </button>
                <button
                  type="button"
                  className={mode === 'play-along' ? 'active' : ''}
                  onClick={() => setMode('play-along')}
                >
                  跟节奏模式 (Play-Along)
                </button>
              </div>
            </div>

            <button
              type="button"
              className="sel-start-btn"
              disabled={!parsedScore || parsedScore.notes.length === 0}
              onClick={() => setPage('play')}
            >
              ▶ 开始演奏
            </button>
          </div>
        </section>
      </main>
    </div>
  );
};
