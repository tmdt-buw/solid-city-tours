type HealthConfig = { syncWorker?: { connectionNamespace?: string }; dataspaceId?: string };

export function healthNamespace(): string {
  const config = (window as Window & { __APP_CONFIG__?: HealthConfig }).__APP_CONFIG__;
  const namespace = config?.syncWorker?.connectionNamespace ?? (config?.dataspaceId === 'test' ? 'test' : '');
  if (namespace && !/^[a-z0-9-]{1,32}$/.test(namespace)) throw Error('Invalid health import namespace.');
  return namespace;
}

export function healthDirectory(podRoot: string): string {
  const namespace = healthNamespace();
  const root = podRoot.endsWith('/') ? podRoot : podRoot + '/';
  return new URL(namespace ? 'connections/' + namespace + '/health/' : 'health/', root).href;
}
