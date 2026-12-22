import { describe, expect, test } from "bun:test";
import type { Viewer } from "@/auth/access";
import { refusal } from "~/refusals";
import { ModerationAccountsService } from "./moderation-accounts.service";

const KNOWN = "01999999-9999-7999-8999-999999999999";
const GONE = "01988888-8888-7888-8888-888888888888";

function build() {
  const searched: (string | null)[] = [];
  const batches: (readonly string[])[] = [];
  const service = new ModerationAccountsService({
    accounts: {
      lookupMany: async (ids: readonly string[]) => {
        batches.push(ids);
        return ids.map((id) => (id === KNOWN ? ({ id } as Viewer) : null));
      },
      search: async (term: string | null) => {
        searched.push(term);
        return undefined as never;
      },
    },
    access: { moderators: async () => [GONE, KNOWN] },
  });
  return { service, searched, batches };
}

describe("account", () => {
  test("answers a known id and refuses an unknown or erased one", async () => {
    const { service } = build();
    expect((await service.account(KNOWN)).id).toBe(KNOWN);
    const error = await refusal(service.account(GONE));
    expect(error.extensions["code"]).toBe(
      "moderation.errors.account-not-found",
    );
  });
});

describe("the loader", () => {
  test("reads the accounts of one tick in one batch", async () => {
    const { service, batches } = build();
    await service.moderators();
    await service.account(KNOWN);
    expect(batches).toEqual([[GONE, KNOWN]]);
  });
});

describe("accounts", () => {
  test("trims the search and lists every account when it is blank", async () => {
    const { service, searched } = build();
    await service.accounts("  awa ", { first: 20, after: null });
    await service.accounts("   ", { first: 20, after: null });
    await service.accounts(undefined, { first: 20, after: null });
    expect(searched).toEqual(["awa", null, null]);
  });
});

describe("moderators", () => {
  test("drops an id whose account is unknown or erased", async () => {
    const { service } = build();
    expect(await service.moderators()).toEqual([KNOWN]);
  });
});
