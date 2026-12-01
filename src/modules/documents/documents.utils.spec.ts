import { describe, expect, test } from "bun:test";
import { isTokenShaped } from "./documents.rules";
import { hashToken, newToken } from "./documents.utils";

describe("newToken", () => {
  test("is 32 random bytes in base64url and never repeats", () => {
    const tokens = Array.from({ length: 50 }, newToken);
    expect(tokens.every(isTokenShaped)).toBe(true);
    expect(new Set(tokens).size).toBe(50);
  });
});

describe("hashToken", () => {
  test("is the hex sha256: stable, and not the token", () => {
    const token = newToken();
    expect(hashToken(token)).toBe(hashToken(token));
    expect(hashToken(token)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashToken(token)).not.toContain(token);
    expect(hashToken(`${token}x`)).not.toBe(hashToken(token));
  });
});
