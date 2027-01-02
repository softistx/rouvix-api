import type { Language } from "./models";

export interface TranslationRequest {
  from: Language;
  to: Language;
  text: string;
}

export interface TranslatorAnswer {
  // Null when the model gave no text that passed the checks.
  text: string | null;
  // What the provider billed.
  tokens: number;
  // The call was billed in part, then cut (a shutdown, the network): worth
  // another try once the tokens are counted.
  cut?: true;
}

// The port to what translates a label. A throw means nothing was billed.
export interface Translator {
  // A bound of the tokens `translate` may spend on the request.
  estimate(request: TranslationRequest): number;
  translate(
    request: TranslationRequest,
    signal?: AbortSignal,
  ): Promise<TranslatorAnswer>;
}
