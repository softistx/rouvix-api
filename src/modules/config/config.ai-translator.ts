import {
  budgetExceeded,
  errorUsage,
  type ModelAdapter,
  type Usage,
} from "@softistx/ai-core";
import { translate } from "@softistx/ai-core/translate";
import type {
  TranslationRequest,
  Translator,
  TranslatorAnswer,
} from "./config.translator";
import { CALLS_PER_TRANSLATION, estimateOf } from "./rules";

// Counts what each call was billed, and stops at the calls the estimate covers.
function meter() {
  let left = CALLS_PER_TRANSLATION;
  let billed = 0;
  return {
    billed: () => billed,
    async reserve(units: number) {
      if (left-- <= 0) throw budgetExceeded(units, 0);
      return {
        async record(actual: number) {
          billed += actual;
        },
      };
    },
  };
}

// Whether the provider reported tokens. The meter cannot tell: a call that
// failed without a report is recorded at its reservation.
const reported = (usage?: Usage) =>
  usage !== undefined && usage.inputTokens + usage.outputTokens > 0;

// A partial usage is what a call cut on its way had reported.
const cutOf = (usage?: Usage) => (usage?.partial ? { cut: true as const } : {});

async function answer(
  model: ModelAdapter,
  { from, to, text }: TranslationRequest,
  signal?: AbortSignal,
): Promise<TranslatorAnswer> {
  const budget = meter();
  const target = to.toLowerCase();
  try {
    const result = await translate(model, {
      object: { label: text },
      fields: ["label"],
      from: from.toLowerCase(),
      to: [target],
      context:
        "The short name of a category of lost item, or of a country, shown in an application.",
      maxLength: { label: 120 },
      budget,
      concurrency: 1,
      ...(signal && { signal }),
    });
    const translated = result.translations[target]?.texts[0]?.text;
    // Nothing billed, nothing translated: a throw, so that the job retries.
    if (result.error && !reported(result.usage)) throw result.error;
    return {
      text: translated?.trim() || null,
      tokens: budget.billed(),
      ...(result.error ? cutOf(result.usage) : {}),
    };
  } catch (error) {
    // What was billed must be answered, not thrown.
    const usage = errorUsage(error);
    if (!reported(usage)) throw error;
    return { text: null, tokens: budget.billed(), ...cutOf(usage) };
  }
}

// The translator over a model of `@softistx/ai-*`.
export const aiTranslator = (model: ModelAdapter): Translator => ({
  estimate: estimateOf,
  translate: (request, signal) => answer(model, request, signal),
});
