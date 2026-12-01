import type { Identity } from "@/auth/identity";
import type { AppMongo } from "@/config/db";
import type { PushSender, PushTarget } from "@/push";
import type { Now } from "@/shared/dates";
import { invalidInput } from "@/shared/errors";
import { pushUnavailable } from "../notifications.errors";
import { isPushEndpoint, MAX_PUSH_SUBSCRIPTIONS } from "../notifications.rules";

// The browsers an account subscribed to Web Push. The endpoint and the keys
// are secrets of the device: nothing here returns them but to the sender.
export class PushSubscriptions {
  constructor(
    private readonly mongo: AppMongo,
    private readonly push: Pick<PushSender, "available" | "keyId">,
    private readonly now: Now,
  ) {}

  // Saves a browser's subscription for `owner` (its OpenID pair), with the id
  // of the VAPID key it subscribed under. An endpoint belongs to one identity:
  // a browser handed to another moves to it. The oldest beyond ten are dropped.
  async subscribe(owner: Identity, target: PushTarget) {
    if (!this.push.available) throw pushUnavailable();
    if (!isPushEndpoint(target.endpoint)) {
      throw invalidInput([
        { path: "endpoint", code: "validation.errors.invalid-format" },
      ]);
    }
    const now = this.now();
    await this.mongo.db.pushSubscriptions.raw.updateOne(
      { endpoint: target.endpoint },
      {
        $set: {
          iss: owner.iss,
          sub: owner.sub,
          keyId: this.push.keyId,
          p256dh: target.p256dh,
          auth: target.auth,
          updatedAt: now,
        },
        $setOnInsert: { createdAt: now },
      },
      { upsert: true },
    );
    const stale = await this.mongo.db.pushSubscriptions.raw
      .find({ iss: owner.iss, sub: owner.sub }, { projection: { _id: 1 } })
      .sort({ createdAt: -1 })
      .skip(MAX_PUSH_SUBSCRIPTIONS)
      .toArray();
    if (stale.length > 0) {
      await this.mongo.db.pushSubscriptions.raw.deleteMany({
        _id: { $in: stale.map((row) => row._id) },
      });
    }
    return true;
  }

  // Forgets the identity's subscription for `endpoint`: true when there was one.
  async unsubscribe(owner: Identity, endpoint: string) {
    const removed = await this.mongo.db.pushSubscriptions.raw.deleteOne({
      iss: owner.iss,
      sub: owner.sub,
      endpoint,
    });
    return removed.deletedCount > 0;
  }

  async of(owner: Identity): Promise<PushTarget[]> {
    const rows = await this.mongo.db.pushSubscriptions.raw
      .find({ iss: owner.iss, sub: owner.sub })
      .toArray();
    return rows.map(({ endpoint, p256dh, auth }) => ({
      endpoint,
      p256dh,
      auth,
    }));
  }

  // Drops the subscriptions a push service said are gone.
  async drop(endpoints: readonly string[]) {
    if (endpoints.length === 0) return;
    await this.mongo.db.pushSubscriptions.raw.deleteMany({
      endpoint: { $in: [...endpoints] },
    });
  }
}
