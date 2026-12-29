import {
  buildThing, createAclFromFallbackAcl, createThing, getAgentResourceAccess,
  getResourceInfoWithAcl, getResourceAcl, getStringNoLocale, getThing, getUrlAll,
  hasAccessibleAcl, hasFallbackAcl, hasResourceAcl, toRdfJsDataset, removeThing, setThing, solidDatasetAsTurtle,
} from '@inrupt/solid-client';
import { deriveCssPodRoot, resolvePodRoot } from './solidStorage';
import { healthDirectory } from './googleHealthDirectory';
import type { SolidFetch } from './embedAuth';

import { intervalFiles as files, type IntervalFile } from './googleHealthCleanup';

const acl = 'http://www.w3.org/ns/auth/acl#';
const rdfType = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type';
const inheritedHash = 'urn:solid-city-tours:inherited-acl-hash';
type Dataset = NonNullable<ReturnType<typeof getResourceAcl>>;

export function configuredHealthWorkerWebId(): string | null {
  const value = (window as Window & { __APP_CONFIG__?: { syncWorker?: { serviceWebId?: unknown } } }).__APP_CONFIG__?.syncWorker?.serviceWebId;
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.search && url.hash ? value : null;
  } catch { return null; }
}

async function targets(webId: string, fetcher: SolidFetch) {
  const root = await resolvePodRoot(webId, fetcher);
  if (root !== deriveCssPodRoot(webId)) throw Error('Worker and Pod storage locations differ.');
  return { root, base: healthDirectory(root) };
}

async function inspect(url: string, fetcher: SolidFetch) {
  // Capture the ETag belonging to precisely the representation used to edit the file.
  const tags = new Map<string, string>();
  let ownAclStatus: number | undefined;
  const fresh: SolidFetch = async (input, init = {}) => {
    const response = await fetcher(input, { ...init, redirect: 'error', cache: 'no-store' });
    const target = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (target === url + '.acl') ownAclStatus = response.status;
    if (response.ok && (!init.method || init.method.toUpperCase() === 'GET')) {
      const validator = response.headers.get('etag');
      if (validator) tags.set(target, validator);
    }
    return response;
  };
  const resource = await getResourceInfoWithAcl(url, { fetch: fresh });
  const aclUrl = resource.internal_resourceInfo.aclUrl;
  if (!aclUrl || new URL(aclUrl).origin !== new URL(url).origin || aclUrl !== url + '.acl') throw Error('Cannot verify the interval ACL location.');
  // The SDK can fall back to a parent even after a failed ACL read. Only 404 proves absence.
  if (!hasResourceAcl(resource) && ownAclStatus !== 404) throw Error('Cannot verify the interval permissions.');
  return { resource, aclUrl, etag: tags.get(aclUrl) };
}

function granted(dataset: Dataset, worker: string) {
  const rights = getAgentResourceAccess(dataset, worker);
  return rights.read && rights.write;
}

async function fingerprint(dataset: Dataset) {
  const rows = Array.from(toRdfJsDataset(dataset), q => JSON.stringify([q.subject.value, q.predicate.value, q.object.termType, q.object.value,
    q.object.termType === 'Literal' ? [q.object.datatype.value, q.object.language] : []])).sort();
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(rows)));
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}

