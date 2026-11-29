import { webcrypto } from "node:crypto";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import { addUrl, createSolidDataset, createThing, getStringNoLocale, getThing, removeAll, setStringNoLocale, setThing, setUrl } from "@inrupt/solid-client";
import { revokeAndArchiveScenarioAccess } from "./accessRequests";

const io = vi.hoisted(() => ({
  getSolidDataset: vi.fn(), getContainedResourceUrlAll: vi.fn(), getFileWithAcl: vi.fn(), saveSolidDatasetAt: vi.fn(),
}));
vi.mock("@inrupt/solid-client", async original => ({...await original<typeof import("@inrupt/solid-client")>(), ...io}));

const ns = "https://w3id.org/solid-dataspace-manager#";
const owner = "https://owner.example/profile#me";
const target = "https://owner.example/solid-tours/runs/example/activity.geojson";
const inbox = "https://owner.example/inbox/";
const run = "example";
const docs = new Map<string, ReturnType<typeof createSolidDataset>>();
const fetcher = vi.fn<typeof fetch>();
const reset = () => revokeAndArchiveScenarioAccess({ownerWebId:owner, scenarioRunId:run, resourceUrl:target, fetcher});
const missing = () => Object.assign(new Error("Gone"), { statusCode: 404 });

function addProfile(webId: string, mailbox: string) {
  const profile = setUrl(createThing({url:webId}), "http://www.w3.org/ns/ldp#inbox", mailbox);
  docs.set(webId, setThing(createSolidDataset(), profile));
}
function addRequest(id: string) {
  const url = inbox + id;
  const webId = `https://${id}.example/id`;
  addProfile(webId, `https://${id}.example/inbox/`);
  let thing = addUrl(createThing({url}), "http://www.w3.org/1999/02/22-rdf-syntax-ns#type", ns+"AccessRequest");
  for (const [key, value] of Object.entries({scenarioRunId:run, applicationId:"environmental-monitoring", requestId:id, status:"approved"})) {
    thing = setStringNoLocale(thing, ns+key, value);
  }
  thing = setUrl(setUrl(thing, ns+"datasetAccessUrl", target), ns+"requesterWebId", webId);
  docs.set(url, setThing(createSolidDataset(), thing));
  return url;
}
beforeEach(() => {
  vi.stubGlobal("crypto", webcrypto);
  vi.resetAllMocks();
  docs.clear();
  addProfile(owner, inbox);
  docs.set(inbox, createSolidDataset());
  io.getSolidDataset.mockImplementation(async (url: string) => {
    if (!docs.has(url)) throw missing();
    return docs.get(url);
  });
  io.saveSolidDatasetAt.mockImplementation(async (url, dataset) => { docs.set(url, dataset); return dataset; });
  io.getFileWithAcl.mockRejectedValue(missing());
  fetcher.mockImplementation(async () => new Response(null,{status:201}));
});
afterAll(() => vi.unstubAllGlobals());

it("keeps a failed scan pending, continues other decisions and finishes after a retry", async () => {
  const first = addRequest("first");
  const second = addRequest("second");
  let unavailable = true;
  io.getContainedResourceUrlAll.mockReturnValue([first, second, inbox+"removed"]);
  io.getSolidDataset.mockImplementation(async url => {
    if (url === second && unavailable) throw Object.assign(new Error("Unavailable"), {statusCode:503});
    if (!docs.has(url)) throw missing();
    return docs.get(url);
  });
  await expect(reset()).rejects.toThrow(/Widerruf/);
  expect(getStringNoLocale(getThing(docs.get(first)!, first)!, ns+"status")).toBe("revoked");
  expect(fetcher).toHaveBeenCalledTimes(1);
  unavailable = false;
  await expect(reset()).resolves.toBe(2);
  expect(getStringNoLocale(getThing(docs.get(second)!, second)!, ns+"status")).toBe("revoked");
  expect(fetcher.mock.calls.map(([url]) => url)).toEqual(["https://first.example/inbox/", "https://second.example/inbox/"]);
});

it("persists the revocation before delivery and retries an unacknowledged notice with the same decision", async () => {
  const url = addRequest("first");
  io.getContainedResourceUrlAll.mockReturnValue([url]);
  fetcher.mockResolvedValueOnce(new Response(null,{status:503}));
  await expect(reset()).rejects.toThrow(/Widerruf/);
  expect(getStringNoLocale(getThing(docs.get(url)!, url)!, ns+"status")).toBe("revoked");
  await expect(reset()).resolves.toBe(1);
  expect(fetcher.mock.calls[1][1]?.body).toBe(fetcher.mock.calls[0][1]?.body);
  expect(fetcher.mock.calls[1][1]?.body).toContain("sdm:decisionId");
  await expect(reset()).resolves.toBe(1);
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it("matches regular catalog requests by their exact distribution and preserves requests for other data", async () => {
  const url = addRequest("catalog");
  const other = addRequest("elsewhere");
  const original = getThing(docs.get(url)!, url)!;
  const generic = removeAll(removeAll(original, ns+"applicationId"), ns+"scenarioRunId");
  docs.set(url, setThing(docs.get(url)!, generic));
  docs.set(other, setThing(docs.get(other)!, setUrl(getThing(docs.get(other)!, other)!, ns+"datasetAccessUrl", target+".other")));
  io.getContainedResourceUrlAll.mockReturnValue([url, other]);
  await expect(reset()).resolves.toBe(1);
  expect(getStringNoLocale(getThing(docs.get(other)!, other)!, ns+"status")).toBe("approved");
  expect(fetcher.mock.calls[0][1]?.body).not.toContain("environmental-monitoring");
});
