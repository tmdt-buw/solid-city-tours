import {
  createAclFromFallbackAcl,
  createContainerAt,
  createThing,
  getContainedResourceUrlAll,
  getDatetime,
  getFileWithAcl,
  getPublicResourceAccess,
  getResourceAcl,
  getSolidDataset,
  getSolidDatasetWithAcl,
  getStringNoLocale,
  getThing,
  getThingAll,
  getUrl,
  getUrlAll,
  hasAccessibleAcl,
  hasFallbackAcl,
  hasResourceAcl,
  removeAll,
  saveAclFor,
  saveSolidDatasetAt,
  setAgentResourceAccess,
  setDatetime,
  setStringNoLocale,
  setThing,
  setUrl,
  setPublicResourceAccess,
} from "@inrupt/solid-client";
import { profileDocumentUrl } from "./solidProfile";

type SolidFetch = typeof fetch;
const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
const LDP_INBOX = "http://www.w3.org/ns/ldp#inbox";
const SDM = "https://w3id.org/solid-dataspace-manager#";
const ACCESS_REQUEST = `${SDM}AccessRequest`;
const errorStatus = (error: any) => error?.statusCode || error?.response?.status || error?.status;

const noCache = (fetcher: SolidFetch): SolidFetch =>
  ((input: RequestInfo | URL, init: RequestInit = {}) =>
    fetcher(input, {
      ...init,
      cache: "no-store",
      headers: { ...(init.headers || {}), "Cache-Control": "no-cache" },
    })) as SolidFetch;

export async function resolveSolidInbox(
  webId: string,
  fetcher: SolidFetch
): Promise<string | null> {
  const profile = await getSolidDataset(webId, { fetch: fetcher });
  const person = getThing(profile, webId);
  return person ? getUrl(person, LDP_INBOX) : null;
}

const normalizePodRoot = (value: string): string => {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Der private Solid Pod ist für die Inbox-Einrichtung nicht verfügbar.");
  }
  if (
    (url.protocol !== "https:" && url.protocol !== "http:") ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new Error("Der private Solid Pod ist für die Inbox-Einrichtung nicht verfügbar.");
  }
  url.pathname = `${url.pathname.replace(/\/+$/, "")}/`;
  return url.href;
};

const cityToursInboxContext = (webId: string, podRoot: string) => {
  let identity: URL;
  try {
    identity = new URL(webId);
  } catch {
    throw new Error("Die authentifizierte Solid-WebID ist ungültig.");
  }
  if (
    (identity.protocol !== "https:" && identity.protocol !== "http:") ||
    identity.username ||
    identity.password
  ) {
    throw new Error("Die authentifizierte Solid-WebID ist ungültig.");
  }
  return {
    inboxUrl: `${normalizePodRoot(podRoot)}inbox/`,
    profileUrl: webId.split("#")[0],
  };
};

const inboxAcl = async (inboxUrl: string, fetcher: SolidFetch) => {
  const resource = await getSolidDatasetWithAcl(inboxUrl, { fetch: fetcher });
  if (hasResourceAcl(resource)) {
    const acl = getResourceAcl(resource);
    if (acl) return { resource, acl };
  }
  if (hasAccessibleAcl(resource) && hasFallbackAcl(resource)) {
    return { resource, acl: createAclFromFallbackAcl(resource) };
  }
  throw new Error("Die Solid-Inbox-ACL ist nicht mit Control-Zugriff erreichbar.");
};

