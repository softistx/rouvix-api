import { describe, expect, test } from "bun:test";
import { claimIssues, requirementsOf } from "./claims.rules";

const wallet = {
  questions: [{ prompt: "Initiale ?" }],
  documentType: null,
  idLast4Hash: null,
};
const cni = { questions: [], documentType: "CNI", idLast4Hash: "h".repeat(8) };

describe("requirementsOf", () => {
  test("a plain item asks its questions only", () => {
    expect(requirementsOf(wallet)).toEqual({
      prompts: ["Initiale ?"],
      needsLast4: false,
      needsSelfie: false,
    });
  });

  test("an ID document with a checkable ending asks it and a selfie", () => {
    expect(requirementsOf(cni)).toMatchObject({
      needsLast4: true,
      needsSelfie: true,
    });
  });

  test("an ID document with no ending to compare asks neither", () => {
    expect(requirementsOf({ ...cni, idLast4Hash: null })).toMatchObject({
      needsLast4: false,
      needsSelfie: false,
    });
  });
});

describe("claimIssues", () => {
  const plain = requirementsOf(wallet);
  const document = requirementsOf(cni);

  test("a complete claim has no issue", () => {
    expect(claimIssues({ answers: ["Z"] }, plain)).toEqual([]);
    expect(
      claimIssues(
        { answers: [], idNumberLast4: "5846", selfieKey: "k" },
        document,
      ),
    ).toEqual([]);
  });

  test("a missing or blank answer is an issue on its path", () => {
    expect(claimIssues({ answers: [] }, plain)).toEqual([
      { path: "input.answers", code: "validation.errors.too-few" },
    ]);
    expect(claimIssues({ answers: ["  "] }, plain)).toEqual([
      { path: "input.answers.0", code: "validation.errors.required" },
    ]);
    expect(claimIssues({ answers: ["a", "b"] }, plain)[0]).toEqual({
      path: "input.answers",
      code: "validation.errors.too-many",
    });
  });

  test("an ID document needs its ending and a selfie", () => {
    expect(claimIssues({ answers: [] }, document).map((i) => i.path)).toEqual([
      "input.idNumberLast4",
      "input.selfieKey",
    ]);
  });

  test("an ending that is no ending is invalid", () => {
    expect(
      claimIssues(
        { answers: [], idNumberLast4: "!", selfieKey: "k" },
        document,
      ),
    ).toEqual([
      { path: "input.idNumberLast4", code: "validation.errors.invalid" },
    ]);
  });
});
