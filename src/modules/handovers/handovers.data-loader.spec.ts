import { beforeEach, describe, expect, spyOn, test } from "bun:test";
import { ObjectId } from "mongodb";
import { mongo } from "@/config/db";
import { clearDatabase } from "~/db";
import {
  agreedHandoverLoader,
  safePlacePointLoader,
} from "./handovers.data-loader";

beforeEach(() => clearDatabase());

const point = {
  type: "Point" as const,
  coordinates: [9.7, 4.05] as [number, number],
};
const make = (name: string) =>
  mongo.db.safePlaces.create({
    countryCode: "CM",
    city: "Douala",
    name,
    kind: "POLICE",
    location: point,
  });

describe("safePlacePointLoader", () => {
  test("answers each id's point in order, null for a missing or archived place", async () => {
    const kept = await make("Commissariat 1");
    const archived = await make("Commissariat 2");
    await mongo.db.safePlaces.delete(archived._id);
    const loader = safePlacePointLoader(mongo);
    const found = await Promise.all(
      [new ObjectId(), kept._id, archived._id].map((id) =>
        loader.load(id.toHexString()),
      ),
    );
    expect(found).toEqual([null, point, null]);
  });
});

const agreed = (orgId: ObjectId, listingId: ObjectId, status = "AGREED") =>
  mongo.db.handovers.create({
    conversationId: new ObjectId(),
    listingId,
    claimId: new ObjectId(),
    finderId: Bun.randomUUIDv7(),
    claimantId: Bun.randomUUIDv7(),
    orgId,
    status: status as "AGREED",
    safePlaceId: new ObjectId(),
    placeName: "Commissariat",
    placeCity: "Douala",
    at: new Date(),
    agreedAt: new Date(),
  });

describe("agreedHandoverLoader", () => {
  test("one query answers a page, agreed and own handovers only", async () => {
    const [org, other, one, two, three] = [1, 2, 3, 4, 5].map(
      () => new ObjectId(),
    ) as [ObjectId, ObjectId, ObjectId, ObjectId, ObjectId];
    const mine = await agreed(org, one);
    await agreed(org, two, "PROPOSED");
    await agreed(other, three);
    const reads = spyOn(mongo.db.handovers, "findMany");
    const loader = agreedHandoverLoader(mongo);
    const found = await Promise.all(
      [one, two, three].map((listing) =>
        loader.load(`${org.toHexString()}:${listing.toHexString()}`),
      ),
    );
    expect(found.map((h) => h?._id ?? null)).toEqual([mine._id, null, null]);
    expect(reads).toHaveBeenCalledTimes(1);
    reads.mockRestore();
  });
});
