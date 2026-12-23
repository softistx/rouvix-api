import { beforeEach, describe, expect, test } from "bun:test";
import { AiError } from "@softistx/ai-core";
import { mongo } from "@/config/db";
import { EMBEDDING_MODEL, type Embedder, noEmbedder } from "@/embedder";
import { ListingEmbeddings } from "@/modules/listings";
import { fakeOllama } from "~/ai";
import { type AuthApp, authApp } from "~/auth";
import { clearDatabase, resetConfig } from "~/db";
import { documentContent, listingsAs, noPause, photoOf } from "~/listings";
import { retentionOf } from "~/retention";
import { publishFound, publishLost } from "~/search";
import { EmbeddingSweep } from "./embedding-sweep.service";
import { EmbeddingsService } from "./embeddings.service";

// The sweep of the vectors the publish's job missed. The listings are
// published with no embedder, so that they are open and have none.

type Me = Awaited<ReturnType<typeof listingsAs>>;

let kit: AuthApp;
beforeEach(async () => {
  await clearDatabase();
  await resetConfig();
  kit = authApp();
});

const unembedded = (n = 1) => listingsAs(kit, n, { embedder: noEmbedder });

function sweepOf(me: Me, embedder: Embedder = kit.ollama.embedder) {
  const lines: string[] = [];
  const vectors = new ListingEmbeddings(mongo);
  const sweep = new EmbeddingSweep({
    embedder,
    vectors,
    embeddings: new EmbeddingsService({
      embedder,
      listings: me.services.listings,
      vectors,
      pause: noPause,
    }),
    matching: me.services.matching,
    log: (line) => lines.push(line),
  });
  return { sweep, lines };
}

const embeddingOf = async (id: { toHexString(): string }) =>
  (await mongo.db.listings.findById(id.toHexString()))?.embedding ?? null;

const publishThree = async (me: Me) => {
  const listings = [
    await publishFound(me),
    await publishFound(me, { title: "Un sac bleu trouvé" }),
    await publishFound(me, { title: "Des clés trouvées" }),
  ];
  await kit.auth.background.settled();
  return listings;
};

describe("sweep", () => {
  test("embeds a missing vector, another model's and a former text's, once", async () => {
    const me = await unembedded();
    const [missing, otherModel, formerText] = await publishThree(me);
    if (!missing || !otherModel || !formerText) throw new Error("no listing");
    const vectors = new ListingEmbeddings(mongo);
    const vector = Array.from({ length: 768 }, () => 0.5);
    await vectors.store(otherModel._id.toHexString(), otherModel.version, {
      model: "former-model",
      textHash: "a".repeat(64),
      vector,
    });
    await vectors.store(formerText._id.toHexString(), formerText.version, {
      model: EMBEDDING_MODEL,
      textHash: "b".repeat(64),
      vector,
    });
    const { sweep } = sweepOf(me);
    expect(await sweep.sweep(10)).toBe(3);
    for (const listing of [missing, otherModel, formerText]) {
      expect((await embeddingOf(listing._id))?.model).toBe(EMBEDDING_MODEL);
    }
    expect(await sweep.sweep(10)).toBe(0);
    expect(kit.ollama.adapter.calls).toHaveLength(3);
  });

  test("embeds no more than the limit in one run, the rest in the next", async () => {
    const me = await unembedded();
    await publishThree(me);
    const { sweep } = sweepOf(me);
    expect(await sweep.sweep(2)).toBe(2);
    expect(kit.ollama.adapter.calls).toHaveLength(2);
    expect(await sweep.sweep(2)).toBe(1);
  });

  test("never embeds an ID document", async () => {
    const me = await unembedded();
    const key = await photoOf(kit, me.token);
    const listing = await me.listings.declare(
      me.viewer,
      {
        ...documentContent({ photoKeys: [key] }),
        kind: "FOUND",
        publish: true,
      },
      null,
    );
    await kit.auth.background.settled();
    expect(await sweepOf(me).sweep.sweep(10)).toBe(0);
    expect(await embeddingOf(listing._id)).toBeNull();
    expect(kit.ollama.adapter.calls).toEqual([]);
  });

  test("stops at the embedder's first failure and logs it once", async () => {
    const me = await unembedded();
    await publishThree(me);
    const down = fakeOllama({ error: new AiError("MODEL_ERROR", "down") });
    const { sweep, lines } = sweepOf(me, down.embedder);
    expect(await sweep.sweep(10)).toBe(0);
    expect(down.adapter.calls).toHaveLength(1);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("embedding sweep stopped");
  });

  test("does nothing without an embedder", async () => {
    const me = await unembedded();
    await publishThree(me);
    const { sweep, lines } = sweepOf(me, noEmbedder);
    expect(await sweep.sweep(10)).toBe(0);
    expect(lines).toEqual([]);
  });

  test("matching again after the publish tells nobody twice", async () => {
    const owner = await unembedded(1);
    const finder = await unembedded(2);
    const same = {
      title: "Téléphone noir",
      description: "Près du marché",
      categoryKey: "PHONE",
    };
    await publishLost(owner, same);
    await publishFound(finder, {
      ...same,
      attributes: { colours: ["noir"], brand: "Marque d'essai", marks: null },
      place: {
        label: "Marché de test, Douala",
        point: { latitude: 4.052, longitude: 9.705 },
        keptAt: "WITH_FINDER",
      },
    });
    await kit.auth.background.settled();
    const told = async () => [
      await mongo.db.matches.count({}),
      await mongo.db.notifyNotices.count({}),
    ];
    const before = await told();
    expect(before).toEqual([1, 2]);
    expect(await sweepOf(owner).sweep.sweep(10)).toBe(2);
    await kit.auth.background.settled();
    expect(await told()).toEqual(before);
  });

  test("is what the `embeddings` retention job runs", async () => {
    await publishThree(await unembedded(1));
    const { retention } = retentionOf(kit, await listingsAs(kit, 2));
    expect(await retention.run("embeddings")).toBe(3);
  });
});
