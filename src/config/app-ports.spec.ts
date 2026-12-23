import { describe, expect, test } from "bun:test";
import { cameroon } from "~/countries";
import { appPorts } from "./app-ports";

describe("appPorts", () => {
  test("keeps the ports it is given", () => {
    const now = () => new Date(0);
    const { deps } = appPorts({ countries: cameroon, now, claudeDailyCap: 3 });
    expect(deps.countryDirectory).toBe(cameroon);
    expect(deps.now).toBe(now);
    expect(deps.claudeDailyCap).toBe(3);
  });

  test("reads no viewer from Clavix when a spec resolves its own", () => {
    const { clavix } = appPorts({ resolveViewer: async () => null });
    expect(clavix).toBeUndefined();
  });
});
