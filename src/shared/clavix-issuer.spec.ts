import { describe, expect, test } from "bun:test";
import { clavixIssuer } from "./clavix-issuer";

describe("clavixIssuer", () => {
  test("is CLAVIX_ISSUER as configured, trimmed", () => {
    expect(clavixIssuer({ CLAVIX_ISSUER: " https://id.example " })).toBe(
      "https://id.example",
    );
  });

  test("refuses to guess one", () => {
    expect(() => clavixIssuer({})).toThrow("CLAVIX_ISSUER is not set");
  });
});
