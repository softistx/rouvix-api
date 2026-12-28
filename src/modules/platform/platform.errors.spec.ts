import { describe, expect, test } from "bun:test";
import { OPERATOR_ERRORS, OperatorError } from "@softistx/alxia-operators";
import { InvalidCursorError } from "@softistx/mongo";
import { refusal } from "~/refusals";
import { answered, platformRefusal } from "./platform.errors";

const extensionsOf = (error: unknown) =>
  (error as { extensions: Record<string, unknown> }).extensions;

describe("platformRefusal", () => {
  test("every refusal of the package is answered with a code of the API", () => {
    for (const code of Object.keys(OPERATOR_ERRORS)) {
      const error = platformRefusal(
        new OperatorError(code as keyof typeof OPERATOR_ERRORS),
      );
      expect(extensionsOf(error)["code"]).toMatch(
        /^(platform|organisations)\.errors\./,
      );
    }
  });

  test("another list's cursor is an invalid input on `after`", () => {
    const error = platformRefusal(new InvalidCursorError("nope"));
    expect(extensionsOf(error)["fields"]).toMatchObject([
      { path: "after", code: "validation.errors.invalid" },
    ]);
  });

  test("another error passes through", async () => {
    const boom = new Error("boom");
    expect(platformRefusal(boom)).toBe(boom);
    await expect(answered(() => Promise.reject(boom))).rejects.toBe(boom);
  });

  test("answered translates the package's refusal", async () => {
    const error = await refusal(
      answered(() => Promise.reject(new OperatorError("LAST_OWNER"))),
    );
    expect(error.extensions["code"]).toBe("platform.errors.last-owner");
  });
});
