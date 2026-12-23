import { bindQueue, defineQueue } from "@softistx/redis";
import { z } from "zod";
import { background } from "@/shared/background";
import type { Now } from "@/shared/dates";
import type { Translator } from "./config.translator";
import { languageCode } from "./models";

const job = z.object({
  kind: z.enum(["category", "country"]),
  id: z.string(),
  // The language the others are translated from, chosen at the save.
  source: languageCode,
});
export type LabelJob = z.infer<typeof job>;

export const labelQueue = defineQueue({
  name: "label-translation",
  schema: job,
  attempts: 3,
  timeout: "2m",
});

export const bindLabelQueue = (client: Parameters<typeof bindQueue>[0]) =>
  bindQueue(client, labelQueue);
export type LabelQueue = ReturnType<typeof bindLabelQueue>;

// What the translation is made of: no translator or no queue and it is off.
export interface TranslationParts {
  translator: Translator | undefined;
  queue: Pick<LabelQueue, "add" | "work"> | undefined;
  monthlyCap: number;
}

// The translation of one app. `request` queues a row's translation after its
// save, without making the save wait, or fail when Redis is down.
export function labelTranslation(
  parts: TranslationParts & { now: Now },
  log?: (line: string) => void,
) {
  const tasks = background(log);
  const { translator, queue } = parts;
  return {
    ...parts,
    available: translator !== undefined && queue !== undefined,
    request(data: LabelJob) {
      if (!translator || !queue) return;
      tasks.run("queueing a label translation", () =>
        queue.add(data, {
          debounce: { key: `${data.kind}:${data.id}`, wait: "5s" },
        }),
      );
    },
    settled: () => tasks.settled(),
  };
}

export type LabelTranslation = ReturnType<typeof labelTranslation>;
