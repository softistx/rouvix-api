import { describe, expect, test } from "bun:test";
import { claimantLoader } from "./register.data-loader";

describe("claimantLoader", () => {
  test("reads each account once, neither name nor photo without a profile", async () => {
    const asked: string[] = [];
    const loader = claimantLoader({
      profile: async (id: string) => {
        asked.push(id);
        return id === "gone"
          ? null
          : { displayName: id, finderBadge: false, pictureVersion: `v-${id}` };
      },
    } as never);
    const read = await Promise.all(
      ["a", "b", "a", "gone"].map((id) => loader.load(id)),
    );
    const person = (id: string) => ({ name: id, pictureVersion: `v-${id}` });
    expect(read).toEqual([
      person("a"),
      person("b"),
      person("a"),
      { name: null, pictureVersion: null },
    ]);
    expect(asked).toEqual(["a", "b", "gone"]);
  });
});
