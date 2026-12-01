import { ObjectId } from "mongodb";
import type { Auth } from "@/auth/auth";
import type { AppMongo } from "@/config/db";
import { LOW_TRUST, type TrustScores } from "@/modules/conversations";
import type { Now } from "@/shared/dates";
import { quietly } from "@/shared/quietly";
import { TRUST_START, trustScoreOf } from "../moderation.rules";
import { firstCounters } from "../moderation.utils";

// What moves an account's trust (spec §5.13), told by the modules that know:
// a failed proof (claims), an upheld report and a suspension (moderation), a
// confirmed handover (handovers) and a review received (handovers).
export type TrustEvent =
  | { kind: "handover" }
  | { kind: "failed-proof" }
  | { kind: "upheld-report" }
  | { kind: "suspension" }
  | { kind: "review"; stars: number };

// What the other modules are given: `record` never throws (a score that could
// not move is logged; the event that caused it stands).
export interface TrustEvents {
  record(accountId: string, event: TrustEvent): Promise<void>;
}

const COUNTER = {
  handover: "handovers",
  "failed-proof": "failedProofs",
  "upheld-report": "upheldReports",
  suspension: "suspensions",
  review: "reviewCount",
} as const;

const DAY_MS = 86_400_000;

// The trust scores, owned by rouvix (the janus account's own `trustScore` is
// not read): each event is an atomic increment of its counter, then the
// score is recomputed from the counters and the account's age and stored.
export class TrustService implements TrustEvents, TrustScores {
  constructor(
    private readonly mongo: AppMongo,
    private readonly deps: { auth: Pick<Auth, "accounts">; now: Now },
  ) {}

  async scoreOf(accountId: string) {
    const stored = await this.mongo.db.trustScores.findOne({ accountId });
    if (stored === null) return this.recompute(accountId, {});
    // The score ages with the account (its days count): one older than a day
    // is recomputed from its counters and written back, the guarded write.
    const now = this.deps.now();
    if (now.getTime() - stored.updatedAt.getTime() <= DAY_MS) {
      return stored.score;
    }
    const score = await this.recompute(accountId, stored);
    await quietly(`moderation trust refresh of ${accountId}`, () =>
      this.store(accountId, stored, score, now),
    );
    return score;
  }

  // The nightly refresh: every score not written for a day is recomputed from
  // its counters and the account's age and stored (the guarded write), so a
  // score nobody read still ages. Answers how many it refreshed.
  async refreshStale(limit: number): Promise<number> {
    const now = this.deps.now();
    const stale = await this.mongo.db.trustScores.findMany({
      filter: { updatedAt: { $lte: new Date(now.getTime() - DAY_MS) } },
      limit,
      sort: { updatedAt: 1 },
    });
    let refreshed = 0;
    for (const counters of stale) {
      const ok = await quietly(
        `moderation trust refresh of ${counters.accountId}`,
        async () =>
          this.store(
            counters.accountId,
            counters,
            await this.recompute(counters.accountId, counters),
            now,
          ),
      );
      if (ok) refreshed += 1;
    }
    return refreshed;
  }

  async isLow(accountId: string) {
    return (await this.scoreOf(accountId)) < LOW_TRUST;
  }

  async record(accountId: string, event: TrustEvent) {
    await quietly(
      `moderation trust ${event.kind} of ${accountId}`,
      async () => {
        const inc: Record<string, number> = { [COUNTER[event.kind]]: 1 };
        if (event.kind === "review") inc["reviewStars"] = event.stars;
        const now = this.deps.now();
        const counters = await this.mongo.db.trustScores.raw.findOneAndUpdate(
          { accountId },
          {
            $inc: inc,
            $set: { updatedAt: now },
            $setOnInsert: {
              _id: new ObjectId(),
              createdAt: now,
              ...firstCounters(inc),
            },
          },
          { upsert: true, returnDocument: "after" },
        );
        if (counters === null) return;
        const score = await this.recompute(accountId, counters);
        await this.store(accountId, counters, score, now);
      },
    );
  }

  // Written only while the counters are the ones the score came from: an
  // event that landed meanwhile writes the score of its own, later, view.
  private async store(
    accountId: string,
    counters: {
      handovers: number;
      failedProofs: number;
      upheldReports: number;
      suspensions: number;
      reviewCount: number;
      reviewStars: number;
    },
    score: number,
    now: Date,
  ) {
    await this.mongo.db.trustScores.raw.updateOne(
      {
        accountId,
        handovers: counters.handovers,
        failedProofs: counters.failedProofs,
        upheldReports: counters.upheldReports,
        suspensions: counters.suspensions,
        reviewCount: counters.reviewCount,
        reviewStars: counters.reviewStars,
      },
      { $set: { score, updatedAt: now } },
    );
  }

  // The score the facts give, with the account's age read from janus; an
  // unknown account has no age.
  private async recompute(
    accountId: string,
    counters: {
      handovers?: number;
      failedProofs?: number;
      upheldReports?: number;
      suspensions?: number;
      reviewCount?: number;
      reviewStars?: number;
    },
  ) {
    const account = await this.deps.auth.accounts.find(accountId);
    if (account === null && Object.keys(counters).length === 0) {
      return TRUST_START;
    }
    const age = account
      ? (this.deps.now().getTime() - account.createdAt.getTime()) / DAY_MS
      : 0;
    return trustScoreOf({
      ageDays: age,
      handovers: counters.handovers ?? 0,
      failedProofs: counters.failedProofs ?? 0,
      upheldReports: counters.upheldReports ?? 0,
      suspensions: counters.suspensions ?? 0,
      reviewCount: counters.reviewCount ?? 0,
      reviewStars: counters.reviewStars ?? 0,
    });
  }
}
