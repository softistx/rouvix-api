import { ObjectId } from "mongodb";
import type { AppMongo } from "@/config/db";
import type { Now } from "@/shared/dates";

// The comparisons made on one handover's code (spec §5.11). The count moves by
// one atomic upsert BEFORE the comparison, so parallel guesses are numbered one
// by one and no more than the allowed ones are ever compared.
export class HandoverLimits {
  constructor(
    private readonly mongo: AppMongo,
    private readonly now: Now,
  ) {}

  // Reserves one comparison and answers how many were reserved so far,
  // this one included.
  async reserve(handoverId: ObjectId): Promise<number> {
    const now = this.now();
    const row = await this.mongo.db.handoverAttempts.raw.findOneAndUpdate(
      { handoverId },
      {
        $inc: { count: 1 },
        $set: { updatedAt: now },
        $setOnInsert: { _id: new ObjectId(), createdAt: now },
      },
      { upsert: true, returnDocument: "after" },
    );
    return row?.count ?? 1;
  }

  // A new code starts the count again.
  async reset(handoverId: ObjectId) {
    await this.mongo.db.handoverAttempts.raw.deleteOne({ handoverId });
  }
}
