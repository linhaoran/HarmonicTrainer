/**
 * Persistent Offline SoundFont Store (IndexedDB)
 *
 * Stores downloaded MIDI.js `*-mp3.js` instrument scripts inside the device's
 * WebView IndexedDB so they survive app restarts and overwrite installs,
 * while keeping the APK installer completely free of bulky audio blobs.
 */

const DB_NAME = 'harmonic_trainer_soundfonts_v1';
const STORE_NAME = 'instruments';
const DB_VERSION = 1;

export interface StoredSoundFontMeta {
  id: string;
  sizeBytes: number;
  updatedAt: number;
}

interface StoredSoundFontRecord extends StoredSoundFontMeta {
  scriptText: string;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('无法打开本地音色缓存数据库'));
  });
}

export async function listStoredSoundFonts(): Promise<Record<string, StoredSoundFontMeta>> {
  try {
    const db = await openDb();
    return new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const result: Record<string, StoredSoundFontMeta> = {};
        const rows = (req.result || []) as StoredSoundFontRecord[];
        for (const r of rows) {
          result[r.id] = {
            id: r.id,
            sizeBytes: r.sizeBytes || r.scriptText.length,
            updatedAt: r.updatedAt || 0,
          };
        }
        resolve(result);
      };
      req.onerror = () => resolve({});
    });
  } catch {
    return {};
  }
}

export async function loadStoredSoundFontScript(id: string): Promise<string | null> {
  try {
    const db = await openDb();
    return new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(id);
      req.onsuccess = () => {
        const rec = req.result as StoredSoundFontRecord | undefined;
        resolve(rec?.scriptText || null);
      };
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function saveSoundFontScript(id: string, scriptText: string): Promise<StoredSoundFontMeta> {
  const db = await openDb();
  const sizeBytes = new Blob([scriptText]).size;
  const record: StoredSoundFontRecord = {
    id,
    scriptText,
    sizeBytes,
    updatedAt: Date.now(),
  };

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('写入音色缓存失败'));
  });

  return { id, sizeBytes, updatedAt: record.updatedAt };
}

export async function deleteStoredSoundFont(id: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('删除音色缓存失败'));
  });
}

export async function clearAllStoredSoundFonts(): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('清空音色缓存失败'));
  });
}

/**
 * Downloads `<baseUrl>/<id>-mp3.js`, validates it contains a soundfont JSON map,
 * and stores it offline in IndexedDB.
 */
export async function downloadSoundFontInstrument(
  baseUrl: string,
  id: string,
  signal?: AbortSignal
): Promise<StoredSoundFontMeta> {
  const trimmedBase = baseUrl.trim().replace(/\/+$/, '');
  if (!trimmedBase) {
    throw new Error('请先填写音色源地址（FluidR3_GM 目录 URL）');
  }

  const url = `${trimmedBase}/${id}-mp3.js`;
  const resp = await fetch(url, { signal });
  if (!resp.ok) {
    throw new Error(`下载失败 (HTTP ${resp.status})：${id}`);
  }

  const scriptText = await resp.text();
  if (!scriptText.includes('{') || !scriptText.includes('data:audio')) {
    throw new Error(`返回内容不是有效的 SoundFont 音色文件：${id}`);
  }

  return saveSoundFontScript(id, scriptText);
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
