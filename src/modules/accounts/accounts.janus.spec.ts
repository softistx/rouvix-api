import { beforeEach, describe, expect, test } from "bun:test";
import { type AuthApp, authApp } from "~/auth";
import { clearDatabase } from "~/db";
import { fakeE164 } from "~/fixtures";
import { findOrCreateByPhone } from "./accounts.janus";

let kit: AuthApp;
beforeEach(async () => {
  await clearDatabase();
  kit = authApp();
});

const fields = (phone: string) => ({
  phone,
  name: "Test Person",
  locale: "fr" as const,
  countryCode: "CM",
  trustScore: 50,
  finderBadge: false,
  suspendedAt: null,
  email: null,
  emailVerifiedAt: null,
});

describe("findOrCreateByPhone", () => {
  test("makes the account of a number nobody holds, and finds it after", async () => {
    const first = await findOrCreateByPhone(
      kit.auth.accounts,
      fakeE164(1),
      fields(fakeE164(1)),
    );
    expect(first?.created).toBe(true);
    const again = await findOrCreateByPhone(kit.auth.accounts, fakeE164(1), {
      ...fields(fakeE164(1)),
      name: "Other",
    });
    expect(again?.created).toBe(false);
    expect(again?.account.id).toBe(first?.account.id as string);
    expect(again?.account.name).toBe("Test Person");
    expect(await kit.auth.accounts.count()).toBe(1);
  });

  test("sends nothing: finding the holder is not a sign-in", async () => {
    await findOrCreateByPhone(
      kit.auth.accounts,
      fakeE164(2),
      fields(fakeE164(2)),
    );
    await findOrCreateByPhone(
      kit.auth.accounts,
      fakeE164(2),
      fields(fakeE164(2)),
    );
    expect(kit.sms.sent).toEqual([]);
  });
});
