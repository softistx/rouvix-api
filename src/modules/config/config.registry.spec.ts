import { describe, expect, test } from "bun:test";
import { countryRegistry } from "./config.registry";

const registry = countryRegistry([
  { code: "CM", dialCode: "+237", active: true },
  { code: "SN", dialCode: "+221", active: false },
  { code: "AA", dialCode: "+1", active: true },
  { code: "BB", dialCode: "+1242", active: true },
]);

describe("countryRegistry", () => {
  test("reads the active country of a number, the longest dial code first", () => {
    expect(registry.ofPhone("+237600000001")).toBe("CM");
    expect(registry.ofPhone("+124200000001")).toBe("BB");
    expect(registry.ofPhone("+100000000001")).toBe("AA");
    expect(registry.ofPhone("+221700000001")).toBeNull();
    expect(registry.ofPhone("+33600000078")).toBeNull();
  });

  test("gives the dial code of a number, inactive countries included", () => {
    expect(registry.dialCodeOf("+221700000001")).toBe("+221");
    expect(registry.dialCodeOf("+33600000078")).toBeNull();
  });

  test("says which codes are active", () => {
    expect(registry.isActive("CM")).toBe(true);
    expect(registry.isActive("SN")).toBe(false);
    expect(registry.isActive("ZZ")).toBe(false);
  });
});
