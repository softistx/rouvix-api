import { describe, expect, test } from "bun:test";
import { IDENTITY_TTL_MS, identityDirectory } from "./accounts.identity";
import { NO_IDENTITY } from "./accounts.utils";

const setup = (answer: (sub: string) => unknown) => {
  let now = 1_000;
  const reads: string[] = [];
  const logs: string[] = [];
  const directory = identityDirectory({
    read: async (sub) => {
      reads.push(sub);
      return answer(sub) as never;
    },
    now: () => now,
    log: (message) => logs.push(message),
  });
  return {
    directory,
    reads,
    logs,
    advance: (ms: number) => {
      now += ms;
    },
  };
};

const ada = {
  name: " Ada ",
  givenName: "Ada",
  locale: "en-GB",
  picture: "https://c.test/a.png",
};

describe("identityDirectory", () => {
  test("reads Clavix once per sub within 5 minutes, then again", async () => {
    const { directory, reads, advance } = setup(() => ada);
    expect(await directory.of("u1")).toEqual({
      name: "Ada",
      givenName: "Ada",
      familyName: null,
      locale: "en",
      pictureUrl: "https://c.test/a.png",
    });
    await directory.of("u1");
    await directory.of("u2");
    expect(reads).toEqual(["u1", "u2"]);
    advance(IDENTITY_TTL_MS - 1);
    await directory.of("u1");
    expect(reads).toEqual(["u1", "u2"]);
    advance(1);
    await directory.of("u1");
    expect(reads).toEqual(["u1", "u2", "u1"]);
  });

  test("forget drops one sub's entry", async () => {
    const { directory, reads } = setup(() => ada);
    await directory.of("u1");
    directory.forget("u1");
    await directory.of("u1");
    expect(reads).toEqual(["u1", "u1"]);
  });

  test("an unknown user is empty; a failure is logged, empty and not cached", async () => {
    const unknown = setup(() => null);
    expect(await unknown.directory.of("u1")).toEqual(NO_IDENTITY);
    const failing = setup(() => {
      throw new Error("down");
    });
    expect(await failing.directory.of("u1")).toEqual(NO_IDENTITY);
    await failing.directory.of("u1");
    expect(failing.reads).toEqual(["u1", "u1"]);
    expect(failing.logs).toHaveLength(2);
  });
});
