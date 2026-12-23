import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Glob } from "bun";
import { type AuthApp, authApp } from "~/auth";
import { issuer } from "~/clavix";
import { clearDatabase, resetConfig } from "~/db";
import { signedIn } from "~/fixtures";
import { graphql } from "~/generated/graphql";
import { documentContent, foundContent, photoOf } from "~/listings";
import { fakeCniLines } from "~/ocr";

// AGENTS.md, "ID documents never leave the VPS": an ID document's photo goes
// to the local OCR and blur only. At run time, a document declared through
// the API is processed while every port that reaches out of the process is a
// spy (the geocoder, the SMS sender, the mailer, and `fetch` itself), and none
// is called; the OCR is the one given the photo. In the code, the pipeline's
// files import no remote adapter, and no source file imports a provider SDK
// or the house AI SDK outside the gate.

const DECLARE_MUTATION = graphql(`
  mutation DeclareForRemote($input: DeclareListingInput!) {
    declareListing(input: $input) { id status }
  }
`);

const ISSUER_READS = [
  `${issuer}/.well-known/openid-configuration`,
  `${issuer}/jwks.json`,
];

let kit: AuthApp;
let fetched: string[];
const realFetch = globalThis.fetch;
beforeEach(async () => {
  await clearDatabase();
  await resetConfig();
  kit = authApp();
  kit.ocr.answer(fakeCniLines());
  fetched = [];
  globalThis.fetch = Object.assign(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      // The bearer token's check reads the local issuer's keys.
      if (!ISSUER_READS.includes(url)) fetched.push(url);
      return realFetch(input, init);
    },
    realFetch,
  );
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("an ID document's photo, at run time", () => {
  test("reaches the local OCR and blur, and no port that leaves the process", async () => {
    const { token } = await signedIn(kit);
    const key = await photoOf(kit, token);
    const uploaded = kit.storage.objects.size;
    const declared = await kit.client(token).query(DECLARE_MUTATION, {
      variables: {
        input: {
          kind: "FOUND",
          content: documentContent({ photoKeys: [key] }),
          publish: true,
        },
      },
    });
    expect(declared.data?.declareListing.status).toBe("PENDING");
    await kit.auth.background.settled();
    expect(kit.ocr.images).toHaveLength(1);
    // The blurred copy is the one object the job added, in our own bucket.
    expect(kit.storage.objects.size).toBe(uploaded + 1);
    expect(fetched).toEqual([]);
    expect(kit.geocoder.asked).toEqual([]);
    expect(kit.sms.sent).toEqual([]);
    expect(kit.mailer.sent).toEqual([]);
  });

  test("an object's photo found ID-like is held the same way", async () => {
    const { token } = await signedIn(kit);
    const key = await photoOf(kit, token);
    await kit.client(token).query(DECLARE_MUTATION, {
      variables: {
        input: {
          kind: "FOUND",
          content: foundContent({ photoKeys: [key] }),
          publish: true,
        },
      },
    });
    await kit.auth.background.settled();
    expect(fetched).toEqual([]);
    expect(kit.geocoder.asked).toEqual([]);
  });
});

const PIPELINE = [
  "src/modules/listings/services/id-documents.service.ts",
  "src/modules/listings/services/photos.service.ts",
  "src/modules/listings/rules/id-fields.rules.ts",
  "src/modules/listings/rules/id-text.rules.ts",
  "src/ocr/*.ts",
  "src/redactor/*.ts",
  "src/vault/*.ts",
];
const REMOTE = [
  "@/geocoder",
  "@/sms",
  "@/mail",
  "@softistx/mail",
  "@softistx/ai-",
  "@anthropic-ai/",
  "openai",
];

// The label translation's files: text only, no photo reaches them.
const TRANSLATION = [
  "src/config/translation.ts",
  "src/modules/config/config.ai-translator.ts",
  "src/modules/config/rules/labels.rules.ts",
];

const importsOf = async (path: string) =>
  [...(await Bun.file(path).text()).matchAll(/from "([^"]+)"/g)].map(
    (m) => m[1] as string,
  );

const sources = async (patterns: readonly string[]) => {
  const out: string[] = [];
  for (const pattern of patterns) {
    for await (const path of new Glob(pattern).scan(".")) {
      if (!path.endsWith(".spec.ts")) out.push(path);
    }
  }
  return out;
};

describe("an ID document's photo, in the code", () => {
  test("the pipeline imports no remote adapter", async () => {
    const found: string[] = [];
    for (const path of await sources(PIPELINE)) {
      for (const from of await importsOf(path)) {
        if (REMOTE.some((remote) => from.startsWith(remote))) {
          found.push(`${path}: ${from}`);
        }
      }
    }
    expect(found).toEqual([]);
  });

  test("no source imports a provider SDK, and the house AI SDK only in the AI adapters", async () => {
    // The describer and the embedder ports with the server's choice of their
    // adapters (src/config/ai.ts), the ai module's own files, and the
    // translation of the labels, which sends a category's or a country's name.
    const allowed = ["src/modules/ai/", "src/describer/", "src/embedder/"];
    const found: string[] = [];
    for (const path of await sources(["src/**/*.ts"])) {
      for (const from of await importsOf(path)) {
        const provider = /^(@anthropic-ai\/|openai|@google\/|@mistralai\/)/;
        const ai = from.startsWith("@softistx/ai-");
        if (
          provider.test(from) ||
          (ai &&
            path !== "src/config/ai.ts" &&
            !TRANSLATION.includes(path) &&
            !allowed.some((prefix) => path.startsWith(prefix)))
        ) {
          found.push(`${path}: ${from}`);
        }
      }
    }
    expect(found).toEqual([]);
  });

  test("Claude is reached through the remote photo guard and nothing else", async () => {
    // `ObjectDescriber.describe` is called by one file, whose call sits in the
    // guard's callback; the Anthropic adapter is built by the server's config
    // (the suggestions', and the label translation's with its own key) and by
    // nothing else.
    const callers: string[] = [];
    const adapters: string[] = [];
    for (const path of await sources(["src/**/*.ts", "test/**/*.ts"])) {
      const text = await Bun.file(path).text();
      if (/\bdescriber\.describe\(/.test(text)) callers.push(path);
      if (/from "@softistx\/ai-anthropic"/.test(text)) adapters.push(path);
    }
    expect(callers).toEqual(["src/modules/ai/services/suggestions.service.ts"]);
    expect(adapters.sort()).toEqual([
      "src/config/ai.ts",
      "src/config/translation.ts",
    ]);
    const service = await Bun.file(callers[0] as string).text();
    expect(service).toMatch(/guard\.send\(/);
  });
});
