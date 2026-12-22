import DataLoader from "dataloader";
import { ObjectId } from "mongodb";
import type { AppMongo } from "@/config/db";

// The current points of safe places, batched by id (hex): what a handover
// written before it copied its place's point falls back to. An archived or
// removed place has none. Built per request, with the services.
export function safePlacePointLoader(mongo: AppMongo) {
  return new DataLoader(async (ids: readonly string[]) => {
    const places = await mongo.db.safePlaces.findMany({
      filter: { _id: { $in: ids.map((id) => new ObjectId(id)) } },
    });
    const points = new Map(
      places.map((place) => [place._id.toHexString(), place.location]),
    );
    return ids.map((id) => points.get(id) ?? null);
  });
}
