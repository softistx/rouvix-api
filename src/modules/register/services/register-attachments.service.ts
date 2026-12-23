import type { AppMongo } from "@/config/db";

// Who carries a media key among every organisation's register entries, asked
// by the media rules and by a verification request. A deliberate exception to
// `scoped()`: the key is all a media read is given, so the organisation is what
// the lookup finds, never what it is filtered by. It writes nothing, and the
// caller checks the viewer against the organisation it answers.
export class RegisterAttachments {
  constructor(private readonly mongo: AppMongo) {}

  // The entries whose photos hold `key`, whatever their organisation.
  carriersOfPhoto(key: string) {
    return this.mongo.db.registerEntries.findMany({
      filter: { photoKeys: key },
    });
  }

  // The entry the document `key` is attached to; one at most (unique index).
  carrierOfDocument(key: string) {
    return this.mongo.db.registerEntries.findFirst({ documentKeys: key });
  }

  // The keys among `keys` attached to an entry, `except` aside.
  async documentKeysCarried(keys: readonly string[], except?: string) {
    if (keys.length === 0) return new Set<string>();
    const entries = await this.mongo.db.registerEntries.findMany({
      filter: { documentKeys: { $in: [...keys] } },
    });
    return new Set(
      entries
        .filter((entry) => entry._id.toHexString() !== except)
        .flatMap((entry) => entry.documentKeys),
    );
  }
}
