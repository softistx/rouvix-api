import DataLoader from "dataloader";
import type { Document, ObjectId } from "mongodb";
import type { AppMongo } from "@/config/db";
import type { ListingDocument } from "@/modules/listings";
import { PUBLIC } from "./matching.rules";

// How many matches each listing has, one aggregate however many listings a
// page asks for: the pairs its side has not dismissed whose other listing is
// still public, as `matchesFor` lists them, but not capped. Built per request.
export function matchCountLoader(mongo: AppMongo) {
  const pairs = (ids: ObjectId[], side: "lost" | "found"): Document[] => {
    const own = `${side}Id`;
    const other = side === "lost" ? "foundId" : "lostId";
    return [
      { $match: { [own]: { $in: ids }, [side]: { $ne: "DISMISSED" } } },
      {
        $lookup: {
          from: "listings",
          localField: other,
          foreignField: "_id",
          pipeline: [
            { $match: { status: { $in: [...PUBLIC] } } },
            { $project: { _id: 1 } },
          ],
          as: "other",
        },
      },
      { $match: { other: { $ne: [] } } },
      { $project: { _id: 0, listingId: `$${own}` } },
    ];
  };
  return new DataLoader(
    async (listings: readonly ListingDocument[]) => {
      const of = (kind: ListingDocument["kind"]) =>
        listings.filter((l) => l.kind === kind).map((l) => l._id);
      const rows = await mongo.db.matches.raw
        .aggregate<{ _id: ObjectId; count: number }>([
          ...pairs(of("LOST"), "lost"),
          {
            $unionWith: {
              coll: "matches",
              pipeline: pairs(of("FOUND"), "found"),
            },
          },
          { $group: { _id: "$listingId", count: { $sum: 1 } } },
        ])
        .toArray();
      const counts = new Map(rows.map((r) => [r._id.toHexString(), r.count]));
      return listings.map((l) => counts.get(l._id.toHexString()) ?? 0);
    },
    { cacheKeyFn: (listing) => listing._id.toHexString() },
  );
}
