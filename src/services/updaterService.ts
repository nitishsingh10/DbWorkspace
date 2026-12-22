import { getVersion } from '@tauri-apps/api/app';
import { invoke } from '@tauri-apps/api/core';
import { relaunch } from '@tauri-apps/plugin-process';
import { check, type Update } from '@tauri-apps/plugin-updater';
import { isTauriEnv } from '../engines/storageBridge';

export const APP_VERSION_FALLBACK = '0.1.1';
export const RELEASES_URL = 'https://github.com/nitishsingh10/DbWorkspace/releases';

export interface UpdateCheckOutcome {
  supported: boolean;
  available: boolean;
  currentVersion: string;
  version?: string;
  date?: string;
  notes?: string;
  error?: string;
  handle?: Update;
}

export async function readCurrentAppVersion(): Promise<string> {
  if (!isTauriEnv()) return APP_VERSION_FALLBACK;
  try {
    return await getVersion();
  } catch {
    return APP_VERSION_FALLBACK;
  }
}

export async function checkForAppUpdate(): Promise<UpdateCheckOutcome> {
  const currentVersion = await readCurrentAppVersion();
  if (!isTauriEnv()) {
    return {
      supported: false,
      available: false,
      currentVersion,
    };
  }

  try {
    const update = await check();
    if (!update) {
      return {
        supported: true,
        available: false,
        currentVersion,
      };
    }
    return {
      supported: true,
      available: true,
      currentVersion,
      version: update.version,
      date: update.date ?? undefined,
      notes: update.body ?? undefined,
      handle: update,
    };
  } catch (err) {
    return {
      supported: true,
      available: false,
      currentVersion,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function installUpdateAndRelaunch(
  update: Update,
  onProgress?: (pct: number) => void
): Promise<void> {
  let downloaded = 0;
  let total = 0;

  await update.downloadAndInstall((event) => {
    if (event.event === 'Started') {
      total = event.data.contentLength ?? 0;
      downloaded = 0;
      onProgress?.(0);
    } else if (event.event === 'Progress') {
      downloaded += event.data.chunkLength;
      if (total > 0) {
        onProgress?.(Math.min(100, Math.round((downloaded / total) * 100)));
      }
    } else if (event.event === 'Finished') {
      onProgress?.(100);
    }
  });

  try {
    await invoke('shutdown_local_engine');
  } catch {
    // ignore if engine wasn't spawned by this window
  }
  await relaunch();
}
