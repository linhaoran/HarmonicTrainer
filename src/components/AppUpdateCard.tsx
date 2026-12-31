import React, { useEffect, useState } from 'react';
import {
  checkForAppUpdate,
  downloadAndInstallUpdate,
  getLocalAppVersion,
  getSavedGitHubRepo,
  isNativeUpdaterAvailable,
  saveGitHubRepo,
  subscribeUpdateProgress,
  UpdateCheckResult,
  UpdateProgressEvent,
} from '../core/app-updater';
import './AppUpdateCard.css';

export const AppUpdateCard: React.FC = () => {
  const localVersion = getLocalAppVersion();
  const [repo, setRepo] = useState<string>(getSavedGitHubRepo);
  const [checking, setChecking] = useState(false);
  const [checkResult, setCheckResult] = useState<UpdateCheckResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<UpdateProgressEvent | null>(null);

  useEffect(() => {
    return subscribeUpdateProgress((evt) => {
      setProgress(evt);
    });
  }, []);

  const handleCheck = async () => {
    setError(null);
    setProgress(null);
    setChecking(true);
    try {
      saveGitHubRepo(repo);
      const res = await checkForAppUpdate(repo);
      setCheckResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : '检查更新失败');
      setCheckResult(null);
    } finally {
      setChecking(false);
    }
  };

  const handleInstall = () => {
    if (!checkResult?.remote.apkUrl) return;
    setError(null);
    const native = downloadAndInstallUpdate(checkResult.remote.apkUrl);
    if (native) {
      setProgress({ status: 'downloading', percent: 0, message: '正在连接下载…' });
    }
  };

  return (
    <section className="set-card upd-card">
      <div className="upd-header">
        <div>
          <h2>应用更新</h2>
          <p className="upd-sub">
            当前版本 <strong>v{localVersion.versionName}</strong>（Build #{localVersion.versionCode}）
          </p>
        </div>
        <button
          type="button"
          className="upd-btn upd-btn-primary"
          disabled={checking || progress?.status === 'downloading'}
          onClick={handleCheck}
        >
          {checking ? '检查中…' : '检查更新'}
        </button>
      </div>

      <div className="upd-repo-row">
        <label htmlFor="upd-repo-input">GitHub 仓库</label>
        <input
          id="upd-repo-input"
          type="text"
          value={repo}
          placeholder="例如：username/HarmonicTrainer"
          onChange={(e) => {
            setRepo(e.target.value);
            saveGitHubRepo(e.target.value);
          }}
        />
      </div>

      {error && <div className="upd-msg upd-error">{error}</div>}

      {checkResult && !checkResult.hasUpdate && (
        <div className="upd-msg upd-ok">
          已是最新版本（v{checkResult.remote.versionName} / Build #{checkResult.remote.versionCode}）。
        </div>
      )}

      {checkResult && checkResult.hasUpdate && (
        <div className="upd-available">
          <div className="upd-available-info">
            <strong>
              发现新版本：v{checkResult.remote.versionName}（Build #{checkResult.remote.versionCode}）
            </strong>
            {checkResult.remote.commitSha && (
              <small>Commit: {checkResult.remote.commitSha.slice(0, 7)}</small>
            )}
          </div>
          <button
            type="button"
            className="upd-btn upd-btn-accent"
            disabled={progress?.status === 'downloading'}
            onClick={handleInstall}
          >
            {isNativeUpdaterAvailable() ? '下载并安装' : '浏览器下载 APK'}
          </button>
        </div>
      )}

      {progress && (
        <div className="upd-progress-wrap">
          <div className="upd-progress-bar">
            <div
              className="upd-progress-fill"
              style={{ width: `${Math.max(0, Math.min(100, progress.percent))}%` }}
            />
          </div>
          <div className="upd-progress-text">
            {progress.status === 'downloading' && `正在下载 ${progress.percent}%…`}
            {progress.status === 'installing' && '下载完成，正在拉起系统安装界面…'}
            {progress.status === 'permission_required' &&
              '请在系统设置中允许本应用「安装未知应用」，返回后再点一次「下载并安装」。'}
            {progress.status === 'error' && `更新失败：${progress.message || '未知错误'}`}
          </div>
        </div>
      )}
    </section>
  );
};
