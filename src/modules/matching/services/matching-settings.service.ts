import type { AppMongo } from "@/config/db";
import type { Now } from "@/shared/dates";
import { invalidInput } from "@/shared/errors";
import {
  DEFAULT_TUNING,
  type MatchTuning,
  tuningIssues,
} from "../matching.rules";

// The threshold and weights matching uses (spec §6), tunable by the platform
// admin; the defaults until they are.
export class MatchingSettingsService {
  constructor(
    private readonly mongo: AppMongo,
    private readonly now: Now,
  ) {}

  async current(): Promise<MatchTuning> {
    const stored = await this.mongo.db.matchingSettings.findById("matching");
    return stored
      ? { threshold: stored.threshold, weights: stored.weights }
      : DEFAULT_TUNING;
  }

  // Replaces the tuning, stated whole; refused as a whole when a value is out
  // of range or the weights do not add up to 1.
  async update(input: MatchTuning): Promise<MatchTuning> {
    const issues = tuningIssues(input);
    if (issues.length > 0) throw invalidInput(issues);
    const now = this.now();
    await this.mongo.db.matchingSettings.raw.updateOne(
      { _id: "matching" },
      {
        $set: { ...input, updatedAt: now },
        $setOnInsert: { createdAt: now },
      },
      { upsert: true },
    );
    return this.current();
  }
}
