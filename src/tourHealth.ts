import type { CompletedActivity } from "./types";
import { getTurtleParser } from '@inrupt/solid-client';
import { healthDirectory } from './googleHealthDirectory';

export type HealthInterval = {
  startTime: string;
  endTime: string;
  value: number;
};

type HeartRateInterval = {
  startTime: string;
  endTime: string;
  averageHeartRate: number;
  maxHeartRate: number;
  minHeartRate: number;
};

export type TourHealthData = {
  steps: number | null;
  calories: number | null;
  averageHeartRate: number | null;
  maxHeartRate: number | null;
  matchedStepIntervals: number;
  matchedCalorieIntervals: number;
  matchedHeartRateSamples: number;
  unavailable: ("steps" | "calories" | "heartRate")[];
};

type SolidFetch = typeof fetch;

const validDate = (value: string): number | null => {
  const parsed = new Date(value).getTime();
  return Number.isFinite(parsed) ? parsed : null;
};

// CSS may serialize the same RDF graph with different prefixes and property ordering.
async function observations(turtle: string, url: string) {
  const fields = new Map<string, Record<string, string>>();
  const parser = getTurtleParser();
  const ns = 'http://example.org/health#';
  parser.onQuad(quad => {
    if (quad.object.termType !== 'Literal' || !quad.predicate.value.startsWith(ns)) return;
    const row = fields.get(quad.subject.value) ?? {};
    row[quad.predicate.value.slice(ns.length)] = quad.object.value;
    fields.set(quad.subject.value, row);
  });
  await parser.parse(turtle, { internal_resourceInfo: { sourceIri: url, isRawData: false, linkedResources: {} } });
  return [...fields.values()];
}

async function parseIntervalTurtle(turtle: string, predicate: 'steps' | 'calories', url: string): Promise<HealthInterval[]> {
  const rows = await observations(turtle, url);
  return rows.flatMap(row => {
    const start = validDate(row.startTime), end = validDate(row.endTime), value = Number(row[predicate]);
    return start !== null && end !== null && end > start && Number.isFinite(value) && value >= 0
      ? [{ startTime: row.startTime, endTime: row.endTime, value }] : [];
  });
}

async function parseHeartRateIntervalTurtle(turtle: string, url: string): Promise<HeartRateInterval[]> {
  const rows = await observations(turtle, url);
  return rows.flatMap(row => {
    const start = validDate(row.startTime), end = validDate(row.endTime);
    const averageHeartRate = Number(row.averageHeartRate), maxHeartRate = Number(row.maxHeartRate), minHeartRate = Number(row.minHeartRate);
    return start !== null && end !== null && end >= start && [averageHeartRate, maxHeartRate, minHeartRate].every(n => Number.isFinite(n) && n >= 0)
      ? [{ startTime: row.startTime, endTime: row.endTime, averageHeartRate, maxHeartRate, minHeartRate }] : [];
  });
}

async function loadIntervalFile(
  podRoot: string,
  filename: "stepsIntervals.ttl" | "caloriesIntervals.ttl",
  predicate: "steps" | "calories",
  fetcher: SolidFetch
): Promise<HealthInterval[]> {
  const normalizedPodRoot = healthDirectory(podRoot);
  const url = `${normalizedPodRoot}${filename}`;

  const response = await fetcher(url, {
    headers: {
      Accept: "text/turtle",
      "Cache-Control": "no-cache",
    },
    cache: "no-store",
    redirect: "error",
  });

  if (!response.ok) {
    throw new Error(
      `Health-Daten konnten nicht geladen werden (${response.status}).`
    );
  }

  if (response.url && response.url !== url) {
    throw new Error(
      "Die Health-Daten wurden von einer unerwarteten URL geladen."
    );
  }

  const turtle = await response.text();

  return parseIntervalTurtle(turtle, predicate, url);
}

async function loadHeartRateIntervalFile(
  podRoot: string,
  fetcher: SolidFetch
): Promise<HeartRateInterval[]> {
  const normalizedPodRoot = healthDirectory(podRoot);
  const url =
    `${normalizedPodRoot}heartRateIntervals.ttl`;

  const response = await fetcher(url, {
    headers: {
      Accept: "text/turtle",
      "Cache-Control": "no-cache",
    },
    cache: "no-store",
    redirect: "error",
  });

  if (!response.ok) {
    throw new Error(
      `Heart-Rate-Daten konnten nicht geladen werden (${response.status}).`
    );
  }

  if (response.url && response.url !== url) {
    throw new Error(
      "Die Heart-Rate-Daten wurden von einer unerwarteten URL geladen."
    );
  }

  const turtle = await response.text();

  return parseHeartRateIntervalTurtle(turtle, url);
}

// Example:
// Interval: 18:00–18:05, Steps: 100
// Tour starts at 18:03
// Overlap = 2 of 5 minutes = 40%
// Result: 100 * 0.4 = 40 steps

function valueInsideTourWindow(
  interval: HealthInterval,
  tourStart: number,
  tourEnd: number
): number {
  const intervalStart =
    new Date(interval.startTime).getTime();

  const intervalEnd =
    new Date(interval.endTime).getTime();

  const overlapStart = Math.max(
    intervalStart,
    tourStart
  );

  const overlapEnd = Math.min(
    intervalEnd,
    tourEnd
  );

  if (overlapEnd <= overlapStart) {
    return 0;
  }

  const intervalDuration =
    intervalEnd - intervalStart;

  if (intervalDuration <= 0) {
    return 0;
  }

  const overlapDuration =
    overlapEnd - overlapStart;

  const overlapRatio =
    overlapDuration / intervalDuration;

  return interval.value * overlapRatio;
}

