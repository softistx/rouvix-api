import { ObjectId } from "mongodb";
import type { AppMongo } from "@/config/db";
import type { Now } from "@/shared/dates";
import { isDuplicate } from "@/shared/duplicate-key";

// The first two callers of a new (country, year) may both try to insert its
// counter: the unique index lets one win and the other goes again.
const TRIES = 3;

// The receipt numbers per country and year. One atomic `$inc` upsert hands
// each caller its own number, so parallel receipts never share one and no
// number is read before it is taken. A number a failed issue took is never
// given again: the series may have gaps, never a repeat.
export class ReceiptCounters {
  constructor(
    private readonly mongo: AppMongo,
    private readonly now: Now,
  ) {}

  async next(countryCode: string, year: number): Promise<number> {
    const now = this.now();
    for (let attempt = 1; ; attempt++) {
      try {
        const row = await this.mongo.db.receiptCounters.raw.findOneAndUpdate(
          { countryCode, year },
          {
            $inc: { last: 1 },
            $set: { updatedAt: now },
            $setOnInsert: { _id: new ObjectId(), createdAt: now },
          },
          { upsert: true, returnDocument: "after" },
        );
        if (!row) throw new Error("receipt counter upsert returned no row");
        return row.last;
      } catch (error) {
        if (!isDuplicate(error) || attempt >= TRIES) throw error;
      }
    }
  }
}
