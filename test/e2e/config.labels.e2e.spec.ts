import { beforeEach, describe, expect, test } from "bun:test";
import { PLATFORM } from "@/auth/access";
import type { LabelJob } from "@/modules/config/config.translation-queue";
import { type AuthApp, authApp } from "~/auth";
import { codeOf } from "~/codes";
import { clearDatabase, resetConfig } from "~/db";
import { fakeE164, signedIn } from "~/fixtures";
import { graphql } from "~/generated/graphql";

// The labels of the categories in each language, and what the admin reads of
// their automatic translation. No provider is reached: the queue is a list.

const SET_CATEGORY_LABELS_MUTATION = graphql(`
  mutation SetCategoryLabels($input: CategoryInput!) {
    setCategory(input: $input) {
      label
      labels { language label origin needsReview }
    }
  }
`);

const LABEL_TRANSLATION_QUERY = graphql(`
  query LabelTranslation {
    labelTranslation {
      available
      tokensUsed
      monthlyTokenCap
    }
  }
`);

const queued: LabelJob[] = [];
const translation = {
  translator: {
    estimate: () => 1,
    translate: async () => ({ text: "x", tokens: 1 }),
  },
  queue: {
    add: async (job: LabelJob) => {
      queued.push(job);
      return "1";
    },
    work: () => {
      throw new Error("no worker in a spec");
    },
  } as never,
  monthlyCap: 500,
};

beforeEach(async () => {
  await clearDatabase();
  await resetConfig();
  queued.length = 0;
});

async function admin(kit: AuthApp) {
  const person = await signedIn(kit, { phone: fakeE164(1) });
  await kit.auth.permissions.grant(PLATFORM, "admins", {
    type: "user",
    id: person.account.id,
  });
  return kit.client(person.token);
}

const input = (labels: { language: "FR" | "EN"; label?: string | null }[]) => ({
  variables: {
    input: {
      key: "BICYCLE",
      labels,
      parent: null,
      isDocument: false,
      order: 20,
    },
  },
});

describe("the labels of a category", () => {
  test("one language is enough, one left out stays, a language twice is refused", async () => {
    const as = await admin(authApp());
    const send = (labels: Parameters<typeof input>[0]) =>
      as.query(SET_CATEGORY_LABELS_MUTATION, input(labels));
    const made = await send([{ language: "FR", label: "Vélos" }]);
    expect(made.data?.setCategory.labels).toEqual([
      { language: "FR", label: "Vélos", origin: "HUMAN", needsReview: false },
    ]);
    await send([{ language: "EN", label: "Bikes" }]);
    const changed = await send([{ language: "FR", label: "Bicyclettes" }]);
    expect(
      changed.data?.setCategory.labels.map((l) => [l.label, l.needsReview]),
    ).toEqual([
      ["Bicyclettes", false],
      ["Bikes", true],
    ]);
    const twice = await send([
      { language: "FR", label: "a" },
      { language: "FR", label: "b" },
    ]);
    expect(codeOf(twice)).toBe("validation.errors.invalid-input");
  });

  test("off by default: the admin reads so, and nothing is queued", async () => {
    const as = await admin(authApp());
    await as.query(
      SET_CATEGORY_LABELS_MUTATION,
      input([{ language: "FR", label: "Vélos" }]),
    );
    const status = await as.query(LABEL_TRANSLATION_QUERY);
    expect(status.data?.labelTranslation).toEqual({
      available: false,
      tokensUsed: 0,
      monthlyTokenCap: 1_000_000,
    });
    expect(queued).toEqual([]);
  });

  test("switched on: a save with a missing language queues its translation", async () => {
    const app = authApp({ translation });
    const as = await admin(app);
    await as.query(
      SET_CATEGORY_LABELS_MUTATION,
      input([{ language: "FR", label: "Vélos" }]),
    );
    const status = await as.query(LABEL_TRANSLATION_QUERY);
    expect(status.data?.labelTranslation).toMatchObject({
      available: true,
      monthlyTokenCap: 500,
    });
    await Bun.sleep(20);
    expect(queued).toEqual([{ kind: "category", id: "BICYCLE", source: "FR" }]);
  });

  test("only the platform admin reads the translation's state", async () => {
    const kit = authApp();
    const visitor = await kit.client().query(LABEL_TRANSLATION_QUERY);
    expect(codeOf(visitor)).toBe("auth.errors.unauthenticated");
    const user = await signedIn(kit, { phone: fakeE164(2) });
    const plain = await kit.client(user.token).query(LABEL_TRANSLATION_QUERY);
    expect(codeOf(plain)).toBe("auth.errors.forbidden");
  });
});