export async function getCityToursInboxReadiness({
  webId,
  podRoot,
  fetcher,
}: {
  webId: string;
  podRoot: string;
  fetcher: SolidFetch;
}): Promise<{ configured: boolean; inboxUrl: string }> {
  const { inboxUrl } = cityToursInboxContext(webId, podRoot);
  let linkedInbox: string | null;
  try {
    linkedInbox = await resolveSolidInbox(webId, fetcher);
  } catch (error) {
    if (errorStatus(error) === 404) return { configured: false, inboxUrl };
    throw error;
  }
  if (linkedInbox !== inboxUrl) return { configured: false, inboxUrl };

  try {
    const { acl } = await inboxAcl(inboxUrl, fetcher);
    const publicAccess = getPublicResourceAccess(acl) || {};
    return {
      configured:
        publicAccess.read === false &&
        publicAccess.append === true &&
        publicAccess.write === false &&
        publicAccess.control === false,
      inboxUrl,
    };
  } catch {
    // A missing or inaccessible explicit ACL is repairable through the
    // consented setup action. Do not silently treat inherited access as ready.
    return { configured: false, inboxUrl };
  }
}

export async function ensureCityToursInbox({
  webId,
  podRoot,
  fetcher,
}: {
  webId: string;
  podRoot: string;
  fetcher: SolidFetch;
}): Promise<string> {
  const { inboxUrl, profileUrl: lookupUrl } = cityToursInboxContext(webId, podRoot);
  try {
    await getSolidDataset(inboxUrl, { fetch: fetcher });
  } catch (error) {
    if (errorStatus(error) !== 404) throw error;
    try {
      await createContainerAt(inboxUrl, { fetch: fetcher });
    } catch (createError) {
      if (!new Set([409, 412]).has(Number(errorStatus(createError)))) throw createError;
    }
  }

  const current = await inboxAcl(inboxUrl, fetcher);
  const updatedAcl = setPublicResourceAccess(current.acl, {
    read: false,
    append: true,
    write: false,
    control: false,
  });
  await saveAclFor(current.resource, updatedAcl, { fetch: fetcher });

  const verified = await inboxAcl(inboxUrl, fetcher);
  const publicAccess = getPublicResourceAccess(verified.acl) || {};
  if (
    publicAccess.read !== false ||
    publicAccess.append !== true ||
    publicAccess.write !== false ||
    publicAccess.control !== false
  ) {
    throw new Error("Die Solid-Inbox besitzt keine verifizierte öffentliche Append-only-ACL.");
  }

  const profile = await getSolidDataset(lookupUrl, { fetch: fetcher });
  let person = getThing(profile, webId) || createThing({ url: webId });
  if (getUrl(person, LDP_INBOX) === inboxUrl) return inboxUrl;
  const profileUrl = profileDocumentUrl(profile, webId);
  person = removeAll(person, LDP_INBOX);
  person = setUrl(person, LDP_INBOX, inboxUrl);
  await saveSolidDatasetAt(profileUrl, setThing(profile, person), { fetch: fetcher });

  const savedProfile = await getSolidDataset(profileUrl, { fetch: fetcher });
  const savedPerson = getThing(savedProfile, webId);
  if (!savedPerson || getUrl(savedPerson, LDP_INBOX) !== inboxUrl) {
    throw new Error("Die Solid-Inbox konnte nicht im Solid-Profil verifiziert werden.");
  }
  return inboxUrl;
}

async function revokeAgent(url: string, agentWebId: string, fetcher: SolidFetch): Promise<void> {
  try {
    const resource = await getFileWithAcl(url, { fetch: fetcher });
    let acl;
    if (hasResourceAcl(resource)) acl = getResourceAcl(resource);
    else if (hasAccessibleAcl(resource) && hasFallbackAcl(resource)) {
      acl = createAclFromFallbackAcl(resource);
    }
    else throw new Error("Die ACL des Szenario-Snapshots ist nicht zugänglich.");
    const revoked = setAgentResourceAccess(acl, agentWebId, {
      read: false,
      append: false,
      write: false,
      control: false,
    });
    await saveAclFor(resource, revoked, { fetch: fetcher });
  } catch (error) {
    if (errorStatus(error) !== 404) throw error;
  }
}

const escapeLiteral = (value: string) =>
  value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\r?\n/g, "\\n");

