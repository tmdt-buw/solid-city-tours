import { useCallback, useEffect, useRef, useState } from "react";
import { healthNamespace } from './googleHealthDirectory';
import type { SolidFetch } from "./embedAuth";
import "./GoogleHealthConnection.css";
import { waitForGoogleHealthAttempt, validateGoogleHealthAuthorization } from "./googleHealthPopup";
import { configuredHealthWorkerWebId, grantHealthWorkerAccess, hasHealthWorkerAccess, revokeHealthWorkerAccess } from "./googleHealthPodAccess";

type GoogleStatus = { available?: boolean; namespace?: string; connected: boolean; attempt?: "pending" | "connected" | "failed" | "unknown" };
type ImportRow = {
  id: string;
  provider: string;
  enabled?: boolean;
  activated?: boolean;
  state?: { status?: string; lastSuccessAt?: string; lastError?: string };
};

type Props = {
  webId: string;
  fetcher: SolidFetch;
  language: "en" | "de";
  backgroundOnly?: boolean;
  oauthReturn?: "connected" | "failed" | null;
};

/** All private requests go through the same-origin access gateway, which must
 * validate the Solid user and attach its signed participant assertion.
 * No Google token, client secret or Pod credential is sent to this component.
 */
export default function GoogleHealthConnection({ webId, fetcher, language, backgroundOnly = false, oauthReturn = null }: Props) {
  const de = language === "de";
  const worker = configuredHealthWorkerWebId();
  const [available, setAvailable] = useState<boolean | null>(null);
  const [permission, setPermission] = useState<boolean | null>(null);
  const [connected, setConnected] = useState<boolean | null>(null);
  const [imports, setImports] = useState<ImportRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [returnNotice, setReturnNotice] = useState(oauthReturn);
  const [successOpen, setSuccessOpen] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const popupAttempt = useRef<{ controller: AbortController; popup: Window } | null>(null);
  useEffect(() => {
    setBusy(false); setConnecting(false); setSuccessOpen(false);
    return () => {
      const attempt = popupAttempt.current;
      popupAttempt.current = null;
      if (attempt) {
        attempt.controller.abort();
        try { attempt.popup.close(); } catch { /* browser may sever the window handle */ }
      }
    };
  }, [webId]);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (successOpen && dialog && !dialog.open) dialog.showModal();
    if (!successOpen && dialog?.open) dialog.close();
  }, [successOpen]);
  const actorRef = useRef<string | null>(webId);
  actorRef.current = webId;
  useEffect(() => { actorRef.current = webId; return () => { actorRef.current = null; }; }, [webId]);
  const actorFetch = useCallback<SolidFetch>((input, init) => {
    if (actorRef.current !== webId) return Promise.reject(Error('Solid identity changed during health synchronization.'));
    return fetcher(input, init);
  }, [fetcher, webId]);

  const request = useCallback(async (path: string, init?: RequestInit) => {
    const result = await actorFetch(new URL(`/sync-worker/participants/${path}`, window.location.origin).href, {
      credentials: "include",
      cache: "no-store",
      ...init,
      headers: { Accept: "application/json", ...(init?.body ? { "Content-Type": "application/json" } : {}), ...init?.headers },
    });
    if (result.status === 404 && path.startsWith('google-health/status?') && !path.includes('attemptId=')) return { available: false, connected: false };
    if (!result.ok) throw new Error(`${path.split("?")[0]}: Gateway / Worker HTTP ${result.status}`);
    return result.json();
  }, [actorFetch]);

  const refresh = useCallback(async () => {
    const status = await request('google-health/status?webId=' + encodeURIComponent(webId)) as GoogleStatus;
    if (actorRef.current !== webId) return;
    setAvailable(status.available !== false);
    if (status.available === false) return;
    const listed = await request('imports?webId=' + encodeURIComponent(webId)) as { imports?: ImportRow[] };
    if (actorRef.current !== webId) return;
    if (status.namespace !== undefined && status.namespace !== healthNamespace()) throw Error("Worker and app use different health import locations.");
    setConnected(status.connected === true);
    const healthImports = (listed.imports || []).filter(item => item.provider === "personal-google-health" && typeof item.id === "string");
    setImports(healthImports);
    if (actorRef.current !== webId) return;
    const allowed = status.connected && worker ? await hasHealthWorkerAccess(webId, actorFetch, worker) : false;
    if (actorRef.current === webId) setPermission(Boolean(allowed));
  }, [request, webId, actorFetch, worker]);

  useEffect(() => {
    let live = true;
    setAvailable(null);
    setConnected(null);
    setPermission(null);
    setImports([]);
    setError(null);
    void refresh().catch(err => { if (live) setError(String(err?.message || err)); });
    return () => { live = false; };
  }, [refresh]);

  useEffect(() => {
    if (!connected || !permission) return;
    const interval = window.setInterval(() => {
      if (!document.hidden) void refresh().catch(err => setError(String(err?.message || err)));
    }, 60000);
    return () => window.clearInterval(interval);
  }, [connected, permission, refresh]);

  const onRefresh = async () => {
    setBusy(true); setError(null);
    try { await refresh(); }
    catch (err) { setError(String(err instanceof Error ? err.message : err)); }
    finally { setBusy(false); }
  };

  const onConnect = async () => {
    if (popupAttempt.current) return;
    setError(null); setReturnNotice(null); setSuccessOpen(false);
    // Open synchronously in the click handler, before any network await. This
    // preserves browser user activation and avoids normal popup blockers.
    let popup: Window | null = null;
    try { popup = window.open("about:blank", "_blank", "popup=yes,width=520,height=720,resizable=yes,scrollbars=yes"); } catch { /* popup blocked by host/browser policy */ }
    if (!popup) {
      setError(de ? "Bitte erlaube Pop-ups für City Tours und versuche es erneut." : "Please allow pop-ups for City Tours and try again.");
      return;
    }
    try { popup.opener = null; } catch {
      popup.close();
      setError(de ? "Das Google-Fenster konnte nicht sicher geöffnet werden." : "Could not open the Google window securely.");
      return;
    }
    const controller = new AbortController();
    const attempt = { controller, popup };
    popupAttempt.current = attempt;
    setBusy(true); setConnecting(true);
    const isCurrent = () => popupAttempt.current === attempt && !controller.signal.aborted && actorRef.current === webId;
    try {
      const payload = await request("google-health/authorize", {
        method: "POST", body: JSON.stringify({ webId }), signal: controller.signal,
      }) as { authorizationUrl?: string; attemptId?: string };
      if (!isCurrent()) return;
      const { url, attemptId } = validateGoogleHealthAuthorization(payload);
      popup.location.replace(url.href);
      // The popup may have no opener or its handle may be severed by Google's
      // COOP headers. Only the authenticated, owner-bound Worker result counts.
      await waitForGoogleHealthAttempt(async () => request(
        `google-health/status?webId=${encodeURIComponent(webId)}&attemptId=${encodeURIComponent(attemptId)}`,
        { signal: controller.signal },
      ) as Promise<GoogleStatus>, controller.signal);
      if (!isCurrent()) return;
      setConnected(true); setSuccessOpen(true);
      // Pod permission and import setup remain separate from Google consent.
      try { await refresh(); }
      catch (err) { if (isCurrent()) setError(String(err instanceof Error ? err.message : err)); }
    } catch (err) {
      if (isCurrent()) {
        const message = err instanceof Error ? err.message : String(err);
        setError(message === "Google authorization was not completed." && de
          ? "Die Google-Verbindung wurde nicht abgeschlossen. Bitte versuche es erneut."
          : message === "Google authorization timed out." && de
            ? "Zeitüberschreitung bei der Google-Verbindung. Bitte versuche es erneut." : message);
      }
    } finally {
      if (popupAttempt.current === attempt) {
        popupAttempt.current = null;
        try { attempt.popup.close(); } catch { /* COOP may have severed the handle */ }
        setBusy(false); setConnecting(false);
      }
    }
  };

  const onCancelConnect = () => {
    const attempt = popupAttempt.current;
    if (!attempt) return;
    popupAttempt.current = null;
    attempt.controller.abort();
    try { attempt.popup.close(); } catch { /* the provider may own this window now */ }
    setConnecting(false); setBusy(false);
    // Cancellation stops waiting, not a callback that may already have completed.
    void refresh().catch(err => setError(String(err instanceof Error ? err.message : err)));
  };

  const onApproveHealthAccess = async () => {
    if (!worker) { setError("Worker identity is not configured."); return; }
    setBusy(true); setError(null);
    try {
      await grantHealthWorkerAccess(webId, actorFetch, worker);
      const row = imports[0] ?? await request("google-health/provision", {
        method: "POST", body: JSON.stringify({ webId }),
      }) as ImportRow;
      if (!row.enabled) {
        await request("imports", { method: "POST", body: JSON.stringify({
          webId, id: row.id, action: "update", changes: { enabled: true },
        }) });
      }
      await refresh();
    } catch (err) { setError(String(err instanceof Error ? err.message : err)); }
    finally { setBusy(false); }
  };

  const onDisconnect = async () => {
    if (!window.confirm(de ? "Google-Verbindung wirklich trennen?" : "Disconnect your Google account?")) return;
    setBusy(true); setError(null);
    try {
      // Invalidating the Google credentials must succeed even if a Pod is unavailable.
      await request("google-health/disconnect", { method: "POST", body: JSON.stringify({ webId }) });
      setConnected(false);
      const cleanup = await Promise.allSettled([
        ...imports.filter(row => row.enabled).map(item => request("imports", {
          method: "POST", body: JSON.stringify({ webId, id: item.id, action: "update", changes: { enabled: false } }),
        })),
        ...(worker ? [revokeHealthWorkerAccess(webId, actorFetch, worker)] : []),
      ]);
      if (cleanup.some(item => item.status === "rejected")) {
        throw Error(de ? "Google wurde getrennt. Bitte prüfe die verbliebenen Pod-Freigaben und den Import." : "Google was disconnected. Please review remaining Pod permissions and the import.");
      }
      await refresh();
    } catch (err) { setError(String(err instanceof Error ? err.message : err)); }
    finally { setBusy(false); }
  };

  if (backgroundOnly || available === false) return null;

  return <section className="google-health-panel" aria-label="Google Health">
    <h3>Google Health</h3>
    <p>{de ? "Verbinde Google, um Gesundheitsdaten ohne separate Health App für deine Touren bereitzustellen." : "Connect Google to make health data available to your tours without installing the separate Health App."}</p>
    <p role="status">{connected === null ? (de ? "Verbindung wird geprüft …" : "Checking connection …") : connected ? (de ? "Google verbunden" : "Google connected") : (de ? "Google nicht verbunden" : "Google not connected")}</p>
    {imports.length > 0 ? imports.map(item => <p key={item.id} className="google-health-panel__import">
      {de ? "Synchronisation" : "Synchronization"}: {item.enabled && item.activated ? (de ? "aktiv" : "enabled") : (de ? "noch nicht aktiviert" : "not yet enabled")}
      {item.state?.lastSuccessAt ? ` | ${de ? "Zuletzt erfolgreich" : "Last successful"}: ${new Date(item.state.lastSuccessAt).toLocaleString(language)}` : ""}
      {item.state?.status === "failed" ? ` | ${de ? "Fehlgeschlagen" : "Failed"}` : ""}
      {item.state?.lastError ? ` | ${item.state.lastError}` : ""}

    </p>) : connected ? <p>{de ? "Google ist verbunden. Für die automatische Synchronisation ist eine einmalige Freigabe der drei Intervalldateien erforderlich." : "Google is connected. One-time approval for the three interval files is needed before automatic synchronization."}</p> : null}
    {connected && worker && permission !== null && (!permission || !imports.some(row => row.enabled)) && <div className="google-health-panel__consent">
      <p>{de
        ? "Erlaube dem Worker, die drei Intervalldateien für Schritte, Kalorien und Puls zu lesen und zu aktualisieren. Mit der Freigabe aktivierst du den Hintergrundimport."
        : "Allow the worker to read and update your three interval files for steps, calories and heart rate. Enable the import to synchronize them in the background."}</p>
      <button type="button" className="primary" disabled={busy} onClick={() => void onApproveHealthAccess()}>
        {de ? "Automatische Health-Synchronisation erlauben" : "Allow automatic health synchronization"}
      </button>
    </div>}
    {connected && !worker && <p role="alert" className="google-health-panel__error">{de ? "Die WebID des Synchronization Workers fehlt in der Dataspace-Konfiguration." : "The Synchronization Worker WebID is missing from Dataspace configuration."}</p>}
    {connected && permission === true && <p>{de ? "Die drei Intervalldateien sind freigegeben." : "The three interval files are authorized."}</p>}
    {returnNotice === "failed" && !connected && <p role="alert" className="google-health-panel__error">{de ? "Google-Verbindung nicht abgeschlossen. Bitte versuche es erneut." : "Google connection was not completed. Please try again."}</p>}
    {error && <p role="alert" className="google-health-panel__error">{error}</p>}
    {connecting && <div className="google-health-panel__consent">
      <p role="status">{de ? "Bitte schließe die Google-Anmeldung im kleinen Fenster ab. Danach wird es automatisch geschlossen." : "Complete Google sign-in in the small window. It will close automatically after authorization."}</p>
      <button type="button" className="ghost" onClick={onCancelConnect}>{de ? "Warten abbrechen" : "Stop waiting"}</button>
    </div>}
    <dialog ref={dialogRef} className="google-health-success-dialog" aria-labelledby="google-health-success-title"
      onClose={() => setSuccessOpen(false)}>
      <h3 id="google-health-success-title">{de ? "Google erfolgreich verbunden" : "Google connected successfully"}</h3>
      <p>{de ? "Dein Google-Konto ist verbunden. Die Gesundheitsdaten können nach Freigabe der drei Intervalldateien automatisch synchronisiert werden." : "Your Google account is connected. Health data can be synchronized automatically after you authorize access to your three interval files."}</p>
      <button type="button" className="primary" onClick={() => setSuccessOpen(false)}>OK</button>
    </dialog>
    <div className="google-health-panel__actions">
      {!connected && <button type="button" className="primary" disabled={busy} onClick={() => void onConnect()}>{de ? "Google verbinden" : "Connect Google"}</button>}
      {error && <button type="button" className="ghost" disabled={busy} onClick={() => void onRefresh()}>{de ? "Erneut versuchen" : "Retry"}</button>}
      {connected && <button type="button" className="ghost" disabled={busy} onClick={() => void onDisconnect()}>{de ? "Google trennen" : "Disconnect Google"}</button>}
    </div>
  </section>;
}
