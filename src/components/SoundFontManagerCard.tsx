import React, { useCallback, useEffect, useRef, useState } from 'react';
import { RECOMMENDED_PACK_IDS, SOUNDFONT_CATALOG } from '../core/soundfont-catalog';
import {
  clearAllStoredSoundFonts,
  deleteStoredSoundFont,
  downloadSoundFontInstrument,
  formatBytes,
  listStoredSoundFonts,
  StoredSoundFontMeta,
} from '../core/soundfont-store';
import './SoundFontManagerCard.css';

interface SoundFontManagerCardProps {
  activeInstrumentId: string;
  soundfontBaseUrl: string;
  onSelectInstrument: (id: string) => void;
  onChangeBaseUrl: (url: string) => void;
  onEvictInstrument: (id: string) => void;
  onClearSamplerCache: () => void;
}

export const SoundFontManagerCard: React.FC<SoundFontManagerCardProps> = ({
  activeInstrumentId,
  soundfontBaseUrl,
  onSelectInstrument,
  onChangeBaseUrl,
  onEvictInstrument,
  onClearSamplerCache,
}) => {
  const [stored, setStored] = useState<Record<string, StoredSoundFontMeta>>({});
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [batchProgress, setBatchProgress] = useState<{
    done: number;
    total: number;
    currentName: string;
  } | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const refreshStored = useCallback(async () => {
    const map = await listStoredSoundFonts();
    setStored(map);
  }, []);

  useEffect(() => {
    void refreshStored();
  }, [refreshStored]);

  const totalBytes = Object.values(stored).reduce((sum, item) => sum + item.sizeBytes, 0);
  const storedCount = Object.keys(stored).length;

  const isBusy = Boolean(downloadingId || batchProgress);

  const handleCancel = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setDownloadingId(null);
    setBatchProgress(null);
    setStatusMsg('已取消下载。');
  };

  const handleDownloadOne = async (id: string, name: string) => {
    setErrorMsg(null);
    setStatusMsg(null);
    const trimmed = soundfontBaseUrl.trim();
    if (!trimmed) {
      setErrorMsg('请先在上方填写音色源地址（FluidR3_GM 目录 URL）。');
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setDownloadingId(id);

    try {
      const meta = await downloadSoundFontInstrument(trimmed, id, controller.signal);
      setStored((prev) => ({ ...prev, [id]: meta }));
      onEvictInstrument(id);
      onSelectInstrument(id);
      setStatusMsg(`已下载并启用「${name}」（${formatBytes(meta.sizeBytes)}）。`);
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setErrorMsg(err instanceof Error ? err.message : `下载失败：${name}`);
      }
    } finally {
      setDownloadingId(null);
      abortRef.current = null;
    }
  };

  const handleDownloadBatch = async (ids: string[], label: string) => {
    setErrorMsg(null);
    setStatusMsg(null);
    const trimmed = soundfontBaseUrl.trim();
    if (!trimmed) {
      setErrorMsg('请先在上方填写音色源地址（FluidR3_GM 目录 URL）。');
      return;
    }

    const missing = ids.filter((id) => !stored[id]);
    if (missing.length === 0) {
      setStatusMsg(`${label}已全部下载至本地缓存。`);
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    let successCount = 0;

    for (let i = 0; i < missing.length; i++) {
      if (controller.signal.aborted) break;
      const id = missing[i];
      const item = SOUNDFONT_CATALOG.find((x) => x.id === id);
      const name = item?.name || id;
      setBatchProgress({ done: i, total: missing.length, currentName: name });
      try {
        const meta = await downloadSoundFontInstrument(trimmed, id, controller.signal);
        setStored((prev) => ({ ...prev, [id]: meta }));
        onEvictInstrument(id);
        successCount++;
      } catch (err) {
        if ((err as Error).name === 'AbortError') break;
        setErrorMsg(err instanceof Error ? err.message : `下载中断于：${name}`);
        break;
      }
    }

    setBatchProgress(null);
    abortRef.current = null;
    if (successCount > 0) {
      setStatusMsg(`${label}已完成 ${successCount}/${missing.length} 个乐器缓存。`);
      if (missing.includes('harmonica')) {
        onSelectInstrument('harmonica');
      }
    }
  };

  const handleDeleteOne = async (id: string) => {
    await deleteStoredSoundFont(id);
    onEvictInstrument(id);
    setStored((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    if (activeInstrumentId === id) {
      onSelectInstrument('synth');
    }
  };

  const handleClearAll = async () => {
    await clearAllStoredSoundFonts();
    onClearSamplerCache();
    setStored({});
    if (activeInstrumentId !== 'synth') {
      onSelectInstrument('synth');
    }
    setStatusMsg('已清空全部本地音色缓存，自动切换回内置合成音色。');
  };

  return (
    <section className="set-card set-card-wide">
      <div className="set-card-head">
        <div>
          <h2>参考音 / 模拟吹奏音色库（按需下载）</h2>
          <small className="sf-sub">
            安装包不内置大体积音色文件；下载后永久缓存于手机本地，离线可用（已缓存 {storedCount} 个 ·{' '}
            {formatBytes(totalBytes)}）
          </small>
        </div>
        <div className="set-head-btns">
          <button
            type="button"
            className={`set-action-btn ${activeInstrumentId === 'synth' ? 'live' : ''}`}
            onClick={() => onSelectInstrument('synth')}
          >
            {activeInstrumentId === 'synth' ? '● 使用内置合成' : '切回内置合成'}
          </button>
          <button
            type="button"
            className="set-action-btn primary"
            disabled={isBusy}
            onClick={() =>
              void handleDownloadBatch(RECOMMENDED_PACK_IDS, `推荐套装（${RECOMMENDED_PACK_IDS.length} 种）`)
            }
          >
            下载推荐套装
          </button>
          <button
            type="button"
            className="set-action-btn"
            disabled={isBusy}
            onClick={() =>
              void handleDownloadBatch(
                SOUNDFONT_CATALOG.map((x) => x.id),
                `全部乐器（${SOUNDFONT_CATALOG.length} 种）`
              )
            }
          >
            打包下载全部
          </button>
          {storedCount > 0 && (
            <button type="button" className="set-action-btn sf-danger" disabled={isBusy} onClick={() => void handleClearAll()}>
              清空缓存
            </button>
          )}
        </div>
      </div>

      <div className="sf-url-row">
        <label htmlFor="sf-base-url">音色源地址（FluidR3_GM 目录）</label>
        <input
          id="sf-base-url"
          type="url"
          value={soundfontBaseUrl}
          onChange={(e) => onChangeBaseUrl(e.target.value)}
          placeholder="填写 FluidR3_GM 音色目录 URL（如镜像地址末尾不带斜杠）"
        />
      </div>

      {batchProgress && (
        <div className="sf-progress-bar">
          <span>
            正在下载 {batchProgress.currentName}（{batchProgress.done + 1}/{batchProgress.total}）
          </span>
          <div className="sf-track">
            <div
              className="sf-fill"
              style={{ width: `${Math.round(((batchProgress.done + 0.5) / batchProgress.total) * 100)}%` }}
            />
          </div>
          <button type="button" onClick={handleCancel}>
            取消
          </button>
        </div>
      )}

      {errorMsg && <div className="sf-msg err">{errorMsg}</div>}
      {statusMsg && <div className="sf-msg ok">{statusMsg}</div>}

      <div className="sf-grid">
        {SOUNDFONT_CATALOG.map((item) => {
          const meta = stored[item.id];
          const isActive = activeInstrumentId === item.id && Boolean(meta);
          const isLoading = downloadingId === item.id;
          return (
            <div key={item.id} className={`sf-item ${isActive ? 'active' : ''}`}>
              <div className="sf-item-info">
                <strong>
                  #{item.gmProgram} {item.name}
                </strong>
                <small>
                  {item.category} ·{' '}
                  {meta ? `已缓存 ${formatBytes(meta.sizeBytes)}` : '未下载'}
                </small>
              </div>
              <div className="sf-item-actions">
                {meta ? (
                  <>
                    <button
                      type="button"
                      className={`sf-btn ${isActive ? 'using' : 'use'}`}
                      onClick={() => onSelectInstrument(item.id)}
                    >
                      {isActive ? '使用中' : '使用'}
                    </button>
                    <button
                      type="button"
                      className="sf-btn del"
                      disabled={isBusy}
                      onClick={() => void handleDeleteOne(item.id)}
                    >
                      删
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="sf-btn dl"
                    disabled={isBusy}
                    onClick={() => void handleDownloadOne(item.id, item.name)}
                  >
                    {isLoading ? '下载中...' : '下载'}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
};
