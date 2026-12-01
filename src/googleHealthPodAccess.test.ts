import { afterEach, describe, expect, it } from 'vitest';
import { configuredHealthWorkerWebId } from './googleHealthPodAccess';

type ConfigWindow = Window & { __APP_CONFIG__?: unknown };
const w = window as ConfigWindow;
const previous = w.__APP_CONFIG__;
afterEach(() => { w.__APP_CONFIG__ = previous; });

describe('Google Health Worker identity configuration', () => {
  it('fails closed without an explicitly configured Worker identity', () => {
    delete w.__APP_CONFIG__;
    expect(configuredHealthWorkerWebId()).toBeNull();
  });
  it('rejects insecure, credential-bearing and missing-fragment identities', () => {
    for (const serviceWebId of [
      'http://example.org/worker#me',
      'https://x:y@example.org/worker#me',
      'https://example.org/worker',
      'https://example.org/worker?token=foo#me',
    ]) {
      w.__APP_CONFIG__ = { syncWorker: { serviceWebId } };
      expect(configuredHealthWorkerWebId()).toBeNull();
    }
  });
  it('accepts only the Worker identity advertised by the trusted host', () => {
    w.__APP_CONFIG__ = { syncWorker: { serviceWebId: 'https://pod.example/worker/profile/card#me' } };
    expect(configuredHealthWorkerWebId()).toBe('https://pod.example/worker/profile/card#me');
  });
});
