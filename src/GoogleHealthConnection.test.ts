// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import GoogleHealthConnection from "./GoogleHealthConnection";
import { revokeHealthWorkerAccess } from "./googleHealthPodAccess";

const workerConfig = vi.hoisted(() => ({ webId: "https://pod.example/worker/profile/card#me" as string | null }));
vi.mock("./googleHealthPodAccess", () => ({
  configuredHealthWorkerWebId: () => workerConfig.webId,
  hasHealthWorkerAccess: async () => false,
  grantHealthWorkerAccess: vi.fn(),
  revokeHealthWorkerAccess: vi.fn(),
}));

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const owner = "https://pod.example/alice/profile/card#me";
const attemptId = "a".repeat(64);
const authorizationUrl = "https://accounts.google.com/o/oauth2/v2/auth?state=example";
const response = (value: unknown) => new Response(JSON.stringify(value), { status: 200, headers: { "Content-Type": "application/json" } });

describe("Google Health connection popup", () => {
  let container: HTMLDivElement;
  let root: Root;
  let originalShow: PropertyDescriptor | undefined;
  let originalClose: PropertyDescriptor | undefined;
  beforeEach(() => {
    container = document.createElement("div"); document.body.append(container); root = createRoot(container);
    originalShow = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, "showModal");
    originalClose = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, "close");
    // jsdom does not implement the browser top layer; preserve open/close semantics.
    Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true, value: function(this: HTMLDialogElement) { this.setAttribute("open", ""); } });
    Object.defineProperty(HTMLDialogElement.prototype, "close", { configurable: true, value: function(this: HTMLDialogElement) { this.removeAttribute("open"); } });
  });
  afterEach(() => {
    act(() => root.unmount()); container.remove(); vi.restoreAllMocks();
    workerConfig.webId = "https://pod.example/worker/profile/card#me";
    if (originalShow) Object.defineProperty(HTMLDialogElement.prototype, "showModal", originalShow);
    else Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
    if (originalClose) Object.defineProperty(HTMLDialogElement.prototype, "close", originalClose);
    else Reflect.deleteProperty(HTMLDialogElement.prototype, "close");
  });
  function button(label: string) {
    return Array.from(container.querySelectorAll("button")).find(item => item.textContent?.trim() === label)!;
  }
  function setup(outcome: "connected" | "failed" = "connected") {
    let connected = false;
    let resolveAuthorization!: (value: Response) => void;
    const authResponse = new Promise<Response>(resolve => { resolveAuthorization = resolve; });
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/authorize")) return authResponse;
      if (url.pathname.endsWith("/status") && url.searchParams.has("attemptId")) {
        connected = outcome === "connected";
        return response({ connected, attempt: outcome });
      }
      if (url.pathname.endsWith("/status")) return response({ connected });
      if (url.pathname.endsWith("/imports")) return response({ imports: [] });
      throw Error("Unexpected request: " + url.pathname);
    });
    const popup = { opener: window as Window | null, location: { replace: vi.fn() }, close: vi.fn() };
    return { fetcher, popup, resolveAuthorization: () => resolveAuthorization(response({ authorizationUrl, attemptId })) };
  }
  async function render(fetcher: typeof fetch) {
    await act(async () => { root.render(createElement(GoogleHealthConnection, { webId: owner, fetcher, language: "en" })); });
  }
  it("resumes only failed permission changes after disconnect and reload", async () => {
    let connected = true;
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/status")) return response({ connected });
      if (url.pathname.endsWith("/imports")) return response({ imports: [] });
      if (url.pathname.endsWith("/disconnect")) { connected = false; return response({}); }
      throw Error("Unexpected request");
    });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const revoke = vi.mocked(revokeHealthWorkerAccess);
    revoke.mockResolvedValueOnce(["stepsIntervals.ttl"]).mockResolvedValueOnce([]);
    await render(fetcher);
    await act(async () => button("Disconnect Google").click());
    expect(button("Retry cleanup")).toBeDefined();
    expect(button("Connect Google")).toBeUndefined();
    act(() => root.unmount());
    root = createRoot(container);
    await render(fetcher);
    await act(async () => button("Retry cleanup").click());
    expect(revoke.mock.calls[1][3]).toEqual(["stepsIntervals.ttl"]);
    expect(fetcher.mock.calls.filter(([url]) => String(url).endsWith("/disconnect"))).toHaveLength(1);
    expect(button("Retry cleanup")).toBeUndefined();
    expect(button("Connect Google")).toBeDefined();
  });
  it("finishes a disconnect without a configured worker instead of keeping an unresolvable cleanup", async () => {
    workerConfig.webId = null;
    let connected = true;
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/status")) return response({ connected });
      if (url.pathname.endsWith("/imports")) return response({ imports: [] });
      if (url.pathname.endsWith("/disconnect")) { connected = false; return response({}); }
      throw Error("Unexpected request");
    });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const revoke = vi.mocked(revokeHealthWorkerAccess);
    revoke.mockClear();
    await render(fetcher);
    await act(async () => button("Disconnect Google").click());
    expect(revoke).not.toHaveBeenCalled();
    expect(button("Retry cleanup")).toBeUndefined();
    expect(button("Connect Google")).toBeDefined();
  });
  it("opens synchronously, never navigates the main page, and shows success only after authenticated completion", async () => {
    const { fetcher, popup, resolveAuthorization } = setup();
    const open = vi.spyOn(window, "open").mockReturnValue(popup as unknown as Window);
    const initialLocation = window.location.href;
    await render(fetcher);
    act(() => button("Connect Google").click());
    expect(open).toHaveBeenCalledOnce();
    expect(popup.opener).toBeNull();
    expect(popup.location.replace).not.toHaveBeenCalled();
    expect(container.querySelector("dialog")?.hasAttribute("open")).toBe(false);
    await act(async () => { resolveAuthorization(); });
    expect(popup.location.replace).toHaveBeenCalledWith(authorizationUrl);
    expect(popup.close).toHaveBeenCalled();
    expect(window.location.href).toBe(initialLocation);
    expect(container.querySelector("dialog")?.hasAttribute("open")).toBe(true);
    expect(container.textContent).toContain("Google connected successfully");
    expect(button("Allow automatic health synchronization")).toBeDefined();
    act(() => button("OK").click());
    expect(container.querySelector("dialog")?.hasAttribute("open")).toBe(false);
  });
  it("does not start authorization if the browser blocks the popup", async () => {
    const { fetcher } = setup();
    vi.spyOn(window, "open").mockReturnValue(null);
    await render(fetcher);
    act(() => button("Connect Google").click());
    expect(fetcher.mock.calls.some(([input]) => String(input).includes("/authorize"))).toBe(false);
    expect(container.textContent).toContain("Please allow pop-ups");
  });
  it("does not show a success dialog when consent is denied", async () => {
    const { fetcher, popup, resolveAuthorization } = setup("failed");
    vi.spyOn(window, "open").mockReturnValue(popup as unknown as Window);
    await render(fetcher);
    act(() => button("Connect Google").click());
    await act(async () => { resolveAuthorization(); });
    expect(popup.close).toHaveBeenCalled();
    expect(container.querySelector("dialog")?.hasAttribute("open")).toBe(false);
    expect(container.textContent).toContain("Google authorization was not completed.");
  });
});
