import type { ReadDocumentOf } from "@softistx/mongo";
import type { AppMongo } from "@/config/db";
import { invalidInput } from "@/shared/errors";
import { locked } from "../config.errors";
import type { CountryDirectory } from "../config.store";
import type { LabelTranslation } from "../config.translation-queue";
import type { countries, Language } from "../models";
import {
  countryIssues,
  type LabelInput,
  labelIssues,
  mergedTexts,
  pendingLanguages,
} from "../rules";

export type CountryDocument = ReadDocumentOf<typeof countries>;

export interface CountryInput {
  code: string;
  labels: readonly LabelInput[];
  dialCode: string;
  phonePattern: string;
  documentTypes: string[];
  languages: CountryDocument["languages"];
  mapCenter: CountryDocument["mapCenter"];
  mapZoom: number;
  idNumberPatterns: { documentType: string; pattern: string }[];
  active?: boolean | undefined;
}

// The countries the platform serves: global configuration, seeded by a
// migration and edited by the platform admin. Reads leave the inactive ones out
// unless asked.
export class CountriesService {
  constructor(
    private readonly mongo: AppMongo,
    private readonly translation: Pick<LabelTranslation, "request">,
    private readonly directory: Pick<CountryDirectory, "refresh">,
  ) {}

  list(includeInactive: boolean) {
    return this.mongo.db.countries.findMany({
      filter: includeInactive ? {} : { active: true },
      sort: { _id: 1 },
    });
  }

  find(code: string) {
    return this.mongo.db.countries.findById(code);
  }

  // A country active under `code`, or undefined: what a safe place's country
  // is checked against.
  async active(code: string) {
    const found = await this.find(code);
    return found?.active ? found : undefined;
  }

  // Makes or replaces the country `code` (stated whole: a field given is the
  // new value), but for its names: a language left out keeps its text. Its
  // document types must be live document categories. `editor` is the
  // administrator's language; a missing or outdated translation is queued.
  async set(input: CountryInput, editor: Language) {
    const { code, labels, active = true, ...rest } = input;
    const fields = { ...rest, active };
    const documents = await this.mongo.db.categories.findMany({
      filter: { isDocument: true, active: true },
    });
    const issues = countryIssues(
      rest,
      new Set(documents.map((category) => category._id)),
    );
    const { saved, source } = await locked(false, () =>
      this.mongo.transaction(async (tx) => {
        const existing = await tx.db.countries.findById(code);
        const current = existing?.texts ?? [];
        const all = [...issues, ...labelIssues(current, labels)];
        if (all.length > 0) throw invalidInput(all);
        const merged = mergedTexts(current, labels, editor);
        const values = { ...fields, texts: merged.texts };
        const saved = existing
          ? await tx.db.countries.update(code, values)
          : await tx.db.countries.create({ _id: code, ...values });
        return { saved, source: merged.source };
      }),
    );
    // Once committed: this instance serves the change at once.
    await this.directory.refresh();
    if (source && pendingLanguages(saved?.texts ?? [], source).length > 0) {
      this.translation.request({ kind: "country", id: code, source });
    }
    return saved;
  }
}
