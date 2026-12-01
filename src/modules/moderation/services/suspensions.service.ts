import { ObjectId } from "mongodb";
import type { AppMongo } from "@/config/db";
import type { Now } from "@/shared/dates";
import { isDuplicate } from "@/shared/duplicate-key";
import { alreadySuspended, notSuspended } from "../moderation.errors";

// The suspensions of accounts (spec §5.13): one document per account, moved
// by conditional writes so two moderators at once give one winner. janus's own
// `suspendedAt` is mirrored by the moderation service after the write wins.
export class SuspensionsService {
  constructor(
    private readonly mongo: AppMongo,
    private readonly now: Now,
  ) {}

  // Suspends the account: the account's first suspension is an upsert that
  // the unique index refuses when a suspension is already active; a lifted
  // one is made active again, its count moved. A second suspension at once is
  // `already-suspended`.
  async suspend(accountId: string, by: string, reason: string) {
    const now = this.now();
    try {
      const { upsertedCount, modifiedCount } =
        await this.mongo.db.suspensions.raw.updateOne(
          { accountId, status: { $ne: "ACTIVE" } },
          {
            $set: {
              status: "ACTIVE",
              reason,
              by,
              at: now,
              liftedBy: null,
              liftedAt: null,
              updatedAt: now,
            },
            $inc: { count: 1 },
            $setOnInsert: { _id: new ObjectId(), createdAt: now },
          },
          { upsert: true },
        );
      if (upsertedCount + modifiedCount === 0) throw alreadySuspended();
    } catch (error) {
      throw isDuplicate(error) ? alreadySuspended() : error;
    }
  }

  // Lifts the suspension: the one conditional write ACTIVE to LIFTED.
  async restore(accountId: string, by: string) {
    const now = this.now();
    const { modifiedCount } = await this.mongo.db.suspensions.raw.updateOne(
      { accountId, status: "ACTIVE" },
      {
        $set: { status: "LIFTED", liftedBy: by, liftedAt: now, updatedAt: now },
      },
    );
    if (modifiedCount === 0) throw notSuspended();
  }

  // Takes a suspension back to what it was, when janus could not be written:
  // the writes of `suspend` undone (the first one removed), the lifted one
  // lifted again by its own moderator.
  async revert(accountId: string, by: string, wasLifting: boolean) {
    const now = this.now();
    const filter = wasLifting
      ? { accountId, status: "LIFTED" as const, liftedBy: by }
      : { accountId, status: "ACTIVE" as const, by };
    const set = wasLifting
      ? { status: "ACTIVE" as const, liftedBy: null, liftedAt: null }
      : { status: "LIFTED" as const, liftedBy: by, liftedAt: now };
    await this.mongo.db.suspensions.raw.updateOne(filter, {
      $set: { ...set, updatedAt: now },
    });
  }

  async isSuspended(accountId: string) {
    return (
      (await this.mongo.db.suspensions.count({ accountId, status: "ACTIVE" })) >
      0
    );
  }
}
