import { describe, expect, spyOn, test } from "bun:test";
import { loadPush } from "./push";

describe("loadPush", () => {
  const load = async (file: string | undefined) => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    const push = await loadPush(file);
    const warnings = warn.mock.calls.map((call) => call.join(" "));
    warn.mockRestore();
    return { push, warnings };
  };

  test.each([
    ["no variable", undefined],
    ["the empty default mount", "/dev/null"],
  ])("%s: push is off, silently", async (_, file) => {
    expect(await load(file)).toEqual({ push: undefined, warnings: [] });
  });

  test("a path with nothing there: push is off and it says so", async () => {
    const { push, warnings } = await load("/nonexistent/push-vapid.json");
    expect(push).toBeUndefined();
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("PUSH_VAPID_FILE");
  });
});
