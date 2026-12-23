import { anthropic } from "@softistx/ai-anthropic";
import {
  aiTranslator,
  bindLabelQueue,
  type TranslationParts,
} from "@/modules/config";
import { env } from "./env";
import { redis } from "./redis";

const MODEL = "claude-haiku-5-5";

// The server's translation of the labels: nothing is queued or sent unless
// TRANSLATION_ENABLED is true, ANTHROPIC_API_KEY is set and Redis is there.
export function serverTranslation(): TranslationParts {
  const apiKey = env.ANTHROPIC_API_KEY;
  return {
    translator:
      env.TRANSLATION_ENABLED && apiKey !== undefined
        ? aiTranslator(anthropic({ apiKey, model: MODEL }))
        : undefined,
    queue: redis && bindLabelQueue(redis.client),
    monthlyCap: env.TRANSLATION_MONTHLY_TOKEN_CAP,
  };
}
