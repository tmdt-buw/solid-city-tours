import { healthNamespace } from "./googleHealthDirectory";

export const intervalFiles = ["stepsIntervals.ttl", "caloriesIntervals.ttl", "heartRateIntervals.ttl"] as const;
export type IntervalFile = typeof intervalFiles[number];
export type PendingCleanup = { files: IntervalFile[]; imports: boolean };

export function cleanupKey(webId: string, worker: string | null) {
  return "city-tours:pending-health-cleanup:" + JSON.stringify([healthNamespace(), webId, worker]);
}

// Only persist a checklist. No credentials, remote URLs to request, or import identifiers.
export function readCleanup(key: string): PendingCleanup | null {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || "null");
    if (!saved || !Array.isArray(saved.files)) return null;
    const files = intervalFiles.filter(file => saved.files.includes(file));
    return files.length || saved.imports === true ? { files, imports: saved.imports === true } : null;
  } catch { return null; }
}

export function storeCleanup(key: string, pending: PendingCleanup | null) {
  try {
    if (pending) localStorage.setItem(key, JSON.stringify(pending));
    else localStorage.removeItem(key);
  } catch { /* The component still offers an immediate retry without browser storage. */ }
}