function revocationDecision(request: ScenarioRequest, ownerWebId: string, archivedAt: string, decisionId: string): string {
  return [
    `@prefix sdm: <${SDM}>.`,
    "@prefix dct: <http://purl.org/dc/terms/>.",
    "@prefix as: <https://www.w3.org/ns/activitystreams#>.",
    "@prefix xsd: <http://www.w3.org/2001/XMLSchema#>.",
    "",
    "<> a sdm:AccessDecision, as:Offer;",
    `  dct:created "${archivedAt}"^^xsd:dateTime;`,
    '  sdm:decision "revoked";',
    `  sdm:decisionId "${escapeLiteral(decisionId)}";`,
    `  sdm:requestResourceUrl <${request.resourceUrl}>;`,
    `  sdm:requesterWebId <${request.requesterWebId}>;`,
    `  sdm:decidedBy <${ownerWebId}>;`,
    `  sdm:decidedAt "${archivedAt}"^^xsd:dateTime;`,
    `  sdm:archivedAt "${archivedAt}"^^xsd:dateTime;`,
    `  sdm:scenarioRunId "${escapeLiteral(request.scenarioRunId)}";`,
    `  sdm:requestId "${escapeLiteral(request.requestId)}";`,
    `  sdm:datasetIdentifier "${escapeLiteral(request.datasetIdentifier)}";`,
    `  sdm:datasetAccessUrl <${request.datasetAccessUrl}>;`,
    ...(request.applicationId ? [`  sdm:applicationId "${escapeLiteral(request.applicationId)}";`] : []),
    ...(request.catalogDatasetUrl ? [`  sdm:catalogDatasetUrl <${request.catalogDatasetUrl}>;`] : []),
    '  sdm:decisionComment "Scenario reset in City Tours.";',
    "  .",
  ].join("\n");
}

type ScenarioRequest = {
  resourceUrl: string;
  applicationId: string;
  catalogDatasetUrl: string;
  scenarioRunId: string;
  requesterWebId: string;
  datasetAccessUrl: string;
  datasetIdentifier: string;
  requestId: string;
  dataset: Awaited<ReturnType<typeof getSolidDataset>>;
  thing: ReturnType<typeof getThingAll>[number];
};

async function notifyRequester(
  request: ScenarioRequest,
  ownerWebId: string,
  archivedAt: string,
  decisionId: string,
  fetcher: SolidFetch
): Promise<void> {
  const inbox = await resolveSolidInbox(request.requesterWebId, fetcher);
  if (!inbox) throw new Error("Der Posteingang der anfragenden Person ist nicht erreichbar.");
  const response = await fetcher(inbox, {
    method: "POST",
    headers: {
      "Content-Type": "text/turtle",
      Slug: `access-decision-${decisionId}`,
    },
    body: revocationDecision(request, ownerWebId, archivedAt, decisionId),
  });
  if (!response.ok) throw new Error(`Widerrufsmitteilung fehlgeschlagen (${response.status}).`);
}

async function archiveRequest(request: ScenarioRequest, ownerWebId: string, fetcher: SolidFetch) {
  const { resourceUrl, thing } = request;
  if (getStringNoLocale(thing, `${SDM}status`) === "revoked" &&
      getDatetime(thing, `${SDM}revocationNotifiedAt`)) return;

  let archivedAt = getDatetime(thing, `${SDM}archivedAt`);
  const storedId = getStringNoLocale(thing, `${SDM}revocationDecisionId`);
  // The receiver deduplicates by decisionId, including when a successful POST
  // loses its response or two tabs resume the same revocation.
  const identity = `${request.resourceUrl}\n${request.datasetAccessUrl}\nrevoked`;
  const decisionId = storedId || Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(identity))),
    byte => byte.toString(16).padStart(2, "0")
  ).join("");
  let dataset = request.dataset;
  if (!storedId || !archivedAt || getStringNoLocale(thing, `${SDM}status`) !== "revoked") {
    await revokeAgent(request.datasetAccessUrl, request.requesterWebId, fetcher);
    archivedAt = getStringNoLocale(thing, `${SDM}status`) === "revoked" && archivedAt ? archivedAt : new Date();
    let updated = setStringNoLocale(thing, `${SDM}status`, "revoked");
    updated = setStringNoLocale(updated, `${SDM}decidedAt`, archivedAt.toISOString());
    updated = setStringNoLocale(updated, `${SDM}revocationDecisionId`, decisionId);
    updated = setDatetime(updated, `${SDM}archivedAt`, archivedAt);
    updated = setUrl(updated, `${SDM}decidedBy`, ownerWebId);
    updated = setStringNoLocale(updated, `${SDM}decisionComment`, "Scenario reset in City Tours.");
    dataset = await saveSolidDatasetAt(resourceUrl, setThing(dataset, updated), { fetch: fetcher });
  }
  await notifyRequester(request, ownerWebId, archivedAt.toISOString(), decisionId, fetcher);
  dataset = await getSolidDataset(resourceUrl, { fetch: fetcher });
  const archived = getThing(dataset, thing.url);
  if (!archived || getStringNoLocale(archived, `${SDM}revocationDecisionId`) !== decisionId ||
      getStringNoLocale(archived, `${SDM}status`) !== "revoked") {
    throw new Error("Die archivierte Anfrage konnte nicht bestätigt werden.");
  }
  await saveSolidDatasetAt(resourceUrl,
    setThing(dataset, setDatetime(archived, `${SDM}revocationNotifiedAt`, new Date())),
    { fetch: fetcher });
}

