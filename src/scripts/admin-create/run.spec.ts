import { beforeEach, describe, expect, test } from "bun:test";
import { viewerOf } from "@/auth/access";
import { AccountsService } from "@/modules/accounts";
import { type AuthApp, authApp } from "~/auth";
import { cameroon } from "~/countries";
import { clearDatabase } from "~/db";
import { adminCreate } from "./run";

let kit: AuthApp;
let accounts: AccountsService;
let lines: string[];
// The machine client of Clavix: one stable `sub` per address.
const subs = new Map<string, string>();
const machine = {
  ensureUserByEmail: async ({ email }: { email: string }) => {
    const sub = subs.get(email) ?? crypto.randomUUID();
    subs.set(email, sub);
    return { sub };
  },
};
const log = (line: string) => lines.push(line);

beforeEach(async () => {
  await clearDatabase();
  kit = authApp();
  lines = [];
  accounts = new AccountsService(kit.auth, cameroon);
});

describe("adminCreate", () => {
  test("makes the first platform admin and exits 0, sending nothing", async () => {
    expect(
      await adminCreate(
        ["admin@rouvix.test", "--phone", "+237 6 00 00 00 01"],
        accounts,
        machine,
        log,
      ),
    ).toBe(0);
    expect(lines[0]).toStartWith("created the account ");
    const account = await kit.auth.accounts.findByEmail("admin@rouvix.test");
    expect(account).not.toBeNull();
    if (account === null) return;
    expect(account).toMatchObject({ contactPhone: "+237600000001" });
    expect(await accounts.roles(viewerOf(account, cameroon))).toContain(
      "PLATFORM_ADMIN",
    );
    expect(kit.mailer.sent).toEqual([]);
  });

  test("a second run finds the account and exits 0", async () => {
    await adminCreate(["admin@rouvix.test"], accounts, machine, log);
    expect(
      await adminCreate(["admin@rouvix.test"], accounts, machine, log),
    ).toBe(0);
    expect(lines[1]).toStartWith("found the account ");
  });

  test("bad arguments exit 2 with the usage", async () => {
    expect(await adminCreate([], accounts, machine, log)).toBe(2);
    expect(lines[0]).toContain("usage: bun run admin:create");
  });

  test("a number of an unserved country is refused, exit 1", async () => {
    expect(
      await adminCreate(
        ["a@rouvix.test", "--phone", "+33600000078"],
        accounts,
        machine,
        log,
      ),
    ).toBe(1);
    expect(lines[0]).toContain("accounts.errors.unknown-country");
  });
});
