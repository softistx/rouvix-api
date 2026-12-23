import type { Viewer } from "@/auth/access";
import {
  type ObjectDescriber,
  PROMPT_VERSION,
  SCHEMA_VERSION,
} from "@/describer";
import {
  type CategoriesService,
  languageOf,
  shownText,
} from "@/modules/config";
import type { PhotosService } from "@/modules/listings";
import { invalidInput, messageOf } from "@/shared/errors";
import type { Throttle } from "@/throttle";
import { tooMany } from "@/throttle/throttle.errors";
import {
  documentPhoto,
  photoNotFound,
  suggestionUnavailable,
} from "../ai.errors";
import { type Suggestion, suggestionOf } from "../ai.rules";
import type { RemotePhotoGuard } from "./remote-photo-guard.service";
import type { UsageService } from "./usage.service";

export interface SuggestionDeps {
  // The only door a photo takes to Claude.
  guard: Pick<RemotePhotoGuard, "send">;
  describer: ObjectDescriber;
  usage: Pick<UsageService, "claim" | "record">;
  photos: Pick<PhotosService, "uploadedBytes">;
  categories: Pick<CategoriesService, "find" | "list">;
}

export interface SuggestInput {
  photoKey: string;
  countryCode: string;
  // The category the author chose: an active root that is no document's.
  categoryKey: string;
  // `fr` or `en`.
  language: string;
}

export interface ObjectSuggestion extends Suggestion {
  promptVersion: number;
  schemaVersion: number;
}

// `suggestFromPhoto` (spec §4.3, §5.5): the suggestion Claude makes from the
// photo of an object, which the author accepts or edits; nothing is published
// from it. The photo goes through `RemotePhotoGuard` and nowhere else: an ID
// document's, or one that looks like it, is refused before any call, and the
// OCR being down refuses it too. Claude down, or over the day's cap, is
// `ai.errors.suggestion-unavailable`: the declare form works without a suggestion.
export class SuggestionsService {
  constructor(private readonly deps: SuggestionDeps) {}

  async suggest(
    viewer: Viewer,
    input: SuggestInput,
    throttle: Pick<Throttle, "take">,
  ): Promise<ObjectSuggestion> {
    // The author says what the object is before anything is sent: a photo with
    // no readable text, which the local OCR cannot tell from an ID document's,
    // is only sent for an object's category (AGENTS.md, "ID documents never
    // leave the VPS").
    const chosen = await this.deps.categories.find(input.categoryKey);
    if (chosen?.isDocument === true) throw documentPhoto();
    if (chosen === undefined || !chosen.active || chosen.parent !== null) {
      throw invalidInput([
        {
          path: "categoryKey",
          code: "listings.errors.category-invalid",
          params: { key: input.categoryKey },
        },
      ]);
    }
    const bytes = await this.deps.photos.uploadedBytes(
      viewer.id,
      input.photoKey,
    );
    if (bytes === undefined) throw photoNotFound();
    // Each account's own share, taken before the OCR and the day's cap, which
    // all accounts draw from.
    const verdict = await throttle.take("suggestion-write", viewer.id);
    if (!verdict.allowed) throw tooMany(verdict.retryAfter);
    const offered = (await this.deps.categories.list(false)).filter(
      (category) => category.parent === null && !category.isDocument,
    );
    const described = await this.deps.guard.send(
      {
        bytes,
        countryCode: input.countryCode,
        categoryKey: input.categoryKey,
        key: input.photoKey,
      },
      (checked) => this.ask(checked, offered, input.language),
    );
    try {
      await this.deps.usage.record(described.usage);
    } catch (error) {
      // The call is made and counted: the tokens missing is no reason to refuse.
      console.error(
        `rouvix-api: Claude's tokens were not counted: ${messageOf(error)}`,
      );
    }
    return {
      ...suggestionOf(
        described.description,
        offered.map((category) => category._id),
      ),
      promptVersion: PROMPT_VERSION,
      schemaVersion: SCHEMA_VERSION,
    };
  }

  // The call, once the guard let the photo through: counted against the cap
  // first, and any failure of Claude is the one `suggestion-unavailable` answer.
  private async ask(
    bytes: Uint8Array,
    offered: Awaited<ReturnType<CategoriesService["list"]>>,
    language: string,
  ) {
    if (!(await this.deps.usage.claim())) throw suggestionUnavailable();
    try {
      return await this.deps.describer.describe(
        // The stored rendition of every photo is a WebP (src/modules/listings).
        { bytes, mediaType: "image/webp" },
        {
          language,
          categories: offered.map((category) => ({
            key: category._id,
            label: shownText(category.texts ?? [], languageOf(language)),
          })),
        },
      );
    } catch (error) {
      console.error(
        `rouvix-api: Claude gave no suggestion: ${messageOf(error)}`,
      );
      throw suggestionUnavailable();
    }
  }
}
