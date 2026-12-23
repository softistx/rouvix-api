import type { AppMongo } from "@/config/db";

// Who carries a media key among every organisation's register entries, asked
// by the media rules, a verification request and the listings' photo deletes.
// A deliberate exception to `scoped()`: the key is all a media read is given,
// so the organisation is what the lookup finds, never what it is filtered by;
// the caller checks the viewer against the organisation it answers. Its one
// write drops the keys of photos that no longer exist.
export class RegisterAttachments {
  constructor(private readonly mongo: AppMongo) {}

  // The entries whose photos hold `key`, whatever their organisation.
  carriersOfPhoto(key: string) {
    return this.mongo.db.registerEntries.findMany({
      filter: { photoKeys: key },
    });
  }

  // Takes deleted photos off every entry that carries them: one atomic pull
  // per entry, idempotent, which raises the entry's version so that an edit
  // read before it is refused as stale rather than put a dead key back.
  async releasePhotoKeys(keys: readonly string[]) {
    if (keys.length === 0) return;
    await this.mongo.db.registerEntries.updateMany(
      { photoKeys: { $in: [...keys] } },
      { $pull: { photoKeys: { $in: [...keys] } } },
    );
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
