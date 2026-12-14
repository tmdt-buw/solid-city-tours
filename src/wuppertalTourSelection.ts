import selection from "./data/wuppertalTourSelection.json";
import { routeDistanceMeters } from "./domain";
import { catalogRouteKey, ROUTE_TEMPLATE_IDENTIFIER_PREFIX, type CatalogedRoute } from "./routeTemplates";
import type { ActivityType, AdoptedCatalogRouteReference, Coordinate } from "./types";

export const wuppertalTourSources = selection.sources;

export const wuppertalTourSelection: CatalogedRoute[] = selection.features.map(
  ({ id, properties, geometry }) => {
    const category = properties.activityType;
    if (category !== "walking" && category !== "cycling") {
      throw new Error(`Unknown Wuppertal tour category: ${category}`);
    }
    const source = wuppertalTourSources[category];
    const identifier = ROUTE_TEMPLATE_IDENTIFIER_PREFIX + id;
    const line = geometry.coordinates.map(([lon, lat]): Coordinate => [lon, lat]);
    return {
      routeTemplateId: id,
      identifier,
      sharedTemplate: true,
      category,
      name: properties.name,
      description: properties.name,
      publisher: "Gesundes Tal – City Tours",
      datasetUrl: new URL(`catalog/ds/${identifier}.ttl#it`, selection.catalogPod).href,
      distributionUrl: new URL(`public/city-tours-wuppertal/${properties.catalogFile}`, selection.catalogPod).href,
      sourceCollection: { datasetUrl: source.datasetUrl, distributionUrl: source.distributionUrl },
      geometry: [line],
      distanceMeters: routeDistanceMeters([line]),
    };
  }
);

const categoriesByKey = new Map(wuppertalTourSelection.map(route => [catalogRouteKey(route), route.category]));

export function isWuppertalTourSource(reference: Pick<AdoptedCatalogRouteReference, "routeTemplateId" | "datasetUrl"> | undefined, category: ActivityType): boolean {
  return Boolean(reference && (reference.datasetUrl === wuppertalTourSources[category].datasetUrl ||
    categoriesByKey.get(catalogRouteKey(reference)) === category));
}

export function mergeWuppertalTourSelection(discovered: CatalogedRoute[]): CatalogedRoute[] {
  const remaining = new Map(discovered.map(route => [catalogRouteKey(route), route]));
  const shared = wuppertalTourSelection.map(local => {
    const key = catalogRouteKey(local);
    const published = remaining.get(key);
    if (!published) return local;
    remaining.delete(key);
    return { ...local, ...published, category: local.category, sourceCollection: local.sourceCollection, sharedTemplate: true as const };
  });
  return [...shared, ...remaining.values()];
}
