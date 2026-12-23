import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { noDescriber } from "@/describer";
import { serverDescriber } from "./ai";
import { env } from "./env";
import { serverTranslation } from "./translation";

const dir = mkdtempSync(join(tmpdir(), "rouvix-translation-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const keyFile = (name: string, content: string) => {
  const file = join(dir, name);
  writeFileSync(file, content, { mode: 0o600 });
  return file;
};

const settings = (file: string | undefined, enabled = true) => ({
  ...env,
  TRANSLATION_ENABLED: enabled,
  TRANSLATION_ANTHROPIC_API_KEY_FILE: file,
});

const refusal = (file: string) => {
  try {
    serverTranslation(settings(file));
  } catch (error) {
    return (error as Error).message;
  }
  return "";
};

describe("the labels' translation key", () => {
  test("the key file alone gives a translator, and turns no photo suggestion on", () => {
    const file = keyFile("good", "sk-ant-fake-for-specs\n");
    expect(env.ANTHROPIC_API_KEY).toBeUndefined();
    expect(serverTranslation(settings(file)).translator).toBeDefined();
    expect(serverDescriber()).toBe(noDescriber);
  });

  test("ANTHROPIC_API_KEY alone gives no translator", () => {
    const parts = serverTranslation({
      ...settings(undefined),
      ...{ ANTHROPIC_API_KEY: "sk-ant-fake-for-specs" },
    });
    expect(parts.translator).toBeUndefined();
  });

  test("switched off, the file is not read", () => {
    const file = join(dir, "absent");
    expect(serverTranslation(settings(file, false)).translator).toBeUndefined();
  });

  test("a file that cannot be read stops the start", () => {
    expect(refusal(join(dir, "absent"))).toContain("cannot be read");
    expect(refusal(dir)).toContain("cannot be read");
  });

  test.each([
    ["wrong-prefix", "sk-fake-private-value"],
    ["two-words", "sk-ant-fake private-value"],
    ["empty", ""],
  ])("a bad key (%s) is refused without quoting it", (name, content) => {
    const message = refusal(keyFile(name, content));
    expect(message).toContain("does not hold an Anthropic key");
    expect(message).not.toContain("private-value");
  });
});
