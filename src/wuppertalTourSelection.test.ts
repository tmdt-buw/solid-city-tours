import { describe, expect, it } from "vitest";
import { isUuidV4, isValidGeometry } from "./domain";
import { adoptCatalogedRoute, availableCatalogedRoutes, catalogRouteKey, catalogRouteReference } from "./routeTemplates";
import { isWuppertalTourSource, mergeWuppertalTourSelection, wuppertalTourSelection as routes } from "./wuppertalTourSelection";

describe("shared Wuppertal routes", () => {
  it("offers six distinct hikes and four cycling routes with usable Wuppertal geometry", () => {
    expect(routes.filter(route => route.category === "walking")).toHaveLength(6);
    expect(routes.filter(route => route.category === "cycling")).toHaveLength(4);
    expect(new Set(routes.map(catalogRouteKey)).size).toBe(10);
    for (const route of routes) {
      expect(isUuidV4(route.routeTemplateId)).toBe(true);
      expect(isValidGeometry(route.geometry)).toBe(true);
      expect(route.geometry).toHaveLength(1);
      expect(route.geometry[0].every(([lon, lat]) => lon > 6.99 && lon < 7.34 && lat > 51.16 && lat < 51.34)).toBe(true);
      expect(route.distanceMeters).toBeGreaterThan(2000);
      expect(route.distanceMeters).toBeLessThan(27000);
    }
  });

  it("uses one canonical record and GeoJSON per tour, with the current catalog data preferred", () => {
    expect(new Set(routes.map(route => route.datasetUrl)).size).toBe(10);
    expect(new Set(routes.map(route => route.distributionUrl)).size).toBe(10);
    const published = { ...routes[0], category: undefined, sharedTemplate: undefined, sourceCollection: undefined, description: "Current catalog description" };
    const other = { ...published, datasetUrl: "https://other.example/catalog/ds/another.ttl#it" };
    const results = mergeWuppertalTourSelection([published, other]);
    expect(results).toHaveLength(11);
    expect(results[0]).toMatchObject({ description: published.description, category: "walking", sharedTemplate: true });
    expect(results.at(-1)).toEqual(other);
  });

  it("recognizes private copies saved before individual catalog entries existed", () => {
    const original = routes[0];
    const copy = adoptCatalogedRoute(original);
    copy.adoptedFromCatalog = { routeTemplateId: original.routeTemplateId, ...original.sourceCollection! };
    copy.name = "Changed privately";
    expect(availableCatalogedRoutes(mergeWuppertalTourSelection([]), [copy])).toEqual(routes.slice(1));
    expect(catalogRouteReference(original).datasetUrl).toContain(original.routeTemplateId);
    expect(isWuppertalTourSource(copy.adoptedFromCatalog, "walking")).toBe(true);
    expect(isWuppertalTourSource(catalogRouteReference(original), "walking")).toBe(true);
    expect(isWuppertalTourSource(copy.adoptedFromCatalog, "cycling")).toBe(false);
  });

  it("preserves the interchange at Loh and the closed R3/R4 circuit", () => {
    const first = routes.find(route => route.name.includes("Mirke"))!.geometry[0];
    const second = routes.find(route => route.name.includes("Wichlinghausen"))!.geometry[0];
    const circuit = routes.find(route => route.name.startsWith("R3/R4"))!;
    expect(first.at(-1)).toEqual(second[0]);
    expect(circuit.geometry[0][0]).toEqual(circuit.geometry[0].at(-1));
    expect(circuit.distanceMeters).toBeCloseTo(26452, -1);
  });

  it("shows the selection to every Pod and tracks private copies separately", () => {
    const sourcePod = { currentPodRoot: new URL("../../", routes[0].datasetUrl).href };
    expect(availableCatalogedRoutes(routes, [], sourcePod)).toHaveLength(10);
    const draft = adoptCatalogedRoute(routes[0]);
    draft.name = "My edited tour";
    expect(draft.geometry[0]).not.toBe(routes[0].geometry[0]);
    expect(availableCatalogedRoutes(routes, [draft], sourcePod)).toEqual(routes.slice(1));
    expect(availableCatalogedRoutes(routes, [], { currentPodRoot: "https://example.org/another/" })).toHaveLength(10);
  });
});