function heartRateInsideTourWindow(
  interval: HeartRateInterval,
  tourStart: number,
  tourEnd: number
): boolean {
  const intervalStart =
    new Date(interval.startTime).getTime();

  const intervalEnd =
    new Date(interval.endTime).getTime();

  // Google Fit can return a single heart-rate
  // measurement with identical start and end time.
  if (intervalStart === intervalEnd) {
    return (
      intervalStart >= tourStart &&
      intervalStart <= tourEnd
    );
  }

  // For real intervals, use temporal overlap.
  return (
    intervalStart < tourEnd &&
    intervalEnd > tourStart
  );
}

export async function loadTourHealthDataFromPod(
  podRoot: string,
  startedAt: string,
  completedAt: string,
  fetcher: SolidFetch
): Promise<TourHealthData> {
  const tourStart = validDate(startedAt);
  const tourEnd = validDate(completedAt);

  if (
    tourStart === null ||
    tourEnd === null ||
    tourEnd <= tourStart
  ) {
    throw new Error(
      "Der Zeitraum der Tour ist ungültig."
    );
  }

  const [
    stepsRead,
    caloriesRead,
    pulseRead,
  ] = await Promise.allSettled([
    loadIntervalFile(
      podRoot,
      "stepsIntervals.ttl",
      "steps",
      fetcher
    ),
    loadIntervalFile(
      podRoot,
      "caloriesIntervals.ttl",
      "calories",
      fetcher
    ),
    loadHeartRateIntervalFile(
      podRoot,
      fetcher
    ),
  ]);

  if ([stepsRead, caloriesRead, pulseRead].every(result => result.status === "rejected")) {
    throw new Error("Keine der Gesundheitsdateien konnte gelesen werden.");
  }
  const unavailable: TourHealthData['unavailable'] = [];
  if (stepsRead.status === "rejected") unavailable.push('steps');
  if (caloriesRead.status === "rejected") unavailable.push('calories');
  if (pulseRead.status === "rejected") unavailable.push('heartRate');
  const stepIntervals = stepsRead.status === "fulfilled" ? stepsRead.value : [];
  const calorieIntervals = caloriesRead.status === "fulfilled" ? caloriesRead.value : [];
  const heartRateIntervals = pulseRead.status === "fulfilled" ? pulseRead.value : [];

  const matchingSteps =
    stepIntervals.filter((interval) => {
      const start =
        new Date(interval.startTime).getTime();

      const end =
        new Date(interval.endTime).getTime();

      return (
        start < tourEnd &&
        end > tourStart
      );
    });

  const matchingCalories =
    calorieIntervals.filter((interval) => {
      const start =
        new Date(interval.startTime).getTime();

      const end =
        new Date(interval.endTime).getTime();

      return (
        start < tourEnd &&
        end > tourStart
      );
    });

  const matchingHeartRates =
    heartRateIntervals.filter((interval) =>
      heartRateInsideTourWindow(
        interval,
        tourStart,
        tourEnd
      )
    );

  const steps =
    matchingSteps.length > 0
      ? Math.round(
          matchingSteps.reduce(
            (total, interval) =>
              total +
              valueInsideTourWindow(
                interval,
                tourStart,
                tourEnd
              ),
            0
          )
        )
      : null;

  const calories =
    matchingCalories.length > 0
      ? Math.round(
          matchingCalories.reduce(
            (total, interval) =>
              total +
              valueInsideTourWindow(
                interval,
                tourStart,
                tourEnd
              ),
            0
          ) * 100
        ) / 100
      : null;

  const averageHeartRate =
    matchingHeartRates.length > 0
      ? Math.round(
          matchingHeartRates.reduce(
            (total, interval) =>
              total +
              interval.averageHeartRate,
            0
          ) / matchingHeartRates.length
        )
      : null;

  const maxHeartRate =
    matchingHeartRates.length > 0
      ? Math.round(
          Math.max(
            ...matchingHeartRates.map(
              (interval) =>
                interval.maxHeartRate
            )
          )
        )
      : null;

  return {
    steps,
    calories,
    averageHeartRate,
    maxHeartRate,
    unavailable,
    matchedStepIntervals:
      matchingSteps.length,
    matchedCalorieIntervals:
      matchingCalories.length,
    matchedHeartRateSamples:
      matchingHeartRates.length,
  };
}

// Missing files and empty measurement windows are not deletions. Keep their original
// retrieval time even across multiple partial refreshes. An actual zero is a measurement.
export function mergeTourHealth(activity: CompletedActivity, data: TourHealthData, updatedAt: string): CompletedActivity {
  const previous = activity.healthSummary;
  const retained: NonNullable<CompletedActivity["retainedHealth"]> = {};
  const preserve = (key: "steps" | "calories" | "heartRate") => {
    if (!previous) return;
    retained[key] = {
      at: activity.retainedHealth?.[key]?.at ?? previous.updatedAt,
      reason: data.unavailable.includes(key) ? "unavailable" : "empty",
    };
  };
  if (data.steps === null && previous?.steps != null) preserve("steps");
  if (data.calories === null && previous?.calories != null) preserve("calories");
  if (data.averageHeartRate === null && (previous?.averageHeartRate != null || previous?.maxHeartRate != null)) {
    preserve("heartRate");
  }
  return {
    ...activity,
    retainedHealth: Object.keys(retained).length ? retained : undefined,
    healthSummary: {
      steps: data.steps ?? previous?.steps ?? null,
      calories: data.calories ?? previous?.calories ?? null,
      averageHeartRate: data.averageHeartRate ?? previous?.averageHeartRate ?? null,
      maxHeartRate: data.maxHeartRate ?? previous?.maxHeartRate ?? null,
      updatedAt,
    },
  };
}
