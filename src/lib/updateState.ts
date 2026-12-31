import { useSyncExternalStore } from "react";

export type DownloadedUpdateState = string | boolean | null;

let downloadedVersion: DownloadedUpdateState = null;
const listeners = new Set<() => void>();

export function setUpdateDownloaded(version?: string | boolean | null): void {
  downloadedVersion = version || true;
  listeners.forEach((l) => l());
}

export function clearUpdateDownloaded(): void {
  downloadedVersion = null;
  listeners.forEach((l) => l());
}

export function useUpdateDownloaded(): DownloadedUpdateState {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => downloadedVersion,
  );
}
