import type { AppMongo } from "@/config/db";
import { capReached, monthOf } from "../rules";

const DUPLICATE_KEY = 11_000;

// The platform's monthly token allowance for the translation of labels.
export class TranslationUsageService {
  constructor(private readonly mongo: AppMongo) {}

  async read(now: Date, cap: number) {
    const month = monthOf(now);
    const row = await this.mongo.db.translationUsage.findById(month);
    return { month, used: row?.tokens ?? 0, reached: capReached(row, cap) };
  }

  // Whether labels are translated, and what the month spent of its allowance.
  async status(
    translation: { available: boolean; monthlyCap: number },
    now: Date,
  ) {
    const { used } = await this.read(now, translation.monthlyCap);
    return {
      available: translation.available,
      tokensUsed: used,
      monthlyTokenCap: translation.monthlyCap,
    };
  }

  // Takes `estimate` tokens of the month before a call. `busy`: they do not fit
  // while other calls hold theirs. `full`: they do not fit at all.
  async reserve(month: string, estimate: number, cap: number) {
    await this.ensure(month);
    const usage = this.mongo.db.translationUsage.raw;
    const taken = await usage.updateOne(
      {
        _id: month,
        tokens: { $lte: cap - estimate },
        $or: [{ stoppedAt: null }, { stoppedAt: { $lt: cap } }],
      },
      { $inc: { tokens: estimate, reserved: estimate } },
    );
    if (taken.modifiedCount === 1) return "reserved" as const;
    const stopped = await usage.updateOne(
      { _id: month, reserved: { $lte: 0 } },
      { $set: { stoppedAt: cap } },
    );
    return stopped.matchedCount === 1 ? ("full" as const) : ("busy" as const);
  }

  // Replaces a reservation by what the call was billed.
  async settle(month: string, estimate: number, billed: number) {
    await this.mongo.db.translationUsage.raw.updateOne(
      { _id: month },
      { $inc: { tokens: billed - estimate, reserved: -estimate } },
    );
  }

  private async ensure(month: string) {
    try {
      await this.mongo.db.translationUsage.raw.updateOne(
        { _id: month },
        { $setOnInsert: { tokens: 0, reserved: 0, stoppedAt: null } },
        { upsert: true },
      );
    } catch (error) {
      if ((error as { code?: number }).code !== DUPLICATE_KEY) throw error;
    }
  }
}
