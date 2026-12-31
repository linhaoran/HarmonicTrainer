import { Capacitor } from '@capacitor/core';
import { ScreenOrientation as CapScreenOrientation } from '@capacitor/screen-orientation';

export type ScreenOrientationMode = 'landscape' | 'portrait' | 'auto';

const STORAGE_KEY = 'harmonic_trainer_orientation_v1';

export function loadSavedOrientationMode(): ScreenOrientationMode {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === 'landscape' || raw === 'portrait' || raw === 'auto') {
      return raw;
    }
  } catch {
    // Ignore storage errors in restricted environments
  }
  // Default to landscape for comfortable chromatic harmonica & horizontal staff layout
  return 'landscape';
}

export function saveOrientationMode(mode: ScreenOrientationMode): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, mode);
  } catch {
    // Ignore storage errors
  }
}

/**
 * Applies screen orientation lock on Android/iOS via Capacitor ScreenOrientation plugin,
 * with a graceful fallback to the Web Screen Orientation API when available.
 */
export async function applyScreenOrientation(mode: ScreenOrientationMode): Promise<void> {
  saveOrientationMode(mode);

  // Native Capacitor path (Android / iOS)
  if (Capacitor.isNativePlatform()) {
    try {
      if (mode === 'landscape') {
        await CapScreenOrientation.lock({ orientation: 'landscape' });
      } else if (mode === 'portrait') {
        await CapScreenOrientation.lock({ orientation: 'portrait' });
      } else {
        await CapScreenOrientation.unlock();
      }
      return;
    } catch {
      // Fallback gracefully if plugin is unavailable
    }
  }

  // Web Screen Orientation API fallback (supported on Android Chrome / PWA fullscreen)
  try {
    const webOrientation = window.screen?.orientation as
      | { lock?: (o: string) => Promise<void>; unlock?: () => void }
      | undefined;
    if (!webOrientation) return;

    if (mode === 'landscape' && typeof webOrientation.lock === 'function') {
      await webOrientation.lock('landscape');
    } else if (mode === 'portrait' && typeof webOrientation.lock === 'function') {
      await webOrientation.lock('portrait');
    } else if (mode === 'auto' && typeof webOrientation.unlock === 'function') {
      webOrientation.unlock();
    }
  } catch {
    // Desktop browsers often reject orientation.lock outside fullscreen; safely ignore
  }
}
