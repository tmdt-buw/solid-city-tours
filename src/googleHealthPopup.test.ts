import { describe, it, expect, vi } from "vitest";
import { validateGoogleHealthAuthorization, waitForGoogleHealthAttempt } from "./googleHealthPopup";

const attemptId = "a".repeat(64);
describe("Google Health popup", () => {
  it("allows only the Google OAuth destination and a valid attempt id", () => {
    expect(validateGoogleHealthAuthorization({ authorizationUrl: "https://accounts.google.com/o/oauth2/v2/auth?state=x", attemptId }).attemptId).toBe(attemptId);
    expect(() => validateGoogleHealthAuthorization({ authorizationUrl: "https://evil.example/o/oauth2/v2/auth", attemptId })).toThrow();
    expect(() => validateGoogleHealthAuthorization({ authorizationUrl: "https://accounts.google.com/o/oauth2/v2/auth", attemptId: "x" })).toThrow();
  });
  it("waits for the exact attempt instead of treating an old connection as success", async () => {
    const status = vi.fn().mockResolvedValueOnce({ connected: true, attempt: "pending" }).mockResolvedValueOnce({ connected: true, attempt: "connected" });
    await waitForGoogleHealthAttempt(status, new AbortController().signal, { intervalMs: 1, timeoutMs: 1000 });
    expect(status).toHaveBeenCalledTimes(2);
  });
  it("reports a denied or missing attempt and never treats it as connected", async () => {
    for (const attempt of ["failed", "unknown"] as const) {
      await expect(waitForGoogleHealthAttempt(async () => ({ connected: true, attempt }), new AbortController().signal)).rejects.toThrow("not completed");
    }
  });
  it("bounds a still-pending authorization with a timeout", async () => {
    await expect(waitForGoogleHealthAttempt(async () => ({ connected: false, attempt: "pending" }), new AbortController().signal, { intervalMs: 1, timeoutMs: 10 })).rejects.toThrow("timed out");
  });
  it("stops polling on cancellation", async () => {
    const controller = new AbortController();
    const status = vi.fn(async () => { controller.abort(); return { connected: false, attempt: "pending" as const }; });
    await expect(waitForGoogleHealthAttempt(status, controller.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(status).toHaveBeenCalledTimes(1);
  });
});
