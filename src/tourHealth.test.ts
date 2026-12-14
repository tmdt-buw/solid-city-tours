import { describe, expect, it, vi } from "vitest";
import { loadTourHealthDataFromPod } from "./tourHealth";

describe("tour health data", () => {
  it("reads tour health data including heart-rate intervals from the Pod", async () => {
    const stepsTurtle = `
      @prefix ex: <http://example.org/health#> .
      @prefix xsd: <http://www.w3.org/2001/XMLSchema#> .

      <#e0>
        ex:startTime "2026-10-03T10:00:00.000Z"^^xsd:dateTime ;
        ex:endTime "2026-10-03T10:05:00.000Z"^^xsd:dateTime ;
        ex:steps "100"^^xsd:float .

      <#e1>
        ex:startTime "2026-10-03T10:05:00.000Z"^^xsd:dateTime ;
        ex:endTime "2026-10-03T10:10:00.000Z"^^xsd:dateTime ;
        ex:steps "200"^^xsd:float .
    `;

    const caloriesTurtle = `
      @prefix ex: <http://example.org/health#> .
      @prefix xsd: <http://www.w3.org/2001/XMLSchema#> .

      <#e0>
        ex:startTime "2026-10-03T10:00:00.000Z"^^xsd:dateTime ;
        ex:endTime "2026-10-03T10:05:00.000Z"^^xsd:dateTime ;
        ex:calories "10"^^xsd:float .

      <#e1>
        ex:startTime "2026-10-03T10:05:00.000Z"^^xsd:dateTime ;
        ex:endTime "2026-10-03T10:10:00.000Z"^^xsd:dateTime ;
        ex:calories "20"^^xsd:float .
    `;

    const heartRateTurtle = `
      @prefix ex: <http://example.org/health#> .
      @prefix xsd: <http://www.w3.org/2001/XMLSchema#> .

      <#e0>
        ex:startTime "2026-10-03T10:01:00.000Z"^^xsd:dateTime ;
        ex:endTime "2026-10-03T10:01:00.000Z"^^xsd:dateTime ;
        ex:averageHeartRate "70"^^xsd:float ;
        ex:maxHeartRate "72"^^xsd:float ;
        ex:minHeartRate "68"^^xsd:float .

      <#e1>
        ex:startTime "2026-10-03T10:03:00.000Z"^^xsd:dateTime ;
        ex:endTime "2026-10-03T10:03:00.000Z"^^xsd:dateTime ;
        ex:averageHeartRate "90"^^xsd:float ;
        ex:maxHeartRate "95"^^xsd:float ;
        ex:minHeartRate "85"^^xsd:float .

      <#e2>
        ex:startTime "2026-10-03T10:05:00.000Z"^^xsd:dateTime ;
        ex:endTime "2026-10-03T10:05:00.000Z"^^xsd:dateTime ;
        ex:averageHeartRate "100"^^xsd:float ;
        ex:maxHeartRate "105"^^xsd:float ;
        ex:minHeartRate "95"^^xsd:float .

      <#e3>
        ex:startTime "2026-10-03T10:07:00.000Z"^^xsd:dateTime ;
        ex:endTime "2026-10-03T10:07:00.000Z"^^xsd:dateTime ;
        ex:averageHeartRate "110"^^xsd:float ;
        ex:maxHeartRate "115"^^xsd:float ;
        ex:minHeartRate "105"^^xsd:float .

      <#e4>
        ex:startTime "2026-10-03T10:08:00.000Z"^^xsd:dateTime ;
        ex:endTime "2026-10-03T10:08:00.000Z"^^xsd:dateTime ;
        ex:averageHeartRate "120"^^xsd:float ;
        ex:maxHeartRate "125"^^xsd:float ;
        ex:minHeartRate "115"^^xsd:float .
    `;

    const fetcher = vi.fn(async (url: string) => {
      const body = url.includes("stepsIntervals")
        ? stepsTurtle
        : url.includes("caloriesIntervals")
          ? caloriesTurtle
          : heartRateTurtle;

      return new Response(body, {
        status: 200,
        headers: {
          "Content-Type": "text/turtle",
        },
      });
    }) as unknown as typeof fetch;

    const result = await loadTourHealthDataFromPod(
      "https://pod.example/user/",
      "2026-10-03T10:02:30.000Z",
      "2026-10-03T10:07:30.000Z",
      fetcher
    );

    expect(result.steps).toBe(150);
    expect(result.calories).toBe(15);

    // Matching heart-rate averages:
    // 90, 100, 110 -> average = 100
    expect(result.averageHeartRate).toBe(100);

    // Highest matching maxHeartRate:
    // 95, 105, 115 -> max = 115
    expect(result.maxHeartRate).toBe(115);

    expect(result.matchedHeartRateSamples).toBe(3);
    expect(result.matchedStepIntervals).toBe(2);
    expect(result.matchedCalorieIntervals).toBe(2);
  });

  it("keeps measured steps when another interval is unreadable", async () => {
    const fetcher = vi.fn(async (url: string) => url.includes("heartRate")
      ? new Response(null,{status:403})
      : new Response(url.includes("steps") ? '@prefix h: <http://example.org/health#> . <#m> h:startTime "2026-10-03T10:00:00Z"; h:endTime "2026-10-03T10:05:00Z"; h:steps "50".' : ''));
    const result = await loadTourHealthDataFromPod('https://pod.example/user/', '2026-10-03T10:00:00Z',
      '2026-10-03T10:05:00Z', fetcher as unknown as typeof fetch);
    expect(result.steps).toBe(50);
    expect(result.averageHeartRate).toBeNull();
    expect(result.unavailable).toEqual(['heartRate']);
  });

  it("returns null when no matching health data exists", async () => {
    const fetcher = vi.fn(async () => {
      return new Response(
        `@prefix ex: <http://example.org/health#> .
@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .`,
        {
          status: 200,
          headers: {
            "Content-Type": "text/turtle",
          },
        }
      );
    }) as unknown as typeof fetch;

    const result = await loadTourHealthDataFromPod(
      "https://pod.example/user/",
      "2026-10-03T10:00:00.000Z",
      "2026-10-03T10:30:00.000Z",
      fetcher
    );

    expect(result.steps).toBeNull();
    expect(result.calories).toBeNull();
    expect(result.averageHeartRate).toBeNull();
    expect(result.maxHeartRate).toBeNull();

    expect(result.matchedStepIntervals).toBe(0);
    expect(result.matchedCalorieIntervals).toBe(0);
    expect(result.matchedHeartRateSamples).toBe(0);
  });
});