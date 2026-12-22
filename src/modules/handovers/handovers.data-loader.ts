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

// The agreed handover of an organisation's listing, batched by
// `<organisation>:<listing>` (hex): the latest agreement, `null` when there is
// none. Only the organisation's own handovers answer. Built per request.
export function agreedHandoverLoader(mongo: AppMongo) {
  return new DataLoader(async (keys: readonly string[]) => {
    const pairs = keys.map((key) => key.split(":") as [string, string]);
    const found = await mongo.db.handovers.findMany({
      filter: {
        status: "AGREED",
        orgId: { $in: pairs.map(([orgId]) => new ObjectId(orgId)) },
        listingId: { $in: pairs.map(([, listing]) => new ObjectId(listing)) },
      },
      sort: { agreedAt: 1, _id: 1 },
    });
    const latest = new Map(
      found.map((h) => [
        `${h.orgId?.toHexString()}:${h.listingId.toHexString()}`,
        h,
      ]),
    );
    return keys.map((key) => latest.get(key) ?? null);
  });
}