async function changeGrant(url: string, worker: string, fetcher: SolidFetch, enable: boolean) {
  const { resource, aclUrl, etag } = await inspect(url, fetcher);
  if (!hasAccessibleAcl(resource)) throw Error('Cannot read the access rules of this file.');
  const ownAcl = hasResourceAcl(resource);
  if (!ownAcl && !enable) return;
  const dataset = hasResourceAcl(resource) ? getResourceAcl(resource) :
    hasFallbackAcl(resource) ? createAclFromFallbackAcl(resource) : null;
  if (!dataset) throw Error('The existing access permissions could not be read.');
  const id = aclUrl + '#city-tours-health-' + encodeURIComponent(worker);
  const rule = getThing(dataset, id);
  let updated: Dataset;
  let restoreInheritance = false;
  if (enable) {
    if (granted(dataset, worker) && ownAcl) return;
    if (rule) throw Error('A different permission already uses the interval rule.');
    let builder = buildThing(createThing({ url: id })).addUrl(rdfType, acl + 'Authorization')
      .addUrl(acl + 'accessTo', url).addUrl(acl + 'agent', worker)
      .addUrl(acl + 'mode', acl + 'Read').addUrl(acl + 'mode', acl + 'Write');
    if (!ownAcl) builder = builder.addStringNoLocale(inheritedHash, await fingerprint(dataset));
    updated = setThing(dataset, builder.build());
  } else {
    if (!rule) return;
    if (getUrlAll(rule, acl + 'agent').join() !== worker || getUrlAll(rule, acl + 'accessTo').join() !== url) {
      throw Error('The interval grant has been edited. Review it in your Pod.');
    }
    updated = removeThing(dataset, id);
    restoreInheritance = getStringNoLocale(rule, inheritedHash) === await fingerprint(updated);
  }
  if (ownAcl && (!etag || !/^"[^"\r\n]+"$/.test(etag))) throw Error('Cannot safely update the interval ACL without its revision.');
  const result = await fetcher(aclUrl, {
    method: restoreInheritance ? 'DELETE' : 'PUT', cache: 'no-store', redirect: 'error',
    headers: { ...(ownAcl ? { 'If-Match': etag! } : { 'If-None-Match': '*' }), ...(!restoreInheritance && { 'Content-Type': 'text/turtle' }) },
    ...(!restoreInheritance && { body: await solidDatasetAsTurtle(updated) }),
  });
  if (!result.ok) throw Error('Could not update the interval permission (HTTP ' + result.status + ').');
}

async function createIfMissing(url: string, fetcher: SolidFetch) {
  const request = { cache: 'no-store', redirect: 'error' } as const;
  const found = await fetcher(url, { ...request, method: 'HEAD' });
  if (found.ok) return;
  if (found.status !== 404) throw Error('Cannot inspect health storage (HTTP ' + found.status + ').');
  const created = await fetcher(url, { ...request, method: 'PUT',
    headers: { 'Content-Type': 'text/turtle', 'If-None-Match': '*' }, body: '' });
  if (!created.ok && created.status !== 412) throw Error('Cannot prepare health storage (HTTP ' + created.status + ').');
}

export async function hasHealthWorkerAccess(webId: string, fetcher: SolidFetch, worker: string) {
  const { base } = await targets(webId, fetcher);
  for (const name of files) {
    const url = new URL(name, base).href;
    const head = await fetcher(url, { method: 'HEAD', cache: 'no-store', redirect: 'error' });
    if (head.status === 404) return false;
    if (!head.ok) throw Error('Cannot inspect the interval file (HTTP ' + head.status + ').');
    const { resource } = await inspect(url, fetcher);
    if (!hasResourceAcl(resource) || !granted(getResourceAcl(resource), worker)) return false;
  }
  return true;
}

export async function grantHealthWorkerAccess(webId: string, fetcher: SolidFetch, worker: string) {
  const { root, base } = await targets(webId, fetcher);
  let parent = root;
  for (const part of base.slice(root.length).split('/').filter(Boolean)) {
    parent += part + '/';
    await createIfMissing(parent, fetcher);
  }
  for (const name of files) {
    const url = new URL(name, base).href;
    await createIfMissing(url, fetcher);
    await changeGrant(url, worker, fetcher, true);
  }
  if (!await hasHealthWorkerAccess(webId, fetcher, worker)) throw Error('The interval permissions could not be verified.');
}

export async function revokeHealthWorkerAccess(
  webId: string, fetcher: SolidFetch, worker: string, pending: readonly IntervalFile[] = files
): Promise<IntervalFile[]> {
  const { base } = await targets(webId, fetcher);
  // One temporarily unavailable ACL must not leave the other files shared.
  const selected = files.filter(name => pending.includes(name));
  const results = await Promise.allSettled(selected.map(async name => {
    const url = new URL(name, base).href;
    const head = await fetcher(url, { method: 'HEAD', cache: 'no-store', redirect: 'error' });
    if (head.status === 404) return;
    if (!head.ok) throw Error('Cannot inspect the interval file (HTTP ' + head.status + ').');
    await changeGrant(url, worker, fetcher, false);
  }));
  return selected.filter((_, index) => results[index].status === "rejected");
}
