import { ObjectId } from "mongodb";
import type { AppMongo } from "@/config/db";
import type { ListingDocument } from "./listings.service";

export type ListingEmbedding = NonNullable<ListingDocument["embedding"]>;

// What of a listing its embedded text is made from.
export type EmbeddedFields = Pick<
  ListingDocument,
  "documentType" | "title" | "description" | "attributes"
>;

const PAGE = 200;

// The vectors of the listings' text (spec §4.4), which the embedding job of
// src/modules/ai makes and the search's ranker compares a query to. They are
// derived fields: the module keeps them, so its collection is written here and
// nowhere else, and they are never returned.
export class ListingEmbeddings {
  constructor(private readonly mongo: AppMongo) {}

  // Stores the vector of a listing's text, under the version it was made from:
  // false when the listing was written since (its own job embeds the new text),
  // is gone, or is an ID document's, which is never embedded. The version and
  // the stamps stay: nothing a person wrote changed.
  async store(
    id: string,
    version: number,
    embedding: ListingEmbedding,
  ): Promise<boolean> {
    const { modifiedCount } = await this.mongo.db.listings.raw.updateOne(
      { _id: new ObjectId(id), version, documentType: null },
      { $set: { embedding } },
    );
    return modifiedCount === 1;
  }

  // The open listings, no ID document, whose vector is missing, was made by
  // another model, or was made from a former text: those `textHashFor` does not
  // match. A former text cannot be told in a query, so every open listing is
  // read, by pages after the last `_id`: one with nothing to embed (a null
  // hash) is passed over and never holds the others back.
  async *pending(
    model: string,
    textHashFor: (listing: EmbeddedFields) => string | null,
    pageSize = PAGE,
  ): AsyncGenerator<string> {
    let after: ObjectId | undefined;
    for (;;) {
      const page = await this.mongo.db.listings.raw
        .find(
          {
            status: "OPEN",
            documentType: null,
            ...(after && { _id: { $gt: after } }),
          },
          {
            projection: {
              documentType: 1,
              title: 1,
              description: 1,
              attributes: 1,
              "embedding.model": 1,
              "embedding.textHash": 1,
            },
            sort: { _id: 1 },
            limit: pageSize,
          },
        )
        .toArray();
      for (const doc of page) {
        const hash = textHashFor(doc);
        if (hash === null) continue;
        const { embedding } = doc;
        if (embedding?.model === model && embedding.textHash === hash) continue;
        yield doc._id.toHexString();
      }
      after = page.at(-1)?._id;
      if (page.length < pageSize) return;
    }
  }

  // The stored vectors of these listings made by `model`, by id (hex); a
  // listing with none, or another model's, is absent.
  async of(
    ids: readonly ObjectId[],
    model: string,
  ): Promise<Map<string, readonly number[]>> {
    const found = await this.mongo.db.listings.raw
      .find(
        { _id: { $in: [...ids] }, "embedding.model": model },
        { projection: { "embedding.vector": 1 } },
      )
      .toArray();
    return new Map(
      found.flatMap((doc) =>
        doc.embedding ? [[doc._id.toHexString(), doc.embedding.vector]] : [],
      ),
    );
  }
}
