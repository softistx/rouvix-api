import { beforeEach, describe, expect, test } from "bun:test";
import { PLATFORM } from "@/auth/access";
import { type AuthApp, authApp } from "~/auth";
import { mintToken } from "~/clavix";
import { codeOf } from "~/codes";
import { clearDatabase, resetConfig } from "~/db";
import { fakeE164, signedIn } from "~/fixtures";
import { graphql } from "~/generated/graphql";

// Opening a second country is configuration only: `setCountry` with `active`,
// then its numbers and its code are accepted with no code change.

const OPEN_COUNTRY_MUTATION = graphql(`
  mutation OpenCountry($input: CountryInput!) {
    setCountry(input: $input) {
      active
    }
  }
`);

const MOVE_PROFILE_MUTATION = graphql(`
  mutation MoveProfile($input: UpdateProfileInput!) {
    updateProfile(input: $input) {
      phone
    }
  }
`);

// A fake Senegal number.
const NUMBER = "+221600000001";

let kit: AuthApp;
beforeEach(async () => {
  await clearDatabase();
  await resetConfig();
  kit = authApp();
});

// An account with no country yet, as one made from Clavix's claims.
const newcomer = async () => {
  const account = await kit.auth.accounts.upsertFromClaims(
    crypto.randomUUID(),
    { email: "newcomer@rouvix.test", locale: "fr" },
  );
  if (account === null) throw new Error("expected an account");
  const token = await mintToken({
    sub: account.id,
    email: account.email,
    emailVerified: true,
  });
  return { id: account.id, token };
};

const countryOf = async (id: string) =>
  (await kit.auth.accounts.find(id))?.countryCode;

const move = (token: string, input: { phone?: string; countryCode?: string }) =>
  kit.client(token).query(MOVE_PROFILE_MUTATION, { variables: { input } });

const openSenegal = async () => {
  const { account, token } = await signedIn(kit, { phone: fakeE164(1) });
  await kit.auth.permissions.grant(PLATFORM, "admins", {
    type: "user",
    id: account.id,
  });
  const opened = await kit.client(token).query(OPEN_COUNTRY_MUTATION, {
    variables: {
      input: {
        code: "SN",
        labels: [{ language: "FR", label: "Sénégal" }],
        dialCode: "+221",
        phonePattern: "^\\+221\\d{9}$",
        documentTypes: ["CNI"],
        languages: ["FR"],
        mapCenter: { latitude: 14.5, longitude: -14.5 },
        mapZoom: 6,
        idNumberPatterns: [],
        active: true,
      },
    },
  });
  expect(opened.data?.setCountry.active).toBe(true);
};

describe("a second country", () => {
  test("is refused while closed, by number and by code", async () => {
    const person = await newcomer();
    const byPhone = await move(person.token, { phone: NUMBER });
    expect(codeOf(byPhone)).toBe("accounts.errors.unknown-country");
    const byCode = await move(person.token, { countryCode: "SN" });
    expect(codeOf(byCode)).toBe("config.errors.country-not-found");
    const unknown = await move(person.token, { countryCode: "ZZ" });
    expect(codeOf(unknown)).toBe("config.errors.country-not-found");
    expect(await countryOf(person.id)).toBeNull();
  });

  test("once opened, its number gives its country", async () => {
    await openSenegal();
    const person = await newcomer();
    const moved = await move(person.token, { phone: NUMBER });
    expect(moved.data?.updateProfile.phone).toBe(NUMBER);
    expect(await countryOf(person.id)).toBe("SN");
  });

  test("once opened, a person can choose it, whatever their number", async () => {
    await openSenegal();
    const { account, token } = await signedIn(kit, { phone: fakeE164(2) });
    const moved = await move(token, { countryCode: "SN" });
    expect(moved.errors).toBeUndefined();
    expect(await countryOf(account.id)).toBe("SN");
  });
});
