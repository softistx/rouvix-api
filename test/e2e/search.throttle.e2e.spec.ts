import { beforeEach, describe, expect, test } from "bun:test";
import { authApp } from "~/auth";
import { codeOf } from "~/codes";
import { clearDatabase, resetConfig } from "~/db";
import { graphql } from "~/generated/graphql";
import { memoryThrottle } from "~/throttle";

const SEARCH = graphql(`
  query ThrottledSearch { searchListings(first: 1) { totalCount } }
`);
const MAP = graphql(`
  query ThrottledMap($bbox: BoundingBoxInput!) {
    mapListings(bbox: $bbox) { truncated }
  }
`);
const TOWNS = graphql(`
  query ThrottledTowns { listingTowns { name } }
`);
const LISTING = graphql(`
  query ThrottledListing($id: ID!) { listing(id: $id) { id } }
`);
const NEAR = graphql(`
  query ThrottledSafePlacesNear($point: GeoPointInput!) {
    safePlacesNear(point: $point) { distanceM }
  }
`);
const bbox = { south: 3.9, west: 9.6, north: 4.2, east: 9.9 };

beforeEach(async () => {
  await clearDatabase();
  await resetConfig();
});

describe("visitor reads are throttled per address", () => {
  test("the search and the map share one budget; past it a 429 with the wait in minutes", async () => {
    const throttle = memoryThrottle(3, 90);
    const kit = authApp({ throttle });
    const as = kit.client();
    expect((await as.query(SEARCH)).errors).toBeUndefined();
    expect(
      (await as.query(MAP, { variables: { bbox } })).errors,
    ).toBeUndefined();
    expect((await as.query(SEARCH)).errors).toBeUndefined();
    const refused = await as.query(SEARCH);
    expect(codeOf(refused)).toBe("throttle.errors.too-many");
    expect(refused.errors?.[0]?.extensions).toMatchObject({
      params: { retryAfter: 90, minutes: 2 },
    });
    expect(codeOf(await as.query(MAP, { variables: { bbox } }))).toBe(
      "throttle.errors.too-many",
    );
    expect(throttle.keys()).toEqual(["visitor-read:unknown"]);
  });

  test("the towns count in the same budget", async () => {
    const as = authApp({ throttle: memoryThrottle(1, 60) }).client();
    expect((await as.query(TOWNS)).errors).toBeUndefined();
    expect(codeOf(await as.query(TOWNS))).toBe("throttle.errors.too-many");
  });

  test("a listing read and the safe places near a point count in the same budget", async () => {
    const throttle = memoryThrottle(2, 60);
    const as = authApp({ throttle }).client();
    const point = { latitude: 4.05, longitude: 9.7 };
    const id = "000000000000000000000000";
    expect(codeOf(await as.query(LISTING, { variables: { id } }))).not.toBe(
      "throttle.errors.too-many",
    );
    expect(
      (await as.query(NEAR, { variables: { point } })).errors,
    ).toBeUndefined();
    expect(codeOf(await as.query(LISTING, { variables: { id } }))).toBe(
      "throttle.errors.too-many",
    );
    expect(codeOf(await as.query(NEAR, { variables: { point } }))).toBe(
      "throttle.errors.too-many",
    );
  });
});
