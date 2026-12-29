import { expect, it, vi } from "vitest";
import { revokeHealthWorkerAccess } from "./googleHealthPodAccess";

vi.mock("./solidStorage", () => ({
  resolvePodRoot: async () => "https://pod.example/alice/",
  deriveCssPodRoot: () => "https://pod.example/alice/",
}));

it.each(["GET", "PUT"])("revokes independently and retries only a failed ACL %s", async failedMethod => {
  const owner = "https://pod.example/alice/profile/card#me";
  const worker = "https://pod.example/worker/profile/card#me";
  const writes: string[] = [];
  let unavailable = true;
  const fetcher: typeof fetch = async (input, init) => {
    const url = String(input);
    let response: Response;
    if (init?.method === "HEAD") {
      response = new Response(null, { headers: { Link: "<" + url + '.acl>; rel="acl"', "Content-Type": "text/turtle" } });
    } else if (init?.method === "PUT") {
      expect(String(init.body)).toContain(owner);
      expect(String(init.body)).not.toContain(worker);
      writes.push(url.split("/").pop()!);
      response = new Response(null, { status: failedMethod === "PUT" && unavailable && url.endsWith("stepsIntervals.ttl.acl") ? 503 : 204 });
    } else if (failedMethod === "GET" && unavailable && url.endsWith("stepsIntervals.ttl.acl")) {
      response = new Response(null, { status: 503 });
    } else {
      const resource = url.slice(0, -4);
      const ttl = '@prefix acl: <http://www.w3.org/ns/auth/acl#> . '
        + '<#owner> a acl:Authorization; acl:agent <' + owner + '>; acl:mode acl:Read, acl:Control; acl:accessTo <' + resource + '>. '
        + '<#city-tours-health-' + encodeURIComponent(worker) + '> a acl:Authorization; acl:agent <' + worker
        + '>; acl:mode acl:Read, acl:Write; acl:accessTo <' + resource + '>.';
      response = new Response(ttl, { headers: { "Content-Type": "text/turtle", ETag: '"v1"' } });
    }
    Object.defineProperty(response, "url", { value: url });
    return response;
  };
  const failed = await revokeHealthWorkerAccess(owner, fetcher, worker);
  expect(writes.sort()).toEqual(["caloriesIntervals.ttl.acl", "heartRateIntervals.ttl.acl",
    ...(failedMethod === "PUT" ? ["stepsIntervals.ttl.acl"] : [])]);
  expect(failed).toEqual(["stepsIntervals.ttl"]);
  unavailable = false;
  writes.length = 0;
  expect(await revokeHealthWorkerAccess(owner, fetcher, worker, failed)).toEqual([]);
  expect(writes).toEqual(["stepsIntervals.ttl.acl"]);
});
