import { describe, expect, test } from "bun:test";
import {
  accountRecipients,
  type RecipientDeps,
} from "./notifications.recipients";

const issuer = "https://id.example";

const recipientsOf = (account: Record<string, unknown> | null) =>
  accountRecipients({
    issuer,
    accounts: {
      find: async () => account,
    } as unknown as RecipientDeps["accounts"],
  });

const person = {
  locale: "en",
  email: "person@example.test",
  emailVerified: true,
  suspendedAt: null,
  disabledAt: null,
};

describe("accountRecipients", () => {
  const me = { iss: issuer, sub: "a1" };

  test("the language and the verified address", async () => {
    expect(await recipientsOf(person).contact(me)).toEqual({
      locale: "en",
      email: "person@example.test",
      canReceive: true,
    });
  });

  test("never an address that is not verified", async () => {
    const contact = await recipientsOf({
      ...person,
      emailVerified: false,
    }).contact(me);
    expect(contact?.email).toBeUndefined();
  });

  test.each(["suspendedAt", "disabledAt"])(
    "%s: nothing is sent",
    async (at) => {
      const contact = await recipientsOf({
        ...person,
        [at]: new Date(),
      }).contact(me);
      expect(contact?.canReceive).toBe(false);
    },
  );

  test("an unknown account or another issuer is nobody", async () => {
    expect(await recipientsOf(null).contact(me)).toBeNull();
    expect(
      await recipientsOf(person).contact({
        iss: "https://other.example",
        sub: "a1",
      }),
    ).toBeNull();
  });
});
