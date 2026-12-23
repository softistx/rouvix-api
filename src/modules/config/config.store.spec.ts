import { describe, expect, test } from "bun:test";
import type { CountryEntry } from "./config.registry";
import { countryDirectory } from "./config.store";

const cameroon = { code: "CM", dialCode: "+237", active: true };
const senegal = { code: "SN", dialCode: "+221", active: true };
const number = "+221700000001";

function setup() {
  const state = {
    at: 0,
    reads: 0,
    failing: false,
    rows: [cameroon] as CountryEntry[],
    failures: 0,
  };
  const directory = countryDirectory({
    read: async () => {
      state.reads += 1;
      if (state.failing) throw new Error("down");
      return state.rows;
    },
    fallback: "CM",
    now: () => state.at,
    ttlMs: 1_000,
    onFailure: () => {
      state.failures += 1;
    },
  });
  return { state, directory };
}

describe("countryDirectory", () => {
  test("reads once for many first callers, then answers from the snapshot", async () => {
    const { state, directory } = setup();
    await Promise.all([directory.loaded(), directory.loaded()]);
    await directory.loaded();
    expect(directory.ofPhone("+237600000001")).toBe("CM");
    expect(directory.fallback).toBe("CM");
    expect(state.reads).toBe(1);
  });

  test("reads again behind the answer once the snapshot is old", async () => {
    const { state, directory } = setup();
    await directory.loaded();
    state.rows = [cameroon, senegal];
    expect(directory.ofPhone(number)).toBeNull();
    state.at = 1_000;
    expect(directory.ofPhone(number)).toBeNull();
    await Bun.sleep(0);
    expect(directory.ofPhone(number)).toBe("SN");
    expect(state.reads).toBe(2);
  });

  test("keeps the last snapshot when a read fails", async () => {
    const { state, directory } = setup();
    await directory.loaded();
    state.failing = true;
    await directory.refresh();
    expect(directory.ofPhone("+237600000001")).toBe("CM");
    expect(state.failures).toBe(1);
  });

  test("reads again after a first read that failed", async () => {
    const { state, directory } = setup();
    state.failing = true;
    await directory.loaded();
    state.failing = false;
    await directory.loaded();
    expect(directory.isActive("CM")).toBe(true);
  });
});
