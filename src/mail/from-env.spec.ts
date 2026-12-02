import { describe, expect, test } from "bun:test";
import { createMemoryMailer } from "@softistx/mail";
import { mailerFromEnv } from "./from-env";

const env = {
  MAIL_FROM: "rouvix@rouvix.test",
  MAIL_FROM_NAME: "Rouvix",
  BUMAIL_URL: "https://bumail.example.test/graphql",
};

describe("mailerFromEnv", () => {
  test("the sender is the configured address and name", () => {
    expect(mailerFromEnv(env).from).toEqual({
      name: "Rouvix",
      address: "rouvix@rouvix.test",
    });
  });

  test("an injected mailer stands in, and no key file is read", () => {
    const injected = createMemoryMailer();
    const wired = mailerFromEnv(
      { ...env, BUMAIL_KEY_FILE: "/nonexistent/key" },
      injected,
    );
    expect(wired.mailer).toBe(injected);
  });

  test("a key file that cannot be read stops the start-up", () => {
    expect(() =>
      mailerFromEnv({ ...env, BUMAIL_KEY_FILE: "/nonexistent/key" }),
    ).toThrow("cannot be read");
  });
});
