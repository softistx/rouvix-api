import { beforeEach, describe, expect, test } from "bun:test";
import { mongo } from "@/config/db";
import { type AuthApp, authApp } from "~/auth";
import { clearDatabase } from "~/db";
import { accountOf, fakeE164, fakeEmail } from "~/fixtures";
import { operatorAccounts } from "./platform.accounts";

const ISSUER = "https://issuer.test";

let kit: AuthApp;
beforeEach(async () => {
  await clearDatabase();
  kit = authApp();
});

describe("the accounts as the operators' package reads them", () => {
  test("an address is found only once verified", async () => {
    const accounts = operatorAccounts(mongo, ISSUER);
    await accountOf(kit, fakeE164(1), "Unverified", false);
    const verified = await accountOf(kit, fakeE164(2), "Verified");
    expect(await accounts.findByEmail(fakeEmail(fakeE164(1)))).toBeNull();
    expect(
      await accounts.findByEmail(fakeEmail(fakeE164(2)).toUpperCase()),
    ).toMatchObject({ issuer: ISSUER, subject: verified?.id });
  });

  test("a suspended account and another issuer's key are not active", async () => {
    const accounts = operatorAccounts(mongo, ISSUER);
    const account = await accountOf(kit, fakeE164(1));
    const subject = account?.id as string;
    expect(await accounts.active({ issuer: ISSUER, subject })).toBe(true);
    expect(
      await accounts.active({ issuer: "https://other.test", subject }),
    ).toBe(false);
    await mongo.db.accounts.raw.updateOne(
      { _id: subject },
      { $set: { suspendedAt: new Date() } },
    );
    expect(await accounts.active({ issuer: ISSUER, subject })).toBe(false);
    expect(await accounts.active({ issuer: ISSUER, subject: "unknown" })).toBe(
      false,
    );
  });
});
