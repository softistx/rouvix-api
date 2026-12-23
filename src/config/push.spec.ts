import { describe, expect, test } from "bun:test";
import { loadPush } from "./push";

describe("loadPush", () => {
  test.each([
    ["no variable", undefined],
    ["no file", "/nonexistent/push-vapid.json"],
    ["the empty default mount", "/dev/null"],
  ])("%s: push is off and the server starts", async (_, file) => {
    expect(await loadPush(file)).toBeUndefined();
  });
});
