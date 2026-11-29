import type {
  Coordinate,
  DurationSource,
  MultiLineCoordinates,
  RouteSource,
} from "./types";
import { isValidGeometry } from "./domain";

export type ImportedRoute = {
  name: string;
  geometry: MultiLineCoordinates;
  routeSource: Extract<RouteSource, "gpx" | "geojson">;
  durationMinutes?: number;
  durationSource?: DurationSource;
};

export type ImportRouteLabels = {
  importedTour: string;
  importedGpxTour: string;
};

const coordinate = (value: unknown): Coordinate | null => {
  if (!Array.isArray(value) || value.length < 2) return null;
  const numeric = (part: unknown) =>
    typeof part === "number" || (typeof part === "string" && part.trim() !== "") ? Number(part) : NaN;
  const longitude = numeric(value[0]);
  const latitude = numeric(value[1]);
  if (
    !Number.isFinite(longitude) ||
    !Number.isFinite(latitude) ||
    longitude < -180 ||
    longitude > 180 ||
    latitude < -90 ||
    latitude > 90
  ) {
    return null;
  }
  return [longitude, latitude];
};

function geometryLines(geometry: any): MultiLineCoordinates {
  if (!geometry || typeof geometry !== "object") return [];
  if (geometry.type === "LineString") {
    const line = (geometry.coordinates || []).map(coordinate).filter(Boolean) as Coordinate[];
    return line.length >= 2 ? [line] : [];
  }
  if (geometry.type === "MultiLineString") {
    return (geometry.coordinates || [])
      .map((line: unknown[]) => line.map(coordinate).filter(Boolean) as Coordinate[])
      .filter((line: Coordinate[]) => line.length >= 2);
  }
  return [];
}

export function importGeoJson(text: string, fallbackName: string): ImportedRoute {
  let input: any;
  try {
    input = JSON.parse(text);
  } catch {
    throw new Error("Die Datei enthält kein gültiges GeoJSON.");
  }

  const features = input?.type === "FeatureCollection" ? input.features || [] : [input];
  const lines = features.flatMap((feature: any) =>
    geometryLines(feature?.type === "Feature" ? feature.geometry : feature)
  );
  if (!isValidGeometry(lines)) {
    throw new Error("GeoJSON muss mindestens eine LineString-Geometrie enthalten.");
  }

  const properties = features.find((feature: any) => feature?.properties)?.properties || {};

  return {
    name: String(properties.name || fallbackName || "Importierte Tour"),
    geometry: lines,
    routeSource: "geojson",
    durationMinutes: undefined,
    durationSource: undefined,
  };
}

const elements = (root: Document | Element, localName: string): Element[] =>
  Array.from(root.getElementsByTagNameNS("*", localName));

function gpxSections(parents: Element[], pointName: string) {
  const lines: MultiLineCoordinates = [];
  let elapsedMs = 0;
  let fullyTimed = true;
  for (const parent of parents) {
    const line: Coordinate[] = [];
    let first = NaN;
    let last = NaN;
    let chronological = true;
    for (const element of elements(parent, pointName)) {
      const lat = element.getAttribute("lat")?.trim();
      const lon = element.getAttribute("lon")?.trim();
      if (!lat || !lon) continue;
      const point = coordinate([Number(lon), Number(lat)]);
      if (!point) continue;
      const time = Date.parse(elements(element, "time")[0]?.textContent || "");
      if (line.length === 0) first = time;
      if (Number.isFinite(time) && Number.isFinite(last) && time < last) chronological = false;
      last = time;
      line.push(point);
    }
    if (line.length < 2) continue;
    lines.push(line);
    if (chronological && last > first) elapsedMs += last - first;
    else fullyTimed = false;
  }
  return { lines, elapsedMs: fullyTimed ? elapsedMs : 0 };
}

export function importGpx(
  text: string,
  fallbackName: string,
  unnamedFallback = "Importierte GPX-Tour"
): ImportedRoute {
  const document = new DOMParser().parseFromString(text, "application/xml");
  if (document.querySelector("parsererror")) throw new Error("Die GPX-Datei ist ungültig.");

  const tracks = gpxSections(elements(document, "trkseg"), "trkpt");
  const { lines, elapsedMs } = tracks.lines.length ? tracks : gpxSections(elements(document, "rte"), "rtept");
  if (!isValidGeometry(lines)) throw new Error("GPX enthält keinen nutzbaren Track.");
  const name = elements(document, "name")[0]?.textContent?.trim() || fallbackName;

  return {
    name: name || unnamedFallback,
    geometry: lines,
    routeSource: "gpx",
    durationMinutes: elapsedMs > 0 ? elapsedMs / 60_000 : undefined,
    durationSource: elapsedMs > 0 ? "gpx" : undefined,
  };
}

export function importRouteFile(
  fileName: string,
  text: string,
  labels: ImportRouteLabels = {
    importedTour: "Importierte Tour",
    importedGpxTour: "Importierte GPX-Tour",
  }
): ImportedRoute {
  const baseName = fileName.replace(/\.(gpx|geojson|json)$/i, "") || labels.importedTour;
  if (/\.gpx$/i.test(fileName)) return importGpx(text, baseName, labels.importedGpxTour);
  if (/\.(geojson|json)$/i.test(fileName)) return importGeoJson(text, baseName);
  throw new Error("Unterstützt werden GPX-, GeoJSON- und JSON-Dateien.");
}