export async function revokeAndArchiveScenarioAccess({
  ownerWebId,
  scenarioRunId,
  resourceUrl,
  fetcher,
}: {
  ownerWebId: string;
  scenarioRunId: string;
  resourceUrl: string;
  fetcher: SolidFetch;
}): Promise<number> {
  const authenticatedFetch = noCache(fetcher);
  const inbox = await resolveSolidInbox(ownerWebId, authenticatedFetch);
  if (!inbox) throw new Error("Die Solid-Inbox konnte nicht aufgelöst werden.");
  const container = await getSolidDataset(inbox, { fetch: authenticatedFetch });
  const candidates = getContainedResourceUrlAll(container);
  const matches: ScenarioRequest[] = [];
  const incomplete: unknown[] = [];

  for (const candidate of candidates) {
    try {
      const dataset = await getSolidDataset(candidate, { fetch: authenticatedFetch });
      const thing = getThing(dataset, candidate) || getThingAll(dataset).find(entry => getUrlAll(entry, RDF_TYPE).includes(ACCESS_REQUEST));
      if (!thing || !getUrlAll(thing, RDF_TYPE).includes(ACCESS_REQUEST)) continue;
      const run = getStringNoLocale(thing, `${SDM}scenarioRunId`) || "";
      const applicationId = getStringNoLocale(thing, `${SDM}applicationId`) || "";
      const target = getUrl(thing, `${SDM}datasetAccessUrl`) || "";
      const requesterWebId = getUrl(thing, `${SDM}requesterWebId`) || "";
      if (
        (run && run !== scenarioRunId) ||
        target !== resourceUrl ||
        !requesterWebId
      ) {
        continue;
      }
      matches.push({
        resourceUrl: candidate,
        scenarioRunId: run,
        applicationId,
        catalogDatasetUrl: getUrl(thing, `${SDM}catalogDatasetUrl`) || "",
        requesterWebId,
        datasetAccessUrl: target,
        datasetIdentifier: getStringNoLocale(thing, `${SDM}datasetIdentifier`) || "",
        requestId: getStringNoLocale(thing, `${SDM}requestId`) || "",
        dataset,
        thing,
      });
    } catch (error) {
      // Disappeared or non-RDF inbox items cannot contain a live RDF request.
      if (![404, 410, 406, 415].includes(Number(errorStatus(error)))) incomplete.push(error);
    }
  }

  for (const request of matches) {
    try {
      await archiveRequest(request, ownerWebId, authenticatedFetch);
    } catch (error) {
      incomplete.push(error);
    }
  }
  if (incomplete.length) throw new AggregateError(incomplete, "Der Widerruf ist noch nicht vollständig bestätigt. Bitte erneut versuchen.");
  return matches.length;
}
