import { describe, expect, test } from "bun:test";
import { claimantNameLoader } from "./register.data-loader";

describe("claimantNameLoader", () => {
  test("reads each account once, null for one with no profile", async () => {
    const asked: string[] = [];
    const loader = claimantNameLoader({
      profile: async (id: string) => {
        asked.push(id);
        return id === "gone" ? null : { displayName: id, finderBadge: null };
      },
    } as never);
    const names = await Promise.all(
      ["a", "b", "a", "gone"].map((id) => loader.load(id)),
    );
    expect(names).toEqual(["a", "b", "a", null]);
    expect(asked).toEqual(["a", "b", "gone"]);
  });
});
