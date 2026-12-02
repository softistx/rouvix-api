import { describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { ephemeralIdVault, idVault } from "./id-vault";

const key = randomBytes(32);

describe("idVault", () => {
  test("seals and opens a value, never in clear, never twice the same", () => {
    const vault = idVault(key);
    const fields = { number: "9907315846", surname: "ESSAI" };
    const a = vault.seal(fields);
    const b = vault.seal(fields);
    expect(a).not.toBe(b);
    expect(a).toStartWith("v1.");
    for (const secret of ["9907315846", "ESSAI", "OTkwNzMxNTg0Ng"]) {
      expect(a).not.toContain(secret);
    }
    expect(vault.open<typeof fields>(a)).toEqual(fields);
  });

  test("an altered text or another key does not open", () => {
    const sealed = idVault(key).seal({ number: "1" });
    const [v, iv, body = ""] = sealed.split(".");
    // The character that is replaced is the one tested (the last one is a
    // padding-free tail whose low bits may not change the bytes).
    const changed = body.at(-2) === "A" ? "B" : "A";
    const flipped = `${v}.${iv}.${body.slice(0, -2)}${changed}${body.slice(-1)}`;
    expect(() => idVault(key).open(flipped)).toThrow();
    expect(() => ephemeralIdVault().open(sealed)).toThrow();
    expect(() => idVault(key).open("plain")).toThrow(TypeError);
  });

  test("the number hash is keyed, stable, and per country", () => {
    const vault = idVault(key);
    const hash = vault.numberHash("CM", "9907315846");
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(vault.numberHash("CM", "9907315846")).toBe(hash);
    expect(vault.numberHash("GA", "9907315846")).not.toBe(hash);
    expect(ephemeralIdVault().numberHash("CM", "9907315846")).not.toBe(hash);
  });

  test("the other hashes are keyed, per country, and apart from the number's", () => {
    const vault = idVault(key);
    const holder = vault.fieldHash("holder", "CM", "ESSAI JEAN");
    expect(holder).toMatch(/^[0-9a-f]{64}$/);
    expect(vault.fieldHash("holder", "CM", "ESSAI JEAN")).toBe(holder);
    expect(vault.fieldHash("holder", "GA", "ESSAI JEAN")).not.toBe(holder);
    expect(vault.fieldHash("last4", "CM", "ESSAI JEAN")).not.toBe(holder);
    expect(vault.numberHash("CM", "ESSAI JEAN")).not.toBe(holder);
    expect(ephemeralIdVault().fieldHash("holder", "CM", "ESSAI JEAN")).not.toBe(
      holder,
    );
  });

  test("a key of another length is refused", () => {
    expect(() => idVault(randomBytes(16))).toThrow(TypeError);
  });
});
