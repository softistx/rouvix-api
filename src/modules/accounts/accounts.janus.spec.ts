import { beforeEach, describe, expect, test } from "bun:test";
import { type AuthApp, authApp } from "~/auth";
import { clearDatabase } from "~/db";
import { findOrCreateByEmail } from "./accounts.janus";

let kit: AuthApp;
beforeEach(async () => {
  await clearDatabase();
  kit = authApp();
});

const fields = (email: string) => ({
  email,
  name: "Test Person",
  locale: "fr" as const,
  countryCode: "CM",
  trustScore: 50,
  finderBadge: false,
  suspendedAt: null,
});

describe("findOrCreateByEmail", () => {
  test("makes the account of an address nobody holds, and finds it after", async () => {
    const first = await findOrCreateByEmail(
      kit.auth.accounts,
      fields("one@rouvix.test"),
    );
    expect(first?.created).toBe(true);
    const again = await findOrCreateByEmail(kit.auth.accounts, {
      ...fields("ONE@rouvix.test"),
      name: "Other",
    });
    expect(again?.created).toBe(false);
    expect(again?.account.id).toBe(first?.account.id as string);
    expect(again?.account.name).toBe("Test Person");
    expect(await kit.auth.accounts.count()).toBe(1);
  });

  test("sends nothing: finding the holder is not a sign-in", async () => {
    await findOrCreateByEmail(kit.auth.accounts, fields("two@rouvix.test"));
    await findOrCreateByEmail(kit.auth.accounts, fields("two@rouvix.test"));
    expect(kit.sms.sent).toEqual([]);
    expect(kit.mailer.sent).toEqual([]);
  });
});
