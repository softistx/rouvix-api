import { describe, expect, spyOn, test } from "bun:test";
import { quietly } from "./quietly";

describe("quietly", () => {
  test("runs the effect and says so; a failure is logged, never thrown", async () => {
    expect(await quietly("ok", async () => 1)).toBe(true);
    const log = spyOn(console, "error").mockImplementation(() => undefined);
    expect(
      await quietly("boom", async () => {
        throw new Error("down");
      }),
    ).toBe(false);
    expect(log).toHaveBeenCalledTimes(1);
    log.mockRestore();
  });
});
