import { defineMigration } from "@softistx/mongo/migrations";
import { inSession, type KitContext } from "./kit";

export const id = "2026-12-23-label-texts";

// The pair each collection was written with.
const PAIRS = { countries: "names", categories: "labels" } as const;

// Copies the `{fr, en}` pair of every country and category that has no `texts`
// yet, as human texts. Adds the field only: the pair stays as it is.
export async function copyLabelTexts(ctx: KitContext) {
  for (const [name, pair] of Object.entries(PAIRS)) {
    const collection = ctx.db.collection(name);
    const todo = await collection
      .find(
        { texts: { $exists: false }, [pair]: { $exists: true } },
        inSession(ctx),
      )
      .toArray();
    for (const doc of todo) {
      const texts = (["fr", "en"] as const).map((language) => ({
        language: language.toUpperCase(),
        text: doc[pair][language] as string,
        origin: "HUMAN",
        needsReview: false,
      }));
      await collection.updateOne(
        { _id: doc._id },
        { $set: { texts } },
        inSession(ctx),
      );
    }
  }
}

// The labels become a list per language, each with its origin (read and written
// from here on in place of the pair). `down` unsets the list; a second run
// changes nothing.
export const labelTexts = defineMigration({
  id,
  async up({ db, session }) {
    await copyLabelTexts({ db, session, migration: id });
  },
  async down({ db, session }) {
    for (const name of Object.keys(PAIRS)) {
      await db
        .collection(name)
        .updateMany(
          {},
          { $unset: { texts: "" } },
          session === undefined ? {} : { session },
        );
    }
  },
});
