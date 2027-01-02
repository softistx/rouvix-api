import type { AppMongo } from "@/config/db";
import { SYSTEM_ACTOR } from "@/shared/actors";
import type { Now } from "@/shared/dates";
import { locked } from "../config.errors";
import type { LabelJob } from "../config.translation-queue";
import type { TranslationRequest, Translator } from "../config.translator";
import type { Language } from "../models";
import { pendingLanguages, sourceOf, withTranslation } from "../rules";
import { TranslationUsageService } from "./translation-usage.service";

export interface LabelTranslationPorts {
  translator: Translator;
  monthlyCap: number;
  now: Now;
}

// One queued translation of a category's label or a country's name: it reads
// the row as it is now, translates what is still missing or outdated, and
// writes only what is still wanted, so that a person's edit always wins.
export class LabelTranslationService {
  private readonly mongo: AppMongo;
  private readonly usage: TranslationUsageService;

  constructor(
    mongo: AppMongo,
    private readonly ports: LabelTranslationPorts,
  ) {
    this.mongo = mongo.as(SYSTEM_ACTOR);
    this.usage = new TranslationUsageService(this.mongo);
  }

  async run(job: LabelJob, signal?: AbortSignal) {
    const texts = (await this.read(this.mongo.db, job))?.texts ?? [];
    const source = sourceOf(texts, job.source, new Set([job.source]));
    if (!source) return;
    for (const to of pendingLanguages(texts, source.language)) {
      const request = { from: source.language, to, text: source.text };
      const answer = await this.spend(request, signal);
      if (answer === null) continue;
      await this.write(job, request.from, to, request.text, answer);
    }
  }

  // The translation, counted against the month; null when the month is full or
  // the model gave nothing usable.
  private async spend(request: TranslationRequest, signal?: AbortSignal) {
    const { translator, monthlyCap, now } = this.ports;
    const { month, reached } = await this.usage.read(now(), monthlyCap);
    if (reached) return null;
    const estimate = translator.estimate(request);
    const taken = await this.usage.reserve(month, estimate, monthlyCap);
    if (taken === "full") return null;
    if (taken === "busy") throw new Error("the month's tokens are all held");
    let billed = 0;
    try {
      const answer = await translator.translate(request, signal);
      billed = answer.tokens;
      // Thrown for the job's retry; the tokens are settled below.
      if (answer.cut && answer.text === null)
        throw new Error("the translation was cut");
      return answer.text !== null && answer.text.length <= 120
        ? answer.text
        : null;
    } finally {
      await this.usage.settle(month, estimate, billed);
    }
  }

  private read(db: AppMongo["db"], { kind, id }: LabelJob) {
    return kind === "category"
      ? db.categories.findById(id)
      : db.countries.findById(id);
  }

  private write(
    job: LabelJob,
    source: Language,
    target: Language,
    sourceText: string,
    text: string,
  ) {
    return locked(false, () =>
      this.mongo.transaction(async (tx) => {
        const row = await this.read(tx.db, job);
        const texts = withTranslation(row?.texts ?? [], {
          source,
          sourceText,
          target,
          text,
        });
        if (!row || !texts) return;
        const collection =
          job.kind === "category" ? tx.db.categories : tx.db.countries;
        await collection.update(job.id, { texts });
      }),
    );
  }
}
