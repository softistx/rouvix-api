import { readFileSync } from "node:fs";
import { anthropic } from "@softistx/ai-anthropic";
import {
  aiTranslator,
  bindLabelQueue,
  type TranslationParts,
} from "@/modules/config";
import { env } from "./env";
import { redis } from "./redis";

const MODEL = "claude-haiku-5-5";

export type TranslationSettings = Pick<
  typeof env,
  | "TRANSLATION_ENABLED"
  | "TRANSLATION_ANTHROPIC_API_KEY_FILE"
  | "TRANSLATION_MONTHLY_TOKEN_CAP"
>;

// The translation's Anthropic key: only its shape is checked. The refusal never
// quotes the value.
export function readTranslationKey(file: string): string {
  let key: string;
  try {
    key = readFileSync(file, "utf8").trim();
  } catch {
    throw new Error(
      `TRANSLATION_ANTHROPIC_API_KEY_FILE ${file} cannot be read`,
    );
  }
  if (!key.startsWith("sk-ant-") || /\s/.test(key)) {
    throw new Error(
      `TRANSLATION_ANTHROPIC_API_KEY_FILE ${file} does not hold an Anthropic key (sk-ant-...)`,
    );
  }
  return key;
}

// The server's translation of the labels: nothing is queued or sent unless
// TRANSLATION_ENABLED is true, TRANSLATION_ANTHROPIC_API_KEY_FILE is set and
// Redis is there. ANTHROPIC_API_KEY (the photo suggestion's) is never read.
export function serverTranslation(
  settings: TranslationSettings = env,
): TranslationParts {
  const file = settings.TRANSLATION_ANTHROPIC_API_KEY_FILE;
  return {
    translator:
      settings.TRANSLATION_ENABLED && file !== undefined
        ? aiTranslator(
            anthropic({ apiKey: readTranslationKey(file), model: MODEL }),
          )
        : undefined,
    queue: redis && bindLabelQueue(redis.client),
    monthlyCap: settings.TRANSLATION_MONTHLY_TOKEN_CAP,
  };
}
