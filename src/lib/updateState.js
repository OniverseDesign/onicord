import { useSyncExternalStore } from "react";

let downloadedVersion = null;
const listeners = new Set();

export function setUpdateDownloaded(version) {
  downloadedVersion = version || true;
  listeners.forEach((l) => l());
}

export function clearUpdateDownloaded() {
  downloadedVersion = null;
  listeners.forEach((l) => l());
}

export function useUpdateDownloaded() {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => downloadedVersion,
  );
}
