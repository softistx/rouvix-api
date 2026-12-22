import { describe, expect, test } from "bun:test";
import type { Viewer } from "@/auth/access";
import { accountLoader } from "./moderation.data-loader";

describe("accountLoader", () => {
  test("reads the ids of one tick in one batch, null for a missing one", async () => {
    const batches: (readonly string[])[] = [];
    const loader = accountLoader({
      lookupMany: async (ids: readonly string[]) => {
        batches.push(ids);
        return ids.map((id) => (id === "gone" ? null : ({ id } as Viewer)));
      },
    });
    const found = await Promise.all(
      ["kept", "gone", "kept"].map((id) => loader.load(id)),
    );
    expect(found.map((one) => one?.id ?? null)).toEqual(["kept", null, "kept"]);
    expect(batches).toEqual([["kept", "gone"]]);
  });
});
