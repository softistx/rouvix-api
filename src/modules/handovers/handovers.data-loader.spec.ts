import { beforeEach, describe, expect, test } from "bun:test";
import { ObjectId } from "mongodb";
import { mongo } from "@/config/db";
import { clearDatabase } from "~/db";
import { safePlacePointLoader } from "./handovers.data-loader";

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
