export interface LocalAppVersion {
  versionCode: number;
  versionName: string;
  isNativeAndroid: boolean;
}

export interface RemoteAppVersion {
  versionCode: number;
  versionName: string;
  commitSha?: string;
  builtAt?: string;
  notes?: string;
  apkUrl: string;
}

export interface UpdateCheckResult {
  local: LocalAppVersion;
  remote: RemoteAppVersion;
  hasUpdate: boolean;
}

export type UpdateProgressStatus =
  | 'downloading'
  | 'installing'
  | 'permission_required'
  | 'error';

export interface UpdateProgressEvent {
  status: UpdateProgressStatus;
  percent: number;
  message?: string;
}

interface HarmonicUpdaterBridge {
  getAppVersion?: () => string;
  downloadAndInstall?: (apkUrl: string) => void;
  setKeepScreenOn?: (keepOn: boolean) => void;
  fetchUrl?: (url: string, requestId: string) => void;
}

declare global {
  interface Window {
    HarmonicUpdater?: HarmonicUpdaterBridge;
  }
}

const DEFAULT_REPO = (import.meta.env.VITE_GITHUB_REPO as string | undefined) || '';
const RELEASE_BASE_URL = (import.meta.env.VITE_GITHUB_RELEASE_BASE_URL as string | undefined) || '';
const BUILD_VERSION_CODE = Number(import.meta.env.VITE_APP_VERSION_CODE || '1') || 1;
const BUILD_VERSION_NAME = (import.meta.env.VITE_APP_VERSION_NAME as string | undefined) || '1.1.0';
const REPO_STORAGE_KEY = 'harmonic_trainer_github_repo_v1';

export function getSavedGitHubRepo(): string {
  try {
    const saved = window.localStorage.getItem(REPO_STORAGE_KEY)?.trim();
    if (saved) return saved;
  } catch {
    // ignore storage errors
  }
  return DEFAULT_REPO;
}

export function saveGitHubRepo(repo: string): void {
  try {
    window.localStorage.setItem(REPO_STORAGE_KEY, repo.trim());
  } catch {
    // ignore storage errors
  }
}

export function getLocalAppVersion(): LocalAppVersion {
  const bridge = window.HarmonicUpdater;
  if (bridge && typeof bridge.getAppVersion === 'function') {
    try {
      const parsed = JSON.parse(bridge.getAppVersion()) as {
        versionCode?: number;
        versionName?: string;
      };
      return {
        versionCode: Number(parsed.versionCode || BUILD_VERSION_CODE) || BUILD_VERSION_CODE,
        versionName: parsed.versionName || BUILD_VERSION_NAME,
        isNativeAndroid: true,
      };
    } catch {
      // fall through to build-time env
    }
  }
  return {
    versionCode: BUILD_VERSION_CODE,
    versionName: BUILD_VERSION_NAME,
    isNativeAndroid: Boolean(bridge && typeof bridge.downloadAndInstall === 'function'),
  };
}

export function isNativeUpdaterAvailable(): boolean {
  return Boolean(window.HarmonicUpdater && typeof window.HarmonicUpdater.downloadAndInstall === 'function');
}

function buildManifestUrl(repoOverride?: string): string {
  const cleanedRepo = (repoOverride ?? getSavedGitHubRepo())
    .trim()
    .replace(/^https?:\/\/[^/]+\//i, '')
    .replace(/\/+$/, '');

  // If the user hasn't customized the repo, use the build-time release base URL injected by CI
  if (RELEASE_BASE_URL && (!cleanedRepo || cleanedRepo === DEFAULT_REPO)) {
    return `${RELEASE_BASE_URL.replace(/\/+$/, '')}/version.json?t=${Date.now()}`;
  }

  if (!cleanedRepo || !cleanedRepo.includes('/')) {
    throw new Error('请先填写 GitHub 仓库（格式：用户名/仓库名）');
  }

  const host = RELEASE_BASE_URL
    ? RELEASE_BASE_URL.replace(/^(https?:\/\/[^/]+)\/.*$/i, '$1')
    : '';
  if (!host) {
    throw new Error('当前构建未注入更新源地址，请使用 GitHub Actions 打包的 APK。');
  }
  return `${host}/${cleanedRepo}/releases/download/latest/version.json?t=${Date.now()}`;
}

function decodeBase64Utf8(b64: string): string {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return new TextDecoder('utf-8').decode(bytes);
}

async function fetchManifestText(url: string): Promise<{ ok: boolean; status: number; text: string }> {
  const bridge = window.HarmonicUpdater;
  if (bridge && typeof bridge.fetchUrl === 'function') {
    return new Promise((resolve, reject) => {
      const id = `upd_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const timer = window.setTimeout(() => {
        window.removeEventListener('app-update-fetch', handler);
        reject(new Error('检查更新超时，请检查网络连接'));
      }, 25000);

      const handler = (e: Event) => {
        const detail = (e as CustomEvent<{
          id: string;
          ok: boolean;
          status: number;
          bodyB64: string;
          error: string;
        }>).detail;
        if (!detail || detail.id !== id) return;
        window.clearTimeout(timer);
        window.removeEventListener('app-update-fetch', handler);
        if (detail.error) {
          reject(new Error(detail.error));
          return;
        }
        resolve({
          ok: detail.ok,
          status: detail.status,
          text: detail.bodyB64 ? decodeBase64Utf8(detail.bodyB64) : '',
        });
      };

      window.addEventListener('app-update-fetch', handler);
      bridge.fetchUrl!(url, id);
    });
  }

  const resp = await fetch(url, { cache: 'no-store' });
  const text = await resp.text();
  return { ok: resp.ok, status: resp.status, text };
}

export async function checkForAppUpdate(repoOverride?: string): Promise<UpdateCheckResult> {
  const manifestUrl = buildManifestUrl(repoOverride);
  const resp = await fetchManifestText(manifestUrl);
  if (resp.status === 404) {
    throw new Error('未找到 latest Release，请先推送一次代码等待 GitHub Actions 完成发布。');
  }
  if (!resp.ok) {
    throw new Error(`检查更新失败（HTTP ${resp.status}）`);
  }

  const remote = JSON.parse(resp.text) as RemoteAppVersion;
  if (!remote || typeof remote.versionCode !== 'number' || !remote.apkUrl) {
    throw new Error('远端 version.json 格式无效');
  }

  const local = getLocalAppVersion();
  return {
    local,
    remote,
    hasUpdate: remote.versionCode > local.versionCode,
  };
}

export function downloadAndInstallUpdate(apkUrl: string): boolean {
  if (isNativeUpdaterAvailable()) {
    window.HarmonicUpdater!.downloadAndInstall!(apkUrl);
    return true;
  }
  window.open(apkUrl, '_blank', 'noopener,noreferrer');
  return false;
}

export function subscribeUpdateProgress(
  handler: (evt: UpdateProgressEvent) => void
): () => void {
  const listener = (e: Event) => {
    const detail = (e as CustomEvent<UpdateProgressEvent>).detail;
    if (detail && detail.status) {
      handler(detail);
    }
  };
  window.addEventListener('app-update-progress', listener);
  return () => window.removeEventListener('app-update-progress', listener);
}
