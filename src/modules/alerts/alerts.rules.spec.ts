import { describe, expect, test } from "bun:test";
import { alertIssues, documentAlertFits } from "./alerts.rules";

const near = { point: { latitude: 4.05, longitude: 9.7 }, radiusM: 1000 };

describe("a search alert", () => {
  test("must narrow by something", () => {
    expect(alertIssues({ kind: "SEARCH", filter: {} })).toEqual([
      { path: "input.filter", code: "validation.errors.required" },
    ]);
    expect(alertIssues({ kind: "SEARCH" })).toHaveLength(1);
    expect(alertIssues({ kind: "SEARCH", filter: { text: "sac" } })).toEqual(
      [],
    );
    expect(alertIssues({ kind: "SEARCH", filter: { near } })).toEqual([]);
  });

  test("keeps the search's own day check", () => {
    expect(
      alertIssues({
        kind: "SEARCH",
        filter: { dateFrom: "2026-11-20", dateTo: "2026-11-01" },
      }),
    ).toEqual([
      { path: "input.filter.dateTo", code: "validation.errors.invalid" },
    ]);
  });
});

describe("a document alert", () => {
  test("a name or an ending kept from before counts as given", () => {
    const edited = { kind: "MY_DOCUMENT", documentType: "CNI" } as const;
    expect(alertIssues(edited, { holderName: true })).toEqual([]);
    expect(alertIssues(edited, { idNumberLast4: true })).toEqual([]);
    expect(alertIssues(edited, {})).toEqual([
      { path: "input.holderName", code: "validation.errors.required" },
    ]);
  });

  test("needs a type and the holder's name or the number's ending", () => {
    expect(alertIssues({ kind: "MY_DOCUMENT" })).toEqual([
      { path: "input.documentType", code: "validation.errors.required" },
      { path: "input.holderName", code: "validation.errors.required" },
    ]);
    expect(
      alertIssues({
        kind: "MY_DOCUMENT",
        documentType: "CNI",
        holderName: "Jean Essai",
      }),
    ).toEqual([]);
    expect(
      alertIssues({
        kind: "MY_DOCUMENT",
        documentType: "CNI",
        idNumberLast4: "5846",
      }),
    ).toEqual([]);
  });

  test("a name of one word and an ending of another length are refused", () => {
    expect(
      alertIssues({
        kind: "MY_DOCUMENT",
        documentType: "CNI",
        holderName: "Essai",
      }),
    ).toEqual([
      { path: "input.holderName", code: "validation.errors.invalid" },
    ]);
    expect(
      alertIssues({
        kind: "MY_DOCUMENT",
        documentType: "CNI",
        idNumberLast4: "584",
      }),
    ).toEqual([
      { path: "input.idNumberLast4", code: "validation.errors.invalid" },
    ]);
  });
});

describe("a document alert against a found document's hashes", () => {
  const listing = {
    idHolderHash: "a".repeat(64),
    idLast4Hash: "b".repeat(64),
    place: { point: { coordinates: [9.7, 4.05] as const } },
  };
  const alert = { holderHash: null, last4Hash: null, place: null };

  test("every hash the alert holds must be equal; one at least is held", () => {
    expect(documentAlertFits(alert, listing)).toBe(false);
    expect(
      documentAlertFits({ ...alert, holderHash: "a".repeat(64) }, listing),
    ).toBe(true);
    expect(
      documentAlertFits({ ...alert, last4Hash: "b".repeat(64) }, listing),
    ).toBe(true);
    expect(
      documentAlertFits(
        { ...alert, holderHash: "a".repeat(64), last4Hash: "c".repeat(64) },
        listing,
      ),
    ).toBe(false);
    expect(
      documentAlertFits({ ...alert, holderHash: "c".repeat(64) }, listing),
    ).toBe(false);
  });

  test("an area, when given, must hold the document", () => {
    const withArea = (radiusM: number, lon: number) => ({
      ...alert,
      holderHash: "a".repeat(64),
      place: { point: { coordinates: [lon, 4.05] as const }, radiusM },
    });
    expect(documentAlertFits(withArea(1000, 9.7), listing)).toBe(true);
    expect(documentAlertFits(withArea(1000, 9.8), listing)).toBe(false);
  });
});
