import { describe, expect, test } from "bun:test";
import { AiError, emptyUsage } from "@softistx/ai-core";
import { fakeModel } from "@softistx/ai-testing";
import { aiTranslator } from "./config.ai-translator";

const request = { from: "FR", to: "EN", text: "Vélos" } as const;
const usage = { ...emptyUsage(), inputTokens: 100, outputTokens: 10 };
const down = () => ({ error: new AiError("MODEL_ERROR", "fake is down") });

describe("aiTranslator", () => {
  test("gives the translated label and what was billed", async () => {
    const model = fakeModel(() => ({
      object: { translations: [{ id: "t1", text: " Bikes " }] },
      usage,
    }));
    expect(await aiTranslator(model).translate(request)).toEqual({
      text: "Bikes",
      tokens: 110,
    });
  });

  test("throws when the provider fails and nothing was billed", async () => {
    await expect(
      aiTranslator(fakeModel(down)).translate(request),
    ).rejects.toThrow();
  });

  test("throws when it is aborted before anything was billed", async () => {
    const translator = aiTranslator(fakeModel(down));
    await expect(
      translator.translate(request, AbortSignal.abort()),
    ).rejects.toThrow();
  });

  test("answers what a failed call reported it was billed", async () => {
    const error = new AiError("MODEL_ERROR", "cut", { usage });
    const translator = aiTranslator(fakeModel(() => ({ error })));
    expect(await translator.translate(request)).toEqual({
      text: null,
      tokens: 110,
    });
  });

  test("says when a call was cut after a part was billed", async () => {
    const error = new AiError("MODEL_ERROR", "cut", {
      usage: { ...usage, partial: true },
    });
    const translator = aiTranslator(fakeModel(() => ({ error })));
    const answer = await translator.translate(request);
    expect(answer).toMatchObject({ text: null, cut: true });
    expect(answer.tokens).toBeGreaterThanOrEqual(110);
  });

  test("answers no text, not a throw, when tokens were billed", async () => {
    const model = fakeModel(() => ({ object: { translations: [] }, usage }));
    const answer = await aiTranslator(model).translate(request);
    expect(answer.text).toBeNull();
    expect(answer.tokens).toBeGreaterThan(0);
    expect(answer.tokens).toBeLessThanOrEqual(
      aiTranslator(model).estimate(request),
    );
  });
});
