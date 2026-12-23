import { beforeEach, describe, expect, test } from "bun:test";
import { mongo } from "@/config/db";
import { clearDatabase } from "~/db";
import { TranslationUsageService } from "./translation-usage.service";

const usage = new TranslationUsageService(mongo);
const now = new Date("2026-12-23T12:00:00Z");
beforeEach(clearDatabase);

describe("TranslationUsageService", () => {
  test("reserves under the cap and settles to what was billed", async () => {
    expect(await usage.reserve("2026-12", 60, 100)).toBe("reserved");
    await usage.settle("2026-12", 60, 25);
    expect(
      await usage.status({ available: true, monthlyCap: 100 }, now),
    ).toEqual({ available: true, tokensUsed: 25, monthlyTokenCap: 100 });
  });

  test("busy while others hold the tokens, full once nothing is held", async () => {
    await usage.reserve("2026-12", 60, 100);
    expect(await usage.reserve("2026-12", 60, 100)).toBe("busy");
    await usage.settle("2026-12", 60, 60);
    expect(await usage.reserve("2026-12", 60, 100)).toBe("full");
    expect((await usage.read(now, 100)).reached).toBe(true);
    expect((await usage.read(now, 200)).reached).toBe(false);
  });
});
