import type { AppMongo } from "@/config/db";
import type { LabelTranslation } from "./config.translation-queue";
import { LabelTranslationService } from "./services";

// Starts the worker of the label translations (the server calls it once).
// Without a translator or Redis nothing runs.
export function startLabelWorker(
  mongo: AppMongo,
  translation: LabelTranslation,
  log: (line: string, error: unknown) => void = console.warn,
) {
  const { translator, queue, monthlyCap, now } = translation;
  if (!translator || !queue) return undefined;
  const service = new LabelTranslationService(mongo, {
    translator,
    monthlyCap,
    now,
  });
  const worker = queue.work(({ data, signal }) => service.run(data, signal), {
    concurrency: 2,
  });
  worker.on("error", (error) => log("label translation worker", error));
  return worker;
}
