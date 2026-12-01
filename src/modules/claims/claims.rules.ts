import type { FieldIssue } from "@/shared/errors";
import { last4Key } from "@/shared/last4";

// The limits of spec §5.9.
export const MAX_OPEN_CLAIMS = 3;
// Below the low-trust line (spec §5.13) an account has one open claim.
export const MAX_OPEN_CLAIMS_LOW_TRUST = 1;
export const MAX_CLAIMS_PER_DAY = 5;
export const MAX_FAILED_PROOFS = 3;

// What a claim on a listing asks of its claimant.
export interface ClaimRequirements {
  prompts: string[];
  needsLast4: boolean;
  needsSelfie: boolean;
}

// What a claimant gives.
export interface ClaimInput {
  answers: readonly string[];
  idNumberLast4?: string | null | undefined;
  selfieKey?: string | null | undefined;
}

// What a claim on a found listing asks: one answer per question of the finder,
// and, for an ID document the vault holds the number's ending of, that ending
// and a selfie (a document with no ending to compare asks neither: nothing
// could check them).
export function requirementsOf(listing: {
  questions: readonly { prompt: string }[];
  documentType: string | null;
  idLast4Hash: string | null;
}): ClaimRequirements {
  const checked = listing.documentType !== null && listing.idLast4Hash !== null;
  return {
    prompts: listing.questions.map((question) => question.prompt),
    needsLast4: checked,
    needsSelfie: checked,
  };
}

// The issues of a claim, each on its path under `input`.
export function claimIssues(
  input: ClaimInput,
  required: ClaimRequirements,
): FieldIssue[] {
  const issues: FieldIssue[] = [];
  if (input.answers.length !== required.prompts.length) {
    issues.push({
      path: "input.answers",
      code:
        input.answers.length < required.prompts.length
          ? "validation.errors.too-few"
          : "validation.errors.too-many",
    });
  }
  input.answers.forEach((answer, i) => {
    if (answer.trim() === "") {
      issues.push({
        path: `input.answers.${i}`,
        code: "validation.errors.required",
      });
    }
  });
  if (required.needsLast4) {
    if (!input.idNumberLast4) {
      issues.push({
        path: "input.idNumberLast4",
        code: "validation.errors.required",
      });
    } else if (last4Key(input.idNumberLast4) === null) {
      issues.push({
        path: "input.idNumberLast4",
        code: "validation.errors.invalid",
      });
    }
  }
  if (required.needsSelfie && !input.selfieKey) {
    issues.push({
      path: "input.selfieKey",
      code: "validation.errors.required",
    });
  }
  return issues;
}
