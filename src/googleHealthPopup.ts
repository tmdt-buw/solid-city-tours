// The callback never needs an opener; only the authenticated Worker is trusted.
export type GoogleHealthAttemptStatus = { connected: boolean; attempt?: "pending" | "connected" | "failed" | "unknown" };

export function validateGoogleHealthAuthorization(payload: { authorizationUrl?: string; attemptId?: string }) {
  const url = new URL(payload.authorizationUrl || "");
  if (url.origin !== "https://accounts.google.com" || url.pathname !== "/o/oauth2/v2/auth" || url.username || url.password || url.hash) {
    throw Error("Invalid Google authorization destination.");
  }
  if (typeof payload.attemptId !== "string" || !/^[a-f0-9]{64}$/.test(payload.attemptId)) {
    throw Error("Invalid Google authorization attempt.");
  }
  return { url, attemptId: payload.attemptId };
}

function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(new DOMException("Aborted", "AbortError")); return; }
    const abort = () => { clearTimeout(timer); signal.removeEventListener("abort", abort); reject(new DOMException("Aborted", "AbortError")); };
    const timer = setTimeout(() => { signal.removeEventListener("abort", abort); resolve(); }, ms);
    signal.addEventListener("abort", abort, { once: true });
  });
}

export async function waitForGoogleHealthAttempt(
  status: () => Promise<GoogleHealthAttemptStatus>, signal: AbortSignal,
  options: { timeoutMs?: number; intervalMs?: number } = {},
): Promise<void> {
  const deadline = Date.now() + (options.timeoutMs ?? 600_000);
  while (Date.now() < deadline) {
    if (signal.aborted) throw new DOMException("Aborted", "AbortError");
    const value = await status();
    if (signal.aborted) throw new DOMException("Aborted", "AbortError");
    if (value.attempt === "connected" && value.connected === true) return;
    if (value.attempt === "failed" || value.attempt === "unknown" || value.attempt === "connected") {
      throw Error("Google authorization was not completed.");
    }
    await delay(Math.min(options.intervalMs ?? 1500, Math.max(0, deadline - Date.now())), signal);
  }
  throw Error("Google authorization timed out.");
}
